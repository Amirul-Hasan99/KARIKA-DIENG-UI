# D'Oleh-Oleh Dieng (`KARIKA-DIENG-UI`)

Sistem E-Commerce & Manajemen Pengantaran Lokal untuk **D'Oleh-Oleh Dieng** — Sentra Oleh-Oleh Khas Dataran Tinggi Dieng & Kabupaten Wonosobo (Manisan Carica, Keripik Tempe Kemul, Keripik Carica, Opak Singkong, dan kuliner khas lainnya).

- **Live Production URL:** https://di-oleh-oleh.vercel.app
- **Repository:** `Amirul-Hasan99/KARIKA-DIENG-UI` (branch: `main`)

---

## Fitur Utama

1. **Katalog & Keranjang Pembeli (`/`, `/catalog`)**:
   - Etalase 9 produk resmi khas Dieng & Wonosobo dengan filter kategori (`Semua`, `Carica`, `Makanan`, `Camilan`, `Minuman`) dan pencarian instan.
   - Validasi minimum pembelian **5 paket** (boleh campur) serta kalkulasi jarak otomatis dari **Titik 0 Km Dieng** (radius maksimal **8 km**).
2. **Checkout Kondisional COD vs QRIS & Upload Struk (`/orders/[orderId]`)**:
   - **QRIS:** Menampilkan kode QRIS resmi toko, instruksi pembayaran, form upload bukti struk transfer (dengan kompresi gambar otomatis di browser), dan satu tombol utama konfirmasi ke WhatsApp Admin.
   - **COD (Tunai):** Menyembunyikan form upload struk transfer dan menampilkan ringkasan konfirmasi tunai uang pas saat kurir tiba.
3. **Pelacakan Pesanan Real-time (`/orders`, `/orders/[orderId]`)**:
   - Pencarian pesanan berdasarkan ID atau Nomor WhatsApp pembeli.
   - Sinkronisasi status pengantaran secara langsung dengan panel admin.
4. **Dashboard Operasional Admin (`/admin`)**:
   - Ringkasan omzet, jumlah pesanan aktif, dan manajemen status pembayaran/pesanan.
   - Sinkronisasi otomatis bukti transfer QRIS pembeli (tanpa ketergantungan scan barcode), lengkap dengan lightbox pratinjau resolusi penuh dan slot status konsisten pada seluruh pesanan QRIS.
   - Manajemen produk mencakup tambah, edit, hapus, dan unggah foto produk dengan validasi format gambar.
5. **Panel Pengiriman 2-Tahap (`/admin/delivery`)**:
   - Kartu pengiriman ringkas (*compact density*) dengan rute Google Maps dan alur status 2 tahap: **`Dalam Pengiriman`** &rarr; **`Terkirim`**.

---

## Tech Stack

- **Framework:** Next.js 15 (App Router), React 19, TypeScript 5
- **Styling:** Tailwind CSS 3 (`Plus Jakarta Sans` + `JetBrains Mono`)
- **Database & Persistence:** PostgreSQL via `pg` (Supabase preferred through `SUPABASE_DATABASE_URL`, with `DATABASE_URL` as fallback) + local JSON cache fallback untuk dev
- **Security:** HMAC-SHA256 Admin Session Cookie (`dioleh2_admin_session`), Rate Limiting, Security Headers (`X-Frame-Options`, `nosniff`, `HSTS`)
- **Deployment:** Vercel

---

## Struktur Direktori Proyek

```text
KARIKA-DIENG-UI/
|-- app/                 # Next.js App Router pages, layouts, and API routes
|   |-- admin/            # Admin, kitchen, login, and delivery screens
|   |-- api/              # Admin, order, product, menu, and settings endpoints
|   |-- catalog/          # Store catalog and checkout
|   |-- orders/           # Order lookup and detail pages
|   |-- table/            # Table ordering page
|   |-- icon.png          # Next.js app icon / favicon
|   |-- layout.tsx        # Root layout, fonts, and metadata
|   `-- page.tsx          # Landing page
|-- components/           # Admin, customer, and shared UI components
|-- data/                 # Safe development JSON defaults
|-- hooks/                # Client-side React hooks
|-- lib/                  # Authentication, database, validation, and domain logic
|-- migrations/           # Versioned PostgreSQL migrations
|-- public/               # Static logo, favicon, and product images
|-- scripts/              # Database migration and maintenance tools
|-- store/                # Client-side cart store
|-- tests/                # Security and domain tests
`-- types/                # Shared TypeScript types
```

Local private settings belong in the ignored `data/settings.local.json`; do not commit customer data, payment QR codes, or staff contact details.

---
## Environment Variables

Buat file `.env.local` pada root proyek untuk pengembangan lokal (dan atur di Vercel Environment Variables untuk produksi):

| Variabel | Wajib | Keterangan |
| :--- | :---: | :--- |
| `SUPABASE_DATABASE_URL` | Disarankan | URL PostgreSQL Supabase. Gunakan Transaction Pooler pada Vercel. Jika diisi, variabel ini diprioritaskan. |
| `DATABASE_URL` | Ya jika URL Supabase kosong | URL PostgreSQL cadangan/legacy (`postgresql://...`) |
| `ADMIN_USERNAME` | Ya | Username login panel `/admin` |
| `ADMIN_PASSWORD` | Ya | Password login panel `/admin` |
| `ADMIN_SESSION_SECRET` | Ya | Secret minimal 32 karakter untuk signing HMAC-SHA256 cookie |
| `STORE_LAT` | Opsional | Latitude Titik 0 Dieng (default `-7.204176`) |
| `STORE_LNG` | Opsional | Longitude Titik 0 Dieng (default `109.911214`) |

---

## Instalasi & Perintah Pengembangan

```bash
# 1. Instal dependensi
npm install

# 2. Siapkan skema dan data produk awal pada database Supabase di .env.local
npm run db:migrate
npm run db:seed:products

# 3. Jalankan server pengembangan lokal (http://localhost:3000)
npm run dev

# 4. Pemeriksaan tipe TypeScript & Lint
npx tsc --noEmit
npm run lint

# 5. Build produksi
npm run build
npm run start
```

---

## Panduan Deployment (Vercel)

1. Pastikan seluruh perubahan sudah lolos `npx tsc --noEmit`, `npm run lint`, dan `npm run build`.
2. Push ke branch `main` di GitHub (atau jalankan `push.bat` di Windows).
3. Vercel akan otomatis melakukan build dan menerbitkan aplikasi ke **https://di-oleh-oleh.vercel.app**.
4. Pastikan environment variables (`SUPABASE_DATABASE_URL` atau `DATABASE_URL`, `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET`) telah terkonfigurasi di dashboard Vercel Project Settings.
