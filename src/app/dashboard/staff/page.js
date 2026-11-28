'use client'

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import {
  AlertCircle,
  Bell,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Coffee,
  Filter,
  HelpingHand,
  Info,
  LayoutDashboard,
  MapPin,
  PackageSearch,
  RefreshCw,
  Search,
  ShieldCheck,
  TicketCheck,
  Train,
  UserCheck,
  Users,
  Utensils,
  XCircle,
  Trash2,
  Download,
  Printer,
  FileText,
  Check,
  Copy,
} from 'lucide-react'
import toast from 'react-hot-toast'
import OperationalDashboardShell from '@/components/layout/OperationalDashboardShell'
import LiveRoleClock from '@/components/ui/LiveRoleClock'
import TicketScanner from '@/components/staff/TicketScanner'
import { DonutProgress, HorizontalBarChart, SegmentedStatusBar } from '@/components/ui/OperationalCharts'
import { useAuth } from '@/contexts/AuthContext'
import { createClient } from '@/lib/supabase/client'
import { getJourneyStatusLabel, getNextJourneyStatuses, JOURNEY_STATUSES } from '@/lib/operations/journey-status'
import { formatDate, formatIDR, formatTime } from '@/lib/utils/formatters'
import { exportStyledExcel } from '@/lib/utils/exportReport'
import { getBundledStaffByEmail } from '@/lib/data/staffAccounts'

const STATUS_COLORS = {
  scheduled: ['var(--rh-info-light)', 'var(--rh-info)'],
  boarding: ['var(--rh-warning-light)', 'var(--rh-warning)'],
  departed: ['var(--rh-primary-light)', 'var(--rh-primary)'],
  arrived: ['var(--rh-success-light)', 'var(--rh-success)'],
  delayed: ['var(--rh-warning-light)', 'var(--rh-warning)'],
  cancelled: ['var(--rh-danger-light)', 'var(--rh-danger)'],
}

function JourneyStatus({ status }) {
  const [background, color] = STATUS_COLORS[status] || ['var(--rh-surface-2)', 'var(--rh-text-2)']
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', borderRadius: 999, padding: '0.25rem 0.65rem', background, color, fontSize: '0.78rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
      {getJourneyStatusLabel(status)}
    </span>
  )
}

const TABS = [
  { id: 'overview', label: 'Ringkasan', icon: LayoutDashboard },
  { id: 'validation', label: 'Scan Tiket', icon: TicketCheck },
  { id: 'passengers', label: 'Daftar Penumpang', icon: Users },
  { id: 'journey', label: 'Status Kereta', icon: Train },
  { id: 'services', label: 'Layanan Kereta', icon: HelpingHand },
]
const GATE_TABS = TABS.filter(tab => ['overview', 'validation'].includes(tab.id))

