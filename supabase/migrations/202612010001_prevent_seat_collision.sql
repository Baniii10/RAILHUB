-- ============================================================================
-- RAILHUB SEAT COLLISION PREVENTION MIGRATION
-- Guarantees that two passengers can NEVER book or reschedule the same seat
-- on the same schedule concurrently or sequentially while active.
-- Idempotent: safe to run multiple times.
-- ============================================================================

BEGIN;

-- Ensure ticket_fare_amount exists if this migration is run standalone
ALTER TABLE public.bookings
    ADD COLUMN IF NOT EXISTS ticket_fare_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;

-- ----------------------------------------------------------------------------
-- 1. CLEAN UP ANY EXPIRED/CANCELLED ORPHAN SEATS BEFORE ENFORCING UNIQUE INDEX
-- ----------------------------------------------------------------------------
UPDATE public.bookings
SET status = 'expired', updated_at = now()
WHERE status = 'pending' AND expires_at <= now();

UPDATE public.payments payment
SET status = 'cancelled', updated_at = now()
FROM public.bookings booking
WHERE payment.booking_id = booking.id
  AND booking.status = 'expired'
  AND payment.status = 'pending';

DELETE FROM public.booking_seats bs
USING public.bookings b
WHERE b.id = bs.booking_id
  AND b.status IN ('expired', 'cancelled');

-- Remove any historical duplicate rows on (schedule_id, seat_id) keeping the earliest row
DELETE FROM public.booking_seats bs
USING (
    SELECT ctid,
           row_number() OVER (
               PARTITION BY schedule_id, seat_id
               ORDER BY ctid ASC
           ) AS rn
    FROM public.booking_seats
) dup
WHERE bs.ctid = dup.ctid
  AND dup.rn > 1;

DELETE FROM public.tickets t
USING (
    SELECT ctid,
           row_number() OVER (
               PARTITION BY schedule_id, seat_id
               ORDER BY ctid ASC
           ) AS rn
    FROM public.tickets
) dup
WHERE t.ctid = dup.ctid
  AND dup.rn > 1;

-- ----------------------------------------------------------------------------
-- 2. HARD DATABASE UNIQUENESS CONSTRAINTS ON (schedule_id, seat_id)
-- ----------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS uq_booking_seats_schedule_seat
    ON public.booking_seats (schedule_id, seat_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_tickets_schedule_seat
    ON public.tickets (schedule_id, seat_id);

CREATE INDEX IF NOT EXISTS idx_booking_seats_schedule_booking
    ON public.booking_seats (schedule_id, booking_id);

-- ----------------------------------------------------------------------------
-- 3. HARDENED get_schedule_booking_data (Checks both booking_seats & tickets)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_schedule_booking_data(p_schedule_id UUID)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT jsonb_build_object(
        'schedule', jsonb_build_object(
            'id', sch.id,
            'departure_time', sch.departure_time,
            'arrival_time', sch.arrival_time,
            'status', sch.status,
            'train_name', tr.name,
            'train_number', tr.train_number,
            'route_name', r.name,
            'origin_name', origin.name,
            'origin_code', origin.code,
            'destination_name', destination.name,
            'destination_code', destination.code
        ),
        'fares', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'carriage_class', fare.carriage_class,
                'price', fare.price
            ) ORDER BY fare.price)
            FROM public.fares fare
            WHERE fare.schedule_id = sch.id
        ), '[]'::jsonb),
        'seats', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', seat.id,
                'seat_number', seat.seat_number,
                'carriage_id', carriage.id,
                'carriage_number', carriage.carriage_number,
                'carriage_class', carriage.carriage_class,
                'is_available', (
                    NOT EXISTS (
                        SELECT 1
                        FROM public.booking_seats bs
                        JOIN public.bookings b ON b.id = bs.booking_id
                        WHERE bs.schedule_id = sch.id
                          AND bs.seat_id = seat.id
                          AND (
                              b.status = 'paid'
                              OR (b.status = 'pending' AND b.expires_at > now())
                          )
                    )
                    AND NOT EXISTS (
                        SELECT 1
                        FROM public.tickets t
                        WHERE t.schedule_id = sch.id
                          AND t.seat_id = seat.id
                    )
                )
            ) ORDER BY carriage.carriage_number, seat.seat_number)
            FROM public.carriages carriage
            JOIN public.seats seat ON seat.carriage_id = carriage.id
            WHERE carriage.train_id = tr.id
        ), '[]'::jsonb)
    )
    FROM public.schedules sch
    JOIN public.trains tr ON tr.id = sch.train_id
    JOIN public.routes r ON r.id = sch.route_id
    JOIN public.stations origin ON origin.id = r.origin_station_id
    JOIN public.stations destination ON destination.id = r.destination_station_id
    WHERE sch.id = p_schedule_id
      AND sch.departure_time > now()
      AND sch.status IN ('scheduled', 'boarding', 'delayed');
