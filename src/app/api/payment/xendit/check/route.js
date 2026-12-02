/**
 * POST /api/payment/xendit/check
 *
 * Checks the Xendit invoice status for a booking and confirms payment
 * in the database if Xendit reports it as PAID.
 * Called manually by the user after returning from the Xendit payment page.
 *
 * Request body: { bookingId: string }
 * Response:     { paid: boolean, status: string }
 */

import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'

const SUPABASE_URL     = process.env.NEXT_PUBLIC_SUPABASE_URL
const SUPABASE_ANON    = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const SUPABASE_SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY
const XENDIT_SECRET_KEY = process.env.XENDIT_SECRET_KEY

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

    // 1. Verify caller owns the booking
    const userClient = await getUserClient()
    const { data: { user } } = await userClient.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // 2. Get the gateway_order_id (external_id) from payments table
    const serviceClient = getServiceClient()
    const { data: payment, error: paymentErr } = await serviceClient
      .from('payments')
      .select('gateway_order_id, status, bookings ( user_id, status )')
      .eq('booking_id', bookingId)
      .maybeSingle()

    if (paymentErr || !payment) {
      return NextResponse.json({ error: 'Data pembayaran tidak ditemukan' }, { status: 404 })
    }

    // Security: ensure caller owns this booking
    if (payment.bookings?.user_id !== user.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
    }

    // Already confirmed
    if (payment.status === 'confirmed' || payment.bookings?.status === 'paid') {
      return NextResponse.json({ paid: true, status: 'confirmed' })
    }

    const externalId = payment.gateway_order_id
    if (!externalId) {
      return NextResponse.json({ paid: false, status: 'no_invoice' })
    }

    if (!XENDIT_SECRET_KEY) {
      return NextResponse.json(
        { error: 'XENDIT_SECRET_KEY belum dikonfigurasi di environment variables.' },
        { status: 503 }
      )
    }

    // 3. Query Xendit Invoice API by external_id
    const basicAuth = Buffer.from(`${XENDIT_SECRET_KEY}:`).toString('base64')
    const xenditRes = await fetch(
      `https://api.xendit.co/v2/invoices?external_id=${encodeURIComponent(externalId)}`,
      {
        method: 'GET',
        headers: { 'Authorization': `Basic ${basicAuth}` },
      }
    )

    if (!xenditRes.ok) {
      const errData = await xenditRes.json().catch(() => ({}))
      console.error('[Xendit check] API error:', xenditRes.status, errData)
      return NextResponse.json({ paid: false, status: 'xendit_error', error: errData.message }, { status: 502 })
    }

    const invoices = await xenditRes.json()
    // Xendit returns an array; find matching invoice
    const invoice = Array.isArray(invoices)
      ? invoices.find(inv => inv.external_id === externalId)
      : (invoices.external_id === externalId ? invoices : null)

    if (!invoice) {
      return NextResponse.json({ paid: false, status: 'invoice_not_found' })
    }

    const xenditStatus = invoice.status // PENDING | PAID | SETTLED | EXPIRED

    if (xenditStatus !== 'PAID' && xenditStatus !== 'SETTLED') {
      return NextResponse.json({ paid: false, status: xenditStatus })
    }

    // 4. Invoice is PAID — confirm in database
    const { error: confirmErr } = await serviceClient.rpc('confirm_midtrans_booking_payment', {
      p_order_id:           externalId,
      p_transaction_id:     invoice.id,
      p_transaction_status: 'settlement',
    })

    if (confirmErr) {
      // If already confirmed, treat as success
      if (confirmErr.message?.includes('not in a payable state') || confirmErr.message?.includes('already')) {
        return NextResponse.json({ paid: true, status: 'already_confirmed' })
      }
      console.error('[Xendit check] confirm error:', confirmErr.message)
      return NextResponse.json({ paid: false, status: 'confirm_error', error: confirmErr.message }, { status: 500 })
    }

    return NextResponse.json({ paid: true, status: 'confirmed' })
  } catch (err) {
    console.error('[Xendit check] Unexpected error:', err)
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}
