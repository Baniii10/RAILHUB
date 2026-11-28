import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { getBundledStaffByEmail, getBundledStaffForTrain } from '@/lib/data/staffAccounts'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://youqixjjsdhgmkzdjjck.supabase.co'
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'sb_publishable_SuiQ5-bcUKMUiqQWZpBT-Q_iYYLydQD'

const LEGACY_ALIASES_BY_NUM = {
  '02': ['petugas.argobromo@railhub.id'],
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

async function ensureAssignment(adminClient, adminId, staffId, scheduleId) {
  if (!staffId || !scheduleId) return false
  const { error: rpcErr } = await adminClient.rpc('admin_assign_staff', {
    p_staff_id: staffId,
    p_schedule_id: scheduleId,
  })
  if (!rpcErr) return true

  // Fallback for schedules already departed / in-progress where admin_assign_staff checks departure_time > now()
  if (adminId) {
    const { error: upsertErr } = await adminClient
      .from('staff_assignments')
      .upsert(
        { staff_id: staffId, schedule_id: scheduleId, assigned_by: adminId },
        { onConflict: 'staff_id,schedule_id', ignoreDuplicates: true }
      )
    if (!upsertErr) return true
  }
  return false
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

    // Mode A: Sync assigned conductor(s) for a specific schedule (triggered on new food order / report)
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
              const ok = await ensureAssignment(adminClient, adminId, stf.id, scheduleId)
              if (ok) syncedCount++
            }
          }
        }
      }
    }

    // Mode B: Sync schedules with active orders/reports + upcoming schedules for a conductor
    if (staffId && staffEmail) {
      const bundled = getBundledStaffByEmail(staffEmail)
      if (bundled?.staffType === 'conductor' && bundled.trainName) {
        const trainNeedle = bundled.trainName.toLowerCase()

        const [orderSchedsRes, upcomingSchedsRes] = await Promise.all([
          adminClient
            .from('food_orders')
            .select('schedule_id, schedules(id, trains(name))')
            .order('created_at', { ascending: false })
            .limit(100),
          adminClient
            .from('schedules')
            .select('id, trains(name)')
            .gte('departure_time', new Date(Date.now() - 6 * 3600 * 1000).toISOString())
            .lte('departure_time', new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString())
            .limit(200),
        ])

        const targetScheduleIds = new Set()
        for (const row of orderSchedsRes.data || []) {
          const name = row.schedules?.trains?.name?.toLowerCase() || ''
          if (row.schedule_id && name.includes(trainNeedle)) {
            targetScheduleIds.add(row.schedule_id)
          }
        }
        for (const sch of upcomingSchedsRes.data || []) {
          const name = sch.trains?.name?.toLowerCase() || ''
          if (sch.id && name.includes(trainNeedle)) {
            targetScheduleIds.add(sch.id)
          }
        }

        for (const sId of targetScheduleIds) {
          const ok = await ensureAssignment(adminClient, adminId, staffId, sId)
          if (ok) syncedCount++
        }
      }
    }

    return NextResponse.json({ success: true, syncedCount })
  } catch (err) {
    console.error('[Sync Staff Assignment Error]:', err)
    return NextResponse.json({ error: err?.message || 'Gagal menyinkronkan penugasan petugas.' }, { status: 500 })
  }
}
