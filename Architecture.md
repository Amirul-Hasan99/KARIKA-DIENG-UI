# Architecture — D'Oleh-Oleh Dieng (`KARIKA-DIENG-UI`)

Dokumen ini menjelaskan arsitektur sistem, aliran data pembayaran dan pesanan, serta mekanisme sinkronisasi bukti transfer.

---

## 1. High-Level System Architecture

```mermaid
flowchart LR
  subgraph Buyer["Buyer Client (Browser / Mobile)"]
    LP["/ (Landing Page)"]
    CAT["/catalog (Cart & GPS Picker)"]
    ORD["/orders/[orderId] (Tracking & Receipt Upload)"]
  end

  subgraph Admin["Admin & Courier Client"]
    ADM["/admin (Operational & Product Management)"]
    DEL["/admin/delivery (2-State Courier Dispatch)"]
  end

  subgraph NextAPI["Next.js 15 App Router & Middleware"]
    MW["middleware.ts (HMAC-SHA256 Auth + Security Headers)"]
    API_ORD["/api/orders/* (checkout, verify, upload-payment-proof, cancel, confirm-cash, [orderId])"]
    API_PROD["/api/products & /api/admin/upload"]
    API_ADM["/api/admin/orders & /api/admin/login"]
  end

  subgraph Store["Persistence Layer"]
    POSTGRES[("PostgreSQL (Supabase via SUPABASE_DATABASE_URL; DATABASE_URL fallback)")]
    LOCAL[("Local JSON Fallback (dev only when PostgreSQL URL unset)")]
  end

  WA["WhatsApp Deep-Link Bridge (wa.me)"]

  LP --> CAT --> API_ORD
  ORD -->|"Upload Struk QRIS (Compressed Data URL)"| API_ORD
  ORD -->|"Single Primary CTA"| WA
  ADM -->|"Polling 2.5s + Tab Focus Sync"| MW --> API_ADM
  DEL -->|"2-State PATCH (Dalam Pengiriman / Terkirim)"| MW --> API_ORD
  ADM -->|"CRUD Produk & Upload Foto"| MW --> API_PROD
  API_ORD --> POSTGRES
  API_PROD --> POSTGRES
  API_ADM --> POSTGRES
  API_ORD -.->|"Dev fallback"| LOCAL
```

---

## 2. Routing & Hierarki Komponen Frontend

- **`app/page.tsx`**: Landing page dengan preview produk dari katalog, etalase produk, banner pesanan aktif dari `localStorage`, dan footer informasi toko.
- **`app/catalog/page.tsx`**: Katalog lengkap, filter kategori, pencarian, manajemen keranjang (`localStorage`), validasi minimal 5 paket, `DeliveryLocationPicker` (kalkulasi jarak Haversine maks. 8 km), dan checkout (`qris` / `cod`).
- **`app/orders/[orderId]/page.tsx`**: Halaman detail pesanan pembeli dengan polling 2 detik:
  - Menampilkan QRIS dinamis/statis toko dan form upload struk **hanya untuk metode QRIS**.
  - Menampilkan panel konfirmasi tunai yang ringkas **untuk metode COD (`cod`/`cash`)**.
  - Menyediakan **satu tombol utama WhatsApp** di bagian bawah halaman.
- **`app/admin/page.tsx`**: Dashboard operasional admin (dilindungi middleware cookie HMAC-SHA256), memakai `useKitchenOrders()` dengan polling 2,5 detik + event `focus` & `visibilitychange`. Mengelola pesanan, lightbox bukti transfer, pengaturan QRIS/WA, serta CRUD produk dan unggah foto.
- **`app/admin/delivery/page.tsx`**: Halaman khusus pengantaran kurir dengan kartu berdensitas ringkas dan kontrol 2 status pengiriman.

---

## 3. Payment & Order State Machine

```mermaid
stateDiagram-v2
  [*] --> Pending_QRIS: Checkout (payment_type = "qris")
  [*] --> Pending_COD: Checkout (payment_type = "cod" / "cash")

  Pending_QRIS --> Receipt_Uploaded: Buyer uploads struk (/api/orders/upload-payment-proof)
  Receipt_Uploaded --> Settled_QRIS: Admin verifies & marks settlement
  Pending_COD --> Settled_COD: Admin/Courier confirms cash (/api/orders/confirm-cash)

  Settled_QRIS --> Dalam_Pengiriman: delivery_status = "picked_up"
  Settled_COD --> Dalam_Pengiriman: delivery_status = "picked_up"
  Pending_COD --> Dalam_Pengiriman: Dispatched before cash collected

  Dalam_Pengiriman --> Terkirim: Admin/Courier clicks "Tandai Terkirim" (delivery_status = "delivered")
  Terkirim --> Dalam_Pengiriman: Revert ("Kembali ke Dalam Pengiriman")

  Pending_QRIS --> Dibatalkan: Admin cancels (/api/orders/cancel)
  Pending_COD --> Dibatalkan: Admin cancels (/api/orders/cancel)
```

