'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import QRCode from 'qrcode'
import { ArrowLeft, CalendarDays, CheckCircle2, Clock3, CreditCard, LoaderCircle, MapPin, RefreshCw, Ticket, Train } from 'lucide-react'
import toast from 'react-hot-toast'
import Navbar from '@/components/layout/Navbar'
import EBoardingPass from '@/components/booking/EBoardingPass'
import { useAuth } from '@/contexts/AuthContext'
import { useConfirm } from '@/contexts/ConfirmDialogContext'
import { createClient } from '@/lib/supabase/client'
import { formatDate, formatIDR, formatTime } from '@/lib/utils/formatters'
import PassengerServices from '@/components/services/PassengerServices'
import JourneyStatusTimeline from '@/components/services/JourneyStatusTimeline'

// ── Xendit payment opener ──────────────────────────────────────────────────────
// Opens the Xendit hosted invoice page in a new tab, then polls the booking
// status until the webhook confirms payment (or timeout).
async function openXenditInvoice(invoiceUrl) {
  window.open(invoiceUrl, '_blank', 'noopener,noreferrer')
}

function localDateValue(value) {
  const date = new Date(value)
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')
}

export default function BookingPayment({ bookingId }) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const xenditStatus = searchParams.get('status') // 'success' | 'failure' | null
  const { user, loading: authLoading } = useAuth()
  const { confirm } = useConfirm()
  const [booking, setBooking] = useState(null)
  const [payment, setPayment] = useState(null)
  const [tickets, setTickets] = useState([])
  const [qrCodes, setQrCodes] = useState({})
  const [journey, setJourney] = useState(null)
  const [now, setNow] = useState(0)
  const [selectedTicketNumber, setSelectedTicketNumber] = useState(null)
  const [rescheduleOpen, setRescheduleOpen] = useState(false)
  const [currentFareTotal, setCurrentFareTotal] = useState(null)
  const [rescheduleDate, setRescheduleDate] = useState('')
  const [scheduleOptions, setScheduleOptions] = useState([])
  const [selectedScheduleId, setSelectedScheduleId] = useState('')
  const [rescheduleJourney, setRescheduleJourney] = useState(null)
  const [rescheduleSeats, setRescheduleSeats] = useState({})
  const [rescheduleLoading, setRescheduleLoading] = useState(false)
  const [error, setError] = useState('')
  const [processing, setProcessing] = useState(false)
  const [checkingPayment, setCheckingPayment] = useState(false)
  const processingRef = useRef(false)
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState('qr_payment')
  const [selectedWallet, setSelectedWallet] = useState('gopay')
  const [selectedBank, setSelectedBank] = useState('bca')
  const paymentExpiresAt = booking?.expires_at ? Date.parse(booking.expires_at) : NaN
  const bookingExpired = now > 0 && Number.isFinite(paymentExpiresAt) && paymentExpiresAt <= now

  useEffect(() => {
    if (authLoading || user) return
    const next = `/booking/payment/${bookingId}`
    router.replace(`/auth/login?next=${encodeURIComponent(next)}`)
  }, [authLoading, user, router, bookingId])

  useEffect(() => {
    if (!user) return
    let active = true
    const supabase = createClient()

    async function loadBooking() {
      setError('')
      const { data: bookingData, error: bookingError } = await supabase
        .from('bookings')
        .select('id, booking_code, schedule_id, total_amount, status, expires_at, schedules(departure_time, arrival_time, route_id, routes(name), trains(name, train_number))')
        .eq('id', bookingId)
        .single()

      if (bookingError) {
        if (active) setError(`Booking tidak ditemukan atau tidak dapat diakses: ${bookingError.message}`)
        return
      }

      const [paymentResult, ticketResult] = await Promise.all([
        supabase.from('payments')
          .select('id, status, method, confirmed_at')
          .eq('booking_id', bookingId)
          .maybeSingle(),
        supabase.from('tickets').select('ticket_number, passenger_id, seat_id, passengers(full_name), seats(seat_number, carriages(carriage_class))').eq('booking_id', bookingId),
      ])

      if (!active) return
      if (paymentResult.error || ticketResult.error) {
        setError(`Detail pembayaran atau tiket tidak dapat dimuat: ${paymentResult.error?.message || ticketResult.error?.message}`)
        return
      }

      setBooking(bookingData)
      setPayment(paymentResult.data)
      setSelectedPaymentMethod(paymentResult.data?.method || 'qr_payment')
      setTickets([...(ticketResult.data || [])].sort((a, b) => (
        a.passenger_id < b.passenger_id ? -1 : a.passenger_id > b.passenger_id ? 1 : 0
      )))
      setRescheduleDate(bookingData.schedules?.departure_time ? localDateValue(bookingData.schedules.departure_time) : '')

      const { data: journeyData, error: journeyError } = await supabase.rpc('get_schedule_booking_data', {
        p_schedule_id: bookingData.schedule_id,
      })
      if (!active) return
      if (journeyError) {
        setError(`Rincian stasiun perjalanan gagal dimuat: ${journeyError.message}`)
      } else {
        setJourney(journeyData)
      }
    }

    loadBooking()
    return () => { active = false }
  }, [user, bookingId])

  useEffect(() => {
    const initialTimer = window.setTimeout(() => setNow(Date.now()), 0)
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => {
      window.clearTimeout(initialTimer)
      window.clearInterval(timer)
    }
  }, [])

  useEffect(() => {
    let active = true

    async function createTicketCodes() {
      if (tickets.length === 0) return
      const entries = await Promise.all(tickets.map(async ticket => [
        ticket.ticket_number,
        await QRCode.toDataURL(ticket.ticket_number, { width: 360, margin: 1 }),
      ]))
      if (active) setQrCodes(Object.fromEntries(entries))
    }

    createTicketCodes().catch(error => {
      if (active) setError(`QR tiket gagal dibuat: ${error.message}`)
    })

    return () => { active = false }
  }, [tickets])

  async function confirmPayment() {
    if (!booking || !payment || processing || processingRef.current) return
    if (booking.status !== 'pending' || payment.status !== 'pending') {
      toast.error('Booking ini tidak lagi menunggu pembayaran.')
      return
    }
    if (!Number.isFinite(paymentExpiresAt) || paymentExpiresAt <= Date.now()) {
      setNow(Date.now())
      toast.error('Waktu pembayaran telah habis. Silakan buat booking baru.')
      return
    }

    processingRef.current = true
    setProcessing(true)

    try {
      // 1. Langsung buka Xendit tanpa perlu pilih metode dulu
      // (Xendit yang menampilkan semua pilihan metode pembayaran)

      // 2. Request Xendit invoice from server-side route
      const createRes = await fetch('/api/payment/xendit/create', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ bookingId: booking.id }),
      })
      const createData = await createRes.json()

      if (!createRes.ok || !createData.invoiceUrl) {
        // Fallback ke simulasi jika Xendit belum dikonfigurasi
        if (createRes.status === 503) {
          toast('Xendit belum dikonfigurasi — menggunakan pembayaran simulasi.', { icon: '⚠️' })
          const { error: simError } = await supabase.rpc('simulate_booking_payment', {
            p_booking_id: booking.id,
          })
          if (simError) {
            toast.error(`Pembayaran simulasi gagal: ${simError.message}`)
            return
          }
          toast.success('Pembayaran simulasi berhasil. Tiket digital telah diterbitkan.')
          setBooking(prev => prev ? ({ ...prev, status: 'paid' }) : null)
          setPayment(prev => prev ? ({ ...prev, status: 'confirmed', confirmed_at: new Date().toISOString() }) : null)
          if (booking?.schedule_id) {
            fetch('/api/staff/sync-assignment', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ scheduleId: booking.schedule_id }),
            }).catch(() => {})
          }
          router.push('/dashboard/passenger?tab=tickets')
          return
        }
        toast.error(createData.error || 'Gagal menginisiasi pembayaran Xendit.')
        return
      }

      // 3. Buka halaman invoice Xendit di tab baru
      openXenditInvoice(createData.invoiceUrl)

      // 4. Tampilkan info ke user dan mulai polling status
      toast.success('Halaman pembayaran Xendit telah dibuka di tab baru. Selesaikan pembayaran di sana.', { duration: 8000 })
      setProcessing(false)
      processingRef.current = false

      // 5. Poll booking status — webhook akan update DB setelah pembayaran selesai
      await reloadBookingAfterPayment()

    } catch (err) {
      toast.error(`Kesalahan pembayaran: ${err.message}`)
    } finally {
      processingRef.current = false
      setProcessing(false)
    }
  }

  /** Poll booking status setelah Xendit callback mengkonfirmasi pembayaran */
  async function reloadBookingAfterPayment(retries = 20, delayMs = 3000) {
    const supabase = createClient()
    for (let i = 0; i < retries; i++) {
      await new Promise(r => setTimeout(r, delayMs))
      const { data } = await supabase
        .from('bookings')
        .select('status')
        .eq('id', booking.id)
        .single()
      if (data?.status === 'paid') {
        setBooking(prev => prev ? ({ ...prev, status: 'paid' }) : null)
        setPayment(prev => prev ? ({ ...prev, status: 'confirmed', confirmed_at: new Date().toISOString() }) : null)
        toast.success('Pembayaran dikonfirmasi! Tiket digital telah diterbitkan.')
        if (booking?.schedule_id) {
          fetch('/api/staff/sync-assignment', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ scheduleId: booking.schedule_id }),
          }).catch(() => {})
        }
        router.push('/dashboard/passenger?tab=tickets')
        return
      }
    }
    // Webhook mungkin lambat — arahkan ke dashboard, status akan update sendiri
    toast('Pembayaran sedang diproses. Cek status tiket di dashboard.', { icon: '⏳', duration: 6000 })
    router.push('/dashboard/passenger?tab=tickets')
  }

  /** Cek status pembayaran manual — dipanggil saat user klik tombol atau redirect dari Xendit */
  async function checkPaymentStatus() {
    if (!booking || checkingPayment) return
    setCheckingPayment(true)

    try {
      const checkRes = await fetch('/api/payment/xendit/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId: booking.id }),
      })
      const checkData = await checkRes.json()

      if (checkData?.paid) {
        setBooking(prev => prev ? ({ ...prev, status: 'paid' }) : null)
        setPayment(prev => prev ? ({ ...prev, status: 'confirmed', confirmed_at: new Date().toISOString() }) : null)
        toast.success('Pembayaran dikonfirmasi! Tiket digital telah diterbitkan.')
        if (booking?.schedule_id) {
          fetch('/api/staff/sync-assignment', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ scheduleId: booking.schedule_id }),
          }).catch(() => {})
        }
        setCheckingPayment(false)
        router.push('/dashboard/passenger?tab=tickets')
        return
      }

      toast('Pembayaran belum terkonfirmasi. Pastikan transaksi berhasil di Xendit, lalu coba lagi.', { icon: '⏳', duration: 5000 })
    } catch {
      toast.error('Gagal mengecek status pembayaran. Coba lagi.')
    }

    setCheckingPayment(false)
  }

  // Auto-check dengan retry saat redirect balik dari Xendit dengan ?status=success
  useEffect(() => {
    if (xenditStatus !== 'success') return
    if (!booking) return
    if (booking.status === 'paid') {
      router.push('/dashboard/passenger?tab=tickets')
      return
    }
    if (booking.status !== 'pending') return

    let cancelled = false
    let attempts = 0
    const maxAttempts = 10
    const delay = 2000

    async function autoCheck() {
      while (!cancelled && attempts < maxAttempts) {
        attempts++
        try {
          const res = await fetch('/api/payment/xendit/check', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bookingId: booking.id }),
          })
          const data = await res.json()

          if (cancelled) return

          if (data?.paid) {
            setBooking(prev => prev ? ({ ...prev, status: 'paid' }) : null)
            setPayment(prev => prev ? ({ ...prev, status: 'confirmed', confirmed_at: new Date().toISOString() }) : null)
            toast.success('Pembayaran dikonfirmasi! Tiket digital telah diterbitkan.')
            if (booking?.schedule_id) {
              fetch('/api/staff/sync-assignment', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ scheduleId: booking.schedule_id }),
              }).catch(() => {})
            }
            router.push('/dashboard/passenger?tab=tickets')
            return
          }
        } catch { /* retry */ }

        // Tunggu sebelum retry berikutnya
        await new Promise(r => setTimeout(r, delay))
      }

      if (!cancelled) {
        toast('Pembayaran sedang diverifikasi. Cek status tiket di dashboard.', { icon: '⏳', duration: 6000 })
        router.push('/dashboard/passenger?tab=tickets')
      }
    }

    autoCheck()
    return () => { cancelled = true }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [xenditStatus, booking?.id, booking?.status])

  async function cancelBooking() {
    if (!booking || processing) return
    const ok = await confirm({
      title: 'Batalkan Pemesanan',
      message: 'Batalkan booking ini? Kursi yang ditahan akan dilepas kembali untuk penumpang lain.',
      confirmText: 'Ya, Batalkan',
      cancelText: 'Pertahankan Booking',
      variant: 'danger',
    })
    if (!ok) return
    setProcessing(true)

    const supabase = createClient()
    const { error: cancelError } = await supabase.rpc('cancel_own_pending_booking', {
      p_booking_id: booking.id,
    })
    if (cancelError) {
      setProcessing(false)
      toast.error(`Booking tidak dapat dibatalkan: ${cancelError.message}`)
      return
    }
    toast.success('Booking dibatalkan dan kursi dilepas.')
    router.push('/dashboard/passenger')
  }

  const departureTime = new Date(booking?.schedules?.departure_time || 0).getTime()
  const canManagePaidTicket = booking?.status === 'paid' && departureTime > now + 2 * 60 * 60 * 1000
  const canOpenBoardingPass = booking?.status === 'paid'
    && now >= departureTime - 2 * 60 * 60 * 1000
    && now < departureTime
  const availableRescheduleSeats = (rescheduleJourney?.seats || []).filter(seat => (
    seat.carriage_class === tickets[0]?.seats?.carriages?.carriage_class && seat.is_available
  ))
  const selectedSchedule = scheduleOptions.find(option => option.schedule_id === selectedScheduleId)
  const rescheduleFareDifference = Math.max(
    (Number(selectedSchedule?.price || 0) * tickets.length)
      - Number(currentFareTotal ?? booking?.total_amount ?? 0),
    0
  )
  const rescheduleFee = Math.round(rescheduleFareDifference * 0.2 * 100) / 100

  async function searchRescheduleSchedules() {
    if (!journey?.schedule?.origin_code || !journey?.schedule?.destination_code || !rescheduleDate) {
      toast.error('Rincian rute dan tanggal reschedule belum lengkap.')
      return
    }

    setRescheduleLoading(true)
    setScheduleOptions([])
    setSelectedScheduleId('')
    setRescheduleJourney(null)
    setRescheduleSeats({})
    const { data, error: searchError } = await createClient().rpc('search_train_schedules', {
      p_origin_code: journey.schedule.origin_code,
      p_destination_code: journey.schedule.destination_code,
      p_departure_date: rescheduleDate,
      p_passengers: tickets.length,
    })
    setRescheduleLoading(false)

    if (searchError) {
      toast.error(`Jadwal pengganti gagal dicari: ${searchError.message}`)
      return
    }

    const options = (data || []).filter(option => (
      option.schedule_id !== booking.schedule_id
      && option.carriage_class === tickets[0]?.seats?.carriages?.carriage_class
      && new Date(option.departure_time).getTime() > Date.now() + 2 * 60 * 60 * 1000
    ))
    setScheduleOptions(options)
    if (options.length === 0) toast('Tidak ada jadwal sekelas yang tersedia pada tanggal tersebut.')
  }

  async function toggleReschedule() {
    if (rescheduleOpen) {
      setRescheduleOpen(false)
      return
    }

    const fare = Number(booking?.ticket_fare_amount != null ? booking.ticket_fare_amount : booking?.total_amount) || 0
    setCurrentFareTotal(fare)
    setRescheduleOpen(true)
  }

  const chooseRescheduleSchedule = useCallback(async (scheduleId, { preserveSelection = false } = {}) => {
    setSelectedScheduleId(scheduleId)
    if (!preserveSelection) {
      setRescheduleJourney(null)
      setRescheduleSeats({})
    }
    if (!scheduleId) return null

    setRescheduleLoading(true)
    const { data, error: scheduleError } = await createClient().rpc('get_schedule_booking_data', {
      p_schedule_id: scheduleId,
    })
    setRescheduleLoading(false)
    if (scheduleError) {
      toast.error(`Kursi jadwal pengganti gagal dimuat: ${scheduleError.message}`)
      return null
    }
    setRescheduleJourney(data)

    if (preserveSelection && data?.seats) {
      const availableSet = new Set(data.seats.filter(s => s.is_available).map(s => s.id))
      setRescheduleSeats(prev => {
        let removedAny = false
        const next = {}
        for (const [passengerId, seatId] of Object.entries(prev)) {
          if (availableSet.has(seatId)) {
            next[passengerId] = seatId
          } else if (seatId) {
            removedAny = true
          }
        }
        if (removedAny) {
          toast.error('Sebagian kursi yang dipilih baru saja dipesan penumpang lain. Silakan pilih kursi pengganti.')
        }
        return next
      })
    }
    return data
  }, [])

  // Keep reschedule seat availability synced in realtime while choosing seats
  useEffect(() => {
    if (!rescheduleOpen || !selectedScheduleId) return undefined
    const supabase = createClient()
    let debounceTimer = null
    const triggerRefresh = () => {
      if (debounceTimer) window.clearTimeout(debounceTimer)
      debounceTimer = window.setTimeout(() => {
        chooseRescheduleSchedule(selectedScheduleId, { preserveSelection: true })
      }, 250)
    }

    const channel = supabase
      .channel(`reschedule-seats-${selectedScheduleId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'booking_seats', filter: `schedule_id=eq.${selectedScheduleId}` },
        triggerRefresh
      )
      .subscribe()

    return () => {
      if (debounceTimer) window.clearTimeout(debounceTimer)
      supabase.removeChannel(channel)
    }
  }, [rescheduleOpen, selectedScheduleId, chooseRescheduleSchedule])

  async function submitReschedule() {
    const selectedSeatIds = tickets.map(ticket => rescheduleSeats[ticket.passenger_id])
    if (!booking || !selectedScheduleId || selectedSeatIds.some(seatId => !seatId)
      || new Set(selectedSeatIds).size !== tickets.length || processing || processingRef.current) {
      toast.error('Pilih satu kursi berbeda untuk setiap penumpang.')
      return
    }

    const additionalAmount = rescheduleFareDifference + rescheduleFee
    const ok = await confirm({
      title: 'Konfirmasi Reschedule Tiket',
      message: `Biaya reschedule: ${formatIDR(rescheduleFee)}.\nTambahan tarif: ${formatIDR(rescheduleFareDifference)}.\nTotal biaya perubahan: ${formatIDR(additionalAmount)}.\n\nPerubahan jadwal akan langsung diterapkan ke tiket Anda. Lanjutkan?`,
      confirmText: 'Lanjutkan Reschedule',
      cancelText: 'Batal',
      variant: 'primary',
    })
    if (!ok) return

    processingRef.current = true
    setProcessing(true)
    const { data, error: rescheduleError } = await createClient().rpc('reschedule_own_paid_booking', {
      p_booking_id: booking.id,
      p_schedule_id: selectedScheduleId,
      p_seat_ids: selectedSeatIds,
    })
    processingRef.current = false
    setProcessing(false)
    if (rescheduleError) {
      const rawMsg = rescheduleError.message || ''
      const isSeatCollision =
        rawMsg.includes('ERR_SEAT_ALREADY_BOOKED')
        || /baru\s+saja\s+dipesan|diterbitkan\s+tiketnya|already\s+booked|unique|duplicate/i.test(rawMsg)
        || rescheduleError.code === '23505'

      if (rescheduleError.message?.includes('schema cache') || rescheduleError.code === 'PGRST202') {
        toast.error('Fitur reschedule memerlukan pembaruan fungsi database Supabase. Silakan jalankan migrasi SQL di panduan deployment.')
      } else if (isSeatCollision) {
        const cleaned = rawMsg.replace(/^ERR_SEAT_ALREADY_BOOKED:\s*/i, '').trim()
        toast.error(cleaned || 'Kursi yang dipilih baru saja dipesan penumpang lain. Daftar kursi telah diperbarui.')
        await chooseRescheduleSchedule(selectedScheduleId, { preserveSelection: true })
      } else {
        toast.error(`Reschedule gagal: ${rawMsg}`)
      }
      return
    }

    toast.success(`Tiket berhasil di-reschedule. Biaya tambahan simulasi: ${formatIDR(data?.additional_amount || 0)}.`)
    router.push('/dashboard/passenger?tab=tickets')
  }

  async function cancelPaidBooking() {
    if (!booking || processing) return
    const fee = Math.round(Number(booking.total_amount) * 0.2 * 100) / 100
    const refund = Number(booking.total_amount) - fee
    const ok = await confirm({
      title: 'Batalkan Tiket Kereta',
      message: `Apakah Anda yakin ingin membatalkan tiket ini?\n\n• Biaya pembatalan (20%): ${formatIDR(fee)}\n• Estimasi pengembalian dana: ${formatIDR(refund)}\n\nTiket yang dibatalkan tidak dapat dikembalikan.`,
      confirmText: 'Ya, Batalkan Tiket',
      cancelText: 'Pertahankan Tiket',
      variant: 'danger',
    })
    if (!ok) return

    setProcessing(true)
    try {
      const res = await fetch('/api/booking/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId: booking.id }),
      })
      const result = await res.json()

      if (!res.ok || !result.success) {
        throw new Error(result.error || 'Gagal membatalkan tiket')
      }

      setProcessing(false)
      toast.success(`Tiket dibatalkan. Pengembalian dana: ${formatIDR(result.refund_amount || refund)}.`)
      router.push('/dashboard/passenger?tab=tickets')
    } catch (err) {
      setProcessing(false)
      toast.error(`Pembatalan gagal: ${err.message}`)
    }
  }

  return (
    <>
      <Navbar />
      <main style={{ minHeight: '100vh', padding: '2.5rem 0 5rem', background: 'var(--rh-surface)' }}>
        <div className="rh-container" style={{ maxWidth: 860 }}>
          <div className="rh-page-header-back">
            <Link href="/dashboard/passenger" className="rh-back-btn" aria-label="Kembali ke dashboard" title="Kembali ke dashboard">
              <ArrowLeft size={18} />
            </Link>
            <h1 className="rh-h2">
              {booking?.status === 'paid' ? 'Detail tiket' : 'Pembayaran dan tiket'}
            </h1>
          </div>

          {error && <div role="alert" className="rh-card" style={{ padding: '1.25rem', color: 'var(--rh-danger)' }}>{error}</div>}
          {!booking && !error && <div aria-live="polite" className="rh-card" style={{ padding: '1.5rem' }}>Memuat booking…</div>}

          {/* Auto-check spinner saat redirect dari Xendit */}
          {xenditStatus === 'success' && booking?.status === 'pending' && (
            <div className="rh-card" style={{ padding: '1.25rem', display: 'flex', alignItems: 'center', gap: '0.75rem', background: 'rgba(5,150,105,0.07)', border: '1px solid rgba(5,150,105,0.2)' }}>
              <LoaderCircle size={20} className="rh-spin" style={{ color: 'var(--rh-success)', flexShrink: 0 }} />
              <div>
                <p style={{ margin: 0, fontWeight: 600, fontSize: '0.9rem', color: 'var(--rh-success)' }}>Memverifikasi pembayaran Xendit…</p>
                <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--rh-text-2)' }}>Mohon tunggu, tiket akan diterbitkan otomatis.</p>
              </div>
            </div>
          )}

          {booking && (
            <>
              <section className="rh-card rh-ticket-detail-shell">
                <section className="rh-ticket-detail-section">
                <div className="rh-card-body" style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem', alignItems: 'center' }}>
                  <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                    <span style={{ color: 'var(--rh-text-2)', fontSize: '0.875rem' }}>Kode booking</span>
                    <strong className="rh-mono" style={{ display: 'block', fontSize: '1.15rem' }}>{booking.booking_code}</strong>
                  </div>
                  <div style={{ minWidth: 0, textAlign: 'right' }}>
                    <span style={{ color: 'var(--rh-text-2)', fontSize: '0.875rem' }}>Total pembayaran</span>
                    <strong style={{ display: 'block', color: 'var(--rh-primary)', fontSize: '1.25rem' }}>{formatIDR(booking.total_amount)}</strong>
                  </div>
                </div>
                </section>

              {booking.status === 'pending' && payment?.status === 'pending' && !bookingExpired && (
                <section className="rh-ticket-detail-section">
                  <div className="rh-card-body">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '1rem' }}>
                      <h2 className="rh-h4" style={{ margin: 0 }}>Metode Pembayaran</h2>
                      <span style={{ color: 'var(--rh-warning)', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: 4 }}>
                        <Clock3 size={14} /> Batas: {new Date(booking.expires_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })} WIB
                      </span>
                    </div>

                    {/* Banner: sudah bayar di Xendit, belum terkonfirmasi */}
                    {xenditStatus === 'success' && (
                      <div style={{
                        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                        flexWrap: 'wrap', gap: '0.75rem',
                        padding: '0.85rem 1rem',
                        marginBottom: '1rem',
                        background: 'rgba(5,150,105,0.08)',
                        border: '1px solid rgba(5,150,105,0.25)',
                        borderRadius: 10,
                      }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <CheckCircle2 size={18} style={{ color: 'var(--rh-success)', flexShrink: 0 }} />
                          <div>
                            <p style={{ margin: 0, fontWeight: 600, fontSize: '0.9rem', color: 'var(--rh-success)' }}>
                              Pembayaran Xendit selesai
                            </p>
                            <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--rh-text-2)' }}>
                              Klik tombol di bawah untuk konfirmasi dan terbitkan tiket
                            </p>
                          </div>
                        </div>
                        <button
                          className="rh-btn rh-btn-primary rh-btn-sm"
                          type="button"
                          onClick={checkPaymentStatus}
                          disabled={checkingPayment}
                          style={{ flexShrink: 0 }}
                        >
                          {checkingPayment
                            ? <><LoaderCircle size={14} className="rh-spin" /> Mengecek…</>
                            : <><RefreshCw size={14} /> Konfirmasi Pembayaran</>
                          }
                        </button>
                      </div>
                    )}

                    {/* Info metode pembayaran — Xendit menampilkan semua pilihan */}
                    <div style={{
                      display: 'flex', alignItems: 'center', gap: '0.75rem',
                      padding: '0.85rem 1rem',
                      marginBottom: '1rem',
                      background: 'var(--rh-surface)',
                      border: '1px solid var(--rh-border)',
                      borderRadius: 10,
                    }}>
                      <CreditCard size={20} style={{ color: 'var(--rh-primary)', flexShrink: 0 }} />
                      <div>
                        <p style={{ margin: 0, fontWeight: 600, fontSize: '0.9rem' }}>Semua metode pembayaran tersedia</p>
                        <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--rh-text-2)', marginTop: 2 }}>
                          Transfer Bank, E-Wallet, QRIS, Virtual Account, Kartu Kredit
                        </p>
                      </div>
                    </div>

                    <div className="passenger-food-payment-summary">
                      <span>Total tiket</span>
                      <strong>{formatIDR(booking.total_amount)}</strong>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
                      <button className="rh-btn rh-btn-primary" type="button" onClick={confirmPayment} disabled={processing}>
                        {processing && <LoaderCircle size={16} className="rh-spin" />}
                        {processing ? 'Membuka halaman pembayaran…' : 'Pilih Metode Pembayaran'}
                      </button>
                      <button className="rh-btn rh-btn-ghost" type="button" onClick={cancelBooking} disabled={processing}>
                        Batalkan booking
                      </button>
                    </div>
                  </div>
                </section>
              )}

              {booking.status === 'pending' && bookingExpired && (
                <section className="rh-ticket-detail-section" role="status" style={{ padding: '1.5rem' }}>
                  <h2 className="rh-h4">Waktu pembayaran telah habis</h2>
                  <p style={{ color: 'var(--rh-text-2)', margin: '.5rem 0 1rem' }}>
                    Booking ini tidak dapat dibayar lagi. Silakan pilih jadwal dan kursi untuk membuat booking baru.
                  </p>
                  <Link href="/trains" className="rh-btn rh-btn-primary">Cari jadwal baru</Link>
                </section>
              )}

              {booking.status === 'paid' && (
                <>
                  <section className="rh-ticket-detail-section">
                    <div className="rh-card-body">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.4rem' }}>
                        <h2 className="rh-h4" style={{ color: 'var(--rh-success)', margin: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
                          <CheckCircle2 size={18} />
                          Pembayaran Berhasil
                        </h2>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', padding: '0.2rem 0.55rem', borderRadius: 6, background: 'rgba(5, 150, 105, 0.08)', border: '1px solid rgba(5, 150, 105, 0.2)' }}>
                          <small style={{ color: 'var(--rh-success)', fontWeight: 700, fontSize: '0.72rem' }}>
                            {payment?.method === 'qr_payment' ? 'QRIS' : payment?.method === 'e_wallet' ? 'E-Wallet' : 'Virtual Account'}
                          </small>
                        </span>
                      </div>
                      {booking.schedules?.departure_time && (
                        <p style={{ display: 'flex', alignItems: 'center', gap: '.45rem', color: 'var(--rh-text-2)', margin: '0.35rem 0', fontSize: '0.88rem' }}>
                          <CalendarDays size={15} />
                          {formatDate(booking.schedules.departure_time)} · {formatTime(booking.schedules.departure_time)} WIB
                        </p>
                      )}
                      {(() => {
                        const origin = journey?.schedule?.origin_name || journey?.schedule?.origin_code || booking.schedules?.routes?.name?.split(/\s*(?:—|–|-)\s*/)?.[0]?.trim() || ''
                        const dest = journey?.schedule?.destination_name || journey?.schedule?.destination_code || booking.schedules?.routes?.name?.split(/\s*(?:—|–|-)\s*/)?.[1]?.trim() || ''
                        const routeStr = origin && dest ? `${origin} → ${dest}` : (booking.schedules?.routes?.name || 'Rute Perjalanan')
                        const trainName = journey?.schedule?.train_name || booking.schedules?.trains?.name || ''
                        const trainNum = journey?.schedule?.train_number || booking.schedules?.trains?.train_number || ''
                        const trainStr = [trainName, trainNum ? `(${trainNum})` : ''].filter(Boolean).join(' ')

                        return (
                          <p style={{ display: 'flex', alignItems: 'center', gap: '.45rem', color: 'var(--rh-charcoal)', fontWeight: 600, margin: '0.35rem 0 0.85rem', fontSize: '0.9rem' }}>
                            <MapPin size={15} style={{ color: 'var(--rh-primary)', flexShrink: 0 }} />
                            <span>{routeStr}</span>
                            {trainStr && <span style={{ color: 'var(--rh-text-2)', fontWeight: 500 }}>· {trainStr}</span>}
                          </p>
                        )
                      })()}
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '.5rem', marginTop: '0.5rem' }}>
                        <button
                          className="rh-btn rh-btn-ghost rh-btn-sm"
                          type="button"
                          onClick={toggleReschedule}
                          disabled={!canManagePaidTicket}
                          aria-expanded={rescheduleOpen}
                        >
                          Reschedule
                        </button>
                        <button
                          className="rh-btn rh-btn-ghost rh-btn-sm"
                          type="button"
                          onClick={cancelPaidBooking}
                          disabled={!canManagePaidTicket || processing}
                        >
                          Batalkan tiket
                        </button>
                      </div>
                    </div>
                  </section>
                  <JourneyStatusTimeline scheduleId={booking.schedule_id} />

                  {rescheduleOpen && canManagePaidTicket && (
                    <section className="rh-ticket-detail-section">
                      <div className="rh-card-header">
                        <h2 className="rh-h4">Reschedule perjalanan</h2>
                        <p style={{ color: 'var(--rh-text-2)', marginTop: '.35rem' }}>
                          Pilih jadwal pada rute dan kelas yang sama. Biaya reschedule 20% dikenakan pada selisih tarif positif dibanding tarif tiket saat ini.
                        </p>
                      </div>
                      <div className="rh-card-body" style={{ display: 'grid', gap: '1rem' }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '.75rem', alignItems: 'end' }}>
                          <label className="rh-input-group" style={{ flex: '1 1 190px' }}>
                            <span className="rh-label-text">Tanggal keberangkatan baru</span>
                            <input
                              className="rh-input"
                              type="date"
                              min={localDateValue(new Date())}
                              value={rescheduleDate}
                              onChange={event => {
                                setRescheduleDate(event.target.value)
                                setScheduleOptions([])
                                setSelectedScheduleId('')
                                setRescheduleJourney(null)
                              }}
                            />
                          </label>
                          <button
                            className="rh-btn rh-btn-primary"
                            type="button"
                            onClick={searchRescheduleSchedules}
                            disabled={rescheduleLoading || !rescheduleDate}
                          >
                            {rescheduleLoading ? <LoaderCircle size={16} className="rh-spin" /> : <CalendarDays size={16} />}
                            Cari jadwal
                          </button>
                        </div>

                        {scheduleOptions.length > 0 && (
                          <label className="rh-input-group">
                            <span className="rh-label-text">Jadwal pengganti</span>
                            <select
                              className="rh-input"
                              value={selectedScheduleId}
                              onChange={event => chooseRescheduleSchedule(event.target.value)}
                            >
                              <option value="">Pilih jadwal</option>
                              {scheduleOptions.map(option => (
                                <option key={option.schedule_id} value={option.schedule_id}>
                                  {formatTime(option.departure_time)} · {option.train_name} · {formatIDR(option.price)}/penumpang · {option.available_seats} kursi
                                </option>
                              ))}
                            </select>
                          </label>
                        )}

                        {selectedScheduleId && rescheduleJourney && (
                          <>
                            <div className="rh-card" style={{ padding: '1rem', background: 'var(--rh-surface)' }}>
                              <strong><Train size={16} style={{ verticalAlign: 'middle', marginRight: 5 }} />Pilih kursi baru</strong>
                              <div style={{ display: 'grid', gap: '.75rem', marginTop: '.8rem' }}>
                                {tickets.map((ticket, index) => (
                                  <label key={ticket.passenger_id} className="rh-input-group">
                                    <span className="rh-label-text">{ticket.passengers?.full_name || `Penumpang ${index + 1}`}</span>
                                    <select
                                      className="rh-input"
                                      value={rescheduleSeats[ticket.passenger_id] || ''}
                                      onChange={event => setRescheduleSeats(current => ({
                                        ...current,
                                        [ticket.passenger_id]: event.target.value,
                                      }))}
                                    >
                                      <option value="">Pilih kursi</option>
                                      {availableRescheduleSeats.map(seat => (
                                        <option
                                          key={seat.id}
                                          value={seat.id}
                                          disabled={Object.entries(rescheduleSeats).some(([passengerId, seatId]) => (
                                            passengerId !== ticket.passenger_id && seatId === seat.id
                                          ))}
                                        >
                                          Gerbong {seat.carriage_number} · {seat.seat_number}
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                ))}
                                {availableRescheduleSeats.length === 0 && (
                                  <p role="alert" style={{ color: 'var(--rh-danger)' }}>Tidak ada kursi tersedia pada kelas tiket ini.</p>
                                )}
                              </div>
                            </div>
                            <div style={{ display: 'grid', gap: '.25rem', color: 'var(--rh-text-2)', fontSize: '.88rem' }}>
                              <span>Selisih: <strong>{formatIDR(rescheduleFareDifference)}</strong></span>
                              <span>Biaya admin: <strong>{formatIDR(rescheduleFee)}</strong></span>
                              <span>Total: <strong>{formatIDR(rescheduleFareDifference + rescheduleFee)}</strong></span>
                            </div>
                            <button
                              className="rh-btn rh-btn-primary"
                              type="button"
                              onClick={submitReschedule}
                              disabled={processing || tickets.length === 0 || availableRescheduleSeats.length < tickets.length}
                            >
                              {processing && <LoaderCircle size={16} className="rh-spin" />}
                              Konfirmasi reschedule
                            </button>
                          </>
                        )}
                      </div>
                    </section>
                  )}
                </>
              )}

              {booking.status !== 'pending' && booking.status !== 'paid' && (
                <section className="rh-ticket-detail-section" style={{ padding: '1.5rem' }}>
                  Status booking: <strong>{booking.status}</strong>. Silakan buat booking baru bila masih ingin melakukan perjalanan.
                </section>
              )}

              {tickets.length > 0 && (
                <section className="rh-ticket-detail-section rh-ticket-list-section">
                  <h2 className="rh-h4" style={{ marginBottom: '1rem' }}>Tiket penumpang</h2>
                  <div style={{ display: 'grid', gap: '1rem' }}>
                    {tickets.map(ticket => (
                      selectedTicketNumber === ticket.ticket_number && canOpenBoardingPass ? (
                        <div key={ticket.ticket_number} className="rh-selected-ticket">
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.75rem' }}>
                            <button
                              className="rh-back-btn"
                              type="button"
                              onClick={() => setSelectedTicketNumber(null)}
                              aria-label="Tutup e-ticket"
                              title="Tutup e-ticket"
                            >
                              <ArrowLeft size={16} />
                            </button>
                            <span style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--rh-charcoal)' }}>Tutup E-Ticket</span>
                          </div>
                          <EBoardingPass
                            booking={booking}
                            ticket={ticket}
                            qrImage={qrCodes[ticket.ticket_number]}
                            journey={journey}
                          />
                        </div>
                      ) : (
                        <article key={ticket.ticket_number} className="rh-ticket-row">
                          <div><small>Nomor tiket</small><strong className="rh-mono">{ticket.ticket_number}</strong></div>
                          <div><small>Penumpang</small><strong>{ticket.passengers?.full_name || 'Penumpang'}</strong></div>
                          <div><small>Kursi</small><strong>{ticket.seats?.seat_number || '-'}</strong></div>
                          <button
                            className="rh-btn rh-btn-primary rh-btn-sm"
                            type="button"
                            onClick={() => setSelectedTicketNumber(ticket.ticket_number)}
                            disabled={!canOpenBoardingPass}
                            aria-expanded={selectedTicketNumber === ticket.ticket_number}
                          >
                            Buka E-Ticket
                          </button>
                        </article>
                      )
                    ))}
                  </div>
                </section>
              )}
              </section>
              {booking.status === 'paid' && user && (
                <PassengerServices userId={user.id} bookingId={booking.id} />
              )}
            </>
          )}
        </div>
      </main>
    </>
  )
}
