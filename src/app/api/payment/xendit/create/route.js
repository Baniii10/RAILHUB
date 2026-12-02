/**
 * POST /api/payment/xendit/create
 *
 * Creates a Xendit Invoice for a pending booking.
 * Server Key never exposed to browser — runs fully server-side.
 *
 * Request body: { bookingId: string }
 * Response:     { invoiceUrl: string, invoiceId: string, externalId: string }
 */

import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'

const SUPABASE_URL     = process.env.NEXT_PUBLIC_SUPABASE_URL
const SUPABASE_ANON    = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const SUPABASE_SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY
const XENDIT_SECRET_KEY = process.env.XENDIT_SECRET_KEY
const APP_URL = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'

const XENDIT_INVOICE_URL = 'https://api.xendit.co/v2/invoices'

async function getUserClient() {
  const cookieStore = await cookies()
  return createServerClient(SUPABASE_URL, SUPABASE_ANON, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: () => {},
    },
  })
}

function getServiceClient() {
  return createClient(SUPABASE_URL, SUPABASE_SERVICE, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

export async function POST(request) {
  try {
    const { bookingId } = await request.json().catch(() => ({}))
    if (!bookingId) {
      return NextResponse.json({ error: 'bookingId wajib diisi' }, { status: 400 })
    }

    // 1. Verify caller owns the booking and it is pending
    const userClient = await getUserClient()
    const { data: { user } } = await userClient.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Silakan login terlebih dahulu' }, { status: 401 })
    }

    const { data: booking, error: bookingErr } = await userClient
      .from('bookings')
      .select(`
        id, booking_code, total_amount, status, expires_at,
        schedules (
          departure_time,
          routes ( name ),
          trains ( name, train_number )
        )
      `)
      .eq('id', bookingId)
      .eq('user_id', user.id)
      .single()

    if (bookingErr || !booking) {
      return NextResponse.json({ error: 'Booking tidak ditemukan' }, { status: 404 })
    }
    if (booking.status !== 'pending') {
      return NextResponse.json({ error: `Booking sudah berstatus "${booking.status}"` }, { status: 409 })
    }
    if (new Date(booking.expires_at) <= new Date()) {
      return NextResponse.json({ error: 'Waktu pembayaran telah habis. Buat booking baru.' }, { status: 410 })
    }

    // 1b. Reuse existing Xendit invoice if already created for this pending booking
    const serviceClient = getServiceClient()
    const { data: existingPayment } = await serviceClient
      .from('payments')
      .select('gateway_order_id, payment_url, status')
      .eq('booking_id', bookingId)
      .maybeSingle()

    if (existingPayment?.status === 'pending' && existingPayment?.gateway_order_id && existingPayment?.payment_url) {
      return NextResponse.json({
        invoiceUrl: existingPayment.payment_url,
        invoiceId:  null,
        externalId: existingPayment.gateway_order_id,
        reused:     true,
      })
    }

    // 2. Load passengers
    const { data: seats } = await userClient
      .from('booking_seats')
      .select('passengers ( full_name )')
      .eq('booking_id', bookingId)

    const passengerNames = (seats || [])
      .map((s, i) => s.passengers?.full_name || `Penumpang ${i + 1}`)

    const items = passengerNames.map((name, idx) => ({
      name: `Tiket Kereta - ${name}`,
      quantity: 1,
      price: Math.round(Number(booking.total_amount) / Math.max(passengerNames.length, 1)),
      category: 'Train Ticket',
    }))

    // Fix rounding on last item
    const itemSum = items.reduce((s, i) => s + i.price, 0)
    const diff = Math.round(Number(booking.total_amount)) - itemSum
    if (items.length > 0 && diff !== 0) items[items.length - 1].price += diff

    // 3. Build external ID
    const externalId = `RH-${booking.booking_code}-${Date.now()}`

    // 4. Check Xendit key configured
    if (!XENDIT_SECRET_KEY) {
      return NextResponse.json(
        { error: 'XENDIT_SECRET_KEY belum dikonfigurasi di environment variables.' },
        { status: 503 }
      )
    }

    // 5. Call Xendit Invoice API
    const basicAuth = Buffer.from(`${XENDIT_SECRET_KEY}:`).toString('base64')

    // Invoice expires at same time as booking (max 15 min)
    const expiryDate = new Date(booking.expires_at)

    const xenditPayload = {
      external_id:   externalId,
      amount:        Math.round(Number(booking.total_amount)),
      payer_email:   user.email,
      description:   `Tiket RAILHUB - ${booking.booking_code}`,
      items,
      success_redirect_url: `${APP_URL}/booking/payment/${bookingId}?status=success`,
      failure_redirect_url: `${APP_URL}/booking/payment/${bookingId}?status=failure`,
      invoice_duration: Math.max(
        60,
        Math.floor((expiryDate.getTime() - Date.now()) / 1000)
      ),
      currency: 'IDR',
      // Enable all common payment methods
      payment_methods: [
        'BCA', 'BNI', 'BRI', 'MANDIRI', 'PERMATA',
        'OVO', 'DANA', 'LINKAJA', 'SHOPEEPAY',
        'QRIS',
        'CREDIT_CARD',
        'ALFAMART', 'INDOMARET',
      ],
    }

    const xenditRes = await fetch(XENDIT_INVOICE_URL, {
      method: 'POST',
      headers: {
        'Content-Type':  'application/json',
        'Authorization': `Basic ${basicAuth}`,
      },
      body: JSON.stringify(xenditPayload),
    })

    if (!xenditRes.ok) {
      const errData = await xenditRes.json().catch(() => ({}))
      console.error('[Xendit] Invoice API error:', xenditRes.status, errData)
      return NextResponse.json(
        { error: `Xendit gagal membuat invoice (${xenditRes.status}): ${errData.message || errData.error_code || ''}` },
        { status: 502 }
      )
    }

    const invoice = await xenditRes.json()

    // 6. Persist gateway_order_id via service_role RPC
    const { error: rpcErr } = await serviceClient.rpc('set_booking_gateway_order_id', {
      p_booking_id:  bookingId,
      p_order_id:    externalId,
      p_payment_url: invoice.invoice_url ?? null,
    })
    if (rpcErr) {
      console.error('[Xendit] set_booking_gateway_order_id error:', rpcErr.message)
      return NextResponse.json(
        { error: 'Gagal menyimpan data invoice pembayaran. Silakan coba lagi.' },
        { status: 500 }
      )
    }

    return NextResponse.json({
      invoiceUrl: invoice.invoice_url,
      invoiceId:  invoice.id,
      externalId,
    })
  } catch (err) {
    console.error('[Xendit create] Unexpected error:', err)
    return NextResponse.json({ error: err.message || 'Terjadi kesalahan server' }, { status: 500 })
  }
}
