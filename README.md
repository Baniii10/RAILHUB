# 🚆 RAILHUB - Sistem Informasi Reservasi & Operasional Kereta Api Terpadu

[![Next.js](https://img.shields.io/badge/Next.js-16.4.6_Turbopack-000000?style=for-the-badge&logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19.3.0-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL_15+-3FCF8E?style=for-the-badge&logo=supabase&logoColor=white)](https://supabase.com/)
[![Three.js](https://img.shields.io/badge/Three.js-3D_Showroom-000000?style=for-the-badge&logo=threedotjs&logoColor=white)](https://threejs.org/)
[![Remotion](https://img.shields.io/badge/Remotion-4.0_Motion-0B84F3?style=for-the-badge&logo=react&logoColor=white)](https://www.remotion.dev/)
[![Vercel](https://img.shields.io/badge/Vercel-Production_Live-000000?style=for-the-badge&logo=vercel&logoColor=white)](https://railhub-indonesia.vercel.app)

**RAILHUB** adalah platform web *full-stack* berbasis **Next.js 16 (App Router + Turbopack)** dan **Supabase (PostgreSQL + Auth + RLS)** untuk simulasi reservasi tiket, pelacakan perjalanan, komunitas railfans, serta kendali operasional terpadu jaringan kereta api antarkota di Pulau Jawa.

Sistem ini mengintegrasikan seluruh siklus perjalanan kereta api—mulai dari pencarian jadwal multi-stasiun (sekali jalan maupun pulang-pergi), pemilihan kursi interaktif formasi 40 kursi per gerbong untuk 1–6 penumpang, pemesanan atomik anti *seat collision* dengan *advisory lock* PostgreSQL, checkout simulasi multi-metode (QRIS, E-Wallet, Transfer Bank/VA), penerbitan *e-boarding pass* ber-QR Code, pelacakan perjalanan interaktif (*Live Journey HUD* & Wi-Fi Kabin), *reschedule* dan pembatalan otomatis dengan aturan *cutoff*, pemesanan kuliner restorasi (*onboard dining*) dan meja bantuan/barang tertinggal, hingga **Showroom 3D Lokomotif** (Three.js), animasi **Remotion**, serta dashboard operasional **Kondektur**, **Petugas Gate**, dan **Administrator**.

> 🔗 **GitHub Repository:** [https://github.com/Baniii10/RAILHUB](https://github.com/Baniii10/RAILHUB)  
> 🌐 **Production URL:** [https://railhub-indonesia.vercel.app](https://railhub-indonesia.vercel.app)  
> 📌 *Catatan: Proyek ini merupakan simulasi sistem reservasi & operasional berbasis data jaringan perkeretaapian Pulau Jawa untuk keperluan akademik dan pengujian arsitektur full-stack.*

---

## 📋 Daftar Isi
1. [Ringkasan Produk & Fitur Utama](#1-ringkasan-produk--fitur-utama)
2. [Arsitektur & Tech Stack](#2-arsitektur--tech-stack)
3. [Struktur Direktori Proyek](#3-struktur-direktori-proyek)
4. [Fitur Berdasarkan Hak Akses (Role)](#4-fitur-berdasarkan-hak-akses-role)
5. [Desain Database, ERD & RPC PostgreSQL](#5-desain-database-erd--rpc-postgresql)
6. [Validasi Berlapis & Anti Seat-Collision](#6-validasi-berlapis--anti-seat-collision)
7. [Prasyarat & Instalasi Lokal](#7-prasyarat--instalasi-lokal)
8. [Konfigurasi Environment (`.env.local`)](#8-konfigurasi-environment-envlocal)
9. [Inisialisasi & Patch Database Supabase](#9-inisialisasi--patch-database-supabase)
10. [Pengujian & Verifikasi Kualitas](#10-pengujian--verifikasi-kualitas)
11. [Akun Demo & Kredensial Pengujian (25 Petugas J01–J25)](#11-akun-demo--kredensial-pengujian-25-petugas-j01j25)
12. [Tim Pengembang](#12-tim-pengembang)

---

## 1. Ringkasan Produk & Fitur Utama

1. **Pencegahan Bentrok Kursi Mutlak (*Anti Seat Collision*):**
   Menggabungkan `UNIQUE INDEX` pada `(schedule_id, seat_id)` di tabel `booking_seats` dan `tickets`, penguncian *advisory lock* per transaksi (`pg_advisory_xact_lock`) secara deterministik untuk mencegah *deadlock*, serta pembersihan otomatis *pending booking* kedaluwarsa (`ERR_SEAT_ALREADY_BOOKED`).
2. **Katalog 50 Stasiun & 20 Armada Jawa:**
   Menghubungkan koridor utama Pulau Jawa (DKI Jakarta, Jawa Barat, Jawa Tengah, DI Yogyakarta, Jawa Timur) dengan 20 armada nyata (Argo Bromo Anggrek, Argo Parahyangan, Taksaka, Argo Wilis, Turangga, Gajayana/Sembrani/Bima/Lodaya, dll.) serta generator jadwal prosedural real-time (`/api/schedules/search` & `/api/schedules/reschedule`).
3. **Aturan Cutoff Operasional Nyata:**
   - **Pemesanan Online:** Ditutup otomatis **1 jam** sebelum jadwal keberangkatan.
   - **Reschedule & Pembatalan Mandiri:** Diperbolehkan maksimal **2 jam** sebelum keberangkatan (biaya reschedule 20% dari selisih tarif; pengembalian dana pembatalan simulasi 80% / potongan 20%).
   - **Alur Kuliner Onboard:** Pesanan makanan penumpang hanya bisa dikonfirmasi sebelum kereta berangkat; proses penyajian (`preparing` → `on_the_way` → `completed`) terbuka setelah status KA menjadi `departed`.
4. **E-Boarding Pass & Validasi Kamera QR (`jsQR`):**
   Tiket digital dengan QR Code unik (`qrcode`) yang divalidasi satu kali oleh Kondektur atau Petugas Gate Stasiun menggunakan kamera perangkat (`jsQR`) maupun input manual, lengkap dengan pengecekan kesesuaian stasiun tugas untuk petugas gate.
5. **Pengalaman Visual Modern (Three.js, Remotion & PWA):**
   - **Komunitas Railfans (`/railfans` & `/railfans/galeri`):** Showroom 3D interaktif 4 seri lokomotif legendaris Indonesia (`CC 206`, `CC 201`, `CC 203`, `CC 300 INKA`) menggunakan **Three.js**, sejarah perkeretaapian, galeri foto *marquee*, dan banner komunitas Discord.
   - **Motion Video (`Remotion`):** 5 komposisi animasi (`NightTrainBumper`, `PwaPromoBumper`, `DiscordChatBumper`, `AboutNetworkBumper`, `LiveTrainScene`) untuk *hero*, *login*, *about*, dan *Live Journey HUD*.
   - **Instalasi PWA & Tema Waktu WIB:** Dukungan prompt instalasi PWA di homepage serta latar *hero* siang/malam otomatis berdasarkan waktu `Asia/Jakarta` (WIB).
6. **Dashboard Operasional Terpadu + Ekspor Laporan Excel (`.xls`):**
   Menggunakan `OperationalDashboardShell` responsif dengan navigasi sidebar/topbar, *filter bar* & *pagination* (`AdminDataControls`), visualisasi chart SVG *zero-dependency* (`DonutProgress`, `HorizontalBarChart`, `SegmentedStatusBar`), serta ekspor laporan terformat `.xls` (`exportStyledExcel`).

---

## 2. Arsitektur & Tech Stack

| Lapisan | Teknologi & Paket Utama |
| :--- | :--- |
| **Framework & Compiler** | Next.js `16.4.6` (App Router, Turbopack, `cacheComponents`, `partialPrefetching`, `reactCompiler`) |
| **UI & Styling** | React `19.3.0`, Tailwind CSS v4 (`@tailwindcss/turbopack`), Custom CSS Design System (`src/app/globals.css`), Montserrat & Roboto Mono (`next/font/google`) |
| **Animasi & Visual 3D/Video** | `framer-motion` `^14.9.0`, `remotion` & `@remotion/player` `^4.0.541`, `three` `^0.187.0`, `lucide-react` `^1.66.0`, `react-hot-toast` `^2.6.1` |
| **Database & Auth** | Supabase PostgreSQL (`@supabase/ssr`, `@supabase/supabase-js`), Row Level Security (RLS), PL/pgSQL RPC, Advisory Locks |
| **QR Code & Scanner** | `qrcode` `^1.5.4` (generator E-Boarding Pass), `jsqr` `^1.4.0` (pemindai kamera QR) |
| **Utilitas Waktu & Laporan** | `date-fns` `^4.4.0`, formatter zona waktu WIB (`Asia/Jakarta`), generator ekspor Excel `.xls` (`src/lib/utils/exportReport.js`) |
| **Deployment** | Vercel (`main` / `master`) & GitHub (`Baniii10/RAILHUB`) |

---

## 3. Struktur Direktori Proyek

```text
RAILHUB-1/
├── public/
│   ├── images/                           # Aset promo, interior/kelas KA, lokomotif, & logo pembayaran resmi (QRIS, GoPay, BRI)
│   └── videos/                           # Aset video latar perjalanan
├── src/
│   ├── app/                              # Next.js App Router
│   │   ├── page.js                       # Beranda (Hero Siang/Malam WIB, SearchWidget, Promo, Rute Populer, PWA Bento)
│   │   ├── trains/page.js                # Pencarian jadwal & filter KA (sekali jalan / pulang-pergi, 1–6 penumpang)
│   │   ├── booking/[scheduleId]/page.js  # Pemilihan gerbong/kursi (40-seat) & data 1–6 penumpang
│   │   ├── booking/payment/[bookingId]/  # Checkout simulasi, reschedule, pembatalan, & E-Boarding Pass QR
│   │   ├── railfans/                     # Halaman Komunitas Railfans, Showroom 3D Three.js & /railfans/galeri
│   │   ├── about/ | faq/ | contact/      # Halaman informasi perusahaan, FAQ & pusat bantuan/kontak
│   │   ├── auth/                         # Login (1-Click Demo + 25 Petugas + Google OAuth), Register, OAuth Callback
│   │   ├── dashboard/
│   │   │   ├── passenger/                # Portal Penumpang (Perjalanan Live HUD, Tiket QR, Layanan, Akun)
│   │   │   ├── staff/                    # Portal Kondektur & Petugas Gate (Scan QR, Manifest, Status KA, Layanan)
│   │   │   ├── admin/                    # Pusat Kendali Admin (Ringkasan, Perjalanan, Layanan, Petugas, Master Data, Transaksi)
│   │   │   ├── orders/ & reports/        # Manajemen pesanan kuliner & laporan penumpang untuk Admin/Kondektur
│   │   └── api/
│   │       ├── schedules/search/         # Fallback pencarian jadwal & generator jadwal prosedural
│   │       ├── schedules/reschedule/     # Generator jadwal harian & ketersediaan reschedule
│   │       ├── booking/cancel/           # Endpoint pembatalan tiket terbayar (refund simulasi 80%)
│   │       ├── staff/sync-assignment/    # Sinkronisasi otomatis penugasan jadwal ke 25+ akun petugas
│   │       └── admin/                    # auto-bundle-staff, create-staff, journey-manifest, financial-report
│   ├── components/
│   │   ├── about/ | auth/ | food/ | home/ | support/
│   │   ├── booking/                      # BookingFlow, BookingPayment, EBoardingPass, SearchWidget, TrainSearchResults
│   │   ├── journey/                      # LiveJourneyMapTracker, LiveJourneyAnimatedHUD, TrainWifiHub, JourneyPromoBanner
│   │   ├── layout/                       # Navbar, Footer, OperationalDashboardShell, RouteTransition, WhatsAppBubble
│   │   ├── payment/                      # PaymentLogos (QRIS, GoPay, OVO, DANA, ShopeePay, BCA, Mandiri, BNI, BRI)
│   │   ├── railfans/                     # Locomotive3DViewer (Three.js), RailwayHistorySection, GalleryMarqueeSection, DiscordCommunityBanner
│   │   ├── services/                     # PassengerServices, StaffServiceDesk, JourneyStatusTimeline
│   │   ├── staff/                        # TicketScanner (jsQR camera scanner)
│   │   └── ui/                           # AdminDataControls, OperationalCharts, LiveRoleClock, RailConfirmDialog, RailLoader, VectorLogos
│   ├── contexts/                         # AuthContext, ConfirmDialogContext, LangContext
│   ├── lib/
│   │   ├── auth/roles.js                 # Isolator hak akses role & sanitasi rute (admin, conductor, gate, passenger)
│   │   ├── data/                         # stationsCatalog.js (50 stasiun), rawFleetCatalog.js (20 KA), staffAccounts.js (25 petugas), scheduleGenerator.js
│   │   ├── i18n/translations.js          # Dukungan dwibahasa ID / EN
│   │   ├── operations/journey-status.js  # State machine transisi status perjalanan KA
│   │   ├── supabase/                     # client.js, server.js, env.js
│   │   └── utils/                        # formatters.js, exportReport.js (.xls), account-detector.js
│   ├── remotion/                         # Komposisi video/animasi Remotion (Root.jsx & 5 scene)
│   └── proxy.js                          # Next.js 16 Route Guard, Supabase SSR session & isolasi akses role
├── supabase/
│   ├── migrations/                       # 20 file migrasi SQL berurutan (202610310001 s/d 202612010001)
│   ├── COMPLETE_PRODUCTION_PATCH.sql     # Patch SQL idempoten lengkap untuk sinkronisasi production Supabase
│   ├── RESET_ALL_BOOKINGS.sql            # Utilitas SQL untuk membersihkan seluruh transaksi uji coba
│   └── config.toml
├── tests/
│   └── auth-roles.test.mjs               # Unit test isolasi role & validasi redirect path
├── DATA.md                               # Dokumentasi master data stasiun, armada, menu kuliner & akun
├── DEPLOYMENT_GUIDE.md                   # SOP push multi-remote GitHub & deployment Vercel + Supabase
├── next.config.mjs
└── package.json
```

---

## 4. Fitur Berdasarkan Hak Akses (Role)

| Peran (Role) | Fitur & Hak Akses Utama |
| :--- | :--- |
| **Publik / Tamu** | • Pencarian jadwal antarkota (sekali jalan & pulang-pergi) untuk 1–6 penumpang dengan filter kelas, harga, durasi, dan jam berangkat.<br>• Eksplorasi 50 stasiun Jawa, rute populer, promo slider, showcase kelas (Luxury, Eksekutif, Bisnis, Ekonomi), serta PWA installer.<br>• Komunitas Railfans (`/railfans` & `/railfans/galeri`) dengan **Showroom 3D Lokomotif**, sejarah rel Indonesia, dan galeri foto.<br>• Halaman `/about`, `/faq`, `/contact`, toggle bahasa **ID/EN**, serta tombol **WhatsApp Customer Service** mengambang khusus tamu. |
| **Penumpang (`passenger`)** | • Autentikasi email/password, Google OAuth, serta 1-Click Demo Login.<br>• Peta pemilihan kursi interaktif 40 kursi per gerbong (1–6 penumpang per booking) secara real-time.<br>• Checkout simulasi dengan logo pembayaran resmi: **QRIS**, **E-Wallet** (GoPay, OVO, DANA, ShopeePay), dan **Transfer Bank / VA** (BCA, Mandiri, BNI, BRI).<br>• **Live Journey Tracker (`/dashboard/passenger`):** Animasi HUD perjalanan kereta (Remotion), progres rute/perhentian, info Wi-Fi kabin (`TrainWifiHub`), dan *E-Boarding Pass* QR.<br>• **Reschedule & Pembatalan Mandiri:** Batas waktu maksimal 2 jam sebelum keberangkatan (biaya reschedule 20% selisih tarif / refund simulasi 80%).<br>• **Layanan Gerbong:** Pemesanan kuliner restorasi kereta dan pelaporan bantuan / barang tertinggal. |
| **Petugas Kondektur (`conductor`)** | • Dashboard `/dashboard/staff` dengan banner informasi dinas spesifik (nama KA, rute, tanggal, jam berangkat & tiba) serta pembersihan badge notifikasi otomatis.<br>• **Scan Tiket (`TicketScanner`):** Pemindai QR Code kamera live (`jsQR`) & input manual dengan validasi anti pakai ulang.<br>• **Daftar Penumpang:** Manifest real-time, filter/pencarian, cetak manifest, dan ekspor laporan Excel (`.xls`).<br>• **Status Kereta:** Transisi status perjalanan (`scheduled` → `boarding` → `departed` → `arrived` / `delayed` / `cancelled`).<br>• **Layanan Kereta:** Konfirmasi pesanan kuliner sebelum berangkat, proses penyajian/pengantaran setelah status KA `departed`, serta tindak lanjut laporan penumpang. |
| **Petugas Gate (`gate`)** | • Akses terbatas khusus **Ringkasan Gate** dan **Scan Tiket** di `/dashboard/staff` sesuai stasiun penugasan (`GMR`, `PSE`, `BD`, `YK`, `SBI`).<br>• Validasi boarding gate satu arah berdasarkan stasiun keberangkatan tiket dan status pembayaran. |
| **Administrator (`admin`)** | • Dashboard `/dashboard/admin` dengan 6 modul utama: **Ringkasan**, **Perjalanan**, **Layanan** (mode *read-only* audit), **Petugas**, **Master Data** (Kereta, Rute, Stasiun), dan **Transaksi** (Keuangan, Pemesanan, Pengguna).<br>• Filter bar modern, *segmented tabs*, dan *pagination* (`AdminDataControls`), chart KPI SVG (`OperationalCharts`), serta modal **Manifest Perjalanan** (`/api/admin/journey-manifest`).<br>• **Auto-Bundling 25 Petugas:** Pembuatan akun dan sinkronisasi penugasan otomatis untuk `j01`–`j25` (`/api/admin/auto-bundle-staff`, `/api/admin/create-staff`, `/api/staff/sync-assignment`).<br>• Ekspor laporan keuangan & operasional bergaya Excel (`.xls`) melalui `/api/admin/financial-report` dan `exportStyledExcel`. |

---

## 5. Desain Database, ERD & RPC PostgreSQL

### Entity-Relationship Diagram (ERD)

```mermaid
erDiagram
    PROFILES ||--o{ BOOKINGS : "membuat"
    PROFILES ||--o{ STAFF_ASSIGNMENTS : "ditugaskan_pada"

    STATIONS ||--o{ ROUTES : "stasiun_asal"
    STATIONS ||--o{ ROUTES : "stasiun_tujuan"
    STATIONS ||--o{ ROUTE_STOPS : "persinggahan"
    STATIONS ||--o{ PROFILES : "lokasi_gate"

    ROUTES ||--o{ ROUTE_STOPS : "memiliki"
    ROUTES ||--o{ SCHEDULES : "dijadwalkan"

    TRAINS ||--o{ CARRIAGES : "memiliki"
    TRAINS ||--o{ SCHEDULES : "melayani"
    CARRIAGES ||--o{ SEATS : "memuat_40"

    SCHEDULES ||--o{ FARES : "memiliki_tarif"
    SCHEDULES ||--o{ BOOKINGS : "dipesan"
    SCHEDULES ||--o{ STAFF_ASSIGNMENTS : "diawasi"
    SCHEDULES ||--o{ JOURNEY_UPDATES : "riwayat_status"
    SCHEDULES ||--o{ FOOD_ORDERS : "pesanan_kuliner"
    SCHEDULES ||--o{ PASSENGER_REPORTS : "laporan_kendala"

    BOOKINGS ||--|| PAYMENTS : "transaksi"
    BOOKINGS ||--o{ PASSENGERS : "data_penumpang"
    BOOKINGS ||--o{ BOOKING_SEATS : "mengunci_kursi"
    BOOKINGS ||--o{ TICKETS : "menerbitkan"
    BOOKINGS ||--o{ FOOD_ORDERS : "memesan"
    BOOKINGS ||--o{ PASSENGER_REPORTS : "melaporkan"

    SEATS ||--o{ BOOKING_SEATS : "dikunci_untuk"
    SEATS ||--o{ TICKETS : "ditempati"
    PASSENGERS ||--o{ BOOKING_SEATS : "menduduki"
    PASSENGERS ||--o{ TICKETS : "pemegang_tiket"

    FOOD_CATEGORIES ||--o{ FOOD_PRODUCTS : "mengelompokkan"
    FOOD_ORDERS ||--o{ FOOD_ORDER_ITEMS : "berisi"
    FOOD_PRODUCTS ||--o{ FOOD_ORDER_ITEMS : "dipesan_sebagai"
```

### Stored Procedures (RPC Functions) Utama di PostgreSQL
- `search_train_schedules(p_origin_code, p_destination_code, p_departure_date, p_passengers)`: Mencari jadwal aktif dan menghitung sisa kursi yang tersedia.
- `get_schedule_booking_data(p_schedule_id)`: Mengambil detail jadwal, tarif per kelas, dan status ketersediaan seluruh kursi dengan memeriksa `booking_seats` dan `tickets`.
- `create_booking_for_current_user(...)`: Membuat booking atomik 1–6 penumpang dengan `pg_advisory_xact_lock` berurutan, pembersihan pending kedaluwarsa, pengecekan *cutoff* 1 jam, dan proteksi bentrok kursi (`ERR_SEAT_ALREADY_BOOKED`).
- `select_booking_payment_method(p_booking_id, p_method)` & `simulate_booking_payment(p_booking_id)`: Memilih metode pembayaran simulasi dan menerbitkan tiket QR unik.
- `reschedule_own_paid_booking(p_booking_id, p_schedule_id, p_seat_ids)`: Mengganti jadwal & kursi secara atomik (batas waktu 2 jam sebelum berangkat, biaya reschedule 20% selisih tarif) dengan proteksi *advisory lock*.
- `cancel_own_paid_booking(p_booking_id)` & `cancel_own_pending_booking(p_booking_id)`: Membatalkan booking terbayar (refund simulasi 80%, batas 2 jam) atau pending booking, sekaligus melepaskan kunci kursi.
- `validate_assigned_ticket(p_ticket_number)`: Validasi boarding tiket satu kali oleh kondektur/petugas gate sesuai stasiun atau jadwal tugasnya.
- `update_assigned_journey_status(...)`: Memperbarui status perjalanan KA dan mencatat log ke `journey_updates`.
- `create_passenger_food_order(...)`, `staff_update_food_order(...)`, `create_passenger_report(...)`, `staff_update_passenger_report(...)`: Mengelola pesanan kuliner onboard dan laporan kendala/barang tertinggal.
- `get_admin_dashboard_stats()`, `admin_assign_staff(...)`, `admin_remove_staff_assignment(...)`, `admin_set_staff_role(...)`, `admin_set_user_role(...)`: Statistik operasional dan manajemen peran/penugasan oleh admin.

---

## 6. Validasi Berlapis & Anti Seat-Collision

```text
┌───────────────────────────────────────────────────────────────────────┐
│ 1. FRONTEND (React 19 + RailConfirmDialog + Client Validation)        │
│    • Validasi stasiun asal != tujuan, 1–6 penumpang, format identitas │
│    • Penonaktifan tombol selama mutasi untuk mencegah double-submit   │
│    • Dialog konfirmasi kustom RailConfirmDialog (tanpa alert bawaan)  │
└───────────────────────────────────┬───────────────────────────────────┘
                                    │
                                    ▼
┌───────────────────────────────────────────────────────────────────────┐
│ 2. SERVER & ROUTE GUARD (src/proxy.js + src/lib/auth/roles.js)        │
│    • Verifikasi sesi Supabase SSR Cookies di Next.js 16 proxy         │
│    • Isolasi portal berdasarkan role (admin / conductor / gate / pax) │
│    • Sanitasi query `next` & pembersihan cookie saat `?logout=1`      │
└───────────────────────────────────┬───────────────────────────────────┘
                                    │
                                    ▼
┌───────────────────────────────────────────────────────────────────────┐
│ 3. DATABASE (PostgreSQL Constraints, RLS, Advisory Lock & PL/pgSQL)   │
│    • Row Level Security (RLS) membatasi akses data sesuai kepemilikan │
│    • UNIQUE INDEX `uq_booking_seats_schedule_seat` &                  │
│      `uq_tickets_schedule_seat` pada `(schedule_id, seat_id)`         │
│    • `pg_advisory_xact_lock` deterministik + `FOR UPDATE OF seat`     │
│      menjamin nol double-booking saat akses bersamaan                 │
└───────────────────────────────────────────────────────────────────────┘
```

---

## 7. Prasyarat & Instalasi Lokal

### Prasyarat Sistem
- **Node.js** `22.x` (sesuai `engines.node` di `package.json`)
- **npm** (atau package manager kompatibel)
- Proyek aktif di **[Supabase](https://supabase.com/)**
- Browser modern dengan akses kamera (untuk pengujian fitur pemindai QR Code)

### Langkah Menjalankan Secara Lokal

1. **Clone repository:**
   ```bash
   git clone https://github.com/Baniii10/RAILHUB.git
   cd RAILHUB
   ```

2. **Instal dependensi:**
   ```bash
   npm install
   ```

3. **Buat file `.env.local`** di root direktori (lihat format pada bagian [Konfigurasi Environment](#8-konfigurasi-environment-envlocal)).

4. **Jalankan server development:**
   ```bash
   npm run dev
   ```
   Buka [http://localhost:3000](http://localhost:3000).

5. **Build & jalankan mode produksi secara lokal:**
   ```bash
   npm run build
   npm run start
   ```

*(Opsional)* Script **Remotion Studio / Render** juga tersedia:
```bash
npm run remotion:preview
npm run remotion:render
```

---

## 8. Konfigurasi Environment (`.env.local`)

Buat file `.env.local` pada root direktori proyek (jangan pernah meng-commit `.env.local` atau kunci rahasia ke Git):

```env
# Konfigurasi Supabase (Wajib untuk database, jadwal & autentikasi)
NEXT_PUBLIC_SUPABASE_URL=https://your-project-id.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-supabase-anon-or-publishable-key

# Konfigurasi Aplikasi & Kontak Layanan
NEXT_PUBLIC_APP_URL=http://localhost:3000
NEXT_PUBLIC_WHATSAPP_NUMBER=6285875545245
```

> *Catatan:* Pada `src/lib/supabase/env.js` tersedia fallback ke instance proyek simulasi apabila `.env.local` belum disetel, namun untuk lingkungan lokal/production mandiri sangat disarankan mengisi variabel `.env.local` dengan kredensial proyek Supabase Anda sendiri.

---

## 9. Inisialisasi & Patch Database Supabase

Struktur database, kebijakan RLS, fungsi RPC, dan proteksi anti bentrok kursi dikelola melalui **20 file migrasi** di `supabase/migrations/` serta file patch gabungan idempoten `supabase/COMPLETE_PRODUCTION_PATCH.sql`.

### Opsi A: Melalui Supabase SQL Editor (Direkomendasikan)
1. Buka **SQL Editor** pada dashboard proyek Supabase Anda.
2. Jalankan migrasi berurutan di `supabase/migrations/` mulai dari `202610310001_search_train_schedules.sql` hingga `202612010001_prevent_seat_collision.sql`, **atau** jalankan skrip patch produksi [`supabase/COMPLETE_PRODUCTION_PATCH.sql`](supabase/COMPLETE_PRODUCTION_PATCH.sql) untuk memastikan seluruh fungsi reschedule, pembatalan 2 jam, akses gate/kondektur, dan pencegahan *seat collision* aktif.
3. *(Opsional)* Untuk mengosongkan seluruh transaksi uji coba (*clean slate*), jalankan [`supabase/RESET_ALL_BOOKINGS.sql`](supabase/RESET_ALL_BOOKINGS.sql).

### Opsi B: Melalui Supabase CLI
```bash
npx supabase login
npx supabase link --project-ref <project-id-anda>
npx supabase db push
```

---

## 10. Pengujian & Verifikasi Kualitas

1. **Pengujian Isolasi Peran & Keamanan Rute (`tests/auth-roles.test.mjs`):**
   ```bash
   npm run test:roles
   ```
   Memverifikasi bahwa dashboard terisolasi per role (`admin`, `conductor`, `gate`, `passenger`), role operasional tidak dapat masuk ke portal penumpang, rute `next` pasca-login aman dari open redirect, dan akun demo terpetakan dengan benar.

2. **Pemeriksaan Linting ESLint:**
   ```bash
   npm run lint
   ```

3. **Verifikasi Production Build (Next.js Turbopack):**
   ```bash
   npm run build
   ```

---

## 11. Akun Demo & Kredensial Pengujian (25 Petugas J01–J25)

Halaman login (`/auth/login`) menyediakan tombol **Login Cepat 1-Klik** serta daftar **25 Akun Petugas Terintegrasi**.

### Akun Demo Utama
| Peran (Role) | Email | Password | Keterangan |
| :--- | :--- | :--- | :--- |
| **Penumpang** | `penumpang.demo@railhub.id` | `DemoPassenger2026!` | Pemesanan tiket, pilih kursi, e-boarding pass, layanan |
| **Administrator** | `admin.operasional@railhub.id` | `DemoAdmin2026!` | Pusat kendali jadwal, master data, petugas & keuangan |
| **Kondektur KA 1** | `petugas.argobromo@railhub.id` | `DemoStaff2026!` | KA Argo Bromo Anggrek (`GMR ↔ SBI`) |
| **Kondektur KA 68** | `petugas.taksaka@railhub.id` | `DemoStaff2026!` | KA Taksaka (`GMR ↔ YK`) |
| **Kondektur KA 34** | `petugas.parahyangan@railhub.id` | `DemoStaff2026!` | KA Argo Parahyangan (`GMR ↔ BD`) |
| **Kondektur KA 6** | `petugas.argowilis@railhub.id` | `DemoStaff2026!` | KA Argo Wilis (`BD ↔ SGU`) |
| **Kondektur KA 66** | `petugas.turangga@railhub.id` | `DemoStaff2026!` | KA Turangga (`BD ↔ SGU`) |

### Katalog 25 Akun Petugas Pre-Bundled (`src/lib/data/staffAccounts.js`)
Seluruh akun di bawah ini menggunakan password default **`petugas123`**:
- **Kondektur Kereta (`j01@gmail.com` s/d `j20@gmail.com`):** Mencakup 20 armada utama (`Airlangga`, `Argo Bromo Anggrek`, `Argo Dwipangga`, `Argo Lawu`, `Argo Parahyangan`, `Argo Semeru`, `Argo Wilis`, `Bima`, `Gaya Baru Malam Selatan`, `Jayabaya`, `Jayakarta`, `Kertajaya`, `Lodaya`, `Malabar`, `Mutiara Selatan`, `Pasundan`, `Sancaka`, `Sembrani`, `Taksaka`, `Turangga`).
- **Petugas Gate Stasiun (`j21@gmail.com` s/d `j25@gmail.com`):**
  - `j21@gmail.com` — Petugas Gate Stasiun Gambir (`GMR`)
  - `j22@gmail.com` — Petugas Gate Stasiun Pasar Senen (`PSE`)
  - `j23@gmail.com` — Petugas Gate Stasiun Bandung (`BD`)
  - `j24@gmail.com` — Petugas Gate Stasiun Yogyakarta (`YK`)
  - `j25@gmail.com` — Petugas Gate Stasiun Surabaya Pasarturi (`SBI`)

---

## 12. Tim Pengembang

Proyek ini dikembangkan oleh **Kelompok 14**:
- **Bagas Permana Putra** — System Architect & Full-Stack Developer
- **Meca Rabbani Arianto** — Lead UI/UX & Frontend Engineer
- **Fawaz Zayana Atha Rasendriya** — Operations & Backend Engineer

---

## 📄 Lisensi & Catatan Akademik
Dikembangkan sebagai proyek simulasi sistem informasi perkeretaapian modern. Seluruh data stasiun, armada, tarif, dan transaksi pembayaran bersifat simulasi untuk tujuan edukasi dan demonstrasi arsitektur *full-stack*.
