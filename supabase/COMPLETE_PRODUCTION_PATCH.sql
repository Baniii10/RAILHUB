-- ============================================================================
-- RAILHUB COMPLETE PRODUCTION PATCH (SUPABASE DATABASE)
-- Jalankan skrip ini langsung di Supabase SQL Editor (Dashboard -> SQL Editor)
-- atau via Supabase CLI (npx supabase db push).
-- Script ini bersifat IDEMPOTENT (aman dijalankan berulang kali).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. EXTEND BOOKINGS & PAYMENTS COLUMNS (Untuk Reschedule & Pembatalan Tiket)
-- ----------------------------------------------------------------------------
ALTER TABLE public.bookings
    ADD COLUMN IF NOT EXISTS reschedule_fee NUMERIC(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS cancellation_fee NUMERIC(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS ticket_fare_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;

UPDATE public.bookings
SET ticket_fare_amount = total_amount
WHERE ticket_fare_amount = 0 AND total_amount > 0;

ALTER TABLE public.payments
    ADD COLUMN IF NOT EXISTS refunded_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;

-- ----------------------------------------------------------------------------
-- 2. EXTEND PROFILES FOR STATION & GATE STAFF
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS staff_type TEXT,
    ADD COLUMN IF NOT EXISTS station_id UUID REFERENCES public.stations(id) ON DELETE SET NULL;

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_staff_type_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_staff_type_check
    CHECK (staff_type IS NULL OR staff_type IN ('gate', 'conductor'));

CREATE INDEX IF NOT EXISTS idx_profiles_station_id ON public.profiles(station_id);

-- ----------------------------------------------------------------------------
-- 3. PERMISSIONS / GRANTS (Mencegah Error 42501 'permission denied')
-- ----------------------------------------------------------------------------
GRANT SELECT ON public.staff_assignments TO anon;
GRANT SELECT ON public.staff_assignments TO authenticated;
GRANT SELECT ON public.stations TO anon, authenticated;
GRANT SELECT ON public.routes TO anon, authenticated;
GRANT SELECT ON public.trains TO anon, authenticated;
GRANT SELECT ON public.schedules TO anon, authenticated;
GRANT SELECT ON public.carriages TO anon, authenticated;
GRANT SELECT ON public.seats TO anon, authenticated;
GRANT SELECT ON public.fares TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3B. SEAT COLLISION PREVENTION: UNIQUE CONSTRAINTS + ATOMIC LOCKING RPCs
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

CREATE UNIQUE INDEX IF NOT EXISTS uq_booking_seats_schedule_seat
    ON public.booking_seats (schedule_id, seat_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_tickets_schedule_seat
    ON public.tickets (schedule_id, seat_id);

CREATE INDEX IF NOT EXISTS idx_booking_seats_schedule_booking
    ON public.booking_seats (schedule_id, booking_id);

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

REVOKE ALL ON FUNCTION public.get_schedule_booking_data(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_schedule_booking_data(UUID) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.create_booking_for_current_user(UUID, TEXT, UUID[], TEXT[], TEXT[], TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_booking_for_current_user(UUID, TEXT, UUID[], TEXT[], TEXT[], TEXT[]) TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. FUNCTION: reschedule_own_paid_booking (Cutoff 2 Jam Sebelum Berangkat)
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

-- ----------------------------------------------------------------------------
-- 5. FUNCTION: cancel_own_paid_booking (Cutoff 2 Jam Sebelum Berangkat)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cancel_own_paid_booking(p_booking_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_total NUMERIC(12, 2);
    v_departure TIMESTAMPTZ;
    v_cancellation_fee NUMERIC(12, 2);
    v_refund NUMERIC(12, 2);
BEGIN
    IF auth.uid() IS NULL OR public.current_user_role() IS DISTINCT FROM 'passenger' THEN
        RAISE EXCEPTION 'Only authenticated passengers can cancel paid bookings.';
    END IF;

    SELECT booking.total_amount, schedule.departure_time
    INTO v_total, v_departure
    FROM public.bookings booking
    JOIN public.schedules schedule ON schedule.id = booking.schedule_id
    WHERE booking.id = p_booking_id
      AND booking.user_id = auth.uid()
      AND booking.status = 'paid'
    FOR UPDATE OF booking;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Paid booking not found.';
    END IF;

    PERFORM 1
    FROM public.payments payment
    WHERE payment.booking_id = p_booking_id
      AND payment.status = 'confirmed'
      AND payment.amount = v_total
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'The confirmed payment record is missing or inconsistent.';
    END IF;

    -- Cutoff: maksimal 2 jam sebelum keberangkatan
    IF v_departure <= now() + INTERVAL '2 hours' THEN
        RAISE EXCEPTION 'Tiket hanya dapat dibatalkan maksimal 2 jam sebelum keberangkatan kereta.';
    END IF;

    v_cancellation_fee := round(v_total * 0.20, 2);
    v_refund := v_total - v_cancellation_fee;

    UPDATE public.bookings
    SET status = 'cancelled',
        cancellation_fee = v_cancellation_fee,
        updated_at = now()
    WHERE id = p_booking_id;

    UPDATE public.payments
    SET status = 'refunded',
        refunded_amount = v_refund,
        updated_at = now()
    WHERE booking_id = p_booking_id
      AND status = 'confirmed';

    UPDATE public.food_orders
    SET status = 'cancelled', updated_at = now()
    WHERE booking_id = p_booking_id
      AND status NOT IN ('completed', 'cancelled');

    DELETE FROM public.tickets WHERE booking_id = p_booking_id;
    DELETE FROM public.booking_seats WHERE booking_id = p_booking_id;

    RETURN jsonb_build_object(
        'cancellation_fee', v_cancellation_fee,
        'refund_amount', v_refund
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. FUNCTION: admin_set_staff_role
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_set_staff_role(
  p_user_id UUID,
  p_staff_type TEXT,
  p_station_id UUID DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only administrators can manage staff roles.';
  END IF;
  IF p_staff_type NOT IN ('gate', 'conductor') THEN
    RAISE EXCEPTION 'Invalid staff role.';
  END IF;
  IF p_staff_type = 'gate' AND p_station_id IS NULL THEN
    RAISE EXCEPTION 'Gate staff must be assigned to a station.';
  END IF;

  UPDATE public.profiles
  SET role = 'conductor',
      staff_type = p_staff_type,
      station_id = CASE WHEN p_staff_type = 'gate' THEN p_station_id ELSE NULL END
  WHERE id = p_user_id;

  IF NOT FOUND THEN RAISE EXCEPTION 'Staff member not found.'; END IF;
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. FUNCTION PERMISSION GRANTS
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.reschedule_own_paid_booking(UUID, UUID, UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reschedule_own_paid_booking(UUID, UUID, UUID[]) TO authenticated;

REVOKE ALL ON FUNCTION public.cancel_own_paid_booking(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_own_paid_booking(UUID) TO authenticated;

GRANT EXECUTE ON FUNCTION public.admin_set_staff_role(UUID, TEXT, UUID) TO authenticated;

-- ----------------------------------------------------------------------------
-- 8. FUNCTION: reset_all_bookings (Opsional: Bersihkan Seluruh Tiket)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reset_all_bookings()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    DELETE FROM public.tickets;
    DELETE FROM public.booking_seats;
    DELETE FROM public.food_orders;
    DELETE FROM public.payments;
    DELETE FROM public.bookings;
END;
$$;

GRANT EXECUTE ON FUNCTION public.reset_all_bookings() TO authenticated, anon;

-- ----------------------------------------------------------------------------
-- 9. AUTO-BUNDLE STAFF TO ALL SCHEDULES BY TRAIN (j01 - j20)
-- ----------------------------------------------------------------------------
GRANT INSERT, UPDATE, DELETE ON public.staff_assignments TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_auto_bundle_all_staff_assignments()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_admin_id UUID;
    v_inserted INT := 0;
BEGIN
    SELECT id INTO v_admin_id FROM public.profiles WHERE role = 'admin' LIMIT 1;
    IF v_admin_id IS NULL THEN
        SELECT id INTO v_admin_id FROM auth.users LIMIT 1;
    END IF;

    -- Assign j01-j20 to all schedules according to train name ordering
    WITH inserted_rows AS (
        INSERT INTO public.staff_assignments (staff_id, schedule_id, assigned_by)
        SELECT 
            p.id AS staff_id,
            s.id AS schedule_id,
            v_admin_id AS assigned_by
        FROM public.schedules s
        JOIN public.trains t ON s.train_id = t.id
        CROSS JOIN LATERAL (
            SELECT p.id 
            FROM public.profiles p
            WHERE (
                (t.name ILIKE '%Airlangga%' AND p.email = 'j01@gmail.com') OR
                (t.name ILIKE '%Bromo%' AND p.email = 'j02@gmail.com') OR
                (t.name ILIKE '%Dwipangga%' AND p.email = 'j03@gmail.com') OR
                (t.name ILIKE '%Lawu%' AND p.email = 'j04@gmail.com') OR
                (t.name ILIKE '%Parahyangan%' AND p.email = 'j05@gmail.com') OR
                (t.name ILIKE '%Semeru%' AND p.email = 'j06@gmail.com') OR
                (t.name ILIKE '%Wilis%' AND p.email = 'j07@gmail.com') OR
                (t.name ILIKE '%Bima%' AND p.email = 'j08@gmail.com') OR
                (t.name ILIKE '%Gaya Baru%' AND p.email = 'j09@gmail.com') OR
                (t.name ILIKE '%Jayabaya%' AND p.email = 'j10@gmail.com') OR
                (t.name ILIKE '%Jayakarta%' AND p.email = 'j11@gmail.com') OR
                (t.name ILIKE '%Kertajaya%' AND p.email = 'j12@gmail.com') OR
                (t.name ILIKE '%Lodaya%' AND p.email = 'j13@gmail.com') OR
                (t.name ILIKE '%Malabar%' AND p.email = 'j14@gmail.com') OR
                (t.name ILIKE '%Mutiara%' AND p.email = 'j15@gmail.com') OR
                (t.name ILIKE '%Pasundan%' AND p.email = 'j16@gmail.com') OR
                (t.name ILIKE '%Sancaka%' AND p.email = 'j17@gmail.com') OR
                (t.name ILIKE '%Sembrani%' AND p.email = 'j18@gmail.com') OR
                (t.name ILIKE '%Taksaka%' AND p.email = 'j19@gmail.com') OR
                (t.name ILIKE '%Turangga%' AND p.email = 'j20@gmail.com')
            )
            LIMIT 1
        ) p
        ON CONFLICT (staff_id, schedule_id) DO NOTHING
        RETURNING 1
    )
    SELECT count(*) INTO v_inserted FROM inserted_rows;

    RETURN jsonb_build_object(
        'success', true,
        'inserted_assignments', v_inserted,
        'message', 'Berhasil memaketkan jadwal kereta dengan petugas kondektur operasional.'
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_auto_bundle_all_staff_assignments() TO authenticated, anon;

-- Jalankan langsung saat patch dieksekusi
SELECT public.admin_auto_bundle_all_staff_assignments();

COMMIT;

