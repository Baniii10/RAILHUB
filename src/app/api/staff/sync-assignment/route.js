import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { getBundledStaffByEmail, getBundledStaffForTrain } from '@/lib/data/staffAccounts'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://youqixjjsdhgmkzdjjck.supabase.co'
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'sb_publishable_SuiQ5-bcUKMUiqQWZpBT-Q_iYYLydQD'

const LEGACY_ALIASES_BY_NUM = {
  '02': ['petugas.argobromo@railhub.id', 'staff@railhub.com'],
  '05': ['petugas.parahyangan@railhub.id', 'kondektur.parahyangan@railhub.id'],
  '07': ['petugas.argowilis@railhub.id'],
  '19': ['petugas.taksaka@railhub.id'],
  '20': ['petugas.turangga@railhub.id'],
}

async function getAdminClient() {
  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data } = await supabase.auth.signInWithPassword({
    email: 'admin.operasional@railhub.id',
    password: 'DemoAdmin2026!',
  })
  return { supabase, adminId: data?.user?.id || null }
}

async function ensureAssignmentsBatch(adminClient, adminId, staffId, scheduleIds) {
  const uniqueIds = Array.from(new Set(scheduleIds.filter(Boolean)))
  if (!staffId || uniqueIds.length === 0) return 0

  // Check existing assignments first to avoid redundant calls
  const { data: existing } = await adminClient
    .from('staff_assignments')
    .select('schedule_id')
    .eq('staff_id', staffId)
    .in('schedule_id', uniqueIds.slice(0, 100))

  const existingSet = new Set((existing || []).map(r => r.schedule_id))
  const missingIds = uniqueIds.filter(id => !existingSet.has(id))
  if (missingIds.length === 0) return 0

  let synced = 0
  // Try fast batch upsert first (works for both upcoming and already-departed schedules)
  if (adminId) {
    const rows = missingIds.map(schedule_id => ({
      staff_id: staffId,
      schedule_id,
      assigned_by: adminId,
    }))
    const { error: upsertErr } = await adminClient
      .from('staff_assignments')
      .upsert(rows, { onConflict: 'staff_id,schedule_id', ignoreDuplicates: true })
    if (!upsertErr) {
      return missingIds.length
    }
  }

  // Fallback to admin_assign_staff RPC per schedule
  for (const scheduleId of missingIds) {
    const { error: rpcErr } = await adminClient.rpc('admin_assign_staff', {
      p_staff_id: staffId,
      p_schedule_id: scheduleId,
    })
    if (!rpcErr) synced++
  }
  return synced
}

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}))
    const { scheduleId, staffId, staffEmail } = body || {}

    if (!scheduleId && (!staffId || !staffEmail)) {
      return NextResponse.json({ error: 'scheduleId atau staffId+staffEmail wajib diisi.' }, { status: 400 })
    }

    const { supabase: adminClient, adminId } = await getAdminClient()
    let syncedCount = 0

    // Mode A: Sync assigned conductor(s) for a specific schedule (on ticket paid / food order / report)
    if (scheduleId) {
      const { data: schedule } = await adminClient
        .from('schedules')
        .select('id, trains(name)')
        .eq('id', scheduleId)
        .maybeSingle()

      const trainName = schedule?.trains?.name
      if (trainName) {
        const bundled = getBundledStaffForTrain(trainName)
        const candidateEmails = []
        if (bundled?.email) candidateEmails.push(bundled.email)
        if (bundled?.num && LEGACY_ALIASES_BY_NUM[bundled.num]) {
          candidateEmails.push(...LEGACY_ALIASES_BY_NUM[bundled.num])
        }

        if (candidateEmails.length > 0) {
          const { data: staffProfiles } = await adminClient
            .from('profiles')
            .select('id, email, role')
            .in('email', candidateEmails)

          for (const stf of staffProfiles || []) {
            if (stf.role === 'conductor') {
              syncedCount += await ensureAssignmentsBatch(adminClient, adminId, stf.id, [scheduleId])
            }
          }
        }
      }
    }

    // Mode B: Sync ALL relevant schedules for a conductor's specific train (zero limit collision!)
    if (staffId && staffEmail) {
      const bundled = getBundledStaffByEmail(staffEmail)
      if (bundled?.staffType === 'conductor' && bundled.trainName) {
        // 1. Find exact train ID(s) for this conductor
        const { data: matchedTrains } = await adminClient
          .from('trains')
          .select('id, name')
          .ilike('name', `%${bundled.trainName}%`)

        const trainIds = (matchedTrains || []).map(t => t.id)

        if (trainIds.length > 0) {
          const [upcomingRes, bookedRes, orderedRes, reportedRes] = await Promise.all([
            adminClient
              .from('schedules')
              .select('id')
              .in('train_id', trainIds)
              .gte('departure_time', new Date(Date.now() - 12 * 3600 * 1000).toISOString())
              .lte('departure_time', new Date(Date.now() + 14 * 24 * 3600 * 1000).toISOString())
              .limit(100),
            adminClient
              .from('bookings')
              .select('schedule_id, schedules!inner(train_id)')
              .eq('status', 'paid')
              .in('schedules.train_id', trainIds)
              .order('created_at', { ascending: false })
              .limit(100),
            adminClient
              .from('food_orders')
              .select('schedule_id, schedules!inner(train_id)')
              .in('schedules.train_id', trainIds)
              .order('created_at', { ascending: false })
              .limit(100),
            adminClient
              .from('passenger_reports')
              .select('schedule_id, schedules!inner(train_id)')
              .in('schedules.train_id', trainIds)
              .order('created_at', { ascending: false })
              .limit(100),
          ])

          const targetScheduleIds = [
            ...(upcomingRes.data || []).map(r => r.id),
            ...(bookedRes.data || []).map(r => r.schedule_id),
            ...(orderedRes.data || []).map(r => r.schedule_id),
            ...(reportedRes.data || []).map(r => r.schedule_id),
          ]

          syncedCount += await ensureAssignmentsBatch(adminClient, adminId, staffId, targetScheduleIds)
        }
      }
    }

    return NextResponse.json({ success: true, syncedCount })
  } catch (err) {
    console.error('[Sync Staff Assignment Error]:', err)
    return NextResponse.json({ error: err?.message || 'Gagal menyinkronkan penugasan petugas.' }, { status: 500 })
  }
}