### Sinkronisasi Bukti Transfer QRIS (`/orders/[orderId]` &rarr; `/admin`)
1. Saat checkout (`POST /api/orders/checkout`), server menghasilkan token akses pesanan berentropi tinggi, menyimpan hash SHA-256 ke kolom `orders.access_token_hash`, dan mengirim token mentah melalui cookie `HttpOnly` (`dioleh2_ord_<orderId>`). Request checkout juga diikat ke `Idempotency-Key` dan sidik jari SHA-256 payload kanonik (`orders.idempotency_payload_hash`):
   - Retry dengan `Idempotency-Key` dan payload identik mengembalikan order yang sama tanpa membuat order baru atau mengurangi stok lagi.
   - Jika browser belum menerima cookie pada respons pertama (*lost response*), replay akan merotasi `access_token_hash` di DB dan menerbitkan cookie `HttpOnly` baru; jika browser sudah mengirim cookie yang sah, cookie lama dipertahankan.
   - Retry dengan `Idempotency-Key` sama tetapi payload berbeda ditolak dengan `409 Conflict`.
   - `localStorage` (`karika_active_order`) hanya menyimpan metadata pelacakan non-PII (`orderId`, `orderNumber`, `totalAmount`, `paymentType`, status).
2. Pembeli memilih file gambar struk pada `Form Upload Bukti Struk Transfer Pembeli`. Client mengompresi gambar ke JPEG (`maxDim: 1200px`, kualitas `0.82`).
3. `POST /api/orders/upload-payment-proof` memverifikasi kepemilikan pesanan (cookie `HttpOnly` atau sesi admin), rate limit, ukuran payload, serta **magic bytes** biner asli (`JPG`/`PNG`/`WebP`) sebelum menyimpan ke kolom `payment_proof_url` dan `payment_proof_uploaded_at` pada tabel `orders` di PostgreSQL.
4. Pembayaran QRIS hanya berstatus `settlement` setelah admin terotorisasi memverifikasi bukti transfer melalui `POST /api/orders/confirm-cash`.

---

## 4. Keamanan, Migrasi Database, & Jalur Upgrade Next.js 16

- **Otorisasi Berlapis (Defense-in-Depth):** `middleware.ts` melakukan pemeriksaan awal, dan setiap route mutasi admin (`/api/admin/*`, `/api/products`, `/api/menus/stock`, `/api/settings` POST, `/api/orders/[orderId]` PATCH, `/api/orders/cancel`, `/api/orders/confirm-cash`, `/api/seed` POST) memverifikasi sesi admin HMAC-SHA256 secara eksplisit di server.
- **Data Minimization:** `GET /api/orders/[orderId]` mengembalikan ringkasan non-PII (`requires_verification: true`) untuk pemanggil publik tanpa cookie kepemilikan. `GET /api/settings` menyembunyikan daftar kurir dan nomor teleponnya dari pemanggil non-admin.
- **Integritas Stok & State Machine:** `POST /api/orders/checkout` menggunakan transaksi PostgreSQL (`SELECT ... FOR UPDATE` + pengurangan `stock_qty` atomik + kalkulasi harga dari DB). `POST /api/orders/cancel` mengembalikan stok secara idempoten (`stock_restored`). Transisi status pembayaran dan pengiriman divalidasi oleh `lib/order-state-machine.ts`.
- **Migrasi Database Berversi:** Skema dikelola di `migrations/` (`001_initial_schema.sql`, `002_security_and_constraints.sql`, `003_stock_reserved_and_idempotency.sql`) melalui `npm run db:migrate` (`scripts/migrate.js`), bukan DDL saat runtime request.
  - *Backup sebelum migrasi:* Buat snapshot di dashboard penyedia PostgreSQL atau jalankan `pg_dump "$SUPABASE_DATABASE_URL" > backup_pre_migrate.sql`.
  - *Rollback manual bila diperlukan:* Hapus constraint/index/kolom baru (`DROP INDEX IF EXISTS idx_orders_idempotency_key; ALTER TABLE orders DROP COLUMN IF EXISTS idempotency_key, DROP COLUMN IF EXISTS stock_reserved, DROP COLUMN IF EXISTS stock_restored, DROP COLUMN IF EXISTS access_token_hash;`) lalu hapus baris versi terkait dari `schema_migrations`.
- **Rencana Upgrade Next.js 16:** Aplikasi saat ini berjalan pada Next.js `15.5.29` dengan `middleware.ts`. Saat upgrade ke Next.js 16: (1) perbarui `next`, `react`, `react-dom`, dan `eslint-config-next` ke v16 secara bersamaan; (2) migrasikan `middleware.ts` menjadi `proxy.ts` dengan export `proxy()`; (3) verifikasi seluruh `params`/`cookies`/`headers` async APIs dan jalankan `npx tsc --noEmit`, `npm run lint`, `npm run build`, serta `npm test`.

---
