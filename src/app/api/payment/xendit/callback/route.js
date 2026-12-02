/**
 * POST /api/payment/xendit/callback
 *
 * Xendit webhook callback — called when invoice status changes.
 * Verifies x-callback-token header, then confirms payment via Supabase RPC.
 *
 * Docs: https://developers.xendit.co/api-reference/#invoice-callback
 */

import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'

const SUPABASE_URL       = process.env.NEXT_PUBLIC_SUPABASE_URL
const SUPABASE_SERVICE   = process.env.SUPABASE_SERVICE_ROLE_KEY
const XENDIT_CALLBACK_TOKEN = process.env.XENDIT_CALLBACK_TOKEN

function getServiceClient() {
  return createClient(SUPABASE_URL, SUPABASE_SERVICE, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

export async function POST(request) {
  // 1. Verify callback token (skip if unset or explicitly "none" for sandbox/simulation)
  const callbackToken = request.headers.get('x-callback-token')
  if (XENDIT_CALLBACK_TOKEN && XENDIT_CALLBACK_TOKEN !== 'none' && callbackToken !== XENDIT_CALLBACK_TOKEN) {
    console.warn('[Xendit callback] Invalid callback token')
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  }

  let body
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const { external_id, status, id: xenditInvoiceId } = body

  // 2. Only process PAID or SETTLED status
  if (status !== 'PAID' && status !== 'SETTLED') {
    console.info(`[Xendit callback] Status "${status}" for ${external_id} — skipped`)
    return NextResponse.json({ received: true, action: 'skipped' })
  }

  // 3. Confirm via Supabase service_role RPC
  const supabase = getServiceClient()
  const { error } = await supabase.rpc('confirm_midtrans_booking_payment', {
    p_order_id:           external_id,
    p_transaction_id:     xenditInvoiceId,
    p_transaction_status: 'settlement',
  })

  if (error) {
    if (error.message?.includes('not in a payable state') || error.message?.includes('already')) {
      console.info('[Xendit callback] Already confirmed:', external_id)
      return NextResponse.json({ received: true, action: 'already_confirmed' })
    }
    console.error('[Xendit callback] confirm error:', error.message)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  // 4. Trigger staff sync (non-blocking)
  try {
    const { data: payment } = await supabase
      .from('payments')
      .select('bookings ( schedule_id )')
      .eq('gateway_order_id', external_id)
      .maybeSingle()

    const scheduleId = payment?.bookings?.schedule_id
    if (scheduleId) {
      const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
      await fetch(`${appUrl}/api/staff/sync-assignment`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ scheduleId }),
        signal:  AbortSignal.timeout(4000),
      }).catch(() => {})
    }
  } catch { /* non-fatal */ }

  console.info('[Xendit callback] Payment confirmed for:', external_id)
  return NextResponse.json({ received: true, action: 'confirmed' })
}
