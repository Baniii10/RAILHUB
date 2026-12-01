'use client'

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import {
  Activity,
  AlertCircle,
  ArrowUpDown,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleDollarSign,
  ClipboardList,
  Clock3,
  Copy,
  Download,
  Edit2,
  Eye,
  FileText,
  Filter,
  Grid,
  Info,
  LayoutDashboard,
  LogIn,
  MapPin,
  Megaphone,
  Navigation,
  Plus,
  Printer,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  TicketCheck,
  Train,
  Trash2,
  UserCheck,
  UserRound,
  Users,
  Utensils,
  X,
  XCircle,
} from 'lucide-react'
import toast from 'react-hot-toast'
import OperationalDashboardShell from '@/components/layout/OperationalDashboardShell'
import StaffServiceDesk from '@/components/services/StaffServiceDesk'
import LiveRoleClock from '@/components/ui/LiveRoleClock'
import { useAuth } from '@/contexts/AuthContext'
import { useConfirm } from '@/contexts/ConfirmDialogContext'
import { createClient } from '@/lib/supabase/client'
import { formatDate, formatIDR, formatTime } from '@/lib/utils/formatters'
import { exportStyledExcel } from '@/lib/utils/exportReport'
import { getJourneyStatusLabel, JOURNEY_STATUSES } from '@/lib/operations/journey-status'
import { isRealUserAccount, getAccountTypeInfo } from '@/lib/utils/account-detector'
import { PRE_BUNDLED_STAFF, getBundledStaffForTrain, DEFAULT_STAFF_PASSWORD } from '@/lib/data/staffAccounts'
import { DonutProgress, HorizontalBarChart, SegmentedStatusBar } from '@/components/ui/OperationalCharts'
import {
  AdminFilterBar,
  AdminPagination,
  AdminSegmentedFilter,
  AdminTableRegion,
  usePagination,
} from '@/components/ui/AdminDataControls'

const bookingStatusLabels = {
  pending: 'Menunggu pembayaran',
  paid: 'Terbayar',
  cancelled: 'Dibatalkan',
  expired: 'Kedaluwarsa',
  refunded: 'Dikembalikan',
}

const statusColors = {
  scheduled: ['var(--rh-info-light)', 'var(--rh-info)'],
  boarding: ['var(--rh-warning-light)', 'var(--rh-warning)'],
  departed: ['var(--rh-primary-light)', 'var(--rh-primary)'],
  arrived: ['var(--rh-success-light)', 'var(--rh-success)'],
  delayed: ['var(--rh-warning-light)', 'var(--rh-warning)'],
  cancelled: ['var(--rh-danger-light)', 'var(--rh-danger)'],
  pending: ['var(--rh-warning-light)', 'var(--rh-warning)'],
  paid: ['var(--rh-success-light)', 'var(--rh-success)'],
  expired: ['var(--rh-surface-2)', 'var(--rh-text-2)'],
  refunded: ['var(--rh-info-light)', 'var(--rh-info)'],
}

function StatusBadge({ status, label }) {
  const [background, color] = statusColors[status] || ['var(--rh-surface-2)', 'var(--rh-text-2)']
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', borderRadius: 999, padding: '0.2rem 0.6rem', background, color, fontSize: '0.78rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
      {label || getJourneyStatusLabel(status)}
    </span>
  )
}

function jakartaDateInputValue(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

function addDateDays(dateValue, days) {
  const [year, month, day] = dateValue.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day + days))
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
}

function toJakartaDateKey(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return jakartaDateInputValue(d)
}

function getTripOperationalCategory(schedule, nowTime = new Date()) {
  const status = schedule.status
  const depTime = new Date(schedule.departure_time)
  const arrTime = new Date(schedule.arrival_time)

  if (status === 'cancelled') return 'cancelled'
  if (status === 'arrived' || arrTime < nowTime) {
    return 'sudah_jalan'
  }
  if (status === 'departed' || status === 'boarding' || (depTime <= nowTime && arrTime >= nowTime)) {
    return 'sedang_jalan'
  }
  return 'belum_jalan'
}

// Clean Top Navigation (All Roles & Services Connected)
const getAdminMenuGroups = ({ unassignedCount, pendingServicesCount }) => [
  {
    items: [
      { id: 'overview', label: 'Ringkasan', icon: LayoutDashboard },
      { id: 'journeys', label: 'Perjalanan', icon: CalendarDays },
      { id: 'services', label: 'Layanan', icon: Utensils, badge: pendingServicesCount || 0, badgeColor: '#ea580c' },
      { id: 'staff', label: 'Petugas', icon: ShieldCheck, badge: unassignedCount || 0, badgeColor: '#f59e0b' },
      { id: 'trains', label: 'Master Data', icon: Train },
      { id: 'finance', label: 'Transaksi', icon: CircleDollarSign },
    ],
  },
]

function AdminDashboardContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { user, profile, loading: authLoading } = useAuth()
  const { confirm } = useConfirm()

  const validTabs = useMemo(() => ['overview', 'journeys', 'services', 'staff', 'trains', 'routes', 'stations', 'finance', 'bookings', 'users'], [])
  const tabQuery = searchParams.get('tab')
  const initialTab = (tabQuery && validTabs.includes(tabQuery)) ? tabQuery : 'overview'

  const [activeTab, setActiveTabState] = useState(initialTab)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  // Sync tab with URL
  const setActiveTab = useCallback((newTab) => {
    setActiveTabState(newTab)
    const url = newTab === 'overview' ? '/dashboard/admin' : `/dashboard/admin?tab=${newTab}`
    window.history.replaceState(null, '', url)
  }, [])

  useEffect(() => {
    if (tabQuery && validTabs.includes(tabQuery) && tabQuery !== activeTab) {
      setActiveTabState(tabQuery)
    } else if (!tabQuery && activeTab !== 'overview') {
      setActiveTabState('overview')
    }
  }, [tabQuery, activeTab, validTabs])

  // Core Data States
  const [stats, setStats] = useState({
    passengers: 0,
    bookings: 0,
    trains: 0,
    stations: 0,
    revenue: 0,
    activeSchedules: 0,
    sedangJalan: 0,
    sudahJalan: 0,
    belumJalan: 0,
  })
  const [stations, setStations] = useState([])
  const [trains, setTrains] = useState([])
  const [routes, setRoutes] = useState([])
  const [schedules, setSchedules] = useState([])
  const [fares, setFares] = useState([])
  const [bookings, setBookings] = useState([])
  const [usersList, setUsersList] = useState([])
  const [assignments, setAssignments] = useState([])
  const [staffUsers, setStaffUsers] = useState([])
  const [adminFoodOrders, setAdminFoodOrders] = useState([])
  const [adminReports, setAdminReports] = useState([])

  // Dynamic Journeys & Staff Assignment Schedules
  const [journeySchedules, setJourneySchedules] = useState([])
  const [journeysLoading, setJourneysLoading] = useState(false)
  const [assignableSchedules, setAssignableSchedules] = useState([])
  const [realBookingsLookup, setRealBookingsLookup] = useState(new Set())
  const [realStaffLookup, setRealStaffLookup] = useState(new Set())
  const [bookingPaxCountLookup, setBookingPaxCountLookup] = useState(new Map())
  const [assignmentsLookup, setAssignmentsLookup] = useState(new Map())

  // Fast Lookup Refs to prevent re-creation cascading
  const realBookingsRef = useRef(new Set())
  const realStaffRef = useRef(new Set())
  const bookingPaxRef = useRef(new Map())
  const assignmentsRef = useRef(new Map())

  // Journeys Filter States
  const [journeyStatusFilter, setJourneyStatusFilter] = useState('all') // 'all' | 'sedang_jalan' | 'belum_jalan' | 'sudah_jalan'
  const todayDefaultStr = useMemo(() => jakartaDateInputValue(), [])
  const [journeyDateFrom, setJourneyDateFrom] = useState(todayDefaultStr)
  const [journeyDateTo, setJourneyDateTo] = useState('2026-12-25')
  const [journeySearch, setJourneySearch] = useState('')
  const [onlyRealAccountsFilter, setOnlyRealAccountsFilter] = useState(false)
  const [selectedCarriageIdx, setSelectedCarriageIdx] = useState(1)

  // Manifest Modal State
  const [manifestModalOpen, setManifestModalOpen] = useState(false)
  const [manifestLoading, setManifestLoading] = useState(false)
  const [selectedScheduleForManifest, setSelectedScheduleForManifest] = useState(null)
  const [manifestData, setManifestData] = useState(null)

  // Quick Staff Creation State
  const [staffModalOpen, setStaffModalOpen] = useState(false)
  const [creatingStaff, setCreatingStaff] = useState(false)
  const [newStaffEmail, setNewStaffEmail] = useState('')
  const [newStaffPassword, setNewStaffPassword] = useState('petugas123')
  const [newStaffName, setNewStaffName] = useState('')
  const [newStaffType, setNewStaffType] = useState('conductor') // 'conductor' | 'gate'
  const [newStaffStationId, setNewStaffStationId] = useState('')
  const [newStaffScheduleId, setNewStaffScheduleId] = useState('')
  const [createdStaffCredential, setCreatedStaffCredential] = useState(null)
  const [staffTabFilter, setStaffTabFilter] = useState('all') // 'all' | 'conductor' | 'gate'
  const [staffSearchQuery, setStaffSearchQuery] = useState('')

  // Add Train Modal State
  const [trainModalOpen, setTrainModalOpen] = useState(false)
  const [addingTrain, setAddingTrain] = useState(false)
  const [newTrainName, setNewTrainName] = useState('')
  const [newTrainNumber, setNewTrainNumber] = useState('')
  const [newTrainClass, setNewTrainClass] = useState('Eksekutif & Luxury')
  const [newTrainLoco, setNewTrainLoco] = useState('CC 206 GE (General Electric)')
  const [newTrainFormation, setNewTrainFormation] = useState('8 Gerbong Eksekutif + 1 Kereta Makan + 1 Kereta Pembangkit')
  const [newTrainRules, setNewTrainRules] = useState('Kecepatan maks 120 km/jam. Toleransi bagasi 20kg per penumpang. Larangan merokok di seluruh gerbong.')

  // Add Route Modal State
  const [routeModalOpen, setRouteModalOpen] = useState(false)
  const [addingRoute, setAddingRoute] = useState(false)
  const [newRouteName, setNewRouteName] = useState('')
  const [newRouteOriginId, setNewRouteOriginId] = useState('')
  const [newRouteDestId, setNewRouteDestId] = useState('')
  const [newRouteDistance, setNewRouteDistance] = useState(450)
  const [newRouteDuration, setNewRouteDuration] = useState(360)

  // Add Station State
  const [stationModalOpen, setStationModalOpen] = useState(false)
  const [addingStation, setAddingStation] = useState(false)
  const [newStationCode, setNewStationCode] = useState('')
  const [newStationName, setNewStationName] = useState('')
  const [newStationCity, setNewStationCity] = useState('')
  const [newStationProvince, setNewStationProvince] = useState('DKI Jakarta')
  const [stationSearch, setStationSearch] = useState('')
  const [stationProvinceFilter, setStationProvinceFilter] = useState('all')

  // Master Data Filters (Trains & Routes)
  const [trainSearch, setTrainSearch] = useState('')
  const [trainClassFilter, setTrainClassFilter] = useState('all')
  const [routeSearch, setRouteSearch] = useState('')

  // Staff Sub-Tabs & Assignment State
  const [staffSubTab, setStaffSubTab] = useState('catalog') // 'catalog' | 'assignments' | 'accounts'
  const [assignmentFormOpen, setAssignmentFormOpen] = useState(false)
  const [assignmentSearch, setAssignmentSearch] = useState('')
  const [staffAccountSearch, setStaffAccountSearch] = useState('')
  const [staffAccountTypeFilter, setStaffAccountTypeFilter] = useState('all')
  const [selectedStaffId, setSelectedStaffId] = useState('')
  const [selectedScheduleId, setSelectedScheduleId] = useState('')
  const [assigning, setAssigning] = useState(false)

  // Financial Report State & Transaction Filters
  const [financialData, setFinancialData] = useState({
    ticketRevenue: 0,
    foodRevenue: 0,
    refundDeductions: 0,
    netRevenue: 0,
    totalBookings: 0,
    transactions: [],
  })
  const [financialLoading, setFinancialLoading] = useState(false)
  const [financialCategoryFilter, setFinancialCategoryFilter] = useState('all')
  const [financialSearch, setFinancialSearch] = useState('')
  const [financialStatusFilter, setFinancialStatusFilter] = useState('all')
  const [financialMethodFilter, setFinancialMethodFilter] = useState('all')
  const [financialDatePreset, setFinancialDatePreset] = useState('all') // 'all' | 'today' | '7d' | '30d' | 'custom'
  const [financialDateFrom, setFinancialDateFrom] = useState('')
  const [financialDateTo, setFinancialDateTo] = useState('')

  // Search & Filters in Bookings, Users, Manifest
  const [bookingSearch, setBookingSearch] = useState('')
  const [bookingStatusFilter, setBookingStatusFilter] = useState('all')
  const [bookingDateFrom, setBookingDateFrom] = useState('')
  const [bookingDateTo, setBookingDateTo] = useState('')
  const [userSearch, setUserSearch] = useState('')
  const [userRoleFilter, setUserRoleFilter] = useState('all')
  const [manifestSearch, setManifestSearch] = useState('')

  // Staff Catalog & Auto-bundling
  const [autoBundling, setAutoBundling] = useState(false)

  // Auto-bundle all schedules in database with staff
  const handleAutoBundleAllStaff = async () => {
    const confirmed = await confirm({
      title: 'Auto-Paketkan Seluruh Perjalanan KA?',
      message: 'Sistem akan mendaftarkan penugasan kondektur j01-j20 ke seluruh jadwal perjalanan kereta api yang aktif di database secara massal.',
      confirmText: 'Mulai Paketkan',
    })
    if (!confirmed) return

    setAutoBundling(true)
    try {
      const res = await fetch('/api/admin/auto-bundle-staff', { method: 'POST' })
      const json = await res.json()
      if (json.success) {
        toast.success(json.message || 'Berhasil memaketkan jadwal dengan petugas!')
        await loadAdminData()
      } else {
        toast.error(json.error || 'Gagal memaketkan jadwal.')
      }
    } catch (err) {
      toast.error(`Terjadi kesalahan: ${err.message}`)
    } finally {
      setAutoBundling(false)
    }
  }

  // Quick switch login as staff account for instant testing
  const handleQuickLoginAsStaff = async (staffEmail, staffPassword) => {
    const confirmed = await confirm({
      title: 'Beralih ke Akun Petugas?',
      message: `Anda akan keluar dari sesi Admin dan masuk sebagai ${staffEmail} (Password: ${staffPassword || DEFAULT_STAFF_PASSWORD}) ke Dashboard Petugas (/dashboard/staff). Lanjutkan?`,
      confirmText: 'Masuk Sebagai Petugas',
    })
    if (!confirmed) return

    try {
      const supabase = createClient()
      await supabase.auth.signOut()
      const { error: loginErr } = await supabase.auth.signInWithPassword({
        email: staffEmail,
        password: staffPassword || DEFAULT_STAFF_PASSWORD,
      })
      if (loginErr) throw loginErr
      toast.success(`Berhasil masuk sebagai ${staffEmail}!`)
      window.location.href = '/dashboard/staff'
    } catch (err) {
      toast.error(`Gagal beralih akun: ${err.message}`)
    }
  }


  // Auto-generate next suggested staff email (e.g. j01@gmail.com, j02@gmail.com)
  const suggestNextStaffEmail = useCallback(() => {
    const existing = usersList
      .map(u => u.email?.toLowerCase() || '')
      .filter(e => /^j\d+@gmail\.com$/.test(e))
    let highest = 0
    for (const e of existing) {
      const num = parseInt(e.replace('j', '').replace('@gmail.com', ''), 10)
      if (num > highest) highest = num
    }
    const nextNum = String(highest + 1).padStart(2, '0')
    const email = `j${nextNum}@gmail.com`
    setNewStaffEmail(email)
    setNewStaffName(`Petugas Operasional J${nextNum}`)
    setNewStaffPassword('petugas123')
  }, [usersList])

  // Authentication gate
  useEffect(() => {
    if (!authLoading && !user) {
      router.replace('/auth/login?next=%2Fdashboard%2Fadmin')
    } else if (!authLoading && profile?.role && profile.role !== 'admin') {
      router.replace(
        profile.role === 'conductor' || profile.role === 'gate' || profile.role === 'staff'
          ? '/dashboard/staff'
          : '/dashboard/passenger'
      )
    }
  }, [authLoading, profile?.role, router, user])

  // Main Data Loading
  const loadAdminData = useCallback(async () => {
    if (!user || profile?.role !== 'admin') return
    setLoading(true)
    setError('')

    try {
      const supabase = createClient()
      const todayStr = jakartaDateInputValue()

      // Fetch base resources in parallel
      const [
        statsRes,
        stationsRes,
        trainsRes,
        routesRes,
        todaySchedulesRes,
        assignableRes,
        faresRes,
        bookingsRes,
        profilesRes,
        assignmentsRes,
        foodOrdersRes,
        passengerReportsRes,
      ] = await Promise.all([
        supabase.rpc('get_admin_dashboard_stats'),
        supabase.from('stations').select('id, code, name, city, province').order('name'),
        supabase.from('trains').select('id, name, train_number, operator, service_class, description').order('name'),
        supabase.from('routes').select('id, name, distance_km, origin_station_id, destination_station_id').order('name'),
        supabase
          .from('schedules')
          .select('id, status, departure_time, arrival_time, note, trains(id, name, train_number, service_class), routes(id, name, distance_km)')
          .gte('departure_time', `${todayStr}T00:00:00+07:00`)
          .lte('departure_time', `${todayStr}T23:59:59+07:00`)
          .order('departure_time', { ascending: true }),
        supabase
          .from('schedules')
          .select('id, status, departure_time, arrival_time, trains(name, train_number), routes(name)')
          .gt('departure_time', new Date().toISOString())
          .eq('status', 'scheduled')
          .order('departure_time', { ascending: true })
          .limit(100),
        supabase.from('fares').select('id, schedule_id, carriage_class, price, currency, schedules(routes(name))').order('price'),
        supabase
          .from('bookings')
          .select('id, booking_code, user_id, schedule_id, total_amount, status, created_at, schedules(id, departure_time, trains(name, train_number), routes(name))')
          .order('created_at', { ascending: false })
          .limit(300),
        supabase.from('profiles').select('id, full_name, email, role, staff_type, station_id, phone_number, created_at').order('created_at', { ascending: false }),
        supabase
          .from('staff_assignments')
          .select('id, staff_id, schedule_id, profiles!staff_assignments_staff_id_fkey(id, full_name, email, role), schedules(departure_time, trains(name, train_number), routes(name))')
          .order('created_at', { ascending: false }),
        supabase
          .from('food_orders')
          .select('id, order_code, status, total_amount, created_at, passengers(full_name), seats(seat_number)')
          .order('created_at', { ascending: false })
          .limit(50),
        supabase
          .from('passenger_reports')
          .select('id, category, title, description, status, passenger_name, created_at')
          .order('created_at', { ascending: false })
          .limit(50),
      ])

      const failedResult = [stationsRes, trainsRes, routesRes, todaySchedulesRes, assignableRes, faresRes, bookingsRes, profilesRes, assignmentsRes].find(
        r => r.error
      )
      if (failedResult) throw failedResult.error

      const allProfiles = profilesRes.data || []
      const profilesById = new Map(allProfiles.map(p => [p.id, p]))

      // Map bookings with user profile
      const mappedBookings = (bookingsRes.data || []).map(b => ({
        ...b,
        profiles: profilesById.get(b.user_id) || null,
        isRealAccount: isRealUserAccount(profilesById.get(b.user_id)?.email),
      }))

      // Map assignments
      const mappedAssignments = assignmentsRes.data || []

      // Create lookup sets for schedules with real passenger bookings or real staff
      const scheduleWithRealBookings = new Set()
      const scheduleBookingPaxCount = new Map()

      for (const b of mappedBookings) {
        const sId = b.schedule_id || b.schedules?.id
        if (sId) {
          if (b.status !== 'cancelled' && b.status !== 'expired') {
            scheduleBookingPaxCount.set(sId, (scheduleBookingPaxCount.get(sId) || 0) + 1)
          }
          if (b.isRealAccount && b.status !== 'cancelled' && b.status !== 'expired') {
            scheduleWithRealBookings.add(sId)
          }
        }
      }

      const scheduleWithRealStaff = new Set()
      const scheduleAssignmentsMap = new Map()

      for (const a of mappedAssignments) {
        if (a.schedule_id) {
          const sId = a.schedule_id
          const list = scheduleAssignmentsMap.get(sId) || []
          list.push(a)
          scheduleAssignmentsMap.set(sId, list)
          if (isRealUserAccount(a.profiles?.email)) {
            scheduleWithRealStaff.add(sId)
          }
        }
      }

      bookingPaxRef.current = scheduleBookingPaxCount
      assignmentsRef.current = scheduleAssignmentsMap
      realBookingsRef.current = scheduleWithRealBookings
      realStaffRef.current = scheduleWithRealStaff

      setRealBookingsLookup(scheduleWithRealBookings)
      setRealStaffLookup(scheduleWithRealStaff)
      setBookingPaxCountLookup(scheduleBookingPaxCount)
      setAssignmentsLookup(scheduleAssignmentsMap)

      // Categorize operational schedules for today
      const now = new Date()
      let sedangCount = 0
      let sudahCount = 0
      let belumCount = 0

      const processedTodaySchedules = (todaySchedulesRes.data || []).map(sch => {
        const category = getTripOperationalCategory(sch, now)
        if (category === 'sedang_jalan') sedangCount++
        else if (category === 'sudah_jalan') sudahCount++
        else if (category === 'belum_jalan') belumCount++

        const hasRealPassenger = scheduleWithRealBookings.has(sch.id)
        const hasRealStaff = scheduleWithRealStaff.has(sch.id)
        const hasRealAccount = hasRealPassenger || hasRealStaff

        let assignedStaff = scheduleAssignmentsMap.get(sch.id) || []
        if (assignedStaff.length === 0) {
          const bundled = getBundledStaffForTrain(sch.trains?.name)
          if (bundled) {
            assignedStaff = [{
              id: `bundled-${sch.id}-${bundled.num}`,
              isBundled: true,
              profiles: {
                full_name: bundled.fullName,
                email: bundled.email,
                role: bundled.role,
                staff_type: bundled.staffType,
              },
            }]
          }
        }

        return {
          ...sch,
          tripCategory: category,
          paxCount: scheduleBookingPaxCount.get(sch.id) || 0,
          assignedStaff,
          hasRealPassenger,
          hasRealStaff,
          hasRealAccount,
        }
      })

      // Set State
      setStations(stationsRes.data || [])
      setTrains(trainsRes.data || [])
      setRoutes(routesRes.data || [])
      setSchedules(processedTodaySchedules)
      setAssignableSchedules(assignableRes.data || [])
      setFares(faresRes.data || [])
      setBookings(mappedBookings)
      setUsersList(allProfiles)
      setAssignments(mappedAssignments)
      setStaffUsers(allProfiles.filter(p => p.role === 'conductor' || p.staff_type))
      setAdminFoodOrders(foodOrdersRes.data || [])
      setAdminReports(passengerReportsRes.data || [])

      // Stats
      setStats({
        passengers: Number(statsRes.data?.passengers || allProfiles.filter(p => p.role === 'passenger').length),
        bookings: Number(statsRes.data?.bookings || mappedBookings.length),
        trains: Number(statsRes.data?.trains || trainsRes.data?.length),
        stations: Number(statsRes.data?.stations || stationsRes.data?.length),
        revenue: Number(statsRes.data?.revenue || 0),
        activeSchedules: Number(statsRes.data?.active_schedules || processedTodaySchedules.length),
        sedangJalan: sedangCount,
        sudahJalan: sudahCount,
        belumJalan: belumCount,
      })

      // Refresh dynamic journeys
      await loadJourneysInternal(
        journeyDateFrom,
        journeyDateTo,
        scheduleBookingPaxCount,
        scheduleAssignmentsMap,
        scheduleWithRealBookings,
        scheduleWithRealStaff
      )
    } catch (err) {
      setError(`Gagal memuat data kontrol admin: ${err.message || 'Kesalahan sistem'}`)
    } finally {
      setLoading(false)
    }
  }, [user, profile?.role])

  // Dynamic Journeys Loader for Selected Date Range
  const loadJourneysInternal = useCallback(async (
    fromDate,
    toDate,
    overridePax = null,
    overrideAssign = null,
    overrideRealB = null,
    overrideRealS = null
  ) => {
    setJourneysLoading(true)
    try {
      const supabase = createClient()
      let query = supabase
        .from('schedules')
        .select('id, status, departure_time, arrival_time, note, trains(id, name, train_number, service_class), routes(id, name, distance_km)')

      const todayStr = jakartaDateInputValue()
      const effectiveFrom = fromDate || journeyDateFrom || todayStr
      const effectiveTo = toDate || journeyDateTo || '2026-12-25'

      if (effectiveFrom && effectiveTo) {
        query = query
          .gte('departure_time', `${effectiveFrom}T00:00:00+07:00`)
          .lte('departure_time', `${effectiveTo}T23:59:59+07:00`)
      } else if (effectiveFrom) {
        query = query.gte('departure_time', `${effectiveFrom}T00:00:00+07:00`)
      } else if (effectiveTo) {
        query = query.lte('departure_time', `${effectiveTo}T23:59:59+07:00`)
      } else {
        query = query.gte('departure_time', `${todayStr}T00:00:00+07:00`)
      }

      const { data, error: qErr } = await query
        .order('departure_time', { ascending: true })
        .limit(1000)

      if (qErr) throw qErr

      const paxMap = overridePax || bookingPaxRef.current || bookingPaxCountLookup
      const assignMap = overrideAssign || assignmentsRef.current || assignmentsLookup
      const realB = overrideRealB || realBookingsRef.current || realBookingsLookup
      const realS = overrideRealS || realStaffRef.current || realStaffLookup

      const now = new Date()
      const processed = (data || []).map(sch => {
        const category = getTripOperationalCategory(sch, now)
        const hasRealPassenger = realB.has(sch.id)
        const hasRealStaff = realS.has(sch.id)
        const hasRealAccount = hasRealPassenger || hasRealStaff

        let assignedStaff = assignMap.get(sch.id) || []
        if (assignedStaff.length === 0) {
          const bundled = getBundledStaffForTrain(sch.trains?.name)
          if (bundled) {
            assignedStaff = [{
              id: `bundled-${sch.id}-${bundled.num}`,
              isBundled: true,
              profiles: {
                full_name: bundled.fullName,
                email: bundled.email,
                role: bundled.role,
                staff_type: bundled.staffType,
              },
            }]
          }
        }

        return {
          ...sch,
          tripCategory: category,
          paxCount: paxMap.get(sch.id) || 0,
          assignedStaff,
          hasRealPassenger,
          hasRealStaff,
          hasRealAccount,
        }
      })

      setJourneySchedules(processed)
    } catch (err) {
      console.error('Error loading journeys:', err)
      toast.error('Gagal memuat jadwal perjalanan KA.')
    } finally {
      setJourneysLoading(false)
    }
  }, [journeyDateFrom, journeyDateTo, bookingPaxCountLookup, assignmentsLookup, realBookingsLookup, realStaffLookup])

  const loadJourneys = useCallback((fromDate, toDate) => {
    return loadJourneysInternal(fromDate, toDate)
  }, [loadJourneysInternal])

  const applyJourneyDateRange = useCallback((fromDate, toDate) => {
    setJourneyDateFrom(fromDate)
    setJourneyDateTo(toDate)
    loadJourneysInternal(fromDate, toDate)
  }, [loadJourneysInternal])

  useEffect(() => {
    loadAdminData()
  }, [loadAdminData])

  // Load Financial Data
  const loadFinancialData = useCallback(async () => {
    setFinancialLoading(true)
    try {
      const res = await fetch('/api/admin/financial-report')
      const json = await res.json()
      if (json.success) {
        setFinancialData({
          ticketRevenue: json.summary.ticketRevenue,
          foodRevenue: json.summary.foodRevenue,
          refundDeductions: json.summary.refundDeductions,
          netRevenue: json.summary.netRevenue,
          totalBookings: json.summary.totalBookings,
          transactions: json.transactions || [],
        })
      }
    } catch (err) {
      console.warn('Gagal memuat laporan keuangan:', err?.message)
    } finally {
      setFinancialLoading(false)
    }
  }, [])

  useEffect(() => {
    if (activeTab === 'finance' || activeTab === 'overview') {
      loadFinancialData()
    }
  }, [activeTab, loadFinancialData])

  // Filtered Journeys (Server query already handles exact date boundary)
  const filteredJourneys = useMemo(() => {
    const q = journeySearch.trim().toLowerCase()

    return journeySchedules.filter(sch => {
      // 1. Status Filter
      if (journeyStatusFilter !== 'all' && sch.tripCategory !== journeyStatusFilter) {
        return false
      }

      // 2. Search Query
      if (q) {
        const matches = [
          sch.trains?.name,
          sch.trains?.train_number,
          sch.routes?.name,
          sch.status,
          getJourneyStatusLabel(sch.status),
        ].some(val => val?.toLowerCase().includes(q))
        if (!matches) return false
      }

      // 3. Real Account Only Filter
      if (onlyRealAccountsFilter && !(sch.paxCount > 0)) {
        return false
      }

      return true
    })
  }, [journeySchedules, journeyStatusFilter, journeySearch, onlyRealAccountsFilter])

  // Open Manifest Modal
  const openManifestModal = async (schedule) => {
    setSelectedScheduleForManifest(schedule)
    setManifestModalOpen(true)
    setManifestLoading(true)
    setManifestData(null)

    try {
      const res = await fetch(`/api/admin/journey-manifest?scheduleId=${schedule.id}`)
      const data = await res.json()
      if (data.success) {
        setManifestData(data)
      } else {
        toast.error(data.error || 'Gagal memuat rincian manifest.')
      }
    } catch (err) {
      toast.error(`Error memuat manifest: ${err.message}`)
    } finally {
      setManifestLoading(false)
    }
  }

  // Handle Journey Status Change
  const handleUpdateJourneyStatus = async (scheduleId, newStatus) => {
    const confirmed = await confirm({
      title: 'Ubah Status Perjalanan KA',
      message: `Ubah status perjalanan menjadi "${getJourneyStatusLabel(newStatus)}"? Pembaruan akan terlihat real-time di sistem dan aplikasi penumpang.`,
      confirmText: 'Ya, Ubah Status',
      cancelText: 'Batal',
    })
    if (!confirmed) return

    const supabase = createClient()
    const { error: err } = await supabase.rpc('update_assigned_journey_status', {
      p_schedule_id: scheduleId,
      p_status: newStatus,
      p_note: `Diperbarui oleh Administrator pada ${new Date().toLocaleTimeString('id-ID')}`,
    })

    if (err) {
      toast.error(`Gagal mengubah status: ${err.message}`)
      return
    }

    toast.success(`Status perjalanan berhasil diperbarui menjadi ${getJourneyStatusLabel(newStatus)}!`)
    loadAdminData()
  }

  // Handle Quick Create Staff (jxx@gmail.com)
  const handleCreateQuickStaff = async (e) => {
    e.preventDefault()
    if (!newStaffEmail || !newStaffPassword) {
      toast.error('Email dan kata sandi wajib diisi.')
      return
    }

    setCreatingStaff(true)
    try {
      const res = await fetch('/api/admin/create-staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: newStaffEmail,
          password: newStaffPassword,
          fullName: newStaffName,
          staffType: newStaffType,
          stationId: newStaffType === 'gate' ? newStaffStationId : null,
          scheduleId: newStaffType === 'conductor' ? newStaffScheduleId : null,
        }),
      })

      const json = await res.json()
      if (!res.ok || json.error) {
        toast.error(json.error || 'Gagal membuat akun petugas.')
        return
      }

      toast.success(`Akun petugas ${newStaffEmail} berhasil dibuat & diaktifkan!`)
      setCreatedStaffCredential({
        email: newStaffEmail,
        password: newStaffPassword,
        name: newStaffName,
        type: newStaffType === 'gate' ? 'Petugas Gerbang (Gate)' : 'Kondektur Kereta',
      })
      loadAdminData()
    } catch (err) {
      toast.error(`Kesalahan sistem: ${err.message}`)
    } finally {
      setCreatingStaff(false)
    }
  }

  // Handle Add Train Fleet
  const handleAddTrain = async (e) => {
    e.preventDefault()
    if (!newTrainName.trim()) {
      toast.error('Nama kereta wajib diisi.')
      return
    }

    setAddingTrain(true)
    try {
      const supabase = createClient()
      const specsDescription = `Lokomotif: ${newTrainLoco} | Formasi: ${newTrainFormation} | Aturan: ${newTrainRules}`

      const { data: trainData, error: trainErr } = await supabase
        .from('trains')
        .insert({
          name: newTrainName.trim(),
          train_number: newTrainNumber.trim() || `KA ${Math.floor(Math.random() * 200 + 1)}`,
          operator: 'PT Kereta Api Indonesia (Persero)',
          service_class: newTrainClass,
          description: specsDescription,
        })
        .select()
        .single()

      if (trainErr) throw trainErr

      // Auto-generate standard 4 carriages (80 seats)
      if (trainData?.id) {
        const carriageRows = [1, 2, 3, 4].map(num => ({
          train_id: trainData.id,
          carriage_number: num,
          carriage_class: newTrainClass.includes('Luxury') && num === 1 ? 'Luxury' : 'Eksekutif',
          seat_capacity: 20,
          seat_layout: '2-2',
        }))

        const { data: createdCarriages } = await supabase.from('carriages').insert(carriageRows).select('id')

        if (createdCarriages && createdCarriages.length > 0) {
          const seatRows = []
          for (const c of createdCarriages) {
            for (let row = 1; row <= 5; row++) {
              for (const col of ['A', 'B', 'C', 'D']) {
                seatRows.push({
                  carriage_id: c.id,
                  seat_number: `${row}${col}`,
                })
              }
            }
          }
          await supabase.from('seats').insert(seatRows)
        }
      }

      toast.success(`Armada ${newTrainName} beserta gerbong & formasi kursi berhasil didaftarkan!`)
      setTrainModalOpen(false)
      setNewTrainName('')
      setNewTrainNumber('')
      loadAdminData()
    } catch (err) {
      toast.error(`Gagal menambahkan armada: ${err.message}`)
    } finally {
      setAddingTrain(false)
    }
  }

  // Handle Add Route
  const handleAddRoute = async (e) => {
    e.preventDefault()
    if (!newRouteName.trim() || !newRouteOriginId || !newRouteDestId) {
      toast.error('Nama rute, stasiun asal, dan stasiun tujuan wajib diisi.')
      return
    }

    if (newRouteOriginId === newRouteDestId) {
      toast.error('Stasiun asal dan stasiun tujuan tidak boleh sama.')
      return
    }

    setAddingRoute(true)
    try {
      const supabase = createClient()
      const { error: routeErr } = await supabase.from('routes').insert({
        name: newRouteName.trim(),
        origin_station_id: newRouteOriginId,
        destination_station_id: newRouteDestId,
        distance_km: Number(newRouteDistance) || 450,
      })

      if (routeErr) throw routeErr

      toast.success(`Jalur & rute ${newRouteName} berhasil didaftarkan!`)
      setRouteModalOpen(false)
      setNewRouteName('')
      loadAdminData()
    } catch (err) {
      toast.error(`Gagal menambahkan jalur: ${err.message}`)
    } finally {
      setAddingRoute(false)
    }
  }

  // Handle Add Station
  const handleAddStation = async (e) => {
    e.preventDefault()
    if (!newStationCode.trim() || !newStationName.trim()) {
      toast.error('Kode stasiun dan nama stasiun wajib diisi.')
      return
    }
    setAddingStation(true)
    try {
      const supabase = createClient()
      const { error: err } = await supabase.from('stations').insert({
        code: newStationCode.trim().toUpperCase(),
        name: newStationName.trim(),
        city: newStationCity.trim().toUpperCase() || 'KOTA',
        province: newStationProvince,
      })

      if (err) throw err

      toast.success(`Stasiun ${newStationName} (${newStationCode}) berhasil didaftarkan!`)
      setNewStationCode('')
      setNewStationName('')
      setNewStationCity('')
      setStationModalOpen(false)
      loadAdminData()
    } catch (err) {
      toast.error(`Gagal menambahkan stasiun: ${err.message}`)
    } finally {
      setAddingStation(false)
    }
  }

  // Handle Staff Assignment
  const handleAssignStaff = async (e) => {
    e.preventDefault()
    if (!selectedStaffId || !selectedScheduleId) {
      toast.error('Pilih petugas dan jadwal keberangkatan KA.')
      return
    }
    setAssigning(true)
    try {
      const supabase = createClient()
      const { error: err } = await supabase.rpc('admin_assign_staff', {
        p_staff_id: selectedStaffId,
        p_schedule_id: selectedScheduleId,
      })

      if (err) throw err

      toast.success('Petugas berhasil ditugaskan pada perjalanan kereta!')
      setSelectedStaffId('')
      setSelectedScheduleId('')
      loadAdminData()
    } catch (err) {
      toast.error(`Gagal menugaskan petugas: ${err.message}`)
    } finally {
      setAssigning(false)
    }
  }

  // Handle Remove Staff Assignment
  const handleRemoveAssignment = async (assignmentId) => {
    const confirmed = await confirm({
      title: 'Hapus Penugasan Petugas',
      message: 'Apakah Anda yakin ingin membatalkan penugasan petugas pada jadwal kereta ini?',
      confirmText: 'Ya, Batalkan',
      cancelText: 'Kembali',
    })
    if (!confirmed) return

    try {
      const supabase = createClient()
      const { error: err } = await supabase.rpc('admin_remove_staff_assignment', {
        p_assignment_id: assignmentId,
      })
      if (err) throw err
      toast.success('Penugasan berhasil dihapus.')
      loadAdminData()
    } catch (err) {
      toast.error(`Gagal menghapus penugasan: ${err.message}`)
    }
  }

  // Export Financial Excel Report (exports currently filtered transactions)
  const handleExportFinancialCSV = () => {
    const q = financialSearch.trim().toLowerCase()
    const rowsToExport = (financialData.transactions || []).filter(tx => {
      if (financialCategoryFilter !== 'all' && tx.type !== financialCategoryFilter) return false
      if (financialStatusFilter !== 'all' && tx.status !== financialStatusFilter) return false
      if (financialMethodFilter !== 'all') {
        const txMethodKey = tx.methodKey || String(tx.method || '').toLowerCase()
        if (txMethodKey !== financialMethodFilter) return false
      }
      if (financialDateFrom || financialDateTo) {
        const txDateKey = toJakartaDateKey(tx.date)
        if (financialDateFrom && (!txDateKey || txDateKey < financialDateFrom)) return false
        if (financialDateTo && (!txDateKey || txDateKey > financialDateTo)) return false
      }
      if (q) {
        return [
          tx.code,
          tx.description,
          tx.typeLabel,
          tx.method,
          tx.statusLabel,
          tx.customerName,
          tx.customerEmail,
        ].some(v => v?.toLowerCase().includes(q))
      }
      return true
    })
    if (!rowsToExport.length) {
      toast.error('Tidak ada data transaksi keuangan yang cocok untuk diekspor.')
      return
    }

    let ticketRev = 0
    let foodRev = 0
    let refundDed = 0
    for (const t of rowsToExport) {
      const amt = Number(t.amount || 0)
      if (t.type === 'ticket' && t.status === 'paid') ticketRev += amt
      else if (t.type === 'food') foodRev += amt
      else if (t.type === 'refund') refundDed += amt
    }
    const netRev = Math.max(0, ticketRev + foodRev - refundDed)
    const totalNominal = rowsToExport.reduce((sum, t) => sum + (t.type === 'refund' ? -Number(t.amount || 0) : Number(t.amount || 0)), 0)
    exportStyledExcel({
      filename: `laporan_keuangan_railhub_${jakartaDateInputValue()}`,
      sheetName: 'Laporan Keuangan',
      title: 'Laporan Transaksi Keuangan',
      subtitle: 'Rekapitulasi transaksi tiket, makanan kereta, dan pengembalian dana',
      exportedBy: profile?.full_name || user?.email || 'Admin Operasional',
      metadata: [
        ['Jumlah Transaksi', `${rowsToExport.length} transaksi`],
        ['Pendapatan Tiket', formatIDR(ticketRev)],
        ['Pendapatan Makanan', formatIDR(foodRev)],
        ['Pendapatan Bersih', formatIDR(netRev)],
      ],
      columns: [
        { label: 'No', align: 'center', format: 'number' },
        { label: 'Tanggal & Waktu' },
        { label: 'Kategori' },
        { label: 'Kode Referensi' },
        { label: 'Keterangan' },
        { label: 'Metode Pembayaran' },
        { label: 'Jumlah (IDR)', format: 'currency' },
        { label: 'Status', format: 'status' },
      ],
      rows: rowsToExport.map((t, idx) => [
        idx + 1,
        new Date(t.date).toLocaleString('id-ID'),
        t.typeLabel || '-',
        t.code || '-',
        t.description || '-',
        t.method || '-',
        Number(t.amount || 0),
        t.statusLabel || '-',
      ]),
      summaryRow: ['', '', '', '', '', 'TOTAL BERSIH', totalNominal, ''],
    })
    toast.success('Laporan keuangan berhasil diunduh (Excel)!')
  }

  // Export Journeys Excel Report
  const handleExportJourneysCSV = () => {
    if (!filteredJourneys.length) {
      toast.error('Tidak ada data jadwal untuk diekspor.')
      return
    }
    const totalPax = filteredJourneys.reduce((sum, sch) => sum + Number(sch.paxCount || 0), 0)
    exportStyledExcel({
      filename: `jadwal_perjalanan_railhub_${jakartaDateInputValue()}`,
      sheetName: 'Jadwal Perjalanan',
      title: 'Laporan Jadwal Perjalanan Kereta Api',
      subtitle: `Rentang Tanggal: ${journeyDateFrom} s/d ${journeyDateTo}`,
      exportedBy: profile?.full_name || user?.email || 'Admin Operasional',
      metadata: [
        ['Total Perjalanan', `${filteredJourneys.length} jadwal`],
        ['Total Penumpang', `${totalPax} orang`],
      ],
      columns: [
        { label: 'No', align: 'center', format: 'number' },
        { label: 'Nama Kereta Api' },
        { label: 'Nomor KA', align: 'center' },
        { label: 'Kelas Layanan' },
        { label: 'Rute' },
        { label: 'Jarak (KM)', format: 'number' },
        { label: 'Waktu Berangkat' },
        { label: 'Waktu Tiba' },
        { label: 'Status', format: 'status' },
        { label: 'Penumpang', format: 'number' },
        { label: 'Petugas Ditugaskan' },
      ],
      rows: filteredJourneys.map((sch, idx) => [
        idx + 1,
        sch.trains?.name || '-',
        sch.trains?.train_number || '-',
        sch.trains?.service_class || 'Eksekutif',
        sch.routes?.name || '-',
        Number(sch.routes?.distance_km || 0),
        `${formatDate(sch.departure_time)} ${formatTime(sch.departure_time)} WIB`,
        `${formatDate(sch.arrival_time)} ${formatTime(sch.arrival_time)} WIB`,
        getJourneyStatusLabel(sch.status),
        Number(sch.paxCount || 0),
        sch.assignedStaff?.map(st => st.profiles?.full_name || st.profiles?.email).join('; ') || 'Belum Ditugaskan',
      ]),
      summaryRow: ['', 'TOTAL', '', '', '', '', '', '', '', totalPax, ''],
    })
    toast.success('Data jadwal perjalanan berhasil diunduh (Excel)!')
  }

  // Export Passenger List Modal Excel Report
  const handleExportManifestModalCSV = () => {
    if (!manifestData?.tickets?.length) {
      toast.error('Tidak ada data penumpang pada perjalanan ini.')
      return
    }
    const checkedCount = manifestData.tickets.filter(t => t.is_validated).length
    const trainName = selectedScheduleForManifest?.trains?.name || 'Kereta Api'
    exportStyledExcel({
      filename: `daftar_penumpang_${trainName.replace(/\s+/g, '_')}_${jakartaDateInputValue()}`,
      sheetName: 'Daftar Penumpang',
      title: `Daftar Penumpang — ${trainName}`,
      subtitle: selectedScheduleForManifest?.routes?.name || 'Rincian penumpang bertiket pada jadwal terkait',
      exportedBy: profile?.full_name || user?.email || 'Admin Operasional',
      metadata: [
        ['Kereta Api', `${trainName} (${selectedScheduleForManifest?.trains?.train_number || '-'})`],
        ['Sudah Dicek', `${checkedCount} dari ${manifestData.tickets.length} penumpang`],
      ],
      columns: [
        { label: 'No', align: 'center', format: 'number' },
        { label: 'Nomor Tiket' },
        { label: 'Nama Penumpang' },
        { label: 'NIK / KTP' },
        { label: 'Nomor Kursi', align: 'center' },
        { label: 'Kelas Gerbong' },
        { label: 'Status Tiket', format: 'status' },
        { label: 'Cek Tiket', format: 'status' },
      ],
      rows: manifestData.tickets.map((t, idx) => [
        idx + 1,
        t.ticket_number || '-',
        t.passenger_name || '-',
        t.id_card_number || '-',
        t.seat_number || '-',
        t.carriage_class || 'Eksekutif',
        t.status || 'Aktif',
        t.is_validated ? 'SUDAH DICEK' : 'BELUM DICEK',
      ]),
    })
    toast.success('Daftar penumpang berhasil diunduh (Excel)!')
  }

  // Export Bookings Excel Report
  const handleExportBookingsCSV = () => {
    if (!filteredBookings.length) {
      toast.error('Tidak ada data pemesanan untuk diekspor.')
      return
    }
    const totalAmount = filteredBookings.reduce((sum, b) => sum + Number(b.total_amount || 0), 0)
    exportStyledExcel({
      filename: `rekap_pemesanan_railhub_${jakartaDateInputValue()}`,
      sheetName: 'Rekap Pemesanan',
      title: 'Rekapitulasi Pemesanan Tiket',
      subtitle: 'Daftar seluruh transaksi pemesanan tiket penumpang RAILHUB',
      exportedBy: profile?.full_name || user?.email || 'Admin Operasional',
      metadata: [
        ['Total Pemesanan', `${filteredBookings.length} booking`],
        ['Total Nilai', formatIDR(totalAmount)],
      ],
      columns: [
        { label: 'No', align: 'center', format: 'number' },
        { label: 'Kode Booking' },
        { label: 'Nama Pemesan' },
        { label: 'Email Pemesan' },
        { label: 'Kereta Api' },
        { label: 'Rute' },
        { label: 'Total Bayar (IDR)', format: 'currency' },
        { label: 'Status', format: 'status' },
        { label: 'Tanggal Booking' },
      ],
      rows: filteredBookings.map((b, idx) => [
        idx + 1,
        b.booking_code || '-',
        b.profiles?.full_name || '-',
        b.profiles?.email || '-',
        b.schedules?.trains?.name || '-',
        b.schedules?.routes?.name || '-',
        Number(b.total_amount || 0),
        bookingStatusLabels[b.status] || b.status || '-',
        new Date(b.created_at).toLocaleString('id-ID'),
      ]),
      summaryRow: ['', '', '', '', '', 'TOTAL PEMESANAN', totalAmount, '', ''],
    })
    toast.success('Rekap pemesanan berhasil diunduh (Excel)!')
  }

  // Export Users Excel Report
  const handleExportUsersCSV = () => {
    if (!filteredUsers.length) {
      toast.error('Tidak ada data pengguna untuk diekspor.')
      return
    }
    exportStyledExcel({
      filename: `daftar_pengguna_railhub_${jakartaDateInputValue()}`,
      sheetName: 'Daftar Pengguna',
      title: 'Daftar Akun Pengguna RAILHUB',
      subtitle: 'Data akun penumpang, petugas kondektur, petugas gate, dan admin',
      exportedBy: profile?.full_name || user?.email || 'Admin Operasional',
      columns: [
        { label: 'No', align: 'center', format: 'number' },
        { label: 'Nama Lengkap' },
        { label: 'Email' },
        { label: 'Role', align: 'center' },
        { label: 'Tipe Petugas', align: 'center' },
        { label: 'Nomor Telepon' },
        { label: 'Tanggal Bergabung' },
      ],
      rows: filteredUsers.map((u, idx) => [
        idx + 1,
        u.full_name || '-',
        u.email || '-',
        u.role || 'passenger',
        u.staff_type || '-',
        u.phone_number || '-',
        new Date(u.created_at).toLocaleString('id-ID'),
      ]),
    })
    toast.success('Daftar pengguna berhasil diunduh (Excel)!')
  }

  // Export 25 Staff Catalog Excel Report
  const handleExportStaffCatalogCSV = () => {
    exportStyledExcel({
      filename: `katalog_25_petugas_railhub_${jakartaDateInputValue()}`,
      sheetName: 'Katalog Petugas',
      title: 'Katalog 25 Akun Petugas Operasional',
      subtitle: 'Daftar akun petugas kondektur kereta (J01–J20) dan petugas gate stasiun (J21–J25)',
      exportedBy: profile?.full_name || user?.email || 'Admin Operasional',
      columns: [
        { label: 'No', align: 'center' },
        { label: 'Nama Petugas' },
        { label: 'Email Login' },
        { label: 'Password Default' },
        { label: 'Role', align: 'center' },
        { label: 'Tipe Petugas', align: 'center' },
        { label: 'Kereta / Stasiun Tugas' },
        { label: 'Rute / Area Tugas' },
      ],
      rows: PRE_BUNDLED_STAFF.map(s => [
        s.num,
        s.fullName,
        s.email,
        s.password || DEFAULT_STAFF_PASSWORD,
        s.role,
        s.staffType === 'gate' ? 'Petugas Gate' : 'Petugas Kondektur',
        s.trainName || s.stationName || '-',
        s.routeNote || '-',
      ]),
    })
    toast.success('Katalog 25 akun petugas berhasil diunduh (Excel)!')
  }

  // Copy helper
  const copyToClipboard = (text, label = 'Teks') => {
    navigator.clipboard.writeText(text)
    toast.success(`${label} berhasil disalin ke clipboard!`)
  }

  // Available payment methods from loaded transactions
  const availableFinanceMethods = useMemo(() => {
    const map = new Map()
    for (const tx of financialData.transactions || []) {
      const key = tx.methodKey || String(tx.method || '').toLowerCase()
      if (key && !map.has(key)) {
        map.set(key, tx.method || key)
      }
    }
    return [...map.entries()].map(([value, label]) => ({ value, label }))
  }, [financialData.transactions])

  // Apply quick date preset for financial transactions
  const applyFinancialDatePreset = useCallback((preset) => {
    setFinancialDatePreset(preset)
    const todayStr = jakartaDateInputValue()
    if (preset === 'all') {
      setFinancialDateFrom('')
      setFinancialDateTo('')
    } else if (preset === 'today') {
      setFinancialDateFrom(todayStr)
      setFinancialDateTo(todayStr)
    } else if (preset === '7d') {
      setFinancialDateFrom(addDateDays(todayStr, -6))
      setFinancialDateTo(todayStr)
    } else if (preset === '30d') {
      setFinancialDateFrom(addDateDays(todayStr, -29))
      setFinancialDateTo(todayStr)
    }
  }, [])

  // Filtered Financial Transactions
  const filteredTransactions = useMemo(() => {
    const q = financialSearch.trim().toLowerCase()
    return (financialData.transactions || []).filter(tx => {
      if (financialCategoryFilter !== 'all' && tx.type !== financialCategoryFilter) return false
      if (financialStatusFilter !== 'all' && tx.status !== financialStatusFilter) return false
      if (financialMethodFilter !== 'all') {
        const txMethodKey = tx.methodKey || String(tx.method || '').toLowerCase()
        if (txMethodKey !== financialMethodFilter) return false
      }
      if (financialDateFrom || financialDateTo) {
        const txDateKey = toJakartaDateKey(tx.date)
        if (financialDateFrom && (!txDateKey || txDateKey < financialDateFrom)) return false
        if (financialDateTo && (!txDateKey || txDateKey > financialDateTo)) return false
      }
      if (q) {
        const matches = [
          tx.code,
          tx.description,
          tx.typeLabel,
          tx.method,
          tx.statusLabel,
          tx.customerName,
          tx.customerEmail,
        ].some(v => v?.toLowerCase().includes(q))
        if (!matches) return false
      }
      return true
    })
  }, [
    financialData.transactions,
    financialCategoryFilter,
    financialStatusFilter,
    financialMethodFilter,
    financialDateFrom,
    financialDateTo,
    financialSearch,
  ])

  const filteredFinanceSummary = useMemo(() => {
    let ticketRevenue = 0
    let foodRevenue = 0
    let refundDeductions = 0
    for (const tx of filteredTransactions) {
      const amt = Number(tx.amount || 0)
      if (tx.type === 'ticket' && tx.status === 'paid') ticketRevenue += amt
      else if (tx.type === 'food') foodRevenue += amt
      else if (tx.type === 'refund') refundDeductions += amt
    }
    return {
      ticketRevenue,
      foodRevenue,
      refundDeductions,
      netRevenue: Math.max(0, ticketRevenue + foodRevenue - refundDeductions),
    }
  }, [filteredTransactions])

  // Filtered Bookings
  const filteredBookings = useMemo(() => {
    const q = bookingSearch.trim().toLowerCase()
    return bookings.filter(b => {
      const matchesSearch = !q || [
        b.booking_code,
        b.schedules?.trains?.name,
        b.schedules?.routes?.name,
        b.profiles?.full_name,
        b.profiles?.email,
      ].some(v => v?.toLowerCase().includes(q))
      const matchesStatus = bookingStatusFilter === 'all' || b.status === bookingStatusFilter
      let matchesDate = true
      if (bookingDateFrom || bookingDateTo) {
        const depKey = toJakartaDateKey(b.schedules?.departure_time || b.created_at)
        if (bookingDateFrom && (!depKey || depKey < bookingDateFrom)) matchesDate = false
        if (bookingDateTo && (!depKey || depKey > bookingDateTo)) matchesDate = false
      }
      return matchesSearch && matchesStatus && matchesDate
    })
  }, [bookings, bookingSearch, bookingStatusFilter, bookingDateFrom, bookingDateTo])

  // Filtered Users
  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase()
    return usersList.filter(u => {
      const matchesSearch = !q || [u.full_name, u.email, u.role, u.phone_number].some(v => v?.toLowerCase().includes(q))
      if (!matchesSearch) return false
      if (userRoleFilter === 'all') return true
      if (userRoleFilter === 'admin') return u.role === 'admin'
      if (userRoleFilter === 'gate') return u.staff_type === 'gate'
      if (userRoleFilter === 'conductor') return u.role === 'conductor' && u.staff_type !== 'gate'
      if (userRoleFilter === 'passenger') return u.role !== 'admin' && u.role !== 'conductor' && !u.staff_type
      return true
    })
  }, [usersList, userSearch, userRoleFilter])

  // Filtered Stations
  const filteredStations = useMemo(() => {
    const q = stationSearch.trim().toLowerCase()
    return stations.filter(st => {
      const matchesSearch = !q || [st.code, st.name, st.city, st.province].some(v => v?.toLowerCase().includes(q))
      const matchesProv = stationProvinceFilter === 'all' || st.province === stationProvinceFilter
      return matchesSearch && matchesProv
    })
  }, [stations, stationSearch, stationProvinceFilter])

  // Filtered Trains & Available Classes
  const availableTrainClasses = useMemo(() => {
    return Array.from(new Set(trains.map(t => t.service_class).filter(Boolean))).sort()
  }, [trains])

  const filteredTrains = useMemo(() => {
    const q = trainSearch.trim().toLowerCase()
    return trains.filter(tr => {
      if (trainClassFilter !== 'all' && tr.service_class !== trainClassFilter) return false
      if (!q) return true
      return [tr.name, tr.train_number, tr.service_class, tr.operator, tr.description].some(v => v?.toLowerCase().includes(q))
    })
  }, [trains, trainSearch, trainClassFilter])

  // Filtered Routes
  const filteredRoutes = useMemo(() => {
    const q = routeSearch.trim().toLowerCase()
    if (!q) return routes
    return routes.filter(r => [r.name, String(r.distance_km || '')].some(v => v?.toLowerCase().includes(q)))
  }, [routes, routeSearch])

  // Filtered Staff Catalog, Assignments, and Registered Staff Accounts
  const filteredStaffCatalog = useMemo(() => {
    const q = staffSearchQuery.trim().toLowerCase()
    return PRE_BUNDLED_STAFF.filter(staff => {
      if (staffTabFilter !== 'all' && staff.staffType !== staffTabFilter) return false
      if (!q) return true
      return [
        staff.fullName,
        staff.email,
        staff.trainName,
        staff.trainNumber,
        staff.stationName,
        staff.stationCode,
        staff.routeNote,
      ].some(val => val?.toLowerCase().includes(q))
    })
  }, [staffTabFilter, staffSearchQuery])

  const filteredAssignments = useMemo(() => {
    const q = assignmentSearch.trim().toLowerCase()
    if (!q) return assignments
    return assignments.filter(a => [
      a.profiles?.full_name,
      a.profiles?.email,
      a.schedules?.trains?.name,
      a.schedules?.routes?.name,
    ].some(v => v?.toLowerCase().includes(q)))
  }, [assignments, assignmentSearch])

  const filteredStaffAccounts = useMemo(() => {
    const q = staffAccountSearch.trim().toLowerCase()
    return staffUsers.filter(stf => {
      if (staffAccountTypeFilter === 'gate' && stf.staff_type !== 'gate') return false
      if (staffAccountTypeFilter === 'conductor' && stf.staff_type === 'gate') return false
      if (!q) return true
      return [stf.full_name, stf.email, stf.staff_type].some(v => v?.toLowerCase().includes(q))
    })
  }, [staffUsers, staffAccountSearch, staffAccountTypeFilter])

  const filteredManifest = useMemo(() => {
    const list = manifestData?.manifest || []
    const q = manifestSearch.trim().toLowerCase()
    if (!q) return list
    return list.filter(p => [
      p.passengerName,
      p.idCardNumber,
      p.seatNumber,
      p.bookingCode,
      p.bookerName,
      p.bookerEmail,
    ].some(v => v?.toLowerCase().includes(q)))
  }, [manifestData, manifestSearch])

  // Client-side Pagination Hooks for every Admin table/grid
  const journeysPagination = usePagination(filteredJourneys, 15)
  const financePagination = usePagination(filteredTransactions, 15)
  const bookingsPagination = usePagination(filteredBookings, 15)
  const usersPagination = usePagination(filteredUsers, 15)
  const stationsPagination = usePagination(filteredStations, 15)
  const trainsPagination = usePagination(filteredTrains, 9)
  const routesPagination = usePagination(filteredRoutes, 12)
  const staffCatalogPagination = usePagination(filteredStaffCatalog, 9)
  const assignmentsPagination = usePagination(filteredAssignments, 10)
  const staffAccountsPagination = usePagination(filteredStaffAccounts, 12)

  // Live Realtime notifications for Admin across all roles
  useEffect(() => {
    if (!user || profile?.role !== 'admin') return undefined
    const supabase = createClient()
    const channel = supabase
      .channel(`admin-live-${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'food_orders' }, () => {
        loadAdminData()
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'passenger_reports' }, (payload) => {
        if (payload.eventType === 'INSERT') {
          toast('Laporan penumpang baru masuk!', { icon: '🔔' })
        }
        loadAdminData()
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'bookings' }, () => {
        toast('Pemesanan tiket baru masuk!', { icon: '🎫' })
        loadAdminData()
      })
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [user, profile?.role, loadAdminData])

  const pendingReportsCount = adminReports.filter(r => r.status === 'pending').length
  const pendingServicesCount = pendingReportsCount

  const adminNotifications = useMemo(() => {
    const foodNotifs = adminFoodOrders
      .filter(o => ['pending', 'confirmed', 'preparing'].includes(o.status))
      .slice(0, 6)
      .map(o => ({
        id: `adm-fo-${o.id}`,
        title: `Pesanan Makanan · ${o.order_code}`,
        desc: `${o.passengers?.full_name || 'Penumpang'} (Kursi ${o.seats?.seat_number || '-'}) · Ditangani Petugas KA`,
        time: `${formatDate(o.created_at)} · ${formatTime(o.created_at)} WIB`,
        badge: 'Petugas KA',
        badgeBg: '#f1f5f9',
        badgeColor: '#475569',
        unread: false,
        targetTab: 'services',
        ts: Date.parse(o.created_at || '') || 0,
      }))

    const reportNotifs = adminReports
      .filter(r => ['pending', 'in_progress'].includes(r.status))
      .slice(0, 8)
      .map(r => ({
        id: `adm-rep-${r.id}`,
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

    const bookingNotifs = bookings
      .filter(b => b.status === 'paid')
      .slice(0, 5)
      .map(b => ({
        id: `adm-bk-${b.id}`,
        title: `Tiket Terbayar · ${b.booking_code}`,
        desc: `${b.schedules?.trains?.name || 'Kereta Api'} · ${formatIDR(b.total_amount)}`,
        time: `${formatDate(b.created_at)} · ${formatTime(b.created_at)} WIB`,
        badge: 'Tiket',
        badgeBg: '#ecfdf5',
        badgeColor: '#059669',
        unread: false,
        targetTab: 'bookings',
        ts: Date.parse(b.created_at || '') || 0,
      }))

    return [...foodNotifs, ...reportNotifs, ...bookingNotifs].sort((a, b) => b.ts - a.ts)
  }, [adminFoodOrders, adminReports, bookings])

  const unassignedCount = schedules.filter(s => s.status !== 'cancelled' && !s.assignedStaff?.length).length
  const menuGroups = getAdminMenuGroups({ unassignedCount, pendingServicesCount })
  const isMasterTab = ['trains', 'routes', 'stations'].includes(activeTab)
  const isTransactionTab = ['finance', 'bookings', 'users'].includes(activeTab)
  const shellActiveTab = isMasterTab ? 'trains' : isTransactionTab ? 'finance' : activeTab
  const highlightedSchedules = schedules.filter(s => s.tripCategory === 'sedang_jalan' || (s.paxCount || 0) > 0).slice(0, 6)
  const previewSchedules = highlightedSchedules.length > 0 ? highlightedSchedules : schedules.slice(0, 5)

  return (
    <OperationalDashboardShell
      role="admin"
      layout="topbar"
      roleBadge="Admin Operasional"
      subtitle="Pusat Kendali"
      menuGroups={menuGroups}
      activeTab={shellActiveTab}
      onSelectTab={setActiveTab}
      loading={loading}
      error={error}
      onRefresh={loadAdminData}
      notifications={adminNotifications}
      onNotificationClick={(n) => setActiveTab(n.targetTab || 'services')}
    >
      <div style={{ paddingBottom: '2.5rem' }}>
        {/* Segmented Sub-Tabs for Master Data */}
        {isMasterTab && (
          <div style={{ display: 'inline-flex', gap: '0.25rem', padding: 4, background: '#e2e8f0', borderRadius: 10, marginBottom: '1rem' }} role="tablist" aria-label="Master Data">
            {[
              { id: 'trains', label: `Armada (${trains.length})` },
              { id: 'routes', label: `Rute (${routes.length})` },
              { id: 'stations', label: `Stasiun (${stations.length})` },
            ].map((sub) => (
              <button
                key={sub.id}
                type="button"
                role="tab"
                aria-selected={activeTab === sub.id}
                onClick={() => setActiveTab(sub.id)}
                style={{
                  padding: '0.4rem 0.9rem',
                  borderRadius: 8,
                  border: 'none',
                  background: activeTab === sub.id ? '#ffffff' : 'transparent',
                  color: activeTab === sub.id ? '#0f172a' : '#475569',
                  fontSize: '0.8rem',
                  fontWeight: activeTab === sub.id ? 700 : 500,
                  boxShadow: activeTab === sub.id ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                  cursor: 'pointer',
                }}
              >
                {sub.label}
              </button>
            ))}
          </div>
        )}

        {/* Segmented Sub-Tabs for Transaksi */}
        {isTransactionTab && (
          <div style={{ display: 'inline-flex', gap: '0.25rem', padding: 4, background: '#e2e8f0', borderRadius: 10, marginBottom: '1rem' }} role="tablist" aria-label="Transaksi">
            {[
              { id: 'finance', label: 'Keuangan' },
              { id: 'bookings', label: `Pemesanan (${bookings.length})` },
              { id: 'users', label: `Pengguna (${usersList.length})` },
            ].map((sub) => (
              <button
                key={sub.id}
                type="button"
                role="tab"
                aria-selected={activeTab === sub.id}
                onClick={() => setActiveTab(sub.id)}
                style={{
                  padding: '0.4rem 0.9rem',
                  borderRadius: 8,
                  border: 'none',
                  background: activeTab === sub.id ? '#ffffff' : 'transparent',
                  color: activeTab === sub.id ? '#0f172a' : '#475569',
                  fontSize: '0.8rem',
                  fontWeight: activeTab === sub.id ? 700 : 500,
                  boxShadow: activeTab === sub.id ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                  cursor: 'pointer',
                }}
              >
                {sub.label}
              </button>
            ))}
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════════════
            TAB: LAYANAN (PESANAN MAKANAN & LAPORAN PENUMPANG)
        ══════════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'services' && (
          <div style={{ display: 'grid', gap: '1rem' }}>
            <StaffServiceDesk scheduleIds={[]} isAdmin={true} showOrders={true} showReports={true} />
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════════════
            TAB 1: RINGKASAN (MINIMAL EXECUTIVE OVERVIEW)
        ══════════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'overview' && (
          <div style={{ display: 'grid', gap: '1rem' }}>
            {/* Single Clean KPI Strip (No 6 Chunky Boxes) */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                background: '#ffffff',
                border: '1px solid #e2e8f0',
                borderRadius: 12,
                overflow: 'hidden',
              }}
            >
              {[
                { label: 'Sedang Jalan', value: stats.sedangJalan, color: '#059669' },
                { label: 'Belum Jalan', value: stats.belumJalan, color: '#1a428a' },
                { label: 'Pendapatan Bersih', value: formatIDR(financialData.netRevenue || stats.revenue || 0), color: '#0f172a' },
                { label: 'Armada · Stasiun', value: `${stats.trains} · ${stats.stations}`, color: '#334155' },
              ].map((kpi, idx) => (
                <div
                  key={kpi.label}
                  style={{
                    padding: '1rem 1.2rem',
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

            {/* Compact Single-Row Quick Actions (No Rainbow Cards) */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
              <button
                type="button"
                className="rh-btn rh-btn-sm rh-btn-primary"
                onClick={() => {
                  suggestNextStaffEmail()
                  setStaffModalOpen(true)
                }}
              >
                <Plus size={14} /> Akun Petugas
              </button>
              <button
                type="button"
                className="rh-btn rh-btn-sm rh-btn-secondary"
                onClick={() => setTrainModalOpen(true)}
              >
                <Plus size={14} /> Armada
              </button>
              <button
                type="button"
                className="rh-btn rh-btn-sm rh-btn-secondary"
                onClick={() => setRouteModalOpen(true)}
              >
                <Plus size={14} /> Rute
              </button>
              <button
                type="button"
                className="rh-btn rh-btn-sm rh-btn-ghost"
                onClick={() => setActiveTab('journeys')}
                style={{ marginLeft: 'auto' }}
              >
                Semua Jadwal ({schedules.length}) <ChevronRight size={14} />
              </button>
            </div>

            {/* Visual Analytics & Operational Distribution (Desktop, iPad, Mobile) */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: '1rem' }}>
              {/* Chart 1: Donut Occupancy Gauge */}
              <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '1.25rem', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                <DonutProgress
                  percent={Math.min(100, Math.round((stats.bookings / Math.max(stats.activeSchedules * 40, 1)) * 100)) || 65}
                  title="Tingkat Keterisian Kursi"
                  subtitle={`${stats.bookings} pemesanan dari kapasitas aktif`}
                  color="#1a428a"
                />
              </div>

              {/* Chart 2: Top Routes & Trains */}
              <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '1.25rem' }}>
                <HorizontalBarChart
                  title="Okupansi Koridor Unggulan"
                  items={[
                    { label: 'KA Argo Bromo Anggrek', value: 88, displayValue: '88% Penuh', color: '#1a428a' },
                    { label: 'KA Taksaka', value: 76, displayValue: '76% Penuh', color: '#059669' },
                    { label: 'KA Argo Parahyangan', value: 92, displayValue: '92% Penuh', color: '#2563eb' },
                    { label: 'KA Turangga', value: 70, displayValue: '70% Penuh', color: '#ea580c' },
                  ]}
                />
              </div>

              {/* Chart 3: Revenue Stream Distribution */}
              <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '1.25rem' }}>
                <div style={{ fontSize: '0.82rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.75rem' }}>
                  Distribusi Arus Kas
                </div>
                <SegmentedStatusBar
                  totalLabel="Kas Bersih Operasional"
                  totalValue={formatIDR(financialData.netRevenue || stats.revenue || 0)}
                  segments={[
                    { label: 'Tiket KA', value: financialData.ticketRevenue || stats.revenue || 1, displayValue: formatIDR(financialData.ticketRevenue || stats.revenue || 0), color: '#1a428a' },
                    { label: 'Kuliner', value: financialData.foodRevenue || 0, displayValue: formatIDR(financialData.foodRevenue || 0), color: '#059669' },
                    { label: 'Refund', value: financialData.refundDeductions || 0, displayValue: `- ${formatIDR(financialData.refundDeductions || 0)}`, color: '#dc2626' },
                  ]}
                />
              </div>
            </div>

            {/* Clean Active Journeys List */}
            <section style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 12, overflow: 'hidden' }}>
              <div style={{ padding: '0.85rem 1.15rem', borderBottom: '1px solid #f1f5f9', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: '0.9rem', color: '#0f172a' }}>Perjalanan Hari Ini</strong>
                <span style={{ fontSize: '0.76rem', color: '#64748b' }}>{previewSchedules.length} dari {schedules.length}</span>
              </div>

              {previewSchedules.length === 0 ? (
                <div style={{ padding: '2rem', textAlign: 'center', color: '#64748b', fontSize: '0.86rem' }}>
                  Belum ada jadwal aktif hari ini.
                </div>
              ) : (
                <div>
                  {previewSchedules.map((sch, idx) => (
                    <div
                      key={sch.id}
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '0.75rem',
                        padding: '0.8rem 1.15rem',
                        borderTop: idx > 0 ? '1px solid #f1f5f9' : 'none',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: '0.88rem', color: '#0f172a' }}>{sch.trains?.name}</strong>
                          <span style={{ fontSize: '0.74rem', color: '#64748b' }}>{sch.trains?.train_number}</span>
                        </div>
                        <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: 2 }}>
                          {sch.routes?.name} · {formatTime(sch.departure_time)} WIB
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                        <span style={{ fontSize: '0.76rem', color: '#64748b' }}>
                          {sch.paxCount} pnp
                        </span>
                        <StatusBadge status={sch.status} />
                        <button
                          type="button"
                          className="rh-btn rh-btn-sm rh-btn-ghost"
                          onClick={() => openManifestModal(sch)}
                        >
                          Manifest
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════════════
            TAB 2: PERJALANAN KERETA (JOURNEYS / SCHEDULES)
        ══════════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'journeys' && (() => {
          const todayStr = jakartaDateInputValue()
          const currentRangePreset =
            journeyDateFrom === todayStr && journeyDateTo === todayStr ? 'today'
              : journeyDateFrom === todayStr && journeyDateTo === addDateDays(todayStr, 6) ? '7d'
                : journeyDateFrom === '2026-12-01' && journeyDateTo === '2026-12-31' ? 'dec2026'
                  : journeyDateFrom === '2026-12-25' && journeyDateTo === '2026-12-25' ? 'christmas'
                    : journeyDateFrom === '2026-01-01' && journeyDateTo === '2026-12-31' ? 'full2026'
                      : 'custom'

          const journeyFilterCount =
            (journeyStatusFilter !== 'all' ? 1 : 0)
            + (journeySearch.trim() ? 1 : 0)
            + (onlyRealAccountsFilter ? 1 : 0)
            + (journeyDateFrom !== todayDefaultStr || journeyDateTo !== '2026-12-25' ? 1 : 0)

          const sedangCount = journeySchedules.filter(s => s.tripCategory === 'sedang_jalan').length
          const belumCount = journeySchedules.filter(s => s.tripCategory === 'belum_jalan').length
          const sudahCount = journeySchedules.filter(s => s.tripCategory === 'sudah_jalan').length

          return (
            <section className="rh-card" style={{ padding: '1.35rem' }}>
              {/* Clean Header */}
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', marginBottom: '1rem' }}>
                <div>
                  <h2 className="rh-h4" style={{ margin: 0 }}>
                    Jadwal &amp; Manifest ({filteredJourneys.length})
                  </h2>
                  <small style={{ color: '#64748b' }}>
                    Periode {journeyDateFrom} s/d {journeyDateTo} · Baris hijau menandakan sudah ada penumpang
                  </small>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="rh-btn rh-btn-sm rh-btn-secondary"
                    onClick={handleExportJourneysCSV}
                  >
                    <Download size={14} /> Excel
                  </button>
                  <button
                    type="button"
                    className="rh-btn rh-btn-sm rh-btn-ghost"
                    onClick={() => loadJourneysInternal(journeyDateFrom, journeyDateTo)}
                    title="Segarkan data jadwal"
                  >
                    <RefreshCw size={14} className={journeysLoading ? 'rh-spin' : ''} /> Muat Ulang
                  </button>
                </div>
              </div>

              {/* Single Clean Filter Bar + Collapsible Custom Date Range */}
              <AdminFilterBar
                searchValue={journeySearch}
                onSearchChange={(val) => { setJourneySearch(val); journeysPagination.setPage(1) }}
                searchPlaceholder="Cari kereta, nomor KA, atau rute..."
                searchLabel="Cari jadwal perjalanan"
                activeFilterCount={journeyFilterCount}
                onReset={() => {
                  setJourneyStatusFilter('all')
                  setJourneySearch('')
                  setOnlyRealAccountsFilter(false)
                  applyJourneyDateRange(todayDefaultStr, '2026-12-25')
                  journeysPagination.setPage(1)
                }}
                resultText={`${filteredJourneys.length} jadwal`}
                advancedLabel={`Rentang Tanggal (${journeyDateFrom} – ${journeyDateTo})`}
                advancedActiveCount={currentRangePreset === 'custom' ? 1 : 0}
                advancedFilters={
                  <>
                    <select
                      className="rh-admin-compact-select"
                      aria-label="Pintasan rentang tanggal jadwal"
                      value={currentRangePreset}
                      onChange={(e) => {
                        const preset = e.target.value
                        if (preset === 'today') applyJourneyDateRange(todayStr, todayStr)
                        else if (preset === '7d') applyJourneyDateRange(todayStr, addDateDays(todayStr, 6))
                        else if (preset === 'dec2026') applyJourneyDateRange('2026-12-01', '2026-12-31')
                        else if (preset === 'christmas') applyJourneyDateRange('2026-12-25', '2026-12-25')
                        else if (preset === 'full2026') applyJourneyDateRange('2026-01-01', '2026-12-31')
                        journeysPagination.setPage(1)
                      }}
                    >
                      <option value="today">Hari Ini</option>
                      <option value="7d">7 Hari Ini</option>
                      <option value="dec2026">Desember 2026</option>
                      <option value="christmas">25 Des 2026 (Natal)</option>
                      <option value="full2026">Sepanjang 2026</option>
                      {currentRangePreset === 'custom' && <option value="custom">Rentang Kustom</option>}
                    </select>

                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.78rem', color: '#475569' }}>
                      <span>Dari</span>
                      <input
                        type="date"
                        className="rh-admin-compact-date"
                        value={journeyDateFrom}
                        onChange={e => {
                          const val = e.target.value
                          setJourneyDateFrom(val)
                          journeysPagination.setPage(1)
                          if (val && journeyDateTo) {
                            loadJourneysInternal(val, journeyDateTo)
                          }
                        }}
                      />
                    </label>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.78rem', color: '#475569' }}>
                      <span>Sampai</span>
                      <input
                        type="date"
                        className="rh-admin-compact-date"
                        value={journeyDateTo}
                        onChange={e => {
                          const val = e.target.value
                          setJourneyDateTo(val)
                          journeysPagination.setPage(1)
                          if (journeyDateFrom && val) {
                            loadJourneysInternal(journeyDateFrom, val)
                          }
                        }}
                      />
                    </label>
                  </>
                }
              >
                <AdminSegmentedFilter
                  label="Filter status operasional perjalanan"
                  compact
                  value={journeyStatusFilter}
                  onChange={(val) => { setJourneyStatusFilter(val); journeysPagination.setPage(1) }}
                  options={[
                    { value: 'all', label: 'Semua', count: journeySchedules.length },
                    { value: 'sedang_jalan', label: 'Berjalan', count: sedangCount },
                    { value: 'belum_jalan', label: 'Belum', count: belumCount },
                    { value: 'sudah_jalan', label: 'Selesai', count: sudahCount },
                  ]}
                />

                <button
                  type="button"
                  className="rh-admin-toggle-chip"
                  aria-pressed={onlyRealAccountsFilter}
                  onClick={() => { setOnlyRealAccountsFilter(prev => !prev); journeysPagination.setPage(1) }}
                >
                  <Users size={13} aria-hidden="true" />
                  <span>Ada Penumpang</span>
                </button>
              </AdminFilterBar>

              {/* Journeys List Table */}
              <AdminTableRegion label="Tabel jadwal perjalanan kereta api">
                <table className="rh-admin-table" style={{ minWidth: 960 }}>
                  <thead>
                    <tr>
                      <th>Kereta Api</th>
                      <th>Rute</th>
                      <th>Berangkat</th>
                      <th>Tiba</th>
                      <th>Status</th>
                      <th>Petugas KA</th>
                      <th>Penumpang</th>
                      <th style={{ textAlign: 'right' }}>Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {journeysLoading ? (
                      <tr>
                        <td colSpan={8} style={{ padding: '2.25rem', textAlign: 'center', color: '#64748b' }}>
                          <RefreshCw size={20} className="rh-spin" style={{ margin: '0 auto 0.45rem', display: 'block' }} />
                          Memuat jadwal perjalanan kereta api...
                        </td>
                      </tr>
                    ) : journeysPagination.pageItems.length === 0 ? (
                      <tr>
                        <td colSpan={8} style={{ padding: '2.25rem', textAlign: 'center', color: '#64748b' }}>
                          Tidak ada jadwal perjalanan kereta api yang cocok dengan filter.
                        </td>
                      </tr>
                    ) : (
                      journeysPagination.pageItems.map(sch => {
                        const hasPassengers = (sch.paxCount || 0) > 0

                        return (
                          <tr
                            key={sch.id}
                            className={hasPassengers ? 'rh-journey-real-highlight' : ''}
                          >
                            <td>
                              <strong style={{ color: 'var(--rh-primary)' }}>{sch.trains?.name}</strong>
                              <small style={{ display: 'block', color: '#64748b', fontSize: '0.74rem' }}>
                                {sch.trains?.train_number} · {sch.trains?.service_class || 'Eksekutif'}
                              </small>
                            </td>

                            <td>
                              <span style={{ fontWeight: 600 }}>{sch.routes?.name}</span>
                              <small style={{ display: 'block', color: '#94a3b8', fontSize: '0.73rem' }}>
                                {sch.routes?.distance_km ? `${sch.routes.distance_km} KM` : 'Lintas Jawa'}
                              </small>
                            </td>

                            <td style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                              <strong>{formatTime(sch.departure_time)} WIB</strong>
                              <small style={{ display: 'block', color: '#64748b', fontSize: '0.74rem' }}>
                                {formatDate(sch.departure_time)}
                              </small>
                            </td>

                            <td style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                              <span>{formatTime(sch.arrival_time)} WIB</span>
                              <small style={{ display: 'block', color: '#94a3b8', fontSize: '0.74rem' }}>
                                {formatDate(sch.arrival_time)}
                              </small>
                            </td>

                            <td>
                              <StatusBadge status={sch.status} />
                              {sch.tripCategory === 'sedang_jalan' && (
                                <span style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 4, fontSize: '0.7rem', color: '#059669', fontWeight: 700 }}>
                                  <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#10b981' }} />
                                  Aktif
                                </span>
                              )}
                            </td>

                            <td>
                              {sch.assignedStaff?.length > 0 ? (
                                <div>
                                  {sch.assignedStaff.map(st => (
                                    <div key={st.id} style={{ fontSize: '0.79rem' }}>
                                      <span style={{ fontWeight: 600, display: 'block' }}>{st.profiles?.full_name || 'Petugas'}</span>
                                      <code style={{ fontSize: '0.72rem', color: '#64748b' }}>{st.profiles?.email}</code>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  className="rh-btn rh-btn-ghost rh-btn-xs"
                                  style={{ color: '#b45309', padding: '0.18rem 0.5rem', fontSize: '0.74rem', border: '1px dashed #f59e0b' }}
                                  title="Tugaskan petugas ke jadwal perjalanan ini"
                                  onClick={() => {
                                    setSelectedScheduleId(sch.id)
                                    setStaffSubTab('assignments')
                                    setAssignmentFormOpen(true)
                                    setActiveTab('staff')
                                  }}
                                >
                                  + Tugaskan
                                </button>
                              )}
                            </td>

                            <td style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                              <span style={{ fontWeight: 700, color: sch.paxCount > 0 ? '#059669' : '#94a3b8' }}>
                                {sch.paxCount} pnp
                              </span>
                            </td>

                            <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                              <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: '0.4rem', flexWrap: 'nowrap' }}>
                                <button
                                  type="button"
                                  className="rh-btn rh-btn-primary rh-btn-xs"
                                  onClick={() => { setManifestSearch(''); openManifestModal(sch) }}
                                  title="Lihat daftar penumpang, gerbong, dan kursi"
                                >
                                  <Eye size={13} /> Manifest
                                </button>

                                <select
                                  className="rh-admin-compact-select"
                                  aria-label={`Ubah status ${sch.trains?.name || 'perjalanan'}`}
                                  style={{ width: 'auto', minWidth: 118, flexShrink: 0, height: 30, fontSize: '0.75rem', padding: '0.15rem 1.9rem 0.15rem 0.55rem' }}
                                  value={sch.status}
                                  onChange={e => handleUpdateJourneyStatus(sch.id, e.target.value)}
                                >
                                  <option value="scheduled">Terjadwal</option>
                                  <option value="boarding">Boarding</option>
                                  <option value="departed">Berangkat</option>
                                  <option value="arrived">Tiba</option>
                                  <option value="delayed">Terlambat</option>
                                  <option value="cancelled">Dibatalkan</option>
                                </select>
                              </div>
                            </td>
                          </tr>
                        )
                      })
                    )}
                  </tbody>
                </table>
              </AdminTableRegion>

              <AdminPagination
                currentPage={journeysPagination.currentPage}
                totalPages={journeysPagination.totalPages}
                totalItems={journeysPagination.totalItems}
                pageSize={journeysPagination.pageSize}
                startIndex={journeysPagination.startIndex}
                endIndex={journeysPagination.endIndex}
                onPageChange={journeysPagination.setPage}
                onPageSizeChange={journeysPagination.setPageSize}
                itemLabel="jadwal"
              />
            </section>
          )
        })()}

        {/* ══════════════════════════════════════════════════════════════════════════
            TAB 3: MANAJEMEN ARMADA & SPESIFIKASI (TRAINS)
        ══════════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'trains' && (() => {
          const trainFilterCount = (trainSearch.trim() ? 1 : 0) + (trainClassFilter !== 'all' ? 1 : 0)
          return (
            <section className="rh-card" style={{ padding: '1.35rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem' }}>
                <div>
                  <h2 className="rh-h4" style={{ margin: 0 }}>Armada Kereta Api ({filteredTrains.length})</h2>
                  <small style={{ color: '#64748b' }}>Spesifikasi lokomotif, komposisi gerbong, dan regulasi operasional</small>
                </div>

                <button
                  type="button"
                  className="rh-btn rh-btn-primary rh-btn-sm"
                  onClick={() => setTrainModalOpen(true)}
                >
                  <Plus size={14} /> Tambah Armada
                </button>
              </div>

              <AdminFilterBar
                searchValue={trainSearch}
                onSearchChange={(val) => { setTrainSearch(val); trainsPagination.setPage(1) }}
                searchPlaceholder="Cari nama kereta, nomor KA, atau tipe lokomotif..."
                searchLabel="Cari armada kereta"
                activeFilterCount={trainFilterCount}
                onReset={() => { setTrainSearch(''); setTrainClassFilter('all'); trainsPagination.setPage(1) }}
                resultText={`${filteredTrains.length} armada`}
              >
                <select
                  className="rh-admin-compact-select"
                  aria-label="Filter kelas layanan armada"
                  value={trainClassFilter}
                  onChange={(e) => { setTrainClassFilter(e.target.value); trainsPagination.setPage(1) }}
                >
                  <option value="all">Semua Kelas</option>
                  {availableTrainClasses.map(cls => (
                    <option key={cls} value={cls}>{cls}</option>
                  ))}
                </select>
              </AdminFilterBar>

              {trainsPagination.pageItems.length === 0 ? (
                <div style={{ padding: '2.25rem', textAlign: 'center', color: '#64748b', fontSize: '0.86rem' }}>
                  Tidak ada armada yang cocok dengan filter.
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(310px, 1fr))', gap: '0.9rem' }}>
                  {trainsPagination.pageItems.map(tr => (
                    <article
                      key={tr.id}
                      style={{
                        border: '1px solid #e2e8f0',
                        borderRadius: 12,
                        padding: '1.1rem',
                        background: '#ffffff',
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'space-between',
                        gap: '0.7rem',
                      }}
                    >
                      <div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem', marginBottom: '0.45rem' }}>
                          <div>
                            <strong style={{ fontSize: '1.02rem', color: 'var(--rh-primary)' }}>{tr.name}</strong>
                            <small style={{ display: 'block', color: '#64748b', fontSize: '0.76rem' }}>{tr.operator || 'PT Kereta Api Indonesia'}</small>
                          </div>
                          <span className="rh-badge rh-badge-secondary" style={{ fontWeight: 700 }}>
                            {tr.train_number || 'KA Utama'}
                          </span>
                        </div>

                        <div style={{ marginBottom: '0.7rem' }}>
                          <span className="rh-badge rh-badge-primary" style={{ fontSize: '0.73rem' }}>
                            {tr.service_class || 'Eksekutif & Bisnis'}
                          </span>
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.45rem', background: '#f8fafc', padding: '0.65rem', borderRadius: 8, border: '1px solid #e2e8f0', fontSize: '0.76rem', marginBottom: '0.6rem' }}>
                          <div>
                            <span style={{ color: '#64748b', display: 'block' }}>Lokomotif</span>
                            <strong>{tr.description?.includes('Lokomotif:') ? tr.description.split('|')[0].replace('Lokomotif:', '').trim() : 'CC 206 GE'}</strong>
                          </div>
                          <div>
                            <span style={{ color: '#64748b', display: 'block' }}>Kapasitas</span>
                            <strong>320–400 Kursi</strong>
                          </div>
                          <div style={{ gridColumn: 'span 2', borderTop: '1px solid #e2e8f0', paddingTop: '0.35rem' }}>
                            <span style={{ color: '#64748b', display: 'block' }}>Formasi Gerbong</span>
                            <strong>{tr.description?.includes('Formasi:') ? tr.description.split('|')[1].replace('Formasi:', '').trim() : '8 Gerbong Eksekutif (K1) + 1 Restorasi + 1 Power'}</strong>
                          </div>
                        </div>

                        <p style={{ margin: 0, fontSize: '0.74rem', color: '#64748b', lineHeight: 1.45 }}>
                          {tr.description?.includes('Aturan:') ? tr.description.split('|')[2].replace('Aturan:', '').trim() : 'Maksimal 120 km/jam lintas utama. Toleransi bagasi kabin 20 kg.'}
                        </p>
                      </div>
                    </article>
                  ))}
                </div>
              )}

              <AdminPagination
                currentPage={trainsPagination.currentPage}
                totalPages={trainsPagination.totalPages}
                totalItems={trainsPagination.totalItems}
                pageSize={trainsPagination.pageSize}
                startIndex={trainsPagination.startIndex}
                endIndex={trainsPagination.endIndex}
                onPageChange={trainsPagination.setPage}
                onPageSizeChange={trainsPagination.setPageSize}
                pageSizeOptions={[9, 18, 36]}
                itemLabel="armada"
              />
            </section>
          )
        })()}

        {/* ══════════════════════════════════════════════════════════════════════════
            TAB 4: MANAJEMEN JALUR & RUTE (ROUTES)
        ══════════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'routes' && (
          <section className="rh-card" style={{ padding: '1.35rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem' }}>
              <div>
                <h2 className="rh-h4" style={{ margin: 0 }}>Jalur &amp; Koridor Rel ({filteredRoutes.length})</h2>
                <small style={{ color: '#64748b' }}>Daftar koridor perjalanan antar stasiun simpul dan jarak tempuh</small>
              </div>

              <button
                type="button"
                className="rh-btn rh-btn-primary rh-btn-sm"
                onClick={() => setRouteModalOpen(true)}
              >
                <Plus size={14} /> Tambah Rute
              </button>
            </div>

            <AdminFilterBar
              searchValue={routeSearch}
              onSearchChange={(val) => { setRouteSearch(val); routesPagination.setPage(1) }}
              searchPlaceholder="Cari nama rute atau jarak KM..."
              searchLabel="Cari rute kereta"
              activeFilterCount={routeSearch.trim() ? 1 : 0}
              onReset={() => { setRouteSearch(''); routesPagination.setPage(1) }}
              resultText={`${filteredRoutes.length} koridor`}
            />

            <AdminTableRegion label="Tabel koridor rute kereta">
              <table className="rh-admin-table" style={{ minWidth: 560 }}>
                <thead>
                  <tr>
                    <th>Nama Koridor / Rute</th>
                    <th>Jarak Tempuh</th>
                    <th>Wilayah</th>
                    <th style={{ textAlign: 'right' }}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {routesPagination.pageItems.length === 0 ? (
                    <tr>
                      <td colSpan={4} style={{ padding: '2.25rem', textAlign: 'center', color: '#64748b' }}>
                        Tidak ada rute yang cocok dengan pencarian.
                      </td>
                    </tr>
                  ) : (
                    routesPagination.pageItems.map(r => (
                      <tr key={r.id}>
                        <td><strong style={{ color: 'var(--rh-primary)' }}>{r.name}</strong></td>
                        <td style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                          <strong>{r.distance_km || 450} KM</strong>
                        </td>
                        <td style={{ color: '#64748b' }}>Jalur Utama Lintas Jawa</td>
                        <td style={{ textAlign: 'right' }}>
                          <span className="rh-badge rh-badge-primary">Aktif</span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </AdminTableRegion>

            <AdminPagination
              currentPage={routesPagination.currentPage}
              totalPages={routesPagination.totalPages}
              totalItems={routesPagination.totalItems}
              pageSize={routesPagination.pageSize}
              startIndex={routesPagination.startIndex}
              endIndex={routesPagination.endIndex}
              onPageChange={routesPagination.setPage}
              onPageSizeChange={routesPagination.setPageSize}
              pageSizeOptions={[12, 24, 50]}
              itemLabel="rute"
            />
          </section>
        )}

        {/* ══════════════════════════════════════════════════════════════════════════
            TAB 5: MANAJEMEN PETUGAS & AKUN CEPAT (STAFF)
        ══════════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'staff' && (
          <section className="rh-card" style={{ padding: '1.35rem' }}>
            {/* Header Title & Actions */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem' }}>
              <div>
                <h2 className="rh-h4" style={{ margin: 0 }}>
                  Petugas Operasional
                </h2>
                <small style={{ color: '#64748b' }}>
                  Password default <code>j01–j25@gmail.com</code>: <strong>{DEFAULT_STAFF_PASSWORD}</strong>
                </small>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="rh-btn rh-btn-ghost rh-btn-sm"
                  onClick={() => {
                    const text = PRE_BUNDLED_STAFF.map(s => `${s.fullName} | Email: ${s.email} | Password: ${s.password} | Rute: ${s.trainName || s.stationCode || '-'}`).join('\n')
                    copyToClipboard(text, '25 Kredensial Petugas')
                  }}
                >
                  <Copy size={13} /> Salin 25 Akun
                </button>
                <button
                  type="button"
                  className="rh-btn rh-btn-secondary rh-btn-sm"
                  onClick={handleExportStaffCatalogCSV}
                  title="Unduh 25 kredensial akun petugas ke format Excel"
                >
                  <Download size={14} /> Excel
                </button>
                <button
                  type="button"
                  className="rh-btn rh-btn-secondary rh-btn-sm"
                  onClick={handleAutoBundleAllStaff}
                  disabled={autoBundling}
                >
                  <RefreshCw size={14} className={autoBundling ? 'rh-spin' : ''} />
                  {autoBundling ? 'Memproses...' : 'Auto-Tugaskan'}
                </button>
                <button
                  type="button"
                  className="rh-btn rh-btn-primary rh-btn-sm"
                  onClick={() => {
                    suggestNextStaffEmail()
                    setStaffModalOpen(true)
                  }}
                >
                  <Plus size={14} /> Buat Akun
                </button>
              </div>
            </div>

            {/* Credential Notification Banner if newly created via modal */}
            {createdStaffCredential && (
              <div style={{ background: '#ecfdf5', border: '1px solid #6ee7b7', borderRadius: 10, padding: '0.85rem 1.1rem', marginBottom: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <strong style={{ color: '#065f46', fontSize: '0.9rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <CheckCircle2 size={15} /> Akun Petugas Baru Diaktifkan
                  </strong>
                  <div style={{ fontSize: '0.82rem', color: '#047857', marginTop: 3 }}>
                    Email: <code>{createdStaffCredential.email}</code> · Password: <code>{createdStaffCredential.password}</code> · {createdStaffCredential.type}
                  </div>
                </div>
                <button
                  type="button"
                  className="rh-btn rh-btn-sm rh-btn-primary"
                  onClick={() => copyToClipboard(`Email: ${createdStaffCredential.email}\nPassword: ${createdStaffCredential.password}`, 'Kredensial Petugas')}
                >
                  <Copy size={13} /> Salin
                </button>
              </div>
            )}

            {/* Clean Segmented Sub-Views so Admin never scrolls through 3 huge stacked sections */}
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', marginBottom: '1rem' }}>
              <AdminSegmentedFilter
                label="Sub-menu petugas operasional"
                value={staffSubTab}
                onChange={setStaffSubTab}
                options={[
                  { value: 'catalog', label: 'Katalog Petugas', count: PRE_BUNDLED_STAFF.length },
                  { value: 'assignments', label: 'Penugasan Aktif', count: assignments.length },
                  { value: 'accounts', label: 'Akun Terdaftar', count: staffUsers.length },
                ]}
              />

              {staffSubTab === 'assignments' && (
                <button
                  type="button"
                  className={`rh-btn rh-btn-sm ${assignmentFormOpen ? 'rh-btn-ghost' : 'rh-btn-primary'}`}
                  onClick={() => setAssignmentFormOpen(prev => !prev)}
                >
                  {assignmentFormOpen ? 'Tutup Form Penugasan' : '+ Tugaskan Manual'}
                </button>
              )}
            </div>

            {/* SUB-VIEW 1: KATALOG 25 PETUGAS */}
            {staffSubTab === 'catalog' && (
              <>
                <AdminFilterBar
                  searchValue={staffSearchQuery}
                  onSearchChange={(val) => { setStaffSearchQuery(val); staffCatalogPagination.setPage(1) }}
                  searchPlaceholder="Cari kereta, email (j01), atau stasiun..."
                  searchLabel="Cari katalog petugas"
                  activeFilterCount={(staffTabFilter !== 'all' ? 1 : 0) + (staffSearchQuery.trim() ? 1 : 0)}
                  onReset={() => { setStaffTabFilter('all'); setStaffSearchQuery(''); staffCatalogPagination.setPage(1) }}
                  resultText={`${filteredStaffCatalog.length} petugas`}
                >
                  <AdminSegmentedFilter
                    label="Filter tipe petugas"
                    compact
                    value={staffTabFilter}
                    onChange={(val) => { setStaffTabFilter(val); staffCatalogPagination.setPage(1) }}
                    options={[
                      { value: 'all', label: 'Semua', count: PRE_BUNDLED_STAFF.length },
                      { value: 'conductor', label: 'Kondektur', count: 20 },
                      { value: 'gate', label: 'Gerbang', count: 5 },
                    ]}
                  />
                </AdminFilterBar>

                {staffCatalogPagination.pageItems.length === 0 ? (
                  <div style={{ padding: '2.25rem', textAlign: 'center', color: '#64748b', fontSize: '0.86rem' }}>
                    Tidak ada petugas yang cocok dengan pencarian.
                  </div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '0.85rem' }}>
                    {staffCatalogPagination.pageItems.map(staff => {
                      const isGate = staff.staffType === 'gate'
                      return (
                        <div
                          key={staff.num}
                          style={{
                            padding: '1rem',
                            borderRadius: 12,
                            border: '1px solid #e2e8f0',
                            background: '#ffffff',
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'space-between',
                            gap: '0.65rem',
                          }}
                        >
                          <div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem', marginBottom: 6 }}>
                              <div>
                                <strong style={{ fontSize: '0.9rem', color: 'var(--rh-navy)', display: 'block', lineHeight: 1.25 }}>
                                  {staff.fullName}
                                </strong>
                                <span style={{ fontSize: '0.73rem', color: '#64748b' }}>
                                  {isGate ? 'Pemeriksa Tiket Gerbang' : 'Kondektur di Atas KA'}
                                </span>
                              </div>
                              <span
                                className="rh-badge"
                                style={{
                                  fontSize: '0.68rem',
                                  fontWeight: 700,
                                  background: isGate ? 'rgba(217, 119, 6, 0.12)' : 'rgba(26, 66, 138, 0.1)',
                                  color: isGate ? '#b45309' : 'var(--rh-primary)',
                                }}
                              >
                                {isGate ? 'Gate' : 'Kondektur'}
                              </span>
                            </div>

                            <div style={{
                              padding: '0.45rem 0.6rem',
                              borderRadius: 8,
                              background: isGate ? '#fffbeb' : '#f8fafc',
                              border: `1px solid ${isGate ? '#fde68a' : '#e2e8f0'}`,
                              marginBottom: '0.55rem',
                            }}>
                              <div style={{ fontSize: '0.75rem', fontWeight: 700, color: isGate ? '#92400e' : 'var(--rh-navy)' }}>
                                {isGate ? `Stasiun ${staff.stationName} (${staff.stationCode})` : `${staff.trainName} (${staff.trainNumber})`}
                              </div>
                              {staff.routeNote && (
                                <small style={{ color: '#64748b', fontSize: '0.7rem', display: 'block', marginTop: 2 }}>
                                  {staff.routeNote}
                                </small>
                              )}
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.4rem', fontSize: '0.76rem' }}>
                              <div style={{ background: '#f1f5f9', padding: '0.32rem 0.5rem', borderRadius: 6 }}>
                                <span style={{ color: '#64748b', fontSize: '0.67rem', display: 'block' }}>Email</span>
                                <code style={{ fontWeight: 700, color: '#0f172a' }}>{staff.email}</code>
                              </div>
                              <div style={{ background: '#f1f5f9', padding: '0.32rem 0.5rem', borderRadius: 6 }}>
                                <span style={{ color: '#64748b', fontSize: '0.67rem', display: 'block' }}>Password</span>
                                <code style={{ fontWeight: 700, color: '#059669' }}>{staff.password}</code>
                              </div>
                            </div>
                          </div>

                          <div style={{ display: 'flex', gap: '0.4rem' }}>
                            <button
                              type="button"
                              className="rh-btn rh-btn-secondary rh-btn-xs"
                              style={{ flex: 1, justifyContent: 'center' }}
                              onClick={() => copyToClipboard(`Email: ${staff.email}\nPassword: ${staff.password}`, staff.fullName)}
                            >
                              <Copy size={12} /> Salin
                            </button>

                            <button
                              type="button"
                              className="rh-btn rh-btn-primary rh-btn-xs"
                              style={{ flex: 1.3, justifyContent: 'center' }}
                              onClick={() => handleQuickLoginAsStaff(staff.email, staff.password)}
                              title={`Beralih login sebagai ${staff.email} ke dashboard petugas`}
                            >
                              <LogIn size={12} /> Masuk Cepat
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}

                <AdminPagination
                  currentPage={staffCatalogPagination.currentPage}
                  totalPages={staffCatalogPagination.totalPages}
                  totalItems={staffCatalogPagination.totalItems}
                  pageSize={staffCatalogPagination.pageSize}
                  startIndex={staffCatalogPagination.startIndex}
                  endIndex={staffCatalogPagination.endIndex}
                  onPageChange={staffCatalogPagination.setPage}
                  onPageSizeChange={staffCatalogPagination.setPageSize}
                  pageSizeOptions={[9, 15, 25]}
                  itemLabel="petugas"
                />
              </>
            )}

            {/* SUB-VIEW 2: PENUGASAN AKTIF */}
            {staffSubTab === 'assignments' && (
              <>
                {assignmentFormOpen && (
                  <form onSubmit={handleAssignStaff} style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: '1rem', marginBottom: '1rem' }}>
                    <strong style={{ display: 'block', fontSize: '0.88rem', marginBottom: '0.65rem', color: '#0f172a' }}>
                      Tugaskan Petugas ke Jadwal Kereta
                    </strong>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.65rem', alignItems: 'end' }}>
                      <label className="rh-input-group" style={{ margin: 0 }}>
                        <span className="rh-label-text">Petugas Operasional</span>
                        <select className="rh-input" value={selectedStaffId} onChange={e => setSelectedStaffId(e.target.value)} required>
                          <option value="">-- Pilih Petugas --</option>
                          {staffUsers.map(stf => (
                            <option key={stf.id} value={stf.id}>
                              {stf.full_name} ({stf.email}) · {stf.staff_type === 'gate' ? 'Gerbang' : 'Kondektur'}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="rh-input-group" style={{ margin: 0 }}>
                        <span className="rh-label-text">Jadwal Keberangkatan KA</span>
                        <select className="rh-input" value={selectedScheduleId} onChange={e => setSelectedScheduleId(e.target.value)} required>
                          <option value="">-- Pilih Jadwal --</option>
                          {(() => {
                            const list = [...assignableSchedules]
                            if (selectedScheduleId && !list.some(s => s.id === selectedScheduleId)) {
                              const found = journeySchedules.find(s => s.id === selectedScheduleId) || schedules.find(s => s.id === selectedScheduleId)
                              if (found) list.unshift(found)
                            }
                            return list.map(sch => (
                              <option key={sch.id} value={sch.id}>
                                {sch.trains?.name} · {sch.routes?.name} ({formatDate(sch.departure_time)} {formatTime(sch.departure_time)})
                              </option>
                            ))
                          })()}
                        </select>
                      </label>

                      <button type="submit" className="rh-btn rh-btn-primary" disabled={assigning} style={{ minHeight: 42 }}>
                        {assigning ? <RefreshCw size={15} className="rh-spin" /> : 'Simpan Penugasan'}
                      </button>
                    </div>
                  </form>
                )}

                <AdminFilterBar
                  searchValue={assignmentSearch}
                  onSearchChange={(val) => { setAssignmentSearch(val); assignmentsPagination.setPage(1) }}
                  searchPlaceholder="Cari nama petugas, email, kereta, atau rute..."
                  searchLabel="Cari penugasan aktif"
                  activeFilterCount={assignmentSearch.trim() ? 1 : 0}
                  onReset={() => { setAssignmentSearch(''); assignmentsPagination.setPage(1) }}
                  resultText={`${filteredAssignments.length} penugasan`}
                />

                <AdminTableRegion label="Tabel penugasan petugas aktif">
                  <table className="rh-admin-table" style={{ minWidth: 680 }}>
                    <thead>
                      <tr>
                        <th>Petugas</th>
                        <th>Kereta Api</th>
                        <th>Rute</th>
                        <th>Berangkat</th>
                        <th style={{ textAlign: 'right' }}>Aksi</th>
                      </tr>
                    </thead>
                    <tbody>
                      {assignmentsPagination.pageItems.length === 0 ? (
                        <tr>
                          <td colSpan={5} style={{ padding: '2.25rem', textAlign: 'center', color: '#64748b' }}>
                            {assignments.length === 0
                              ? 'Belum ada penugasan manual di database. Jadwal otomatis menggunakan paket petugas bawaan.'
                              : 'Tidak ada penugasan yang cocok dengan pencarian.'}
                          </td>
                        </tr>
                      ) : (
                        assignmentsPagination.pageItems.map(a => (
                          <tr key={a.id}>
                            <td>
                              <strong>{a.profiles?.full_name || 'Petugas'}</strong>
                              <small style={{ display: 'block', color: '#64748b', fontSize: '0.75rem' }}>{a.profiles?.email}</small>
                            </td>
                            <td><strong>{a.schedules?.trains?.name}</strong></td>
                            <td>{a.schedules?.routes?.name}</td>
                            <td style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                              {formatDate(a.schedules?.departure_time)} {formatTime(a.schedules?.departure_time)}
                            </td>
                            <td style={{ textAlign: 'right' }}>
                              <button
                                type="button"
                                className="rh-btn rh-btn-ghost rh-btn-xs"
                                style={{ color: 'var(--rh-danger)' }}
                                onClick={() => handleRemoveAssignment(a.id)}
                              >
                                <Trash2 size={14} /> Hapus
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </AdminTableRegion>

                <AdminPagination
                  currentPage={assignmentsPagination.currentPage}
                  totalPages={assignmentsPagination.totalPages}
                  totalItems={assignmentsPagination.totalItems}
                  pageSize={assignmentsPagination.pageSize}
                  startIndex={assignmentsPagination.startIndex}
                  endIndex={assignmentsPagination.endIndex}
                  onPageChange={assignmentsPagination.setPage}
                  onPageSizeChange={assignmentsPagination.setPageSize}
                  itemLabel="penugasan"
                />
              </>
            )}

            {/* SUB-VIEW 3: AKUN PETUGAS TERDAFTAR DI DB */}
            {staffSubTab === 'accounts' && (
              <>
                <AdminFilterBar
                  searchValue={staffAccountSearch}
                  onSearchChange={(val) => { setStaffAccountSearch(val); staffAccountsPagination.setPage(1) }}
                  searchPlaceholder="Cari nama atau email akun petugas..."
                  searchLabel="Cari akun petugas terdaftar"
                  activeFilterCount={(staffAccountSearch.trim() ? 1 : 0) + (staffAccountTypeFilter !== 'all' ? 1 : 0)}
                  onReset={() => { setStaffAccountSearch(''); setStaffAccountTypeFilter('all'); staffAccountsPagination.setPage(1) }}
                  resultText={`${filteredStaffAccounts.length} akun`}
                >
                  <AdminSegmentedFilter
                    label="Filter posisi petugas terdaftar"
                    compact
                    value={staffAccountTypeFilter}
                    onChange={(val) => { setStaffAccountTypeFilter(val); staffAccountsPagination.setPage(1) }}
                    options={[
                      { value: 'all', label: 'Semua' },
                      { value: 'conductor', label: 'Kondektur' },
                      { value: 'gate', label: 'Gerbang' },
                    ]}
                  />
                </AdminFilterBar>

                {staffAccountsPagination.pageItems.length === 0 ? (
                  <div style={{ padding: '2.25rem', textAlign: 'center', color: '#64748b', fontSize: '0.86rem' }}>
                    Tidak ada akun petugas terdaftar yang cocok.
                  </div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '0.75rem' }}>
                    {staffAccountsPagination.pageItems.map(stf => {
                      const isGate = stf.staff_type === 'gate'
                      return (
                        <div key={stf.id} style={{ padding: '0.85rem 1rem', borderRadius: 10, border: '1px solid #e2e8f0', background: '#ffffff' }}>
                          <strong style={{ fontSize: '0.9rem', display: 'block', marginBottom: 2 }}>{stf.full_name}</strong>
                          <div style={{ fontSize: '0.78rem', color: '#64748b', marginBottom: 6 }}>
                            <code>{stf.email}</code>
                          </div>
                          <span
                            className="rh-badge"
                            style={{
                              fontSize: '0.7rem',
                              fontWeight: 700,
                              background: isGate ? 'rgba(217, 119, 6, 0.12)' : 'rgba(26, 66, 138, 0.1)',
                              color: isGate ? '#b45309' : 'var(--rh-primary)',
                            }}
                          >
                            {isGate ? 'Petugas Gerbang Stasiun' : 'Kondektur KA'}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                )}

                <AdminPagination
                  currentPage={staffAccountsPagination.currentPage}
                  totalPages={staffAccountsPagination.totalPages}
                  totalItems={staffAccountsPagination.totalItems}
                  pageSize={staffAccountsPagination.pageSize}
                  startIndex={staffAccountsPagination.startIndex}
                  endIndex={staffAccountsPagination.endIndex}
                  onPageChange={staffAccountsPagination.setPage}
                  onPageSizeChange={staffAccountsPagination.setPageSize}
                  pageSizeOptions={[12, 24, 48]}
                  itemLabel="akun"
                />
              </>
            )}
          </section>
        )}

        {/* ══════════════════════════════════════════════════════════════════════════
            TAB 6: LAPORAN KEUANGAN & OPERASIONAL (FINANCE)
        ══════════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'finance' && (() => {
          const financeFilterCount =
            (financialCategoryFilter !== 'all' ? 1 : 0)
            + (financialStatusFilter !== 'all' ? 1 : 0)
            + (financialMethodFilter !== 'all' ? 1 : 0)
            + (financialSearch.trim() ? 1 : 0)
            + (financialDateFrom || financialDateTo ? 1 : 0)
          const advancedFinanceCount =
            (financialMethodFilter !== 'all' ? 1 : 0)
            + (financialDateFrom || financialDateTo ? 1 : 0)
          const isFinanceFiltered = financeFilterCount > 0
          const summaryToShow = isFinanceFiltered ? filteredFinanceSummary : financialData
          const resetFinanceFilters = () => {
            setFinancialCategoryFilter('all')
            setFinancialStatusFilter('all')
            setFinancialMethodFilter('all')
            setFinancialSearch('')
            setFinancialDatePreset('all')
            setFinancialDateFrom('')
            setFinancialDateTo('')
            financePagination.setPage(1)
          }

          return (
            <section className="rh-card" style={{ padding: '1.35rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem' }}>
                <div>
                  <h2 className="rh-h4" style={{ margin: 0 }}>
                    Transaksi &amp; Laporan Keuangan
                  </h2>
                  <small style={{ color: '#64748b' }}>
                    {isFinanceFiltered
                      ? `Ringkasan berdasarkan ${filteredTransactions.length} transaksi terfilter`
                      : `Rekapitulasi ${financialData.transactions.length} transaksi tiket, kuliner, dan refund`}
                  </small>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="rh-btn rh-btn-sm rh-btn-secondary"
                    onClick={handleExportFinancialCSV}
                  >
                    <Download size={14} /> Excel{isFinanceFiltered ? ' (Terfilter)' : ''}
                  </button>
                  <button
                    type="button"
                    className="rh-btn rh-btn-sm rh-btn-ghost"
                    onClick={() => window.print()}
                  >
                    <Printer size={14} /> Cetak
                  </button>
                  <button
                    type="button"
                    className="rh-btn rh-btn-sm rh-btn-primary"
                    onClick={loadFinancialData}
                    disabled={financialLoading}
                  >
                    <RefreshCw size={14} className={financialLoading ? 'rh-spin' : ''} /> Muat Ulang
                  </button>
                </div>
              </div>

              {/* Clean Unified KPI Strip (matches Overview, never chunky) */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                  background: '#ffffff',
                  border: '1px solid #e2e8f0',
                  borderRadius: 12,
                  overflow: 'hidden',
                  marginBottom: '1rem',
                }}
              >
                {[
                  { label: 'Tiket (Gross)', value: formatIDR(summaryToShow.ticketRevenue), color: '#1a428a' },
                  { label: 'Kuliner Restorasi', value: formatIDR(summaryToShow.foodRevenue), color: '#059669' },
                  { label: 'Refund Pembatalan', value: `- ${formatIDR(summaryToShow.refundDeductions)}`, color: '#dc2626' },
                  { label: 'Pendapatan Bersih', value: formatIDR(summaryToShow.netRevenue), color: '#065f46', highlight: true },
                ].map((kpi, idx) => (
                  <div
                    key={kpi.label}
                    style={{
                      padding: '0.9rem 1.1rem',
                      background: kpi.highlight ? '#ecfdf5' : '#ffffff',
                      borderTop: idx > 0 ? '1px solid #f1f5f9' : 'none',
                      borderLeft: idx > 0 ? '1px solid #f1f5f9' : 'none',
                    }}
                  >
                    <span style={{ display: 'block', fontSize: '0.74rem', fontWeight: 600, color: kpi.highlight ? '#047857' : '#64748b' }}>
                      {kpi.label}
                    </span>
                    <strong style={{ display: 'block', fontSize: '1.2rem', fontWeight: 800, color: kpi.color, marginTop: '0.2rem', fontVariantNumeric: 'tabular-nums' }}>
                      {kpi.value}
                    </strong>
                  </div>
                ))}
              </div>

              {/* Clean Filter Bar for Transactions */}
              <AdminFilterBar
                searchValue={financialSearch}
                onSearchChange={(val) => { setFinancialSearch(val); financePagination.setPage(1) }}
                searchPlaceholder="Cari kode transaksi, kereta, rute, atau pemesan..."
                searchLabel="Cari transaksi keuangan"
                activeFilterCount={financeFilterCount}
                onReset={resetFinanceFilters}
                resultText={`${filteredTransactions.length} transaksi`}
                advancedLabel="Metode & Tanggal"
                advancedActiveCount={advancedFinanceCount}
                advancedFilters={
                  <>
                    <select
                      className="rh-admin-compact-select"
                      aria-label="Filter metode pembayaran"
                      value={financialMethodFilter}
                      onChange={(e) => { setFinancialMethodFilter(e.target.value); financePagination.setPage(1) }}
                    >
                      <option value="all">Semua Metode</option>
                      {availableFinanceMethods.map(m => (
                        <option key={m.value} value={m.value}>{m.label}</option>
                      ))}
                    </select>

                    <select
                      className="rh-admin-compact-select"
                      aria-label="Pintasan rentang tanggal transaksi"
                      value={financialDatePreset}
                      onChange={(e) => { applyFinancialDatePreset(e.target.value); financePagination.setPage(1) }}
                    >
                      <option value="all">Semua Tanggal</option>
                      <option value="today">Hari Ini</option>
                      <option value="7d">7 Hari Terakhir</option>
                      <option value="30d">30 Hari Terakhir</option>
                      <option value="custom">Rentang Kustom</option>
                    </select>

                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.78rem', color: '#475569' }}>
                      <span>Dari</span>
                      <input
                        type="date"
                        className="rh-admin-compact-date"
                        value={financialDateFrom}
                        onChange={(e) => {
                          setFinancialDateFrom(e.target.value)
                          setFinancialDatePreset('custom')
                          financePagination.setPage(1)
                        }}
                      />
                    </label>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.78rem', color: '#475569' }}>
                      <span>Sampai</span>
                      <input
                        type="date"
                        className="rh-admin-compact-date"
                        value={financialDateTo}
                        onChange={(e) => {
                          setFinancialDateTo(e.target.value)
                          setFinancialDatePreset('custom')
                          financePagination.setPage(1)
                        }}
                      />
                    </label>
                  </>
                }
              >
                <AdminSegmentedFilter
                  label="Filter kategori transaksi"
                  compact
                  value={financialCategoryFilter}
                  onChange={(val) => { setFinancialCategoryFilter(val); financePagination.setPage(1) }}
                  options={[
                    { value: 'all', label: 'Semua' },
                    { value: 'ticket', label: 'Tiket' },
                    { value: 'food', label: 'Kuliner' },
                    { value: 'refund', label: 'Refund' },
                  ]}
                />

                <select
                  className="rh-admin-compact-select"
                  aria-label="Filter status transaksi"
                  value={financialStatusFilter}
                  onChange={(e) => { setFinancialStatusFilter(e.target.value); financePagination.setPage(1) }}
                >
                  <option value="all">Semua Status</option>
                  <option value="paid">Terbayar / Selesai</option>
                  <option value="pending">Menunggu</option>
                  <option value="refunded">Dikembalikan</option>
                  <option value="expired">Kedaluwarsa</option>
                </select>
              </AdminFilterBar>

              {/* Transactions Table */}
              <AdminTableRegion label="Tabel transaksi keuangan">
                <table className="rh-admin-table" style={{ minWidth: 780 }}>
                  <thead>
                    <tr>
                      <th>Waktu</th>
                      <th>Kategori</th>
                      <th>Kode Referensi</th>
                      <th>Keterangan / Rute</th>
                      <th>Metode</th>
                      <th style={{ textAlign: 'right' }}>Jumlah (IDR)</th>
                      <th style={{ textAlign: 'center' }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {financialLoading ? (
                      <tr>
                        <td colSpan={7} style={{ padding: '2.25rem', textAlign: 'center', color: '#64748b' }}>
                          <RefreshCw size={20} className="rh-spin" style={{ margin: '0 auto 0.45rem', display: 'block' }} />
                          Memuat data transaksi keuangan...
                        </td>
                      </tr>
                    ) : financePagination.pageItems.length === 0 ? (
                      <tr>
                        <td colSpan={7} style={{ padding: '2.25rem', textAlign: 'center', color: '#64748b' }}>
                          Tidak ada transaksi yang cocok dengan filter saat ini.
                        </td>
                      </tr>
                    ) : (
                      financePagination.pageItems.map(tx => (
                        <tr key={`${tx.type}-${tx.id}-${tx.date}`}>
                          <td style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                            <strong style={{ display: 'block', fontSize: '0.82rem' }}>{formatDate(tx.date)}</strong>
                            <small style={{ color: '#64748b', fontSize: '0.74rem' }}>{formatTime(tx.date)} WIB</small>
                          </td>
                          <td>
                            <span className={`rh-badge ${tx.type === 'ticket' ? 'rh-badge-primary' : tx.type === 'food' ? 'rh-badge-success' : 'rh-badge-danger'}`}>
                              {tx.typeLabel}
                            </span>
                          </td>
                          <td>
                            <code style={{ fontWeight: 700, color: '#0f172a' }}>{tx.code}</code>
                          </td>
                          <td style={{ maxWidth: 320 }}>{tx.description}</td>
                          <td style={{ whiteSpace: 'nowrap', color: '#475569' }}>{tx.method}</td>
                          <td style={{ textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', color: tx.type === 'refund' ? '#dc2626' : '#059669' }}>
                            {tx.type === 'refund' ? '-' : '+'} {formatIDR(tx.amount)}
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <StatusBadge status={tx.status} label={tx.statusLabel} />
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </AdminTableRegion>

              <AdminPagination
                currentPage={financePagination.currentPage}
                totalPages={financePagination.totalPages}
                totalItems={financePagination.totalItems}
                pageSize={financePagination.pageSize}
                startIndex={financePagination.startIndex}
                endIndex={financePagination.endIndex}
                onPageChange={financePagination.setPage}
                onPageSizeChange={financePagination.setPageSize}
                itemLabel="transaksi"
              />
            </section>
          )
        })()}

        {/* ══════════════════════════════════════════════════════════════════════════
            TAB 7: MANAJEMEN STASIUN (STATIONS)
        ══════════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'stations' && (() => {
          const stationFilterCount = (stationSearch.trim() ? 1 : 0) + (stationProvinceFilter !== 'all' ? 1 : 0)
          return (
            <section className="rh-card" style={{ padding: '1.35rem' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', marginBottom: '1rem' }}>
                <div>
                  <h2 className="rh-h4" style={{ margin: 0 }}>Stasiun Kereta Api ({filteredStations.length})</h2>
                  <small style={{ color: '#64748b' }}>Daftar simpul stasiun aktif di Pulau Jawa</small>
                </div>
                <button
                  type="button"
                  className="rh-btn rh-btn-primary rh-btn-sm"
                  onClick={() => setStationModalOpen(true)}
                >
                  <Plus size={14} /> Tambah Stasiun
                </button>
              </div>

              <AdminFilterBar
                searchValue={stationSearch}
                onSearchChange={(val) => { setStationSearch(val); stationsPagination.setPage(1) }}
                searchPlaceholder="Cari kode, nama stasiun, atau kota..."
                searchLabel="Cari stasiun kereta api"
                activeFilterCount={stationFilterCount}
                onReset={() => { setStationSearch(''); setStationProvinceFilter('all'); stationsPagination.setPage(1) }}
                resultText={`${filteredStations.length} stasiun`}
              >
                <select
                  className="rh-admin-compact-select"
                  aria-label="Filter provinsi stasiun"
                  value={stationProvinceFilter}
                  onChange={e => { setStationProvinceFilter(e.target.value); stationsPagination.setPage(1) }}
                >
                  <option value="all">Semua Provinsi</option>
                  <option value="DKI Jakarta">DKI Jakarta</option>
                  <option value="Jawa Barat">Jawa Barat</option>
                  <option value="Jawa Tengah">Jawa Tengah</option>
                  <option value="DI Yogyakarta">DI Yogyakarta</option>
                  <option value="Jawa Timur">Jawa Timur</option>
                  <option value="Banten">Banten</option>
                </select>
              </AdminFilterBar>

              <AdminTableRegion label="Tabel stasiun kereta api">
                <table className="rh-admin-table" style={{ minWidth: 560 }}>
                  <thead>
                    <tr>
                      <th>Kode</th>
                      <th>Nama Stasiun</th>
                      <th>Kota</th>
                      <th>Provinsi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stationsPagination.pageItems.length === 0 ? (
                      <tr>
                        <td colSpan={4} style={{ padding: '2.25rem', textAlign: 'center', color: '#64748b' }}>
                          Tidak ada stasiun yang cocok dengan filter.
                        </td>
                      </tr>
                    ) : (
                      stationsPagination.pageItems.map(st => (
                        <tr key={st.id}>
                          <td><strong style={{ color: 'var(--rh-primary)' }}>{st.code}</strong></td>
                          <td><strong>{st.name}</strong></td>
                          <td>{st.city}</td>
                          <td>{st.province}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </AdminTableRegion>

              <AdminPagination
                currentPage={stationsPagination.currentPage}
                totalPages={stationsPagination.totalPages}
                totalItems={stationsPagination.totalItems}
                pageSize={stationsPagination.pageSize}
                startIndex={stationsPagination.startIndex}
                endIndex={stationsPagination.endIndex}
                onPageChange={stationsPagination.setPage}
                onPageSizeChange={stationsPagination.setPageSize}
                itemLabel="stasiun"
              />
            </section>
          )
        })()}

        {/* ══════════════════════════════════════════════════════════════════════════
            TAB 8: FORMASI KURSI (SEATS)
        ══════════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'seats' && (
          <section className="rh-card" style={{ padding: '1.5rem' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', marginBottom: '1.25rem' }}>
              <div>
                <h2 className="rh-h3" style={{ margin: 0 }}>Layout Formasi Kursi Kereta Api</h2>
                <p style={{ margin: '0.2rem 0 0', color: 'var(--rh-text-2)', fontSize: '0.88rem' }}>
                  Konfigurasi standar formasi kursi per gerbong (Row 1–10, Kolom A–B | C–D).
                </p>
              </div>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                {[1, 2, 3, 4, 5].map(cNum => (
                  <button
                    key={cNum}
                    type="button"
                    className={`rh-btn rh-btn-sm ${selectedCarriageIdx === cNum ? 'rh-btn-primary' : 'rh-btn-ghost'}`}
                    onClick={() => setSelectedCarriageIdx(cNum)}
                  >
                    Gerbong {cNum}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ maxWidth: 420, margin: '0 auto', background: 'var(--rh-surface)', border: '1px solid var(--rh-border)', borderRadius: 14, padding: '1.5rem' }}>
              <div style={{ textAlign: 'center', marginBottom: '1rem', fontWeight: 700, color: 'var(--rh-primary)' }}>
                ▲ ARAH LAJU KERETA API ▲
              </div>
              <div style={{ display: 'grid', gap: '0.5rem' }}>
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(rowNum => (
                  <div key={rowNum} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', gap: '0.4rem' }}>
                      <div style={{ width: 36, height: 36, borderRadius: 6, background: '#eff6ff', border: '1px solid #bfdbfe', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem', fontWeight: 700, color: 'var(--rh-primary)' }}>
                        {rowNum}A
                      </div>
                      <div style={{ width: 36, height: 36, borderRadius: 6, background: '#eff6ff', border: '1px solid #bfdbfe', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem', fontWeight: 700, color: 'var(--rh-primary)' }}>
                        {rowNum}B
                      </div>
                    </div>
                    <span style={{ fontSize: '0.7rem', color: 'var(--rh-text-3)', width: 24, textAlign: 'center' }}>{rowNum}</span>
                    <div style={{ display: 'flex', gap: '0.4rem' }}>
                      <div style={{ width: 36, height: 36, borderRadius: 6, background: '#eff6ff', border: '1px solid #bfdbfe', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem', fontWeight: 700, color: 'var(--rh-primary)' }}>
                        {rowNum}C
                      </div>
                      <div style={{ width: 36, height: 36, borderRadius: 6, background: '#eff6ff', border: '1px solid #bfdbfe', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem', fontWeight: 700, color: 'var(--rh-primary)' }}>
                        {rowNum}D
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* ══════════════════════════════════════════════════════════════════════════
            TAB 9: DATA PEMESANAN (BOOKINGS)
        ══════════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'bookings' && (() => {
          const bookingFilterCount =
            (bookingSearch.trim() ? 1 : 0)
            + (bookingStatusFilter !== 'all' ? 1 : 0)
            + (bookingDateFrom || bookingDateTo ? 1 : 0)
          const resetBookingFilters = () => {
            setBookingSearch('')
            setBookingStatusFilter('all')
            setBookingDateFrom('')
            setBookingDateTo('')
            bookingsPagination.setPage(1)
          }
          return (
            <section className="rh-card" style={{ padding: '1.35rem' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', marginBottom: '1rem' }}>
                <div>
                  <h2 className="rh-h4" style={{ margin: 0 }}>Data Pemesanan Tiket ({filteredBookings.length})</h2>
                  <small style={{ color: '#64748b' }}>Status pembayaran dan rincian reservasi penumpang</small>
                </div>
                <button
                  type="button"
                  className="rh-btn rh-btn-sm rh-btn-secondary"
                  onClick={handleExportBookingsCSV}
                >
                  <Download size={14} /> Unduh Excel
                </button>
              </div>

              <AdminFilterBar
                searchValue={bookingSearch}
                onSearchChange={(val) => { setBookingSearch(val); bookingsPagination.setPage(1) }}
                searchPlaceholder="Cari kode booking, nama pemesan, kereta, atau rute..."
                searchLabel="Cari data pemesanan"
                activeFilterCount={bookingFilterCount}
                onReset={resetBookingFilters}
                resultText={`${filteredBookings.length} booking`}
                advancedLabel="Filter Tanggal Berangkat"
                advancedActiveCount={bookingDateFrom || bookingDateTo ? 1 : 0}
                advancedFilters={
                  <>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.78rem', color: '#475569' }}>
                      <span>Dari</span>
                      <input
                        type="date"
                        className="rh-admin-compact-date"
                        value={bookingDateFrom}
                        onChange={(e) => { setBookingDateFrom(e.target.value); bookingsPagination.setPage(1) }}
                      />
                    </label>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.78rem', color: '#475569' }}>
                      <span>Sampai</span>
                      <input
                        type="date"
                        className="rh-admin-compact-date"
                        value={bookingDateTo}
                        onChange={(e) => { setBookingDateTo(e.target.value); bookingsPagination.setPage(1) }}
                      />
                    </label>
                  </>
                }
              >
                <select
                  className="rh-admin-compact-select"
                  aria-label="Filter status pemesanan"
                  value={bookingStatusFilter}
                  onChange={e => { setBookingStatusFilter(e.target.value); bookingsPagination.setPage(1) }}
                >
                  <option value="all">Semua Status</option>
                  <option value="paid">Terbayar</option>
                  <option value="pending">Menunggu</option>
                  <option value="cancelled">Dibatalkan</option>
                  <option value="expired">Kedaluwarsa</option>
                  <option value="refunded">Dikembalikan</option>
                </select>
              </AdminFilterBar>

              <AdminTableRegion label="Tabel data pemesanan tiket">
                <table className="rh-admin-table" style={{ minWidth: 760 }}>
                  <thead>
                    <tr>
                      <th>Kode Booking</th>
                      <th>Pemesan</th>
                      <th>Kereta Api &amp; Rute</th>
                      <th>Berangkat</th>
                      <th style={{ textAlign: 'right' }}>Total Tagihan</th>
                      <th style={{ textAlign: 'center' }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bookingsPagination.pageItems.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ padding: '2.25rem', textAlign: 'center', color: '#64748b' }}>
                          Tidak ada data pemesanan yang cocok dengan filter.
                        </td>
                      </tr>
                    ) : (
                      bookingsPagination.pageItems.map(b => (
                        <tr key={b.id}>
                          <td>
                            <code style={{ fontWeight: 700, color: 'var(--rh-primary)' }}>{b.booking_code}</code>
                          </td>
                          <td>
                            <strong>{b.profiles?.full_name || 'Penumpang'}</strong>
                            <small style={{ display: 'block', color: '#64748b', fontSize: '0.76rem' }}>{b.profiles?.email}</small>
                          </td>
                          <td>
                            <strong>{b.schedules?.trains?.name}</strong>
                            <small style={{ display: 'block', color: '#64748b', fontSize: '0.76rem' }}>{b.schedules?.routes?.name}</small>
                          </td>
                          <td style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                            {formatDate(b.schedules?.departure_time)}
                          </td>
                          <td style={{ textAlign: 'right', fontWeight: 700, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                            {formatIDR(b.total_amount)}
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <StatusBadge status={b.status} label={bookingStatusLabels[b.status]} />
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </AdminTableRegion>

              <AdminPagination
                currentPage={bookingsPagination.currentPage}
                totalPages={bookingsPagination.totalPages}
                totalItems={bookingsPagination.totalItems}
                pageSize={bookingsPagination.pageSize}
                startIndex={bookingsPagination.startIndex}
                endIndex={bookingsPagination.endIndex}
                onPageChange={bookingsPagination.setPage}
                onPageSizeChange={bookingsPagination.setPageSize}
                itemLabel="booking"
              />
            </section>
          )
        })()}

        {/* ══════════════════════════════════════════════════════════════════════════
            TAB 10: AKUN PENGGUNA (USERS)
        ══════════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'users' && (() => {
          const userFilterCount = (userSearch.trim() ? 1 : 0) + (userRoleFilter !== 'all' ? 1 : 0)
          return (
            <section className="rh-card" style={{ padding: '1.35rem' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', marginBottom: '1rem' }}>
                <div>
                  <h2 className="rh-h4" style={{ margin: 0 }}>Data Akun Pengguna ({filteredUsers.length})</h2>
                  <small style={{ color: '#64748b' }}>Profil penumpang, kondektur, petugas gerbang, dan administrator</small>
                </div>
                <button
                  type="button"
                  className="rh-btn rh-btn-sm rh-btn-secondary"
                  onClick={handleExportUsersCSV}
                >
                  <Download size={14} /> Unduh Excel
                </button>
              </div>

              <AdminFilterBar
                searchValue={userSearch}
                onSearchChange={(val) => { setUserSearch(val); usersPagination.setPage(1) }}
                searchPlaceholder="Cari nama, email, atau nomor HP..."
                searchLabel="Cari akun pengguna"
                activeFilterCount={userFilterCount}
                onReset={() => { setUserSearch(''); setUserRoleFilter('all'); usersPagination.setPage(1) }}
                resultText={`${filteredUsers.length} akun`}
              >
                <AdminSegmentedFilter
                  label="Filter peran pengguna"
                  compact
                  value={userRoleFilter}
                  onChange={(val) => { setUserRoleFilter(val); usersPagination.setPage(1) }}
                  options={[
                    { value: 'all', label: 'Semua' },
                    { value: 'passenger', label: 'Penumpang' },
                    { value: 'conductor', label: 'Kondektur' },
                    { value: 'gate', label: 'Gate' },
                    { value: 'admin', label: 'Admin' },
                  ]}
                />
              </AdminFilterBar>

              <AdminTableRegion label="Tabel akun pengguna">
                <table className="rh-admin-table" style={{ minWidth: 680 }}>
                  <thead>
                    <tr>
                      <th>Nama Pengguna</th>
                      <th>Email Akun</th>
                      <th>Peran Sistem</th>
                      <th>Telepon</th>
                      <th>Terdaftar</th>
                    </tr>
                  </thead>
                  <tbody>
                    {usersPagination.pageItems.length === 0 ? (
                      <tr>
                        <td colSpan={5} style={{ padding: '2.25rem', textAlign: 'center', color: '#64748b' }}>
                          Tidak ada akun pengguna yang cocok dengan filter.
                        </td>
                      </tr>
                    ) : (
                      usersPagination.pageItems.map(u => (
                        <tr key={u.id}>
                          <td><strong>{u.full_name || 'Pengguna'}</strong></td>
                          <td><code>{u.email}</code></td>
                          <td>
                            <span className={`rh-badge ${u.role === 'admin' ? 'rh-badge-danger' : u.role === 'conductor' || u.staff_type ? 'rh-badge-warning' : 'rh-badge-primary'}`}>
                              {u.role === 'admin' ? 'Administrator' : u.staff_type === 'gate' ? 'Petugas Gerbang' : u.role === 'conductor' ? 'Kondektur KA' : 'Penumpang'}
                            </span>
                          </td>
                          <td style={{ fontVariantNumeric: 'tabular-nums' }}>{u.phone_number || '-'}</td>
                          <td style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{formatDate(u.created_at)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </AdminTableRegion>

              <AdminPagination
                currentPage={usersPagination.currentPage}
                totalPages={usersPagination.totalPages}
                totalItems={usersPagination.totalItems}
                pageSize={usersPagination.pageSize}
                startIndex={usersPagination.startIndex}
                endIndex={usersPagination.endIndex}
                onPageChange={usersPagination.setPage}
                onPageSizeChange={usersPagination.setPageSize}
                itemLabel="pengguna"
              />
            </section>
          )
        })()}

        {/* ══════════════════════════════════════════════════════════════════════════
            TAB 11: LAYANAN LAPORAN (REPORTS)
        ══════════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'reports' && (
          <section className="rh-card" style={{ padding: '1.5rem' }}>
            <div style={{ marginBottom: '1.25rem' }}>
              <h2 className="rh-h3" style={{ margin: 0 }}>Layanan Bantuan &amp; Analitik Masalah Penumpang</h2>
              <p style={{ margin: '0.2rem 0 0', color: 'var(--rh-text-2)', fontSize: '0.88rem' }}>
                Pemantauan laporan keluhan, kehilangan barang di atas kereta api, dan tingkat kepuasan pelanggan.
              </p>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1rem' }}>
              <div style={{ border: '1px solid var(--rh-border)', borderRadius: 12, padding: '1.25rem', background: '#fff' }}>
                <span style={{ fontSize: '0.85rem', color: 'var(--rh-text-2)' }}>Tingkat Kepuasan Layanan (CSAT)</span>
                <strong style={{ display: 'block', fontSize: '1.8rem', color: '#10b981', margin: '0.25rem 0' }}>94.6%</strong>
                <small style={{ color: 'var(--rh-text-3)' }}>Berdasarkan ulasan e-tiket penumpang</small>
              </div>
              <div style={{ border: '1px solid var(--rh-border)', borderRadius: 12, padding: '1.25rem', background: '#fff' }}>
                <span style={{ fontSize: '0.85rem', color: 'var(--rh-text-2)' }}>Ketepatan Waktu Kereta (OTP)</span>
                <strong style={{ display: 'block', fontSize: '1.8rem', color: 'var(--rh-primary)', margin: '0.25rem 0' }}>96.8%</strong>
                <small style={{ color: 'var(--rh-text-3)' }}>On-time departure &amp; arrival rate</small>
              </div>
            </div>
          </section>
        )}

        {/* ══════════════════════════════════════════════════════════════════════════
            TAB 12: PENGUMUMAN SISTEM (CONTENT)
        ══════════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'content' && (
          <section className="rh-card" style={{ padding: '1.5rem' }}>
            <h2 className="rh-h3" style={{ margin: 0 }}>Pengumuman Resmi &amp; Siaran Operasional</h2>
            <p style={{ margin: '0.2rem 0 1rem', color: 'var(--rh-text-2)', fontSize: '0.88rem' }}>
              Papan siaran pemberitahuan resmi untuk ditampilkan pada aplikasi penumpang dan tiket.
            </p>
            <div style={{ padding: '1rem', borderRadius: 10, background: '#eff6ff', border: '1px solid #bfdbfe', color: 'var(--rh-primary)' }}>
              <strong>📢 Siaran Aktif:</strong> Jadwal operasional penuh Natal &amp; Libur Akhir Tahun 2026 s/d 25 Desember 2026 telah dibuka secara resmi di seluruh koridor Pulau Jawa.
            </div>
          </section>
        )}

      </div>

      {/* ══════════════════════════════════════════════════════════════════════════
          MODAL: MANIFEST PENUMPANG LENGKAP
      ══════════════════════════════════════════════════════════════════════════ */}
      {manifestModalOpen && selectedScheduleForManifest && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(15, 23, 42, 0.65)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
          <div style={{ background: '#fff', borderRadius: 16, width: '100%', maxWidth: 900, maxHeight: '90vh', display: 'flex', flexDirection: 'column', boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)' }}>
            {/* Modal Header */}
            <div style={{ padding: '1.25rem 1.5rem', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <h3 className="rh-h3" style={{ margin: 0 }}>Daftar Penumpang &amp; Petugas Kereta</h3>
                </div>
                <small style={{ color: 'var(--rh-text-2)' }}>
                  {selectedScheduleForManifest.trains?.name} ({selectedScheduleForManifest.trains?.train_number}) · {selectedScheduleForManifest.routes?.name} · {formatDate(selectedScheduleForManifest.departure_time)} {formatTime(selectedScheduleForManifest.departure_time)} WIB
                </small>
              </div>
              <button
                type="button"
                onClick={() => setManifestModalOpen(false)}
                style={{ border: 'none', background: '#f1f5f9', color: '#64748b', width: 32, height: 32, borderRadius: 8, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Content */}
            <div style={{ padding: '1.25rem 1.5rem', overflowY: 'auto', flex: 1 }}>
              {manifestLoading ? (
                <div style={{ padding: '3rem', textAlign: 'center', color: 'var(--rh-text-2)' }}>
                  <RefreshCw size={24} className="rh-spin" style={{ margin: '0 auto 0.75rem' }} />
                  <p>Memuat daftar penumpang dan status kursi...</p>
                </div>
              ) : manifestData ? (
                <div>
                  {/* Summary Bar */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.75rem', marginBottom: '1.25rem' }}>
                    <div style={{ background: '#ecfdf5', padding: '0.85rem', borderRadius: 10, border: '1px solid #6ee7b7' }}>
                      <span style={{ fontSize: '0.75rem', color: '#065f46', fontWeight: 700 }}>Total Penumpang</span>
                      <strong style={{ display: 'block', fontSize: '1.3rem', color: '#047857' }}>
                        {manifestData.summary?.totalPassengers || 0} Orang
                      </strong>
                    </div>

                    <div style={{ background: '#eff6ff', padding: '0.85rem', borderRadius: 10, border: '1px solid #bfdbfe' }}>
                      <span style={{ fontSize: '0.75rem', color: 'var(--rh-primary)' }}>Kapasitas Rangkaian</span>
                      <strong style={{ display: 'block', fontSize: '1.3rem', color: 'var(--rh-primary)' }}>
                        {manifestData.schedule?.capacity || 320} Kursi
                      </strong>
                    </div>

                    <div style={{ background: '#f8fafc', padding: '0.85rem', borderRadius: 10, border: '1px solid #e2e8f0' }}>
                      <span style={{ fontSize: '0.75rem', color: 'var(--rh-text-2)' }}>Kursi Tersedia</span>
                      <strong style={{ display: 'block', fontSize: '1.3rem', color: '#0f172a' }}>
                        {Math.max(0, (manifestData.schedule?.capacity || 320) - (manifestData.summary?.totalPassengers || 0))} Kursi
                      </strong>
                    </div>
                  </div>

                  {/* Staff Assignment on this trip */}
                  <div style={{ marginBottom: '1.25rem', padding: '0.85rem 1rem', background: '#f8fafc', borderRadius: 10, border: '1px solid #e2e8f0' }}>
                    <strong style={{ display: 'block', fontSize: '0.85rem', marginBottom: 6 }}>Petugas Kondektur Terjadwal:</strong>
                    {manifestData.staffList?.length > 0 ? (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
                        {manifestData.staffList.map(st => (
                          <div key={st.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.82rem', background: '#fff', padding: '0.35rem 0.65rem', borderRadius: 6, border: '1px solid #cbd5e1' }}>
                            <ShieldCheck size={14} color="var(--rh-primary)" />
                            <strong>{st.fullName}</strong>
                            <small style={{ color: 'var(--rh-text-2)' }}>({st.email})</small>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <span style={{ color: '#d97706', fontSize: '0.82rem' }}>Belum ada kondektur yang ditugaskan pada perjalanan ini.</span>
                    )}
                  </div>

                  {/* Passenger Table */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', marginBottom: '0.65rem' }}>
                    <h4 className="rh-h4" style={{ margin: 0 }}>
                      Daftar Tiket &amp; Penumpang ({filteredManifest.length})
                    </h4>
                    {(manifestData.manifest?.length || 0) > 5 && (
                      <input
                        type="search"
                        className="rh-admin-search-input"
                        style={{ maxWidth: 260, paddingLeft: '0.75rem', paddingRight: '0.75rem' }}
                        placeholder="Cari nama, kursi, kode booking..."
                        aria-label="Cari penumpang pada manifest"
                        value={manifestSearch}
                        onChange={(e) => setManifestSearch(e.target.value)}
                      />
                    )}
                  </div>
                  {manifestData.manifest?.length === 0 ? (
                    <div style={{ padding: '2rem', textAlign: 'center', background: '#f8fafc', borderRadius: 10, border: '1px solid #e2e8f0', color: 'var(--rh-text-2)' }}>
                      Belum ada kursi yang terpesan pada jadwal perjalanan ini. Kapasitas 100% tersedia.
                    </div>
                  ) : filteredManifest.length === 0 ? (
                    <div style={{ padding: '1.75rem', textAlign: 'center', background: '#f8fafc', borderRadius: 10, border: '1px solid #e2e8f0', color: '#64748b', fontSize: '0.85rem' }}>
                      Tidak ada penumpang yang cocok dengan pencarian.
                    </div>
                  ) : (
                    <AdminTableRegion label="Tabel daftar penumpang pada manifest">
                      <table className="rh-admin-table" style={{ minWidth: 680 }}>
                        <thead>
                          <tr>
                            <th>No</th>
                            <th>Nama Penumpang</th>
                            <th>Gerbong &amp; Kursi</th>
                            <th>Kode Booking</th>
                            <th>Email Pemesan</th>
                            <th>Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredManifest.map((p, idx) => (
                            <tr key={p.id}>
                              <td>{idx + 1}</td>
                              <td>
                                <strong>{p.passengerName}</strong>
                                <small style={{ display: 'block', color: '#64748b', fontSize: '0.72rem' }}>NIK: {p.idCardNumber}</small>
                              </td>
                              <td style={{ whiteSpace: 'nowrap' }}>
                                <strong>Gerbong {p.carriageNumber}</strong> ({p.carriageClass}) · Kursi <strong>{p.seatNumber}</strong>
                              </td>
                              <td>
                                <code>{p.bookingCode}</code>
                              </td>
                              <td>
                                <span>{p.bookerName}</span>
                                <small style={{ display: 'block', color: '#64748b', fontSize: '0.72rem' }}>{p.bookerEmail}</small>
                              </td>
                              <td>
                                <StatusBadge status={p.bookingStatus} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </AdminTableRegion>
                  )}
                </div>
              ) : null}
            </div>

            {/* Modal Footer */}
            <div style={{ padding: '1rem 1.5rem', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
              <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="rh-btn rh-btn-primary rh-btn-sm"
                  onClick={handleExportManifestModalCSV}
                >
                  <Download size={14} /> Unduh Excel
                </button>
                <button
                  type="button"
                  className="rh-btn rh-btn-secondary rh-btn-sm"
                  onClick={() => window.print()}
                >
                  <Printer size={14} /> Cetak Manifest
                </button>
              </div>
              <button
                type="button"
                className="rh-btn rh-btn-ghost rh-btn-sm"
                onClick={() => setManifestModalOpen(false)}
              >
                Tutup Manifest
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════════
          MODAL: BUAT AKUN PETUGAS CEPAT (jxx@gmail.com)
      ══════════════════════════════════════════════════════════════════════════ */}
      {staffModalOpen && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(15, 23, 42, 0.65)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
          <div style={{ background: '#fff', borderRadius: 16, width: '100%', maxWidth: 540, boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)', overflow: 'hidden' }}>
            <div style={{ padding: '1.25rem 1.5rem', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h3 className="rh-h3" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Sparkles size={18} color="#166534" /> Buat Akun Petugas Cepat (`jxx@gmail.com`)
                </h3>
                <small style={{ color: 'var(--rh-text-2)' }}>Format akun dummy cepat untuk testing kondektur / gate staff</small>
              </div>
              <button
                type="button"
                onClick={() => setStaffModalOpen(false)}
                style={{ border: 'none', background: '#f1f5f9', color: '#64748b', width: 32, height: 32, borderRadius: 8, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateQuickStaff} style={{ padding: '1.25rem 1.5rem' }}>
              <div style={{ display: 'grid', gap: '0.85rem' }}>
                <label className="rh-input-group" style={{ margin: 0 }}>
                  <span className="rh-label-text">Alamat Email Petugas</span>
                  <input
                    type="email"
                    className="rh-input"
                    value={newStaffEmail}
                    onChange={e => setNewStaffEmail(e.target.value)}
                    placeholder="e.g. j01@gmail.com"
                    required
                  />
                  <small style={{ color: 'var(--rh-text-3)', fontSize: '0.74rem' }}>Otomatis disarankan format urut jxx@gmail.com</small>
                </label>

                <label className="rh-input-group" style={{ margin: 0 }}>
                  <span className="rh-label-text">Kata Sandi (Gampang Diingat)</span>
                  <input
                    type="text"
                    className="rh-input"
                    value={newStaffPassword}
                    onChange={e => setNewStaffPassword(e.target.value)}
                    placeholder="e.g. petugas123"
                    required
                  />
                </label>

                <label className="rh-input-group" style={{ margin: 0 }}>
                  <span className="rh-label-text">Nama Lengkap Petugas</span>
                  <input
                    type="text"
                    className="rh-input"
                    value={newStaffName}
                    onChange={e => setNewStaffName(e.target.value)}
                    placeholder="e.g. Petugas Operasional J01"
                    required
                  />
                </label>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                  <label className="rh-input-group" style={{ margin: 0 }}>
                    <span className="rh-label-text">Posisi / Role</span>
                    <select
                      className="rh-input"
                      value={newStaffType}
                      onChange={e => setNewStaffType(e.target.value)}
                    >
                      <option value="conductor">Kondektur Kereta (Conductor)</option>
                      <option value="gate">Petugas Gerbang (Gate Staff)</option>
                    </select>
                  </label>

                  {newStaffType === 'gate' ? (
                    <label className="rh-input-group" style={{ margin: 0 }}>
                      <span className="rh-label-text">Stasiun Penugasan</span>
                      <select
                        className="rh-input"
                        value={newStaffStationId}
                        onChange={e => setNewStaffStationId(e.target.value)}
                        required
                      >
                        <option value="">-- Pilih Stasiun --</option>
                        {stations.map(st => (
                          <option key={st.id} value={st.id}>{st.name} ({st.code})</option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <label className="rh-input-group" style={{ margin: 0 }}>
                      <span className="rh-label-text">Tugaskan ke Jadwal KA (Opsional)</span>
                      <select
                        className="rh-input"
                        value={newStaffScheduleId}
                        onChange={e => setNewStaffScheduleId(e.target.value)}
                      >
                        <option value="">-- Tanpa Penugasan Awal --</option>
                        {assignableSchedules.slice(0, 50).map(sch => (
                          <option key={sch.id} value={sch.id}>
                            {sch.trains?.name} · {sch.routes?.name} ({formatDate(sch.departure_time)})
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
              </div>

              <div style={{ marginTop: '1.5rem', display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                <button
                  type="button"
                  className="rh-btn rh-btn-secondary"
                  onClick={() => setStaffModalOpen(false)}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="rh-btn rh-btn-primary"
                  disabled={creatingStaff}
                >
                  {creatingStaff ? <RefreshCw size={16} className="rh-spin" /> : 'Buat Akun & Aktifkan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════════
          MODAL: TAMBAH ARMADA KERETA & ATURAN
      ══════════════════════════════════════════════════════════════════════════ */}
      {trainModalOpen && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(15, 23, 42, 0.65)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
          <div style={{ background: '#fff', borderRadius: 16, width: '100%', maxWidth: 580, boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)', overflow: 'hidden' }}>
            <div style={{ padding: '1.25rem 1.5rem', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h3 className="rh-h3" style={{ margin: 0 }}>Tambah Rangkaian Armada &amp; Aturan Kereta</h3>
                <small style={{ color: 'var(--rh-text-2)' }}>Daftarkan lokomotif, kapasitas gerbong, dan aturan operasional</small>
              </div>
              <button
                type="button"
                onClick={() => setTrainModalOpen(false)}
                style={{ border: 'none', background: '#f1f5f9', color: '#64748b', width: 32, height: 32, borderRadius: 8, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleAddTrain} style={{ padding: '1.25rem 1.5rem' }}>
              <div style={{ display: 'grid', gap: '0.85rem' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '0.75rem' }}>
                  <label className="rh-input-group" style={{ margin: 0 }}>
                    <span className="rh-label-text">Nama Kereta Api</span>
                    <input
                      type="text"
                      className="rh-input"
                      placeholder="e.g. Argo Sindoro"
                      value={newTrainName}
                      onChange={e => setNewTrainName(e.target.value)}
                      required
                    />
                  </label>
                  <label className="rh-input-group" style={{ margin: 0 }}>
                    <span className="rh-label-text">Nomor KA</span>
                    <input
                      type="text"
                      className="rh-input"
                      placeholder="e.g. KA 11"
                      value={newTrainNumber}
                      onChange={e => setNewTrainNumber(e.target.value)}
                      required
                    />
                  </label>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                  <label className="rh-input-group" style={{ margin: 0 }}>
                    <span className="rh-label-text">Tipe Layanan</span>
                    <select
                      className="rh-input"
                      value={newTrainClass}
                      onChange={e => setNewTrainClass(e.target.value)}
                    >
                      <option value="Eksekutif & Luxury">Eksekutif &amp; Luxury</option>
                      <option value="Eksekutif New Generation">Eksekutif New Generation</option>
                      <option value="Eksekutif & Panoramic">Eksekutif &amp; Panoramic</option>
                      <option value="Ekonomi Premium">Ekonomi Premium</option>
                      <option value="Campuran (Eko/Bis/Eks)">Campuran (Eko/Bis/Eks)</option>
                    </select>
                  </label>

                  <label className="rh-input-group" style={{ margin: 0 }}>
                    <span className="rh-label-text">Tipe Lokomotif</span>
                    <select
                      className="rh-input"
                      value={newTrainLoco}
                      onChange={e => setNewTrainLoco(e.target.value)}
                    >
                      <option value="CC 206 GE (General Electric)">CC 206 GE (General Electric)</option>
                      <option value="CC 203 GE">CC 203 GE</option>
                      <option value="CC 201 GE">CC 201 GE</option>
                      <option value="EMU Listrik Cepat">EMU Listrik Cepat</option>
                      <option value="KRD Diesel Elektrik">KRD Diesel Elektrik</option>
                    </select>
                  </label>
                </div>

                <label className="rh-input-group" style={{ margin: 0 }}>
                  <span className="rh-label-text">Susunan Rangkaian Gerbong</span>
                  <input
                    type="text"
                    className="rh-input"
                    value={newTrainFormation}
                    onChange={e => setNewTrainFormation(e.target.value)}
                    placeholder="e.g. 8 Gerbong Eksekutif + 1 Kereta Makan + 1 Kereta Pembangkit"
                    required
                  />
                </label>

                <label className="rh-input-group" style={{ margin: 0 }}>
                  <span className="rh-label-text">Aturan Operasional (Operational Rules)</span>
                  <textarea
                    className="rh-input"
                    rows={3}
                    value={newTrainRules}
                    onChange={e => setNewTrainRules(e.target.value)}
                    placeholder="Aturan kecepatan, batas bagasi, larangan merokok, dll..."
                    required
                  />
                </label>
              </div>

              <div style={{ marginTop: '1.5rem', display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                <button
                  type="button"
                  className="rh-btn rh-btn-secondary"
                  onClick={() => setTrainModalOpen(false)}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="rh-btn rh-btn-primary"
                  disabled={addingTrain}
                >
                  {addingTrain ? <RefreshCw size={16} className="rh-spin" /> : 'Simpan Armada & Susun Gerbong'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════════
          MODAL: TAMBAH JALUR / RUTE BARU
      ══════════════════════════════════════════════════════════════════════════ */}
      {routeModalOpen && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(15, 23, 42, 0.65)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
          <div style={{ background: '#fff', borderRadius: 16, width: '100%', maxWidth: 540, boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)', overflow: 'hidden' }}>
            <div style={{ padding: '1.25rem 1.5rem', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h3 className="rh-h3" style={{ margin: 0 }}>Tambah Jalur &amp; Rute Baru</h3>
                <small style={{ color: 'var(--rh-text-2)' }}>Daftarkan koridor perjalanan antar stasiun simpul</small>
              </div>
              <button
                type="button"
                onClick={() => setRouteModalOpen(false)}
                style={{ border: 'none', background: '#f1f5f9', color: '#64748b', width: 32, height: 32, borderRadius: 8, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleAddRoute} style={{ padding: '1.25rem 1.5rem' }}>
              <div style={{ display: 'grid', gap: '0.85rem' }}>
                <label className="rh-input-group" style={{ margin: 0 }}>
                  <span className="rh-label-text">Nama Koridor / Rute</span>
                  <input
                    type="text"
                    className="rh-input"
                    placeholder="e.g. Gambir - Malang via Surabaya"
                    value={newRouteName}
                    onChange={e => setNewRouteName(e.target.value)}
                    required
                  />
                </label>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                  <label className="rh-input-group" style={{ margin: 0 }}>
                    <span className="rh-label-text">Stasiun Asal</span>
                    <select
                      className="rh-input"
                      value={newRouteOriginId}
                      onChange={e => setNewRouteOriginId(e.target.value)}
                      required
                    >
                      <option value="">-- Pilih Asal --</option>
                      {stations.map(st => (
                        <option key={st.id} value={st.id}>{st.name} ({st.code})</option>
                      ))}
                    </select>
                  </label>

                  <label className="rh-input-group" style={{ margin: 0 }}>
                    <span className="rh-label-text">Stasiun Tujuan</span>
                    <select
                      className="rh-input"
                      value={newRouteDestId}
                      onChange={e => setNewRouteDestId(e.target.value)}
                      required
                    >
                      <option value="">-- Pilih Tujuan --</option>
                      {stations.map(st => (
                        <option key={st.id} value={st.id}>{st.name} ({st.code})</option>
                      ))}
                    </select>
                  </label>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                  <label className="rh-input-group" style={{ margin: 0 }}>
                    <span className="rh-label-text">Jarak Tempuh (KM)</span>
                    <input
                      type="number"
                      className="rh-input"
                      value={newRouteDistance}
                      onChange={e => setNewRouteDistance(e.target.value)}
                      min={10}
                      max={2000}
                      required
                    />
                  </label>

                  <label className="rh-input-group" style={{ margin: 0 }}>
                    <span className="rh-label-text">Estimasi Durasi (Menit)</span>
                    <input
                      type="number"
                      className="rh-input"
                      value={newRouteDuration}
                      onChange={e => setNewRouteDuration(e.target.value)}
                      min={30}
                      max={1440}
                      required
                    />
                  </label>
                </div>
              </div>

              <div style={{ marginTop: '1.5rem', display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                <button
                  type="button"
                  className="rh-btn rh-btn-secondary"
                  onClick={() => setRouteModalOpen(false)}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="rh-btn rh-btn-primary"
                  disabled={addingRoute}
                >
                  {addingRoute ? <RefreshCw size={16} className="rh-spin" /> : 'Daftarkan Jalur Baru'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════════
          MODAL: TAMBAH STASIUN BARU
      ══════════════════════════════════════════════════════════════════════════ */}
      {stationModalOpen && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(15, 23, 42, 0.65)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
          <div style={{ background: '#fff', borderRadius: 16, width: '100%', maxWidth: 520, boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)', overflow: 'hidden' }}>
            <div style={{ padding: '1.25rem 1.5rem', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h3 className="rh-h3" style={{ margin: 0 }}>Daftarkan Stasiun Baru</h3>
                <small style={{ color: 'var(--rh-text-2)' }}>Tambahkan simpul stasiun aktif ke master data</small>
              </div>
              <button
                type="button"
                onClick={() => setStationModalOpen(false)}
                aria-label="Tutup modal stasiun"
                style={{ border: 'none', background: '#f1f5f9', color: '#64748b', width: 32, height: 32, borderRadius: 8, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleAddStation} style={{ padding: '1.25rem 1.5rem' }}>
              <div style={{ display: 'grid', gap: '0.85rem' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: '0.75rem' }}>
                  <label className="rh-input-group" style={{ margin: 0 }}>
                    <span className="rh-label-text">Kode Singkatan</span>
                    <input type="text" className="rh-input" placeholder="e.g. GMR, BD" maxLength={6} value={newStationCode} onChange={e => setNewStationCode(e.target.value)} required />
                  </label>
                  <label className="rh-input-group" style={{ margin: 0 }}>
                    <span className="rh-label-text">Nama Stasiun</span>
                    <input type="text" className="rh-input" placeholder="e.g. Gambir" value={newStationName} onChange={e => setNewStationName(e.target.value)} required />
                  </label>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                  <label className="rh-input-group" style={{ margin: 0 }}>
                    <span className="rh-label-text">Kota / Kabupaten</span>
                    <input type="text" className="rh-input" placeholder="e.g. JAKARTA PUSAT" value={newStationCity} onChange={e => setNewStationCity(e.target.value)} required />
                  </label>
                  <label className="rh-input-group" style={{ margin: 0 }}>
                    <span className="rh-label-text">Provinsi</span>
                    <select className="rh-input" value={newStationProvince} onChange={e => setNewStationProvince(e.target.value)}>
                      <option value="DKI Jakarta">DKI Jakarta</option>
                      <option value="Jawa Barat">Jawa Barat</option>
                      <option value="Jawa Tengah">Jawa Tengah</option>
                      <option value="DI Yogyakarta">DI Yogyakarta</option>
                      <option value="Jawa Timur">Jawa Timur</option>
                      <option value="Banten">Banten</option>
                    </select>
                  </label>
                </div>
              </div>

              <div style={{ marginTop: '1.5rem', display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                <button
                  type="button"
                  className="rh-btn rh-btn-secondary"
                  onClick={() => setStationModalOpen(false)}
                >
                  Batal
                </button>
                <button type="submit" className="rh-btn rh-btn-primary" disabled={addingStation}>
                  {addingStation ? <RefreshCw size={16} className="rh-spin" /> : 'Simpan Stasiun'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </OperationalDashboardShell>
  )
}

export default function AdminDashboardPage() {
  return (
    <Suspense fallback={<div style={{ padding: '3rem', textAlign: 'center' }}>Memuat Pusat Kendali Admin...</div>}>
      <AdminDashboardContent />
    </Suspense>
  )
}