function getWibDateKey(value) {
  if (!value) return ''
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

// Staff Top Navigation Groups
const getStaffMenuGroups = ({ isGate, ticketTotal, pendingServices }) => {
  if (isGate) {
    return [
      {
        items: [
          { id: 'overview', label: 'Ringkasan Gate', icon: LayoutDashboard },
          { id: 'validation', label: 'Scan Tiket', icon: TicketCheck },
        ],
      },
    ]
  }

  return [
    {
      items: [
        { id: 'overview', label: 'Ringkasan', icon: LayoutDashboard },
        { id: 'validation', label: 'Scan Tiket', icon: TicketCheck },
        { id: 'passengers', label: 'Daftar Penumpang', icon: Users },
        { id: 'journey', label: 'Status Kereta', icon: Train },
        { id: 'services', label: 'Layanan Kereta', icon: Utensils, badge: pendingServices || 0, badgeColor: '#dc2626' },
      ],
    },
  ]
}

function StaffDashboardContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { user, profile, loading: authLoading } = useAuth()
  const isGate = profile?.staff_type === 'gate'
  const availableTabs = TABS
  const requestedTab = searchParams.get('tab')
  const activeTab = availableTabs.some(tab => tab.id === requestedTab) ? requestedTab : 'overview'
  const [stationName, setStationName] = useState('')
  const [journeys, setJourneys] = useState([])
  const [tickets, setTickets] = useState([])
  const [foodOrders, setFoodOrders] = useState([])
  const [reports, setReports] = useState([])
  const [loading, setLoading] = useState(true)
  const hasLoadedRef = useRef(false)
  const [error, setError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)

  // Validation form state
  const [ticketNumber, setTicketNumber] = useState('')
  const [validation, setValidation] = useState(null)
  const [validating, setValidating] = useState(false)
  const validatingRef = useRef(false)
  const syncPromiseRef = useRef({ userId: null, promise: null })
  const [recentValidations, setRecentValidations] = useState([])

  // Journey status update state
  const [updating, setUpdating] = useState('')
  const [statusDrafts, setStatusDrafts] = useState({})
  const [statusNotes, setStatusNotes] = useState({})

  // Passenger list filters & schedule range
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [scheduleRange, setScheduleRange] = useState('active')
  const [passengerSearch, setPassengerSearch] = useState('')
  const [passengerScheduleFilter, setPassengerScheduleFilter] = useState('all')
  const [passengerValidatedFilter, setPassengerValidatedFilter] = useState('all')

  // Service Desk state
  const [orderFilter, setOrderFilter] = useState('all')
  const [reportFilter, setReportFilter] = useState('all')
  const [reportNoteInputs, setReportNoteInputs] = useState({})

  // Staff notifications
  const [staffNotifs, setStaffNotifs] = useState(() => [
    {
      id: 'sn-1',
      title: 'Briefing Operasional Keselamatan Perjalanan KA',
      desc: 'Pastikan seluruh pintu bordes gerbong terkunci sempurna sebelum kereta bergerak. Periksa alat pemadam api ringan (APAR) dan kotak P3K di kereta restorasi.',
      time: 'Hari Ini · 06.00 WIB',
      level: 'Penting',
    },
    {
      id: 'sn-2',
      title: 'Protokol Validasi Tiket Digital QR Code',
      desc: 'Setiap penumpang wajib menunjukkan e-boarding pass asli dari aplikasi RailHub dengan nama sesuai KTP. Tiket fisik atau screenshot tidak valid bila kode QR telah kedaluwarsa.',
      time: 'Hari Ini · 05.30 WIB',
      level: 'SOP',
    },
    {
      id: 'sn-3',
      title: 'Pemberitahuan Cuaca & Kondisi Jalur',
      desc: 'Jalur lintas utara Cirebon - Semarang dilaporkan lancar dengan kecepatan normal. Perhatikan jarak aman saat mendekati sinyal masuk stasiun.',
      time: 'Hari Ini · 05.00 WIB',
      level: 'Informasi',
    },
  ])

  function selectTab(tab) {
    router.push(`/dashboard/staff?tab=${tab}`, { scroll: false })
  }

  useEffect(() => {
    if (authLoading) return
    if (!user) {
      router.replace('/auth/login?next=%2Fdashboard%2Fstaff')
    } else if (profile?.role && profile.role !== 'conductor' && profile.role !== 'gate' && profile.role !== 'staff' && !profile.staff_type) {
      router.replace(profile.role === 'admin' ? '/dashboard/admin' : '/dashboard/passenger')
    }
  }, [authLoading, user, profile, router])

  // Load operational data
  const loadStaffData = useCallback(async () => {
    if (!user || (profile?.role !== 'conductor' && profile?.role !== 'gate' && profile?.role !== 'staff' && !profile?.staff_type)) return
    if (!hasLoadedRef.current) setLoading(true)
    setError('')
    const supabase = createClient()

    try {
      if (isGate) {
        const bundledGate = getBundledStaffByEmail(user.email)
        const { data: station } = profile?.station_id
          ? await supabase.from('stations').select('name, code').eq('id', profile.station_id).maybeSingle()
          : { data: null }
        setStationName(
          station
            ? `${station.name} (${station.code})`
            : bundledGate?.stationName
              ? `${bundledGate.stationName} (${bundledGate.stationCode || '-'})`
              : 'Stasiun belum ditetapkan'
        )
        setJourneys([])
        setTickets([])
        setFoodOrders([])
        setReports([])
        setLoading(false)
        hasLoadedRef.current = true
        return
      }
      // 0. Ensure real DB staff_assignments exist for this conductor's train (all concurrent callers await the same promise!)
      if (user?.id && user?.email) {
        if (syncPromiseRef.current.userId !== user.id || !syncPromiseRef.current.promise) {
          syncPromiseRef.current = {
            userId: user.id,
            promise: fetch('/api/staff/sync-assignment', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ staffId: user.id, staffEmail: user.email }),
            }).catch(() => null),
          }
        }
        await syncPromiseRef.current.promise
      }

      // 1. Fetch staff assignments
      const { data: dbAssignments, error: assignmentError } = await supabase
        .from('staff_assignments')
        .select('id, schedule_id, schedules(id, status, departure_time, arrival_time, trains(name, train_number), routes(name, distance_km))')
        .eq('staff_id', user.id)
        .order('created_at', { ascending: false })

      if (assignmentError) throw assignmentError

      let assignments = dbAssignments || []
      const hasRealAssignments = assignments.length > 0

      // If no explicit DB assignment, automatically fallback to pre-bundled train schedules
      if (!hasRealAssignments) {
        const bundled = getBundledStaffByEmail(user.email)
        if (bundled && bundled.staffType === 'conductor' && bundled.trainName) {
          const { data: trainSchedules } = await supabase
            .from('schedules')
            .select('id, status, departure_time, arrival_time, trains(name, train_number), routes(name, distance_km)')
            .gte('departure_time', new Date(Date.now() - 6 * 3600 * 1000).toISOString())
            .order('departure_time', { ascending: true })
            .limit(200)

          const matched = (trainSchedules || []).filter(s =>
            s.trains?.name?.toLowerCase().includes(bundled.trainName.toLowerCase())
          )
          assignments = matched.map(s => ({
            id: `bundled-${s.id}`,
            schedule_id: s.id,
            schedules: s,
            isBundled: true,
          }))
        }
      }

      // Deduplicate by schedule_id and sort chronologically
      const uniqueMap = new Map()
      for (const a of assignments) {
        if (a.schedule_id && !uniqueMap.has(a.schedule_id)) {
          uniqueMap.set(a.schedule_id, a)
        }
      }
      assignments = Array.from(uniqueMap.values()).sort((a, b) => {
        const ta = Date.parse(a.schedules?.departure_time || '') || 0
        const tb = Date.parse(b.schedules?.departure_time || '') || 0
        return ta - tb
      })

      const scheduleIds = assignments.map(a => a.schedule_id)

      if (scheduleIds.length === 0) {
        setJourneys([])
        setTickets([])
        setFoodOrders([])
        setReports([])
        setLoading(false)
        hasLoadedRef.current = true
        return
      }

      // 2. Fetch parallel: tickets, updates, food orders, reports
      // Note: When staff has real DB assignments, rely on Supabase RLS instead of passing
      // hundreds of UUIDs in .in('schedule_id', ...) which triggers HTTP 414 URI Too Long.
      let ticketQuery = supabase
        .from('tickets')
        .select('id, ticket_number, is_validated, validated_at, schedule_id, passengers(full_name, id_card_number), seats(seat_number, carriages(carriage_number, carriage_class)), schedules(departure_time, trains(name, train_number), routes(name))')
        .order('created_at', { ascending: false })
        .limit(300)

      let updateQuery = supabase
        .from('journey_updates')
        .select('schedule_id, status, note, created_at, profiles(full_name)')
        .order('created_at', { ascending: false })
        .limit(200)

      let foodQuery = supabase
        .from('food_orders')
        .select('id, order_code, schedule_id, status, total_amount, note, created_at, schedules(status, departure_time), passengers(full_name), seats(seat_number), food_order_items(quantity, unit_price, food_products(name))')
        .order('created_at', { ascending: false })
        .limit(150)

      let reportQuery = supabase
        .from('passenger_reports')
        .select('id, schedule_id, category, title, description, status, response_note, passenger_name, created_at, bookings(booking_code)')
        .order('created_at', { ascending: false })
        .limit(150)

      if (!hasRealAssignments) {
        const cappedIds = scheduleIds.slice(0, 40)
        ticketQuery = ticketQuery.in('schedule_id', cappedIds)
        updateQuery = updateQuery.in('schedule_id', cappedIds)
        foodQuery = foodQuery.in('schedule_id', cappedIds)
        reportQuery = reportQuery.in('schedule_id', cappedIds)
      }

      const [ticketRes, updateRes, foodRes, reportRes] = await Promise.all([
        ticketQuery,
        updateQuery,
        foodQuery,
        reportQuery,
      ])

      const queryError = foodRes.error || reportRes.error || ticketRes.error
      if (queryError) {
        setError(`Sebagian data layanan gagal dimuat: ${queryError.message}`)
      }

      const fetchedTickets = ticketRes.data || []
      const fetchedOrders = foodRes.data || []
      const latestUpdates = {}
      for (const update of updateRes.data || []) {
        if (!latestUpdates[update.schedule_id]) latestUpdates[update.schedule_id] = update
      }

      setJourneys(assignments.map(assignment => ({
        ...assignment,
        tickets: fetchedTickets.filter(ticket => ticket.schedule_id === assignment.schedule_id),
        foodOrdersCount: fetchedOrders.filter(order => order.schedule_id === assignment.schedule_id && order.status === 'pending').length,
        latestUpdate: latestUpdates[assignment.schedule_id] || null,
      })))

      setTickets(fetchedTickets)
      setFoodOrders(fetchedOrders)
      setReports(reportRes.data || [])
    } catch (err) {
      setError(`Gagal memuat data operasional petugas: ${err.message || 'Terjadi kesalahan'}`)
    } finally {
      setLoading(false)
      hasLoadedRef.current = true
    }
  }, [user, profile, isGate])

  useEffect(() => {
    let active = true
    const load = async () => {
      if (!active) return
      await loadStaffData()
    }
    const timer = window.setTimeout(load, 0)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [loadStaffData, reloadKey])

  // Periodic 30s auto reload + Realtime subscription for food orders & reports
  useEffect(() => {
    if (!user || isGate) return
    const timer = window.setInterval(() => {
      setNowMs(Date.now())
      setReloadKey(key => key + 1)
    }, 30000)
    const supabase = createClient()
    const channel = supabase
      .channel(`staff-services-${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'food_orders' }, (payload) => {
        if (payload.eventType === 'INSERT') {
          toast('Pesanan makanan baru masuk!', { icon: '🍽️' })
        }
        setReloadKey(key => key + 1)
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'passenger_reports' }, (payload) => {
        if (payload.eventType === 'INSERT') {
          toast('Laporan bantuan baru masuk!', { icon: '🔔' })
        }
        setReloadKey(key => key + 1)
      })
      .subscribe()

    return () => {
      window.clearInterval(timer)
      supabase.removeChannel(channel)
    }
  }, [user, isGate])

  // Validate ticket handler
  async function runValidation(code) {
    const value = code.trim()
    if (!value || validatingRef.current) return
    validatingRef.current = true
    setValidating(true)
    setValidation(null)
    const supabase = createClient()
    const { data, error: validationError } = await supabase.rpc('validate_assigned_ticket', {
      p_ticket_number: value.slice(0, 50),
    })
    validatingRef.current = false
    setValidating(false)
    if (validationError) {
      toast.error(`Validasi gagal: ${validationError.message}`)
      return
    }
    setValidation(data)
    if (data.success) {
      toast.success(data.message)
      setTicketNumber('')
      setRecentValidations(prev => [{
        ticket_number: data.ticket_number,
        passenger_name: data.passenger_name,
        seat_number: data.seat_number,
        validated_at: new Date().toISOString(),
        success: true,
      }, ...prev.slice(0, 9)])
      setReloadKey(key => key + 1)
    } else {
      toast.error(data.message)
    }
  }

  function validateTicket(event) {
    event.preventDefault()
    return runValidation(ticketNumber)
  }

  // Update Journey Status
  async function updateJourney(journey) {
    const scheduleId = journey.schedule_id
    const status = statusDrafts[scheduleId] || journey.schedules.status
    if (status === journey.schedules.status || updating) return
    setUpdating(scheduleId)
    const supabase = createClient()
    const { error: updateError } = await supabase.rpc('update_assigned_journey_status', {
      p_schedule_id: scheduleId,
      p_status: status,
      p_note: statusNotes[scheduleId]?.trim() || null,
    })
    setUpdating('')
    if (updateError) {
      toast.error(`Status perjalanan gagal diperbarui: ${updateError.message}`)
      return
    }
    const update = { status, note: statusNotes[scheduleId]?.trim() || null, created_at: new Date().toISOString() }
    setJourneys(current => current.map(item => item.schedule_id === scheduleId
      ? { ...item, schedules: { ...item.schedules, status }, latestUpdate: update }
      : item))
    setStatusDrafts(current => ({ ...current, [scheduleId]: status }))
    setStatusNotes(current => ({ ...current, [scheduleId]: '' }))
    toast.success('Status perjalanan diperbarui dan dapat dilihat penumpang secara langsung.')
  }

  // Update Food Order status
  async function updateOrderStatus(orderId, newStatus) {
    const targetOrder = foodOrders.find(o => o.id === orderId)
    const relatedJourney = journeys.find(j => j.schedule_id === targetOrder?.schedule_id)
    const trainStatus = relatedJourney?.schedules?.status || targetOrder?.schedules?.status || 'scheduled'
    if (['preparing', 'on_the_way', 'completed'].includes(newStatus) && trainStatus !== 'departed') {
      toast.error('Kereta belum berangkat. Pesanan hanya bisa dikonfirmasi dulu, lalu disiapkan setelah status kereta Berangkat.')
      return
    }
    const supabase = createClient()
    const { error: err } = await supabase.rpc('staff_update_food_order', {
      p_order_id: orderId,
      p_status: newStatus,
    })
    if (err) {
      toast.error(`Gagal mengubah status pesanan: ${err.message}`)
      return
    }
    setFoodOrders(prev => prev.map(o => o.id === orderId ? { ...o, status: newStatus } : o))
    toast.success(`Status pesanan diperbarui menjadi ${newStatus.replace('_', ' ')}`)
  }

  // Update Report status
  async function updateReportStatus(reportId, newStatus) {
    const supabase = createClient()
    const note = reportNoteInputs[reportId]?.trim() || null
    const { error: err } = await supabase.rpc('staff_update_passenger_report', {
      p_report_id: reportId,
      p_status: newStatus,
      p_response_note: note || '',
    })
    if (err) {
      toast.error(`Gagal memperbarui status laporan: ${err.message}`)
      return
    }
    setReports(prev => prev.map(r => r.id === reportId ? { ...r, status: newStatus, response_note: note || r.response_note } : r))
    toast.success(`Laporan diperbarui menjadi: ${newStatus}`)
  }

  // Calculations
  const todayWibKey = getWibDateKey(nowMs)
  const tomorrowWibKey = getWibDateKey(nowMs + 24 * 3600 * 1000)
  const weekEndMs = nowMs + 7 * 24 * 3600 * 1000

  const todayJourneys = useMemo(() => {
    return journeys.filter(j => {
      const dep = j.schedules?.departure_time
      if (!dep) return false
      const depKey = getWibDateKey(dep)
      const depMs = Date.parse(dep)
      const arrMs = Date.parse(j.schedules?.arrival_time || '') || (depMs + 6 * 3600 * 1000)
      return depKey === todayWibKey || (depMs <= nowMs && arrMs >= nowMs)
    })
  }, [journeys, todayWibKey, nowMs])

  const activeJourneys = useMemo(() => {
    const startMs = nowMs - 6 * 3600 * 1000
    const prioritized = journeys.filter(j => {
      const dep = j.schedules?.departure_time
      if (!dep) return false
      const depKey = getWibDateKey(dep)
      const depMs = Date.parse(dep)
      const arrMs = Date.parse(j.schedules?.arrival_time || '') || (depMs + 6 * 3600 * 1000)
      const isTodayOrRunning = depKey === todayWibKey || (depMs <= nowMs && arrMs >= nowMs)
      const hasActivity = (j.tickets?.length || 0) > 0 || (j.foodOrdersCount || 0) > 0
      return isTodayOrRunning || (hasActivity && depMs >= startMs)
    })
    if (prioritized.length > 0) return prioritized
    // If nothing today and no booked upcoming trips, show up to next 3 upcoming trips so staff sees their next shift
    return journeys
      .filter(j => {
        const depMs = Date.parse(j.schedules?.departure_time || '')
        return Number.isFinite(depMs) && depMs >= startMs
      })
      .slice(0, 3)
  }, [journeys, todayWibKey, nowMs])

  const visibleJourneys = useMemo(() => {
    if (scheduleRange === 'active') return activeJourneys
    if (scheduleRange === 'today') return todayJourneys
    if (scheduleRange === 'tomorrow') {
      return journeys.filter(j => getWibDateKey(j.schedules?.departure_time) === tomorrowWibKey)
    }
    const startMs = nowMs - 6 * 3600 * 1000
    return journeys.filter(j => {
      const depMs = Date.parse(j.schedules?.departure_time || '')
      return Number.isFinite(depMs) && depMs >= startMs && depMs <= weekEndMs
    })
  }, [journeys, activeJourneys, todayJourneys, scheduleRange, tomorrowWibKey, weekEndMs, nowMs])

  const bundledInfo = useMemo(() => getBundledStaffByEmail(user?.email), [user?.email])
  const primaryDutyJourney = useMemo(() => {
    const withActivity = activeJourneys.find(j => (j.tickets?.length || 0) > 0 || (j.foodOrdersCount || 0) > 0)
    return withActivity || activeJourneys[0] || journeys[0] || null
  }, [activeJourneys, journeys])

  const primarySchedule = primaryDutyJourney?.schedules || null
  const assignedTrainName = primarySchedule?.trains?.name || bundledInfo?.trainName || ''
  const assignedTrainNumber = primarySchedule?.trains?.train_number || bundledInfo?.trainNumber || ''
  const assignedRouteName = primarySchedule?.routes?.name || bundledInfo?.routeNote || ''
  const staffRoleBadge = isGate ? 'Petugas Gate' : 'Petugas Kondektur'
  const staffDisplayName = bundledInfo?.fullName || profile?.full_name || user?.email || 'Petugas Aktif'
  const staffAssignmentSubtitle = isGate
    ? (stationName || (bundledInfo?.stationName ? `${bundledInfo.stationName} (${bundledInfo.stationCode || '-'})` : 'Stasiun belum ditetapkan'))
    : (assignedTrainName ? `KA ${assignedTrainName}${assignedTrainNumber ? ` (${assignedTrainNumber})` : ''}` : 'Kondektur Kereta Api')

  const ticketTotal = tickets.length
  const validatedTotal = tickets.filter(t => t.is_validated).length
  const unactedOrders = foodOrders.filter(o => o.status === 'pending').length
  const unactedReports = reports.filter(r => r.status === 'pending').length
  const pendingOrders = unactedOrders
  const pendingReports = unactedReports
  const assistanceReports = reports.filter(r => ['assistance', 'medical', 'wheelchair', 'priority', 'facility'].includes(r.category) || !r.category?.includes('lost'))
  const lostFoundReports = reports.filter(r => ['lost_item', 'found_item', 'lost_and_found'].includes(r.category) || r.category?.includes('lost'))

  // Filtered Manifest
  const filteredTickets = useMemo(() => {
    return tickets.filter(t => {
      const search = passengerSearch.trim().toLowerCase()
      const matchesSearch = !search || [
        t.ticket_number,
        t.passengers?.full_name,
        t.passengers?.id_card_number || t.passengers?.identity_number,
        t.seats?.seat_number,
      ].some(v => v?.toLowerCase().includes(search))

      const matchesSchedule = passengerScheduleFilter === 'all' || t.schedule_id === passengerScheduleFilter
      const matchesValidated = passengerValidatedFilter === 'all'
        ? true
        : passengerValidatedFilter === 'validated'
          ? t.is_validated
          : !t.is_validated

      return matchesSearch && matchesSchedule && matchesValidated
    })
  }, [tickets, passengerSearch, passengerScheduleFilter, passengerValidatedFilter])

  // Carriage class distribution for charts
  const carriageClassCounts = useMemo(() => {
    const counts = { Eksekutif: 0, Luxury: 0, Bisnis: 0, Ekonomi: 0 }
    tickets.forEach(t => {
      const cls = t.seats?.carriages?.carriage_class || 'Eksekutif'
      if (cls.toLowerCase().includes('lux')) counts.Luxury++
      else if (cls.toLowerCase().includes('bisnis')) counts.Bisnis++
      else if (cls.toLowerCase().includes('eko')) counts.Ekonomi++
      else counts.Eksekutif++
    })
    return [
      { label: 'Eksekutif (K1)', value: counts.Eksekutif, displayValue: `${counts.Eksekutif} Kursi`, color: '#1a428a' },
      { label: 'Luxury Sleeper', value: counts.Luxury, displayValue: `${counts.Luxury} Kursi`, color: '#d97706' },
      { label: 'Bisnis / Premium', value: counts.Bisnis, displayValue: `${counts.Bisnis} Kursi`, color: '#2563eb' },
      { label: 'Ekonomi Terpadu', value: counts.Ekonomi, displayValue: `${counts.Ekonomi} Kursi`, color: '#059669' },
    ].filter(i => i.value > 0 || counts.Eksekutif === 0)
  }, [tickets])

  // Export Passenger List Excel Report
  const handleExportManifestCSV = () => {
    if (!filteredTickets.length) {
      toast.error('Tidak ada data penumpang untuk diunduh.')
      return
    }
    const checkedCount = filteredTickets.filter(t => t.is_validated).length
    exportStyledExcel({
      filename: `daftar_penumpang_${formatDate(new Date()).replace(/\s+/g, '_')}`,
      sheetName: 'Daftar Penumpang',
      title: `Daftar Penumpang — ${staffAssignmentSubtitle}`,
      subtitle: 'Rekap penumpang bertiket pada kereta yang ditugaskan',
      exportedBy: `${profile?.full_name || user?.email || 'Petugas'} (${staffRoleBadge})`,
      metadata: [
        ['Kereta / Lokasi', staffAssignmentSubtitle],
        ['Tiket Sudah Dicek', `${checkedCount} dari ${filteredTickets.length} penumpang`],
      ],
      columns: [
        { label: 'No', align: 'center', format: 'number' },
        { label: 'Nomor Tiket' },
        { label: 'Nama Penumpang' },
        { label: 'NIK / KTP' },
        { label: 'Nomor Kursi', align: 'center' },
        { label: 'Kelas Gerbong' },
        { label: 'Kereta Api' },
        { label: 'Rute' },
        { label: 'Status Cek Tiket', format: 'status' },
        { label: 'Waktu Dicek' },
      ],
      rows: filteredTickets.map((t, idx) => [
        idx + 1,
        t.ticket_number || '-',
        t.passengers?.full_name || '-',
        t.passengers?.id_card_number || t.passengers?.identity_number || '-',
        t.seats?.seat_number || '-',
        t.seats?.carriages?.carriage_class || 'Eksekutif',
        t.schedules?.trains?.name || '-',
        t.schedules?.routes?.name || '-',
        t.is_validated ? 'SUDAH DICEK' : 'BELUM DICEK',
        t.validated_at ? new Date(t.validated_at).toLocaleString('id-ID') : '-',
      ]),
    })
    toast.success('Daftar penumpang berhasil diunduh (Excel)!')
  }

  // Print Passenger List
  const handlePrintManifest = () => {
    window.print()
  }

  // Export Validation History Excel Report
  const handleExportValidationCSV = () => {
    const list = recentValidations.length > 0 ? recentValidations : tickets.filter(t => t.is_validated).map(t => ({
      ticket_number: t.ticket_number,
      passenger_name: t.passengers?.full_name || 'Penumpang',
      seat_number: t.seats?.seat_number || '-',
      validated_at: t.validated_at || new Date().toISOString(),
      success: true,
    }))

    if (!list.length) {
      toast.error('Belum ada riwayat cek tiket pada sesi ini.')
      return
    }
    exportStyledExcel({
      filename: `riwayat_cek_tiket_${Date.now()}`,
      sheetName: 'Riwayat Cek Tiket',
      title: `Riwayat Cek Tiket — ${staffAssignmentSubtitle}`,
      subtitle: 'Catatan pemeriksaan tiket QR Code penumpang',
      exportedBy: `${profile?.full_name || user?.email || 'Petugas'} (${staffRoleBadge})`,
      columns: [
        { label: 'No', align: 'center', format: 'number' },
        { label: 'Nomor Tiket' },
        { label: 'Nama Penumpang' },
        { label: 'Nomor Kursi', align: 'center' },
        { label: 'Waktu Dicek' },
        { label: 'Status', format: 'status' },
      ],
      rows: list.map((rv, idx) => [
        idx + 1,
        rv.ticket_number || '-',
        rv.passenger_name || '-',
        rv.seat_number || '-',
        new Date(rv.validated_at).toLocaleString('id-ID'),
        rv.success ? 'BERHASIL' : 'GAGAL',
      ]),
    })
    toast.success('Riwayat cek tiket berhasil diunduh (Excel)!')
  }

  // Export Food Orders Excel Report
  const handleExportFoodOrdersCSV = () => {
    if (!foodOrders.length) {
      toast.error('Belum ada pesanan makanan untuk diunduh.')
      return
    }
    const totalFoodAmount = foodOrders.reduce((sum, o) => sum + Number(o.total_amount || 0), 0)
    exportStyledExcel({
      filename: `rekap_pesanan_makanan_${Date.now()}`,
      sheetName: 'Pesanan Makanan',
      title: `Rekap Pesanan Makanan — ${staffAssignmentSubtitle}`,
      subtitle: 'Daftar pesanan makanan dan minuman penumpang ke kursi',
      exportedBy: `${profile?.full_name || user?.email || 'Petugas'} (${staffRoleBadge})`,
      metadata: [
        ['Total Pesanan', `${foodOrders.length} pesanan`],
        ['Total Nilai', formatIDR(totalFoodAmount)],
      ],
      columns: [
        { label: 'No', align: 'center', format: 'number' },
        { label: 'Kode Pesanan' },
        { label: 'Nama Penumpang' },
        { label: 'Nomor Kursi', align: 'center' },
        { label: 'Menu Dipesan' },
        { label: 'Total (IDR)', format: 'currency' },
        { label: 'Status', format: 'status' },
        { label: 'Catatan' },
        { label: 'Waktu Pesan' },
      ],
      rows: foodOrders.map((o, idx) => [
        idx + 1,
        o.order_code || '-',
        o.passengers?.full_name || '-',
        o.seats?.seat_number || '-',
        o.food_order_items?.map(it => `${it.food_products?.name || 'Menu'} x${it.quantity}`).join(', ') || '-',
        Number(o.total_amount || 0),
        o.status || '-',
        o.note || '-',
        new Date(o.created_at).toLocaleString('id-ID'),
      ]),
      summaryRow: ['', '', '', '', 'TOTAL PESANAN', totalFoodAmount, '', '', ''],
    })
    toast.success('Rekap pesanan makanan berhasil diunduh (Excel)!')
  }

  const pendingServices = pendingOrders + pendingReports
  const liveNotifications = useMemo(() => {
    const orderNotifs = foodOrders
      .filter(o => ['pending', 'confirmed', 'preparing'].includes(o.status))
      .slice(0, 10)
      .map(o => ({
        id: `fo-${o.id}`,
        title: `Pesanan Makanan · ${o.order_code}`,
        desc: `${o.passengers?.full_name || 'Penumpang'} (Kursi ${o.seats?.seat_number || '-'}) · ${formatIDR(o.total_amount)}`,
        time: `${formatDate(o.created_at)} · ${formatTime(o.created_at)} WIB`,
        badge: o.status === 'pending' ? 'Baru' : 'Proses',
        badgeBg: o.status === 'pending' ? '#fff7ed' : '#eff6ff',
        badgeColor: o.status === 'pending' ? '#ea580c' : '#1d4ed8',
        unread: o.status === 'pending',
        targetTab: 'services',
        ts: Date.parse(o.created_at || '') || 0,
      }))

    const reportNotifs = reports
      .filter(r => ['pending', 'in_progress'].includes(r.status))
      .slice(0, 10)
      .map(r => ({
        id: `rep-${r.id}`,
        title: r.title || 'Laporan Penumpang',
        desc: `${r.passenger_name || 'Penumpang'} · ${r.description?.slice(0, 70) || ''}`,
        time: `${formatDate(r.created_at)} · ${formatTime(r.created_at)} WIB`,
        badge: r.status === 'pending' ? 'Laporan Baru' : 'Ditangani',
        badgeBg: '#fef2f2',
        badgeColor: '#dc2626',
        unread: r.status === 'pending',
        targetTab: 'services',
        ts: Date.parse(r.created_at || '') || 0,
      }))

    return [...orderNotifs, ...reportNotifs].sort((a, b) => b.ts - a.ts)
  }, [foodOrders, reports])

  const menuGroups = useMemo(() => getStaffMenuGroups({
    isGate,
    ticketTotal,
    pendingServices,
  }), [isGate, ticketTotal, pendingServices])

  return (
    <OperationalDashboardShell
      role={isGate ? 'gate' : 'conductor'}
      layout="topbar"
      roleBadge={staffRoleBadge}
      subtitle={staffAssignmentSubtitle}
      menuGroups={menuGroups}
      activeTab={activeTab}
      onSelectTab={selectTab}
      loading={loading}
      error={error}
      onRefresh={() => { setError(''); setLoading(true); setReloadKey(k => k + 1) }}
      notifications={liveNotifications}
      onNotificationClick={(n) => selectTab(n.targetTab || 'services')}
    >
      {/* ── STAFF ROLE, ACCOUNT & SPECIFIC DUTY JOURNEY BANNER ── */}
      <div
        style={{
          display: 'grid',
          gap: '0.6rem',
          padding: '0.95rem 1.2rem',
          marginBottom: '1rem',
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: 12,
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '0.65rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '0.28rem 0.7rem',
                borderRadius: 999,
                background: isGate ? '#eff6ff' : '#ecfdf5',
                color: isGate ? '#1d4ed8' : '#047857',
                fontSize: '0.76rem',
                fontWeight: 800,
              }}
            >
              {isGate ? <ShieldCheck size={14} /> : <Train size={14} />}
              {staffRoleBadge}
            </span>
            <strong style={{ fontSize: '1rem', color: '#0f172a' }}>
              {staffAssignmentSubtitle}
            </strong>
            {!isGate && primarySchedule?.status && (
              <JourneyStatus status={primarySchedule.status} />
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.8rem', fontWeight: 700, color: '#334155' }}>
              {staffDisplayName}
            </span>
            {user?.email && (
              <span
                className="rh-mono"
                style={{
                  padding: '0.22rem 0.55rem',
                  borderRadius: 6,
                  background: '#f1f5f9',
                  border: '1px solid #cbd5e1',
                  color: '#0f172a',
                  fontSize: '0.74rem',
                  fontWeight: 700,
                }}
              >
                {user.email}
              </span>
            )}
          </div>
        </div>

        {/* Specific Route & Departure Schedule Strip */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: '0.6rem 1.25rem',
            paddingTop: '0.55rem',
            borderTop: '1px solid #f1f5f9',
            fontSize: '0.82rem',
            color: '#334155',
          }}
        >
          {isGate ? (
            <>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <MapPin size={14} color="#1a428a" />
                <span>Lokasi Tugas: <strong>{staffAssignmentSubtitle}</strong></span>
              </span>
              {bundledInfo?.routeNote && (
                <span style={{ color: '#64748b' }}>Area: {bundledInfo.routeNote}</span>
              )}
            </>
          ) : (
            <>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <MapPin size={14} color="#1a428a" />
                <span>Rute Tugas: <strong>{assignedRouteName || 'Menunggu penugasan rute'}</strong></span>
              </span>
              {primarySchedule?.departure_time ? (
                <>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <CalendarDays size={14} color="#1a428a" />
                    <span>Tanggal: <strong>{formatDate(primarySchedule.departure_time)}</strong></span>
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <Clock3 size={14} color="#059669" />
                    <span>
                      Berangkat <strong style={{ color: '#0f172a' }}>{formatTime(primarySchedule.departure_time)} WIB</strong>
                      {primarySchedule.arrival_time ? ` → Tiba ${formatTime(primarySchedule.arrival_time)} WIB` : ''}
                    </span>
                  </span>
                </>
              ) : (
                <span style={{ color: '#64748b' }}>Belum ada jam keberangkatan terdekat</span>
              )}
            </>
          )}
        </div>
      </div>

          {/* ── TAB 1: OVERVIEW ──────────────────────────────────────────────── */}
          {activeTab === 'overview' && (
            <div style={{ display: 'grid', gap: '1rem' }}>
              {/* Unified Minimalist KPI Strip */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                  background: '#ffffff',
                  border: '1px solid #e2e8f0',
                  borderRadius: 12,
                  overflow: 'hidden',
                }}
              >
                {[
                  { label: 'Jadwal Aktif', value: activeJourneys.length, color: '#1a428a' },
                  { label: 'Total Penumpang', value: ticketTotal, color: '#0f172a' },
                  { label: 'Tiket Sudah Dicek', value: `${validatedTotal} / ${ticketTotal}`, color: '#059669' },
                  { label: 'Pesanan Makanan', value: pendingOrders, color: pendingOrders > 0 ? '#dc2626' : '#ea580c' },
                  { label: 'Laporan Bantuan', value: pendingReports, color: '#dc2626' },
                ].map((kpi, idx) => (
                  <div
                    key={kpi.label}
                    style={{
                      padding: '1rem 1.15rem',
                      borderTop: idx > 0 ? '1px solid #f1f5f9' : 'none',
                      borderLeft: idx > 0 ? '1px solid #f1f5f9' : 'none',
                    }}
                  >
                    <span style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: '#64748b' }}>
                      {kpi.label}
                    </span>
                    <strong style={{ display: 'block', fontSize: '1.35rem', fontWeight: 800, color: kpi.color, marginTop: '0.25rem', fontVariantNumeric: 'tabular-nums' }}>
                      {kpi.value}
                    </strong>
                  </div>
                ))}
              </div>

              {/* Compact Quick Actions Row */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
                <button type="button" className="rh-btn rh-btn-sm rh-btn-primary" onClick={() => selectTab('validation')}>
                  <TicketCheck size={14} /> Scan Tiket
                </button>
                {!isGate && (
                  <>
                    <button type="button" className="rh-btn rh-btn-sm rh-btn-secondary" onClick={() => selectTab('passengers')}>
                      <Users size={14} /> Daftar Penumpang ({ticketTotal})
                    </button>
                    <button type="button" className="rh-btn rh-btn-sm rh-btn-secondary" onClick={() => selectTab('journey')}>
                      <Train size={14} /> Status Kereta
                    </button>
                    <button type="button" className="rh-btn rh-btn-sm rh-btn-ghost" onClick={() => selectTab('services')}>
                      <Utensils size={14} /> Pesanan &amp; Bantuan ({pendingServices})
                    </button>
                    <button type="button" className="rh-btn rh-btn-sm rh-btn-secondary" onClick={handleExportManifestCSV} style={{ marginLeft: 'auto' }}>
                      <Download size={14} /> Unduh Daftar Penumpang (Excel)
                    </button>
                  </>
                )}
              </div>

              {/* Visual Operational Charts Grid */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: '1rem' }}>
                {/* Chart 1: Donut Ticket Check Progress */}
                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '1.25rem', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                  <DonutProgress
                    percent={ticketTotal ? Math.round((validatedTotal / ticketTotal) * 100) : 0}
                    title="Progres Cek Tiket"
                    subtitle={`${validatedTotal} dari ${ticketTotal} tiket sudah dicek`}
                    color="#059669"
                  />
                </div>

                {/* Chart 2: Passenger Distribution per Carriage Class */}
                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '1.25rem' }}>
                  <HorizontalBarChart
                    title="Penumpang per Kelas"
                    items={carriageClassCounts.length > 0 ? carriageClassCounts : [
                      { label: 'Eksekutif (K1)', value: ticketTotal || 1, displayValue: `${ticketTotal} Kursi`, color: '#1a428a' }
                    ]}
                  />
                </div>

                {/* Chart 3: Service Desk Status */}
                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '1.25rem' }}>
                  <div style={{ fontSize: '0.82rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.75rem' }}>
                    Status Pesanan &amp; Bantuan
                  </div>
                  <SegmentedStatusBar
                    totalLabel="Pesanan Makanan & Bantuan"
                    totalValue={`${pendingServices} Antrean Aktif`}
                    segments={[
                      { label: 'Selesai', value: foodOrders.filter(o => o.status === 'completed').length + reports.filter(r => r.status === 'resolved').length || 1, color: '#059669' },
                      { label: 'Diproses', value: foodOrders.filter(o => o.status === 'preparing' || o.status === 'on_the_way').length + reports.filter(r => r.status === 'in_progress').length, color: '#2563eb' },
                      { label: 'Menunggu', value: foodOrders.filter(o => o.status === 'pending' || o.status === 'confirmed').length + reports.filter(r => r.status === 'pending').length, color: '#ea580c' },
                    ]}
                  />
                </div>
              </div>

              {/* Active Assigned Journeys List */}
              <section style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 12, overflow: 'hidden' }}>
                <div style={{ padding: '0.85rem 1.15rem', borderBottom: '1px solid #f1f5f9', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.65rem' }}>
                  <div>
                    <strong style={{ fontSize: '0.9rem', color: '#0f172a' }}>
                      {scheduleRange === 'active'
                        ? 'Jadwal Tugas Aktif & Terdekat'
                        : scheduleRange === 'today'
                          ? 'Jadwal Tugas Hari Ini'
                          : scheduleRange === 'tomorrow'
                            ? 'Jadwal Tugas Besok'
                            : 'Jadwal Tugas 7 Hari Ke Depan'}
                    </strong>
                    <span style={{ fontSize: '0.76rem', color: '#64748b', marginLeft: '0.5rem' }}>
                      ({visibleJourneys.length} perjalanan)
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap' }}>
                    {[
                      { id: 'active', label: 'Aktif & Terdekat' },
                      { id: 'today', label: 'Hari Ini' },
                      { id: 'tomorrow', label: 'Besok' },
                      { id: 'week', label: '7 Hari' },
                    ].map(opt => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setScheduleRange(opt.id)}
                        className={`rh-btn rh-btn-sm ${scheduleRange === opt.id ? 'rh-btn-primary' : 'rh-btn-ghost'}`}
                        style={{ padding: '0.25rem 0.65rem', fontSize: '0.74rem' }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {visibleJourneys.length === 0 ? (
                  <div style={{ padding: '2rem', textAlign: 'center', color: '#64748b', fontSize: '0.86rem' }}>
                    {scheduleRange === 'today'
                      ? 'Tidak ada jadwal keberangkatan hari ini untuk kereta tugas Anda. Cek tab "Aktif & Terdekat" atau "Besok".'
                      : 'Belum ada jadwal perjalanan pada rentang waktu ini.'}
                  </div>
                ) : (
                  <div>
                    {visibleJourneys.map((j, idx) => {
                      const s = j.schedules
                      const countVal = j.tickets.filter(t => t.is_validated).length
                      const hasPax = j.tickets.length > 0
                      return (
                        <div
                          key={j.id}
                          style={{
                            display: 'flex',
                            flexWrap: 'wrap',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: '0.75rem',
                            padding: '0.85rem 1.15rem',
                            borderTop: idx > 0 ? '1px solid #f1f5f9' : 'none',
                            borderLeft: hasPax ? '4px solid #10b981' : '4px solid transparent',
                            background: hasPax ? '#f0fdf4' : '#ffffff',
                          }}
                        >
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <strong style={{ fontSize: '0.92rem', color: '#0f172a' }}>{s?.trains?.name}</strong>
                              <span style={{ fontSize: '0.74rem', color: '#64748b' }}>{s?.trains?.train_number}</span>
                              <JourneyStatus status={s?.status} />
                              {j.foodOrdersCount > 0 && (
                                <button
                                  type="button"
                                  onClick={() => selectTab('services')}
                                  style={{
                                    border: 'none',
                                    background: '#dc2626',
                                    color: '#ffffff',
                                    borderRadius: 999,
                                    padding: '0.15rem 0.55rem',
                                    fontSize: '0.7rem',
                                    fontWeight: 800,
                                    cursor: 'pointer',
                                  }}
                                >
                                  {j.foodOrdersCount} Pesanan Makanan
                                </button>
                              )}
                            </div>
                            <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: 2 }}>
                              {s?.routes?.name} · {formatTime(s?.departure_time)} WIB ({formatDate(s?.departure_time)})
                            </div>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                            <span style={{ fontSize: '0.76rem', color: hasPax ? '#047857' : '#64748b', fontWeight: hasPax ? 700 : 400 }}>
                              Dicek: <strong>{countVal} / {j.tickets.length}</strong>
                            </span>
                            <button
                              type="button"
                              className="rh-btn rh-btn-sm rh-btn-primary"
                              onClick={() => { setPassengerScheduleFilter(j.schedule_id); selectTab('passengers') }}
                            >
                              Penumpang
                            </button>
                            <button
                              type="button"
                              className="rh-btn rh-btn-sm rh-btn-ghost"
                              onClick={() => selectTab('journey')}
                            >
                              Ubah Status
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* ── TAB 2: TICKET VALIDATION ────────────────────────────────────── */}
          {activeTab === 'validation' && (
            <section className="rh-card" style={{ padding: '1.5rem' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', marginBottom: '1.25rem' }}>
                <div>
                  <span className="rh-badge rh-badge-primary">Validasi Tiket &amp; Boarding</span>
                  <h2 className="rh-h3" style={{ margin: '0.4rem 0 0.2rem' }}>Validasi Tiket Digital QR Code</h2>
                  <p style={{ margin: 0, color: 'var(--rh-text-2)', fontSize: '0.88rem' }}>
                    Arahkan kamera ke QR Code boarding pass tiket penumpang, atau masukkan kode tiket secara manual.
                  </p>
                </div>
                <button type="button" className="rh-btn rh-btn-sm rh-btn-secondary" onClick={handleExportValidationCSV}>
                  <Download size={14} /> Unduh Riwayat Cek Tiket (Excel)
                </button>
              </div>

              <div className="rh-gate-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '1.5rem' }}>
                <div>
                  <TicketScanner onScan={runValidation} paused={validating} />

                  <form onSubmit={validateTicket} style={{ marginTop: '1.25rem', display: 'flex', gap: '0.5rem' }}>
                    <label className="rh-input-group" style={{ flex: 1, margin: 0 }}>
                      <span className="rh-label-text">Kode Tiket Manual</span>
                      <input
                        className="rh-input rh-mono"
                        placeholder="Contoh: TKT-202611-…"
                        value={ticketNumber}
                        onChange={e => setTicketNumber(e.target.value)}
                        required
                      />
                    </label>
                    <button type="submit" className="rh-btn rh-btn-primary" disabled={validating} style={{ alignSelf: 'end', minHeight: 44 }}>
                      {validating ? <RefreshCw size={16} className="rh-spin" /> : 'Validasi'}
                    </button>
                  </form>
                </div>

                {/* Gate Result Graphic */}
                <div>
                  <div
                    role="status"
                    aria-live="polite"
                    className={`rh-gate-result ${validation ? (validation.success ? 'rh-gate-ok' : 'rh-gate-fail') : ''}`}
                    style={{ minHeight: 260, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: '1.5rem', borderRadius: 16 }}
                  >
                    {!validation && (
                      <div style={{ color: 'var(--rh-text-2)' }}>
                        <TicketCheck size={48} style={{ margin: '0 auto 0.75rem', opacity: 0.4 }} />
                        <strong style={{ display: 'block', fontSize: '1rem', color: 'var(--rh-text)' }}>
                          {validating ? 'Memeriksa tiket…' : 'Siap Memindai'}
                        </strong>
                        <span style={{ fontSize: '0.85rem' }}>Arahkan kamera ke QR Code atau ketik kode tiket.</span>
                      </div>
                    )}

                    {validation && (
                      <>
                        {validation.success ? <CheckCircle2 size={56} color="var(--rh-success)" /> : <XCircle size={56} color="var(--rh-danger)" />}
                        <strong style={{ fontSize: '1.4rem', marginTop: '0.5rem', color: validation.success ? 'var(--rh-success)' : 'var(--rh-danger)' }}>
                          {validation.success ? 'TIKET VALID · BOARDING BERHASIL' : 'AKSES DITOLAK'}
                        </strong>
                        <p style={{ margin: '0.4rem 0 0.8rem', fontSize: '0.9rem' }}>{validation.message}</p>
                        {validation.ticket_number && (
                          <div style={{ background: 'var(--rh-surface)', border: '1px solid var(--rh-border)', borderRadius: 10, padding: '0.75rem 1.25rem', width: '100%', maxWidth: 320, textAlign: 'left' }}>
                            <div style={{ fontSize: '0.8rem', color: 'var(--rh-text-2)' }}>Nama Penumpang:</div>
                            <strong style={{ display: 'block', fontSize: '1rem' }}>{validation.passenger_name}</strong>
                            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '0.4rem', fontSize: '0.85rem' }}>
                              <span>Kursi: <b>{validation.seat_number}</b></span>
                              <span className="rh-mono" style={{ fontSize: '0.8rem' }}>{validation.ticket_number}</span>
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  {/* Recent Validations Log */}
                  {recentValidations.length > 0 && (
                    <div style={{ marginTop: '1rem' }}>
                      <strong style={{ fontSize: '0.85rem', color: 'var(--rh-text-2)' }}>Riwayat Validasi Terakhir Sesi Ini:</strong>
                      <div style={{ display: 'grid', gap: '0.4rem', marginTop: '0.4rem' }}>
                        {recentValidations.map((rv, idx) => (
                          <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.4rem 0.6rem', borderRadius: 8, background: 'var(--rh-surface)', fontSize: '0.8rem' }}>
                            <span><strong>{rv.passenger_name}</strong> ({rv.seat_number})</span>
                            <span className="rh-mono" style={{ color: 'var(--rh-success)', fontWeight: 700 }}>{rv.ticket_number}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}

          {/* ── TAB 3: PASSENGER LIST ────────────────────────────── */}
          {activeTab === 'passengers' && (
            <section className="rh-card" style={{ padding: '1.5rem' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', marginBottom: '1.25rem' }}>
                <div>
                  <h2 className="rh-h3" style={{ margin: 0 }}>Daftar Penumpang</h2>
                  <p style={{ margin: '0.2rem 0 0', color: 'var(--rh-text-2)', fontSize: '0.88rem' }}>
                    Daftar seluruh penumpang bertiket pada kereta yang Anda tangani.
                  </p>
                </div>
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                  <button type="button" className="rh-btn rh-btn-sm rh-btn-primary" onClick={handleExportManifestCSV}>
                    <Download size={14} /> Unduh Daftar (Excel)
                  </button>
                  <button type="button" className="rh-btn rh-btn-sm rh-btn-secondary" onClick={handlePrintManifest}>
                    <Printer size={14} /> Cetak
                  </button>
                  <span style={{ fontSize: '0.85rem', color: 'var(--rh-text-2)' }}>
                    Total: <strong>{filteredTickets.length}</strong> penumpang
                  </span>
                </div>
              </div>

              {/* Filters */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1.25rem' }}>
                <label className="rh-input-group" style={{ flex: '1 1 250px', margin: 0 }}>
                  <span className="rh-label-text">Cari Penumpang / Tiket</span>
                  <span style={{ position: 'relative', display: 'block' }}>
                    <Search size={16} style={{ position: 'absolute', top: '50%', left: 12, transform: 'translateY(-50%)', color: 'var(--rh-text-3)' }} />
                    <input
                      className="rh-input"
                      style={{ paddingLeft: 36 }}
                      placeholder="Nama, No. KTP, Kode Tiket, Kursi…"
                      value={passengerSearch}
                      onChange={e => setPassengerSearch(e.target.value)}
                    />
                  </span>
                </label>

                <label className="rh-input-group" style={{ flex: '1 1 200px', margin: 0 }}>
                  <span className="rh-label-text">Pilih Jadwal</span>
                  <select
                    className="rh-input"
                    value={passengerScheduleFilter}
                    onChange={e => setPassengerScheduleFilter(e.target.value)}
                  >
                    <option value="all">Semua Jadwal</option>
                    {visibleJourneys.map(j => (
                      <option key={j.schedule_id} value={j.schedule_id}>
                        {j.schedules?.trains?.name} · {formatDate(j.schedules?.departure_time)} {formatTime(j.schedules?.departure_time)}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="rh-input-group" style={{ flex: '0 1 180px', margin: 0 }}>
                  <span className="rh-label-text">Status Cek Tiket</span>
                  <select
                    className="rh-input"
                    value={passengerValidatedFilter}
                    onChange={e => setPassengerValidatedFilter(e.target.value)}
                  >
                    <option value="all">Semua Status</option>
                    <option value="validated">Sudah Dicek</option>
                    <option value="unvalidated">Belum Dicek</option>
                  </select>
                </label>
              </div>

              {/* Manifest Table */}
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', minWidth: 780, borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.88rem' }}>
                  <thead>
                    <tr style={{ borderBottom: '2px solid var(--rh-border)', color: 'var(--rh-text-2)', fontSize: '0.8rem', textTransform: 'uppercase' }}>
                      <th style={{ padding: '0.75rem 0.5rem' }}>Tempat Duduk</th>
                      <th style={{ padding: '0.75rem 0.5rem' }}>Nama Penumpang</th>
                      <th style={{ padding: '0.75rem 0.5rem' }}>No. Tiket</th>
                      <th style={{ padding: '0.75rem 0.5rem' }}>Perjalanan</th>
                      <th style={{ padding: '0.75rem 0.5rem' }}>Status</th>
                      <th style={{ padding: '0.75rem 0.5rem', textAlign: 'right' }}>Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredTickets.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ textAlign: 'center', padding: '2rem', color: 'var(--rh-text-2)' }}>
                          Tidak ada data penumpang yang cocok dengan filter.
                        </td>
                      </tr>
                    ) : (
                      filteredTickets.map(t => {
                        const seat = t.seats
                        const carriage = seat?.carriages
                        const passenger = t.passengers
                        const schedule = t.schedules

                        return (
                          <tr key={t.id} style={{ borderBottom: '1px solid var(--rh-border)' }}>
                            <td style={{ padding: '0.85rem 0.5rem' }}>
                              <strong style={{ color: 'var(--rh-primary)', fontSize: '1rem' }}>
                                {seat?.seat_number || '-'}
                              </strong>
                              <small style={{ display: 'block', color: 'var(--rh-text-2)' }}>
                                {carriage?.carriage_class || carriage?.class || 'Eksekutif'} {carriage?.carriage_number ? `(${carriage.carriage_number})` : ''}
                              </small>
                            </td>
                            <td style={{ padding: '0.85rem 0.5rem' }}>
                              <strong>{passenger?.full_name || 'Penumpang'}</strong>
                              {(passenger?.id_card_number || passenger?.identity_number) && (
                                <small style={{ display: 'block', color: 'var(--rh-text-3)' }}>
                                  NIK: {passenger.id_card_number || passenger.identity_number}
                                </small>
                              )}
                            </td>
                            <td style={{ padding: '0.85rem 0.5rem' }}>
                              <span className="rh-mono" style={{ fontWeight: 700 }}>{t.ticket_number}</span>
                            </td>
                            <td style={{ padding: '0.85rem 0.5rem' }}>
                              <span>{schedule?.trains?.name}</span>
                              <small style={{ display: 'block', color: 'var(--rh-text-2)' }}>{schedule?.routes?.name}</small>
                            </td>
                            <td style={{ padding: '0.85rem 0.5rem' }}>
                              {t.is_validated ? (
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '0.2rem 0.6rem', borderRadius: 999, background: 'var(--rh-success-light)', color: 'var(--rh-success)', fontSize: '0.75rem', fontWeight: 700 }}>
                                  <CheckCircle2 size={12} /> Tervalidasi
                                </span>
                              ) : (
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '0.2rem 0.6rem', borderRadius: 999, background: 'var(--rh-warning-light)', color: 'var(--rh-warning)', fontSize: '0.75rem', fontWeight: 700 }}>
                                  <Clock3 size={12} /> Menunggu
                                </span>
                              )}
                            </td>
                            <td style={{ padding: '0.85rem 0.5rem', textAlign: 'right' }}>
                              {!t.is_validated ? (
                                <button
                                  type="button"
                                  className="rh-btn rh-btn-primary rh-btn-sm"
                                  onClick={() => runValidation(t.ticket_number)}
                                  disabled={validating}
                                >
                                  Validasi Cepat
                                </button>
                              ) : (
                                <span style={{ color: 'var(--rh-text-3)', fontSize: '0.75rem' }}>
                                  {t.validated_at ? formatTime(t.validated_at) : 'OK'}
                                </span>
                              )}
                            </td>
                          </tr>
                        )
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* ── TAB 4: JOURNEY MANAGEMENT ───────────────────────────────────── */}
          {activeTab === 'journey' && (
            <section style={{ display: 'grid', gap: '1.25rem' }}>
              <div className="rh-card" style={{ padding: '1.25rem', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem' }}>
                <div>
                  <h2 className="rh-h3" style={{ margin: 0 }}>Status Perjalanan Kereta</h2>
                  <p style={{ margin: '0.25rem 0 0', color: 'var(--rh-text-2)', fontSize: '0.88rem' }}>
                    Perbarui status keberangkatan dan kedatangan kereta agar langsung tampil ke penumpang.
                  </p>
                </div>
                <div style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap' }}>
                  {[
                    { id: 'active', label: 'Aktif & Terdekat' },
                    { id: 'today', label: 'Hari Ini' },
                    { id: 'tomorrow', label: 'Besok' },
                    { id: 'week', label: '7 Hari' },
                  ].map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setScheduleRange(opt.id)}
                      className={`rh-btn rh-btn-sm ${scheduleRange === opt.id ? 'rh-btn-primary' : 'rh-btn-ghost'}`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {visibleJourneys.length === 0 ? (
                <div className="rh-card" style={{ padding: '2rem', textAlign: 'center', color: 'var(--rh-text-2)' }}>
                  Tidak ada jadwal perjalanan pada rentang waktu ini.
                </div>
              ) : (
                visibleJourneys.map(j => {
                  const s = j.schedules
                  const currentStatus = s?.status || 'scheduled'
                  const nextStatuses = getNextJourneyStatuses(currentStatus)
                  const draftStatus = statusDrafts[j.schedule_id] || currentStatus

                  return (
                    <article key={j.id} className="rh-card" style={{ padding: '1.5rem' }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', borderBottom: '1px solid var(--rh-border)', paddingBottom: '1rem' }}>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                            <h3 className="rh-h3" style={{ margin: 0 }}>{s?.trains?.name} · {s?.trains?.train_number}</h3>
                            <JourneyStatus status={currentStatus} />
                          </div>
                          <span style={{ color: 'var(--rh-text-2)', fontSize: '0.9rem' }}>{s?.routes?.name}</span>
                          <div style={{ display: 'flex', gap: '1rem', marginTop: '0.35rem', fontSize: '0.8rem', color: 'var(--rh-text-3)' }}>
                            <span>Keberangkatan: {formatDate(s?.departure_time)} · {formatTime(s?.departure_time)} WIB</span>
                            <span>Estimasi Tiba: {formatTime(s?.arrival_time)} WIB</span>
                          </div>
                        </div>

                        <div style={{ textAlign: 'right' }}>
                          <span style={{ fontSize: '0.85rem', color: 'var(--rh-text-2)' }}>
                            Tiket Boarding: <strong>{j.tickets.filter(t => t.is_validated).length} / {j.tickets.length}</strong>
                          </span>
                        </div>
                      </div>

                      {/* Station Progress Track Preview */}
                      <div style={{ margin: '1.25rem 0', background: 'var(--rh-surface)', padding: '1rem', borderRadius: 12 }}>
                        <span style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--rh-text-2)', textTransform: 'uppercase' }}>
                          Progres Rute Stasiun
                        </span>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '0.75rem', position: 'relative' }}>
                          <div style={{ position: 'absolute', top: '50%', left: 10, right: 10, height: 3, background: 'var(--rh-border)', zIndex: 0 }} />
                          {['Stasiun Asal', 'Stasiun Antara', 'Pemeriksaan Sinyal', 'Stasiun Akhir'].map((stop, idx) => {
                            const reached = currentStatus === 'arrived' || (currentStatus === 'departed' && idx <= 1) || (currentStatus === 'boarding' && idx === 0)
                            return (
                              <div key={idx} style={{ position: 'relative', zIndex: 1, textAlign: 'center', background: 'var(--rh-surface)', padding: '0 6px' }}>
                                <div style={{ width: 22, height: 22, borderRadius: '50%', background: reached ? 'var(--rh-primary)' : 'var(--rh-border)', color: '#fff', display: 'grid', placeItems: 'center', margin: '0 auto', fontSize: '0.75rem', fontWeight: 700 }}>
                                  {idx + 1}
                                </div>
                                <small style={{ display: 'block', fontSize: '0.72rem', marginTop: 4, color: reached ? 'var(--rh-text)' : 'var(--rh-text-3)' }}>
                                  {stop}
                                </small>
                              </div>
                            )
                          })}
                        </div>
                      </div>

                      {/* Latest Note log */}
                      {j.latestUpdate && (
                        <div style={{ background: 'rgba(26,66,138,0.05)', borderRadius: 10, padding: '0.75rem 1rem', marginBottom: '1.25rem' }}>
                          <small style={{ color: 'var(--rh-primary)', fontWeight: 700 }}>
                            Catatan Operasional Terakhir ({getJourneyStatusLabel(j.latestUpdate.status)}):
                          </small>
                          <p style={{ margin: '0.2rem 0 0', fontSize: '0.9rem' }}>{j.latestUpdate.note || 'Tidak ada catatan.'}</p>
                          <small style={{ color: 'var(--rh-text-3)', fontSize: '0.75rem' }}>
                            {formatDate(j.latestUpdate.created_at)} {formatTime(j.latestUpdate.created_at)} WIB
                          </small>
                        </div>
                      )}

                      {/* Status Update Form */}
                      <form
                        onSubmit={e => { e.preventDefault(); updateJourney(j) }}
                        style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem', alignItems: 'end' }}
                      >
                        <label className="rh-input-group" style={{ margin: 0 }}>
                          <span className="rh-label-text">Pilih Status Baru</span>
                          <select
                            className="rh-input"
                            value={draftStatus}
                            onChange={e => setStatusDrafts(curr => ({ ...curr, [j.schedule_id]: e.target.value }))}
                          >
                            <option value={currentStatus}>{getJourneyStatusLabel(currentStatus)} (Saat Ini)</option>
                            {nextStatuses.map(st => (
                              <option key={st} value={st}>{getJourneyStatusLabel(st)}</option>
                            ))}
                          </select>
                        </label>

                        <label className="rh-input-group" style={{ margin: 0 }}>
                          <span className="rh-label-text">Catatan Informasi Penumpang / Stasiun (Opsional)</span>
                          <input
                            className="rh-input"
                            maxLength={500}
                            placeholder="Contoh: Berjalan tepat waktu, jalur peron aman"
                            value={statusNotes[j.schedule_id] || ''}
                            onChange={e => setStatusNotes(curr => ({ ...curr, [j.schedule_id]: e.target.value }))}
                          />
                        </label>

                        <button
                          type="submit"
                          className="rh-btn rh-btn-primary"
                          disabled={updating === j.schedule_id || draftStatus === currentStatus}
                          style={{ minHeight: 44 }}
                        >
                          {updating === j.schedule_id ? <RefreshCw size={16} className="rh-spin" /> : 'Simpan Status'}
                        </button>
                      </form>
                    </article>
                  )
                })
              )}
            </section>
          )}

          {/* ── TAB 5: SERVICES (FOOD ORDERS FIRST, THEN ASSISTANCE & LOST ITEMS) ── */}
          {activeTab === 'services' && (
            <div style={{ display: 'grid', gap: '1.25rem' }}>
              {/* 1. PESANAN MAKANAN */}
              <section className="rh-card" style={{ padding: '1.5rem' }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', marginBottom: '1.25rem' }}>
                  <div>
                    <h2 className="rh-h3" style={{ margin: 0 }}>Pesanan Makanan Penumpang</h2>
                    <p style={{ margin: '0.2rem 0 0', color: 'var(--rh-text-2)', fontSize: '0.88rem' }}>
                      Pesanan makanan dari penumpang untuk diantarkan langsung ke nomor kursi.
                    </p>
                  </div>
                  <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                    <button type="button" className="rh-btn rh-btn-sm rh-btn-secondary" onClick={handleExportFoodOrdersCSV}>
                      <Download size={14} /> Unduh Rekap (Excel)
                    </button>
                    <div style={{ display: 'flex', gap: '0.25rem', flexWrap: 'wrap' }}>
                      {[
                        { id: 'all', label: 'Semua' },
                        { id: 'pending', label: 'Baru' },
                        { id: 'confirmed', label: 'Dikonfirmasi' },
                        { id: 'preparing', label: 'Disiapkan' },
                        { id: 'on_the_way', label: 'Diantar' },
                        { id: 'completed', label: 'Selesai' },
                      ].map(st => (
                        <button
                          key={st.id}
                          type="button"
                          className={`rh-btn rh-btn-sm ${orderFilter === st.id ? 'rh-btn-primary' : 'rh-btn-ghost'}`}
                          onClick={() => setOrderFilter(st.id)}
                        >
                          {st.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {foodOrders.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '2.5rem 1rem', color: 'var(--rh-text-2)' }}>
                    <Utensils size={40} style={{ margin: '0 auto 0.75rem', opacity: 0.4 }} />
                    <p style={{ margin: 0 }}>Belum ada pesanan makanan masuk untuk kereta tugas Anda.</p>
                  </div>
                ) : (
                  <div style={{ display: 'grid', gap: '1rem' }}>
                    {foodOrders
                      .filter(o => orderFilter === 'all' || o.status === orderFilter)
                      .map(order => {
                        const relatedJourney = journeys.find(j => j.schedule_id === order.schedule_id)
                        const trainStatus = relatedJourney?.schedules?.status || order.schedules?.status || 'scheduled'
                        const isTrainDeparted = trainStatus === 'departed'
                        return (
                        <article key={order.id} style={{ border: '1px solid var(--rh-border)', borderRadius: 12, padding: '1.15rem', background: 'var(--rh-surface)' }}>
                          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', marginBottom: '0.75rem' }}>
                            <div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                <strong style={{ fontSize: '1.05rem', color: 'var(--rh-primary)' }}>{order.order_code}</strong>
                                <span style={{ padding: '0.2rem 0.6rem', borderRadius: 999, fontSize: '0.75rem', fontWeight: 700, background: order.status === 'completed' ? 'var(--rh-success-light)' : 'var(--rh-accent-light)', color: order.status === 'completed' ? 'var(--rh-success)' : 'var(--rh-accent-dark)' }}>
                                  {order.status.replace('_', ' ')}
                                </span>
                              </div>
                              <span style={{ fontSize: '0.88rem', color: 'var(--rh-text-2)' }}>
                                Penumpang: <b>{order.passengers?.full_name || 'Penumpang'}</b> · Kursi: <strong style={{ color: 'var(--rh-primary)' }}>{order.seats?.seat_number || '-'}</strong>
                              </span>
                            </div>

                            <div style={{ textAlign: 'right' }}>
                              <strong style={{ fontSize: '1.1rem', color: 'var(--rh-text)' }}>{formatIDR(order.total_amount)}</strong>
                              <small style={{ display: 'block', color: 'var(--rh-text-3)', fontSize: '0.75rem' }}>{formatTime(order.created_at)} WIB</small>
                            </div>
                          </div>

                          <div style={{ background: '#fff', border: '1px solid var(--rh-border)', borderRadius: 8, padding: '0.65rem 0.9rem', marginBottom: '0.85rem' }}>
                            <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--rh-text-2)', marginBottom: '0.35rem' }}>Menu Dipesan:</div>
                            {order.food_order_items?.map((item, idx) => (
                              <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', padding: '0.15rem 0' }}>
                                <span>{item.quantity}x {item.food_products?.name || 'Menu Kereta'}</span>
                                <span>{formatIDR(item.unit_price * item.quantity)}</span>
                              </div>
                            ))}
                            {order.note && (
                              <small style={{ display: 'block', marginTop: '0.4rem', color: 'var(--rh-accent-dark)', fontStyle: 'italic' }}>
                                Catatan: &quot;{order.note}&quot;
                              </small>
                            )}
                          </div>

                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center', justifyContent: 'space-between' }}>
                            {!isTrainDeparted && ['confirmed', 'preparing', 'on_the_way'].includes(order.status) ? (
                              <span style={{ fontSize: '0.78rem', color: '#b45309', background: '#fef3c7', border: '1px solid #fde68a', padding: '0.3rem 0.65rem', borderRadius: 8, fontWeight: 600 }}>
                                Kereta belum berangkat — makanan baru bisa disiapkan setelah status kereta Berangkat.
                              </span>
                            ) : <span />}
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                              {order.status === 'pending' && (
                                <button type="button" className="rh-btn rh-btn-primary rh-btn-sm" onClick={() => updateOrderStatus(order.id, 'confirmed')}>
                                  Konfirmasi Pesanan
                                </button>
                              )}
                              {order.status === 'confirmed' && (
                                <button
                                  type="button"
                                  className="rh-btn rh-btn-primary rh-btn-sm"
                                  disabled={!isTrainDeparted}
                                  title={!isTrainDeparted ? 'Tunggu sampai kereta berangkat' : ''}
                                  onClick={() => updateOrderStatus(order.id, 'preparing')}
                                >
                                  Mulai Siapkan
                                </button>
                              )}
                              {order.status === 'preparing' && (
                                <button
                                  type="button"
                                  className="rh-btn rh-btn-accent rh-btn-sm"
                                  disabled={!isTrainDeparted}
                                  title={!isTrainDeparted ? 'Tunggu sampai kereta berangkat' : ''}
                                  onClick={() => updateOrderStatus(order.id, 'on_the_way')}
                                >
                                  Antar ke Kursi
                                </button>
                              )}
                              {order.status === 'on_the_way' && (
                                <button
                                  type="button"
                                  className="rh-btn rh-btn-success rh-btn-sm"
                                  disabled={!isTrainDeparted}
                                  title={!isTrainDeparted ? 'Tunggu sampai kereta berangkat' : ''}
                                  onClick={() => updateOrderStatus(order.id, 'completed')}
                                >
                                  Selesai Diantar
                                </button>
                              )}
                            </div>
                          </div>
                        </article>
                        )
                      })}
                  </div>
                )}
              </section>

              {/* 2. LAPORAN BANTUAN */}
              <section className="rh-card" style={{ padding: '1.5rem' }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', marginBottom: '1.25rem' }}>
                  <div>
                    <h2 className="rh-h3" style={{ margin: 0 }}>Permintaan Bantuan Penumpang</h2>
                    <p style={{ margin: '0.2rem 0 0', color: 'var(--rh-text-2)', fontSize: '0.88rem' }}>
                      Permintaan bantuan kursi roda, lansia, ibu hamil, medis, atau kendala di dalam gerbong.
                    </p>
                  </div>
                  <span className="rh-badge rh-badge-secondary">{assistanceReports.length} Laporan</span>
                </div>

                {assistanceReports.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '2rem 1rem', color: 'var(--rh-text-2)' }}>
                    <HelpingHand size={36} style={{ margin: '0 auto 0.65rem', opacity: 0.4 }} />
                    <p style={{ margin: 0 }}>Tidak ada permintaan bantuan yang menunggu.</p>
                  </div>
                ) : (
                  <div style={{ display: 'grid', gap: '1rem' }}>
                    {assistanceReports.map(rep => (
                      <article key={rep.id} style={{ border: '1px solid var(--rh-border)', borderRadius: 12, padding: '1.15rem', background: 'var(--rh-surface)' }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '0.75rem', marginBottom: '0.5rem' }}>
                          <div>
                            <strong style={{ fontSize: '1rem' }}>{rep.title || 'Laporan Bantuan'}</strong>
                            <div style={{ fontSize: '0.85rem', color: 'var(--rh-text-2)' }}>
                              Pemohon: <b>{rep.passenger_name}</b> · Booking: <span className="rh-mono">{rep.bookings?.booking_code || '-'}</span>
                            </div>
                          </div>
                          <span style={{ fontSize: '0.8rem', padding: '0.2rem 0.6rem', borderRadius: 999, fontWeight: 700, background: rep.status === 'resolved' ? 'var(--rh-success-light)' : 'var(--rh-warning-light)', color: rep.status === 'resolved' ? 'var(--rh-success)' : 'var(--rh-warning)' }}>
                            {rep.status}
                          </span>
                        </div>

                        <p style={{ margin: '0.5rem 0', fontSize: '0.9rem', color: 'var(--rh-text)' }}>
                          {rep.description}
                        </p>

                        {rep.response_note && (
                          <div style={{ background: '#fff', border: '1px solid var(--rh-border)', padding: '0.5rem 0.75rem', borderRadius: 8, fontSize: '0.82rem', marginBottom: '0.75rem' }}>
                            <span style={{ color: 'var(--rh-primary)', fontWeight: 700 }}>Respon Petugas: </span>
                            {rep.response_note}
                          </div>
                        )}

                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center', borderTop: '1px solid var(--rh-border)', paddingTop: '0.75rem' }}>
                          <input
                            className="rh-input rh-input-sm"
                            style={{ flex: '1 1 200px' }}
                            placeholder="Catatan tindak lanjut…"
                            value={reportNoteInputs[rep.id] || ''}
                            onChange={e => setReportNoteInputs(curr => ({ ...curr, [rep.id]: e.target.value }))}
                          />
                          {rep.status === 'pending' && (
                            <button type="button" className="rh-btn rh-btn-primary rh-btn-sm" onClick={() => updateReportStatus(rep.id, 'in_progress')}>
                              Tindak Lanjuti
                            </button>
                          )}
                          {rep.status !== 'resolved' && (
                            <button type="button" className="rh-btn rh-btn-secondary rh-btn-sm" onClick={() => updateReportStatus(rep.id, 'resolved')}>
                              Selesaikan Bantuan
                            </button>
                          )}
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </section>

              {/* 3. BARANG HILANG / TERTINGGAL */}
              <section className="rh-card" style={{ padding: '1.5rem' }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', marginBottom: '1.25rem' }}>
                  <div>
                    <h2 className="rh-h3" style={{ margin: 0 }}>Barang Hilang / Tertinggal</h2>
                    <p style={{ margin: '0.2rem 0 0', color: 'var(--rh-text-2)', fontSize: '0.88rem' }}>
                      Daftar laporan barang penumpang yang tertinggal di gerbong atau stasiun.
                    </p>
                  </div>
                  <span className="rh-badge rh-badge-primary">{lostFoundReports.length} Laporan</span>
                </div>

                {lostFoundReports.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '2rem 1rem', color: 'var(--rh-text-2)' }}>
                    <PackageSearch size={36} style={{ margin: '0 auto 0.65rem', opacity: 0.4 }} />
                    <p style={{ margin: 0 }}>Belum ada laporan barang hilang.</p>
                  </div>
                ) : (
                  <div style={{ display: 'grid', gap: '1rem' }}>
                    {lostFoundReports.map(rep => (
                      <article key={rep.id} style={{ border: '1px solid var(--rh-border)', borderRadius: 12, padding: '1.15rem', background: 'var(--rh-surface)' }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '0.75rem', marginBottom: '0.4rem' }}>
                          <div>
                            <strong style={{ fontSize: '1rem' }}>{rep.title || 'Barang Tertinggal'}</strong>
                            <div style={{ fontSize: '0.85rem', color: 'var(--rh-text-2)' }}>
                              Pelapor: <b>{rep.passenger_name}</b> · Booking: <span className="rh-mono">{rep.bookings?.booking_code || '-'}</span>
                            </div>
                          </div>
                          <span style={{ fontSize: '0.8rem', padding: '0.2rem 0.6rem', borderRadius: 999, fontWeight: 700, background: rep.status === 'resolved' ? 'var(--rh-success-light)' : 'var(--rh-warning-light)', color: rep.status === 'resolved' ? 'var(--rh-success)' : 'var(--rh-warning)' }}>
                            {rep.status}
                          </span>
                        </div>

                        <p style={{ margin: '0.5rem 0', fontSize: '0.9rem' }}>{rep.description}</p>

                        {rep.response_note && (
                          <div style={{ background: '#fff', border: '1px solid var(--rh-border)', padding: '0.5rem 0.75rem', borderRadius: 8, fontSize: '0.82rem', marginBottom: '0.75rem' }}>
                            <span style={{ color: 'var(--rh-primary)', fontWeight: 700 }}>Status Penyimpanan: </span>
                            {rep.response_note}
                          </div>
                        )}

                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center', borderTop: '1px solid var(--rh-border)', paddingTop: '0.75rem' }}>
                          <input
                            className="rh-input rh-input-sm"
                            style={{ flex: '1 1 200px' }}
                            placeholder="Lokasi penyimpanan / respons (mis. disimpan di Pos Keamanan)…"
                            value={reportNoteInputs[rep.id] || ''}
                            onChange={e => setReportNoteInputs(curr => ({ ...curr, [rep.id]: e.target.value }))}
                          />
                          {rep.status !== 'resolved' && (
                            <button type="button" className="rh-btn rh-btn-success rh-btn-sm" onClick={() => updateReportStatus(rep.id, 'resolved')}>
                              Tandai Ditemukan &amp; Disimpan
                            </button>
                          )}
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* ── TAB 8: NOTIFICATIONS ────────────────────────────────────────── */}
          {activeTab === 'notifications' && (
            <section className="rh-card" style={{ padding: '1.5rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1.25rem' }}>
                <div>
                  <h2 className="rh-h3" style={{ margin: 0 }}>Info Tugas &amp; Pengumuman</h2>
                  <p style={{ margin: '0.2rem 0 0', color: 'var(--rh-text-2)', fontSize: '0.88rem' }}>
                    Catatan penting, info keselamatan, dan pemberitahuan tugas hari ini.
                  </p>
                </div>
                {staffNotifs.length > 0 && (
                  <button
                    type="button"
                    className="rh-btn rh-btn-ghost rh-btn-sm"
                    style={{ color: 'var(--rh-danger)' }}
                    onClick={() => {
                      setStaffNotifs([])
                      toast.success('Semua pemberitahuan telah dibersihkan.')
                    }}
                  >
                    <Trash2 size={14} /> Hapus Semua
                  </button>
                )}
              </div>

              <div style={{ display: 'grid', gap: '0.9rem' }}>
                {staffNotifs.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '2.5rem 1rem', color: 'var(--rh-text-2)' }}>
                    <Bell size={32} style={{ opacity: 0.3, margin: '0 auto 0.5rem', display: 'block' }} />
                    <strong style={{ display: 'block', fontSize: '0.95rem' }}>Belum ada pemberitahuan baru</strong>
                    <small>Seluruh instruksi atau pengumuman tugas telah dibersihkan.</small>
                  </div>
                ) : (
                  staffNotifs.map(notif => (
                    <article key={notif.id} style={{ position: 'relative', padding: '1rem', borderRadius: 12, border: '1px solid var(--rh-border)', background: 'var(--rh-surface)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                          <strong style={{ fontSize: '0.95rem' }}>{notif.title}</strong>
                          <span className="rh-badge rh-badge-primary">{notif.level}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setStaffNotifs(prev => prev.filter(n => n.id !== notif.id))
                            toast.success('Pemberitahuan berhasil dihapus.')
                          }}
                          title="Hapus pemberitahuan"
                          aria-label="Hapus pemberitahuan"
                          style={{
                            background: 'transparent',
                            border: 'none',
                            color: 'var(--rh-text-3)',
                            cursor: 'pointer',
                            padding: '4px',
                            borderRadius: '6px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            transition: 'color 0.15s ease',
                          }}
                          onMouseEnter={e => { e.currentTarget.style.color = 'var(--rh-danger)' }}
                          onMouseLeave={e => { e.currentTarget.style.color = 'var(--rh-text-3)' }}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                      <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--rh-text-2)' }}>{notif.desc}</p>
                      <small style={{ display: 'block', marginTop: '0.4rem', color: 'var(--rh-text-3)', fontSize: '0.75rem' }}>{notif.time}</small>
                    </article>
                  ))
                )}
              </div>
            </section>
          )}

    </OperationalDashboardShell>
  )
}

export default function StaffDashboard() {
  return (
    <Suspense fallback={
      <div style={{ minHeight: '100vh', background: 'var(--rh-surface)', display: 'grid', placeItems: 'center' }}>
        <div className="rh-card" style={{ padding: '2rem', textAlign: 'center' }}>
          <div className="rh-spin" style={{ width: 36, height: 36, border: '3px solid var(--rh-border)', borderTopColor: 'var(--rh-primary)', borderRadius: '50%', margin: '0 auto 1rem' }} />
          <strong>Memuat Dashboard Petugas…</strong>
        </div>
      </div>
    }>
      <StaffDashboardContent />
    </Suspense>
  )
}
