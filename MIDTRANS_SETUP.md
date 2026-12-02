# Midtrans Payment Gateway — Setup Guide

## Cara Mendapatkan API Keys

1. Daftar/login di [https://dashboard.midtrans.com](https://dashboard.midtrans.com)
2. Pastikan mode **Sandbox** aktif (switch di pojok kiri bawah dashboard)
3. Buka **Settings → Access Keys**
4. Salin **Client Key** dan **Server Key**

---

## Konfigurasi Environment Variables

Buat file `.env.local` di root project (copy dari `.env.example`):

```env
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key

NEXT_PUBLIC_APP_URL=http://localhost:3000

# Midtrans Sandbox
NEXT_PUBLIC_MIDTRANS_CLIENT_KEY=SB-Mid-client-xxxxxxxxxxxxxxxx
MIDTRANS_SERVER_KEY=SB-Mid-server-xxxxxxxxxxxxxxxx
MIDTRANS_IS_PRODUCTION=false
```

> **Penting:** `SUPABASE_SERVICE_ROLE_KEY` dan `MIDTRANS_SERVER_KEY` **jangan pernah** diawali `NEXT_PUBLIC_` — keduanya hanya boleh ada di server.

---

## Jalankan Migrasi Database

Jalankan file SQL ini di **Supabase SQL Editor**:

```
supabase/migrations/202612020001_midtrans_payment_gateway.sql
```

Atau via Supabase CLI:
```bash
supabase db push
```

---

## Konfigurasi Webhook di Midtrans Dashboard

1. Buka **Settings → Configuration** di Midtrans Dashboard
2. Set **Payment Notification URL**:
   - Lokal (dengan ngrok): `https://xxxx.ngrok.io/api/payment/midtrans/notification`
   - Vercel: `https://your-app.vercel.app/api/payment/midtrans/notification`
3. Klik **Save**

> Untuk testing lokal, gunakan [ngrok](https://ngrok.com) atau [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) untuk expose localhost.

---

## Testing Sandbox

Gunakan kartu/akun test Midtrans:

| Metode | Detail |
|--------|--------|
| Kartu Kredit (berhasil) | `4811 1111 1111 1114`, expired: bulan/tahun apa saja, CVV: `123` |
| Kartu Kredit (gagal) | `4911 1111 1111 1113` |
| GoPay | Scan QR dengan Midtrans Simulator App |
| Bank Transfer / VA | Gunakan nomor VA yang digenerate, lalu konfirmasi di dashboard sandbox |

Referensi lengkap: [Midtrans Sandbox Testing](https://docs.midtrans.com/docs/testing-payment-on-sandbox)

---

## Alur Pembayaran

```
Passenger klik "Bayar"
  → POST /api/payment/midtrans/create   (server: buat Snap token, simpan gateway_order_id)
  → Snap popup muncul di browser
  → Passenger bayar
  → Midtrans kirim webhook ke /api/payment/midtrans/notification
  → Webhook verifikasi signature, panggil confirm_midtrans_booking_payment RPC
  → Booking status = 'paid', tiket diterbitkan
  → Snap onSuccess callback → redirect ke dashboard/tiket
```

**Fallback:** Jika `MIDTRANS_SERVER_KEY` tidak dikonfigurasi, sistem otomatis menggunakan **pembayaran simulasi** (perilaku lama). Ini berguna saat demo tanpa koneksi Midtrans.

---

## Deploy ke Vercel

Tambahkan semua env vars di **Vercel Dashboard → Project → Settings → Environment Variables**:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `NEXT_PUBLIC_APP_URL` (URL Vercel, misal `https://railhub.vercel.app`)
- `NEXT_PUBLIC_MIDTRANS_CLIENT_KEY`
- `MIDTRANS_SERVER_KEY`
- `MIDTRANS_IS_PRODUCTION` → `false` (sandbox) atau `true` (production)