$$;

-- ----------------------------------------------------------------------------
-- 4. HARDENED create_booking_for_current_user (Deadlock-free deterministic locking
--    + post-lock expired cleanup + explicit conflict check + unique_violation guard)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_booking_for_current_user(
    p_schedule_id UUID,
    p_carriage_class TEXT,
    p_seat_ids UUID[],
    p_passenger_names TEXT[],
    p_passenger_ids TEXT[],
    p_passenger_phones TEXT[]
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_user_id UUID := auth.uid();
    v_booking_id UUID;
    v_price NUMERIC(12, 2);
    v_count INTEGER;
    v_locked INTEGER;
    v_index INTEGER;
    v_passenger_id UUID;
    v_conflict_seats TEXT;
    v_sorted_seat_id UUID;
BEGIN
    IF v_user_id IS NULL OR public.current_user_role() IS DISTINCT FROM 'passenger' THEN
        RAISE EXCEPTION 'Only authenticated passengers can create bookings.';
    END IF;

    v_count := COALESCE(array_length(p_seat_ids, 1), 0);
    IF v_count < 1 OR v_count > 6
       OR array_length(p_passenger_names, 1) IS DISTINCT FROM v_count
       OR array_length(p_passenger_ids, 1) IS DISTINCT FROM v_count
       OR array_length(p_passenger_phones, 1) IS DISTINCT FROM v_count
       OR cardinality(p_seat_ids) <> (SELECT count(DISTINCT value) FROM unnest(p_seat_ids) AS seats(value)) THEN
        RAISE EXCEPTION 'Provide between one and six unique seats and matching passenger details.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM generate_subscripts(p_passenger_names, 1) idx
        WHERE p_passenger_names[idx] IS NULL
           OR p_passenger_ids[idx] IS NULL
           OR length(trim(p_passenger_names[idx])) NOT BETWEEN 2 AND 120
           OR length(trim(p_passenger_ids[idx])) NOT BETWEEN 3 AND 50
           OR (p_passenger_phones[idx] IS NOT NULL AND length(trim(p_passenger_phones[idx])) > 30)
    ) THEN
        RAISE EXCEPTION 'Passenger details are invalid.';
    END IF;

    -- Lock schedule & fare row in share mode
    SELECT fare.price INTO v_price
    FROM public.schedules sch
    JOIN public.fares fare ON fare.schedule_id = sch.id
    WHERE sch.id = p_schedule_id
      AND fare.carriage_class::TEXT = p_carriage_class
      AND sch.departure_time > now() + INTERVAL '1 hour'
      AND sch.status IN ('scheduled', 'boarding', 'delayed')
    FOR SHARE OF sch, fare;

    IF v_price IS NULL THEN
        RAISE EXCEPTION 'Jadwal atau tarif tidak lagi tersedia, atau pemesanan online sudah ditutup (1 jam sebelum berangkat).';
    END IF;

    -- Acquire transaction-scoped advisory locks per (schedule_id, seat_id) in deterministic sorted order
    -- so two concurrent bookings on the same schedule + seat serialize cleanly without deadlocks.
    FOR v_sorted_seat_id IN
        SELECT DISTINCT s_id
        FROM unnest(p_seat_ids) AS t(s_id)
        ORDER BY s_id
    LOOP
        PERFORM pg_advisory_xact_lock(
            hashtext('railhub_seat:' || p_schedule_id::TEXT),
            hashtext(v_sorted_seat_id::TEXT)
        );
    END LOOP;

    -- Also lock physical seat rows in deterministic order and verify they belong to this schedule & class
    PERFORM seat.id
    FROM public.seats seat
    JOIN public.carriages carriage ON carriage.id = seat.carriage_id
    JOIN public.schedules sch ON sch.train_id = carriage.train_id
    WHERE sch.id = p_schedule_id
      AND carriage.carriage_class::TEXT = p_carriage_class
      AND seat.id = ANY(p_seat_ids)
    ORDER BY seat.id
    FOR UPDATE OF seat;

    GET DIAGNOSTICS v_locked = ROW_COUNT;
    IF v_locked <> v_count THEN
        RAISE EXCEPTION 'Satu atau lebih kursi yang dipilih tidak sesuai dengan jadwal dan kelas kereta.';
    END IF;

    -- Expire stale pending bookings on this schedule AFTER locking the seats
    UPDATE public.bookings
    SET status = 'expired', updated_at = now()
    WHERE schedule_id = p_schedule_id
      AND status = 'pending'
      AND expires_at <= now();

    UPDATE public.payments payment
    SET status = 'cancelled', updated_at = now()
    FROM public.bookings booking
    WHERE payment.booking_id = booking.id
      AND booking.schedule_id = p_schedule_id
      AND booking.status = 'expired'
      AND payment.status = 'pending';

    DELETE FROM public.booking_seats bs
    USING public.bookings b
    WHERE b.id = bs.booking_id
      AND bs.schedule_id = p_schedule_id
      AND b.status IN ('expired', 'cancelled');

    -- Explicit seat collision check against active bookings & issued tickets
    SELECT string_agg(DISTINCT seat.seat_number, ', ' ORDER BY seat.seat_number)
    INTO v_conflict_seats
    FROM public.seats seat
    WHERE seat.id = ANY(p_seat_ids)
      AND (
          EXISTS (
              SELECT 1
              FROM public.booking_seats bs
              JOIN public.bookings b ON b.id = bs.booking_id
              WHERE bs.schedule_id = p_schedule_id
                AND bs.seat_id = seat.id
                AND (
                    b.status = 'paid'
                    OR (b.status = 'pending' AND b.expires_at > now())
                )
          )
          OR EXISTS (
              SELECT 1
              FROM public.tickets t
              WHERE t.schedule_id = p_schedule_id
                AND t.seat_id = seat.id
          )
      );

    IF v_conflict_seats IS NOT NULL THEN
        RAISE EXCEPTION 'ERR_SEAT_ALREADY_BOOKED: Kursi % baru saja dipesan oleh penumpang lain pada jadwal ini. Silakan pilih kursi lain.', v_conflict_seats;
    END IF;

    INSERT INTO public.bookings (
        booking_code, user_id, schedule_id, total_amount, ticket_fare_amount, status, expires_at
    ) VALUES (
        'RH-' || upper(substr(replace(gen_random_uuid()::TEXT, '-', ''), 1, 10)),
        v_user_id,
        p_schedule_id,
        v_price * v_count,
        v_price * v_count,
        'pending',
        now() + INTERVAL '15 minutes'
    ) RETURNING id INTO v_booking_id;

    FOR v_index IN 1..v_count LOOP
        BEGIN
            INSERT INTO public.passengers (booking_id, full_name, id_card_number, phone_number)
            VALUES (
                v_booking_id,
                trim(p_passenger_names[v_index]),
                trim(p_passenger_ids[v_index]),
                NULLIF(trim(p_passenger_phones[v_index]), '')
            ) RETURNING id INTO v_passenger_id;

            INSERT INTO public.booking_seats (booking_id, schedule_id, seat_id, passenger_id)
            VALUES (v_booking_id, p_schedule_id, p_seat_ids[v_index], v_passenger_id);
        EXCEPTION WHEN unique_violation THEN
            RAISE EXCEPTION 'ERR_SEAT_ALREADY_BOOKED: Salah satu kursi yang dipilih baru saja dipesan oleh penumpang lain pada jadwal ini. Silakan pilih kursi lain.';
        END;
    END LOOP;

    INSERT INTO public.payments (booking_id, amount, method, status)
    VALUES (v_booking_id, v_price * v_count, 'simulation', 'pending');

    RETURN v_booking_id;
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. HARDENED reschedule_own_paid_booking (Same deadlock-free locking + cleanup)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reschedule_own_paid_booking(
    p_booking_id UUID,
    p_schedule_id UUID,
    p_seat_ids UUID[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_old_schedule_id UUID;
    v_old_route_id UUID;
    v_old_departure TIMESTAMPTZ;
    v_old_total NUMERIC(12, 2);
    v_old_fare_total NUMERIC(12, 2);
    v_passenger_count INTEGER;
    v_class_count INTEGER;
    v_carriage_class TEXT;
    v_target_route_id UUID;
    v_target_train_id UUID;
    v_target_departure TIMESTAMPTZ;
    v_fare NUMERIC(12, 2);
    v_new_fare_total NUMERIC(12, 2);
    v_fare_difference NUMERIC(12, 2);
    v_reschedule_fee NUMERIC(12, 2);
    v_new_total NUMERIC(12, 2);
    v_locked_seats INTEGER;
    v_sorted_seat_id UUID;
    v_conflict_seats TEXT;
BEGIN
    IF auth.uid() IS NULL OR public.current_user_role() IS DISTINCT FROM 'passenger' THEN
        RAISE EXCEPTION 'Only authenticated passengers can reschedule tickets.';
    END IF;

    PERFORM 1
    FROM public.bookings booking
    WHERE booking.id = p_booking_id
      AND booking.user_id = auth.uid()
      AND booking.status = 'paid'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Paid booking not found.';
    END IF;

    SELECT booking.schedule_id, schedule.route_id, schedule.departure_time,
           booking.total_amount,
           COALESCE(NULLIF(booking.ticket_fare_amount, 0), booking.total_amount),
           count(booking_seat.passenger_id),
           count(DISTINCT carriage.carriage_class),
           min(carriage.carriage_class::TEXT)
    INTO v_old_schedule_id, v_old_route_id, v_old_departure, v_old_total, v_old_fare_total,
         v_passenger_count, v_class_count, v_carriage_class
    FROM public.bookings booking
    JOIN public.schedules schedule ON schedule.id = booking.schedule_id
    JOIN public.booking_seats booking_seat ON booking_seat.booking_id = booking.id
    JOIN public.seats seat ON seat.id = booking_seat.seat_id
    JOIN public.carriages carriage ON carriage.id = seat.carriage_id
    WHERE booking.id = p_booking_id
      AND booking.user_id = auth.uid()
      AND booking.status = 'paid'
    GROUP BY booking.schedule_id, schedule.route_id, schedule.departure_time,
             booking.total_amount, booking.ticket_fare_amount;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Paid booking not found.';
    END IF;

    PERFORM 1
    FROM public.payments payment
    WHERE payment.booking_id = p_booking_id
      AND payment.status = 'confirmed'
      AND payment.amount = v_old_total
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'The confirmed payment record is missing or inconsistent.';
    END IF;

    IF v_class_count <> 1 OR v_passenger_count < 1
       OR p_schedule_id IS NULL OR p_schedule_id = v_old_schedule_id
       OR cardinality(p_seat_ids) IS DISTINCT FROM v_passenger_count
       OR cardinality(p_seat_ids) <> (
           SELECT count(DISTINCT selected.selected_seat)
           FROM unnest(p_seat_ids) AS selected(selected_seat)
       ) THEN
        RAISE EXCEPTION 'Select a different schedule and one unique seat per passenger in the original class.';
    END IF;

    -- Cutoff: maksimal 2 jam sebelum keberangkatan
    IF v_old_departure <= now() + INTERVAL '2 hours' THEN
        RAISE EXCEPTION 'Tiket hanya dapat di-reschedule maksimal 2 jam sebelum keberangkatan kereta.';
    END IF;

    SELECT schedule.route_id, schedule.train_id, schedule.departure_time, fare.price
    INTO v_target_route_id, v_target_train_id, v_target_departure, v_fare
    FROM public.schedules schedule
    JOIN public.fares fare
      ON fare.schedule_id = schedule.id
     AND fare.carriage_class::TEXT = v_carriage_class
    WHERE schedule.id = p_schedule_id
      AND schedule.status IN ('scheduled', 'boarding', 'delayed')
      AND schedule.departure_time > now() + INTERVAL '2 hours'
    FOR SHARE OF schedule, fare;

    IF NOT FOUND OR v_target_route_id IS DISTINCT FROM v_old_route_id THEN
        RAISE EXCEPTION 'Pilih jadwal yang tersedia pada rute yang sama, minimal 2 jam sebelum keberangkatan.';
    END IF;

    -- Deterministic advisory locks on target schedule + seat_ids
    FOR v_sorted_seat_id IN
        SELECT DISTINCT s_id
        FROM unnest(p_seat_ids) AS t(s_id)
        ORDER BY s_id
    LOOP
        PERFORM pg_advisory_xact_lock(
            hashtext('railhub_seat:' || p_schedule_id::TEXT),
            hashtext(v_sorted_seat_id::TEXT)
        );
    END LOOP;

    PERFORM seat.id
    FROM public.seats seat
    JOIN public.carriages carriage ON carriage.id = seat.carriage_id
    WHERE carriage.train_id = v_target_train_id
      AND carriage.carriage_class::TEXT = v_carriage_class
      AND seat.id = ANY(p_seat_ids)
    ORDER BY seat.id
    FOR UPDATE OF seat;

    GET DIAGNOSTICS v_locked_seats = ROW_COUNT;
    IF v_locked_seats <> v_passenger_count THEN
        RAISE EXCEPTION 'Satu atau lebih kursi yang dipilih tidak tersedia pada jadwal dan kelas target.';
    END IF;

    -- Clean up expired/cancelled bookings on target schedule before checking conflicts
    UPDATE public.bookings
    SET status = 'expired', updated_at = now()
    WHERE schedule_id = p_schedule_id
      AND status = 'pending'
      AND expires_at <= now();

    UPDATE public.payments payment
    SET status = 'cancelled', updated_at = now()
    FROM public.bookings booking
    WHERE payment.booking_id = booking.id
      AND booking.schedule_id = p_schedule_id
      AND booking.status = 'expired'
      AND payment.status = 'pending';

    DELETE FROM public.booking_seats bs
    USING public.bookings b
    WHERE b.id = bs.booking_id
      AND bs.schedule_id = p_schedule_id
      AND b.status IN ('expired', 'cancelled');

    SELECT string_agg(DISTINCT seat.seat_number, ', ' ORDER BY seat.seat_number)
    INTO v_conflict_seats
    FROM public.seats seat
    WHERE seat.id = ANY(p_seat_ids)
      AND (
          EXISTS (
              SELECT 1
              FROM public.booking_seats booking_seat
              JOIN public.bookings booking ON booking.id = booking_seat.booking_id
              WHERE booking_seat.schedule_id = p_schedule_id
                AND booking_seat.seat_id = seat.id
                AND (
                    booking.status = 'paid'
                    OR (booking.status = 'pending' AND booking.expires_at > now())
                )
          )
          OR EXISTS (
              SELECT 1
              FROM public.tickets ticket
              WHERE ticket.schedule_id = p_schedule_id
                AND ticket.seat_id = seat.id
          )
      );

    IF v_conflict_seats IS NOT NULL THEN
        RAISE EXCEPTION 'ERR_SEAT_ALREADY_BOOKED: Kursi % baru saja dipesan oleh penumpang lain pada jadwal tujuan. Silakan pilih kursi lain.', v_conflict_seats;
    END IF;

    v_new_fare_total := v_fare * v_passenger_count;
    v_fare_difference := GREATEST(0, v_new_fare_total - v_old_fare_total);
    v_reschedule_fee := round(v_fare_difference * 0.20, 2);
    v_new_total := v_old_total + v_fare_difference + v_reschedule_fee;

    UPDATE public.bookings
    SET schedule_id = p_schedule_id,
        total_amount = v_new_total,
        ticket_fare_amount = v_new_fare_total,
        reschedule_fee = v_reschedule_fee,
        updated_at = now()
    WHERE id = p_booking_id;

    UPDATE public.payments
    SET amount = v_new_total,
        updated_at = now()
    WHERE booking_id = p_booking_id
      AND status = 'confirmed';

    DELETE FROM public.tickets
    WHERE booking_id = p_booking_id;

    BEGIN
        WITH indexed_passengers AS (
            SELECT passenger_id,
                   row_number() OVER (ORDER BY passenger_id) AS row_num
            FROM public.booking_seats
            WHERE booking_id = p_booking_id
        ),
        ordered_seats AS (
            SELECT selected_seat AS seat_id,
                   ordinality AS row_num
            FROM unnest(p_seat_ids) WITH ORDINALITY AS selected(selected_seat, ordinality)
        )
        UPDATE public.booking_seats bs
        SET schedule_id = p_schedule_id,
            seat_id = os.seat_id
        FROM indexed_passengers ip
        JOIN ordered_seats os ON os.row_num = ip.row_num
        WHERE bs.booking_id = p_booking_id
          AND bs.passenger_id = ip.passenger_id;

        INSERT INTO public.tickets (
            ticket_number,
            booking_id,
            passenger_id,
            schedule_id,
            seat_id,
            is_validated
        )
        SELECT 'TIX-' || upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 10)),
               bs.booking_id,
               bs.passenger_id,
               bs.schedule_id,
               bs.seat_id,
               false
        FROM public.booking_seats bs
        WHERE bs.booking_id = p_booking_id;
    EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'ERR_SEAT_ALREADY_BOOKED: Salah satu kursi yang dipilih baru saja dipesan oleh penumpang lain pada jadwal tujuan. Silakan pilih kursi lain.';
    END;

    UPDATE public.food_orders
    SET schedule_id = p_schedule_id,
        status = 'cancelled',
        updated_at = now()
    WHERE booking_id = p_booking_id
      AND status NOT IN ('completed', 'cancelled');

    RETURN jsonb_build_object(
        'booking_id', p_booking_id,
        'schedule_id', p_schedule_id,
        'fare_difference', v_fare_difference,
        'reschedule_fee', v_reschedule_fee,
        'additional_amount', v_fare_difference + v_reschedule_fee
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_schedule_booking_data(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_schedule_booking_data(UUID) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.create_booking_for_current_user(UUID, TEXT, UUID[], TEXT[], TEXT[], TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_booking_for_current_user(UUID, TEXT, UUID[], TEXT[], TEXT[], TEXT[]) TO authenticated;
REVOKE ALL ON FUNCTION public.reschedule_own_paid_booking(UUID, UUID, UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reschedule_own_paid_booking(UUID, UUID, UUID[]) TO authenticated;

COMMIT;
