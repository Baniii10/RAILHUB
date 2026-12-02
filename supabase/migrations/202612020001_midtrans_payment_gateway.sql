-- ============================================================
-- Migration: Midtrans Payment Gateway Integration
-- Adds gateway columns back to payments table and re-creates
-- the confirm_midtrans_booking_payment RPC callable only by
-- the service_role (server-side webhook handler).
-- ============================================================
BEGIN;

-- 1. Restore gateway columns on payments
ALTER TABLE public.payments
    ADD COLUMN IF NOT EXISTS gateway_order_id    TEXT UNIQUE,
    ADD COLUMN IF NOT EXISTS gateway_transaction_id   TEXT,
    ADD COLUMN IF NOT EXISTS gateway_transaction_status TEXT,
    ADD COLUMN IF NOT EXISTS payment_url         TEXT;

-- 2. Grant service_role write access it needs for webhook confirmation
GRANT SELECT, UPDATE ON public.payments  TO service_role;
GRANT SELECT, UPDATE ON public.bookings  TO service_role;
GRANT SELECT           ON public.booking_seats TO service_role;
GRANT INSERT           ON public.tickets TO service_role;

-- 3. confirm_midtrans_booking_payment
--    Called ONLY by the Next.js webhook route using the service_role key.
--    Verifies the Midtrans status, then marks payment + booking paid and
--    issues one ticket per booking_seat row (idempotent on double-call).
CREATE OR REPLACE FUNCTION public.confirm_midtrans_booking_payment(
    p_order_id           TEXT,
    p_transaction_id     TEXT,
    p_transaction_status TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_booking_id UUID;
    v_booking    public.bookings%ROWTYPE;
    v_payment    public.payments%ROWTYPE;
    v_seat       RECORD;
BEGIN
    -- Only callable from server-side (service_role)
    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'Only the payment service can confirm Midtrans payments.';
    END IF;

    -- Accept settlement (bank/VA) or capture (card/e-wallet)
    IF p_transaction_status NOT IN ('settlement', 'capture') THEN
        RAISE EXCEPTION 'Midtrans transaction is not in a paid state: %', p_transaction_status;
    END IF;

    -- Resolve booking from order id
    SELECT payment.booking_id INTO v_booking_id
    FROM   public.payments payment
    WHERE  payment.gateway_order_id = p_order_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Midtrans order not found: %', p_order_id;
    END IF;

    -- Lock rows
    SELECT * INTO v_booking FROM public.bookings WHERE id = v_booking_id FOR UPDATE;
    SELECT * INTO v_payment  FROM public.payments WHERE booking_id = v_booking_id FOR UPDATE;

    -- Idempotency: already processed
    IF v_booking.status = 'paid' AND v_payment.status = 'confirmed' THEN
        RETURN;
    END IF;

    -- Validate state
    IF v_booking.status <> 'pending'
       OR v_payment.status <> 'pending'
       OR v_payment.amount <> v_booking.total_amount THEN
        RAISE EXCEPTION 'Booking or payment is not in a payable state.';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.booking_seats WHERE booking_id = v_booking_id) THEN
        RAISE EXCEPTION 'Booking has no allocated seats.';
    END IF;

    -- Confirm payment
    UPDATE public.payments
    SET status                   = 'confirmed',
        gateway_transaction_id   = p_transaction_id,
        gateway_transaction_status = p_transaction_status,
        confirmed_at             = now(),
        updated_at               = now()
    WHERE id = v_payment.id;

    -- Mark booking paid
    UPDATE public.bookings
    SET status     = 'paid',
        updated_at = now()
    WHERE id = v_booking_id;

    -- Issue one ticket per passenger / seat
    FOR v_seat IN
        SELECT passenger_id, schedule_id, seat_id
        FROM   public.booking_seats
        WHERE  booking_id = v_booking_id
    LOOP
        INSERT INTO public.tickets (
            ticket_number, booking_id, passenger_id, schedule_id, seat_id
        ) VALUES (
            'TKT-' || upper(replace(gen_random_uuid()::TEXT, '-', '')),
            v_booking_id,
            v_seat.passenger_id,
            v_seat.schedule_id,
            v_seat.seat_id
        )
        ON CONFLICT DO NOTHING;   -- idempotent: skip if ticket already exists
    END LOOP;
END;
$$;

-- Restrict: public and authenticated cannot call this directly
REVOKE ALL ON FUNCTION public.confirm_midtrans_booking_payment(TEXT, TEXT, TEXT)
    FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.confirm_midtrans_booking_payment(TEXT, TEXT, TEXT)
    TO service_role;

-- 4. Store the gateway_order_id when a Snap token is created.
--    Called by the Next.js /api/payment/midtrans/create route with the
--    service_role key after successfully obtaining a token from Midtrans.
CREATE OR REPLACE FUNCTION public.set_booking_gateway_order_id(
    p_booking_id   UUID,
    p_order_id     TEXT,
    p_payment_url  TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'Only the payment service can set the gateway order id.';
    END IF;

    UPDATE public.payments
    SET gateway_order_id = p_order_id,
        payment_url      = p_payment_url,
        updated_at       = now()
    WHERE booking_id = p_booking_id
      AND status     = 'pending';

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Pending payment not found for booking %.', p_booking_id;
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.set_booking_gateway_order_id(UUID, TEXT, TEXT)
    FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.set_booking_gateway_order_id(UUID, TEXT, TEXT)
    TO service_role;

COMMIT;
