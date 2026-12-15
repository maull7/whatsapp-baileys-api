# WhatsApp Baileys API

Backend WhatsApp memakai [@whiskeysockets/baileys](https://github.com/WhiskeySockets/Baileys). Fitur: kirim teks, gambar, dokumen, audio, video; QR bisa diakses via URL.

## Akses API (Tanpa API Key)

- Semua endpoint di bawah **`/api`** dapat langsung diakses **tanpa API Key** (default menggunakan tenant `default`).
- Jika ingin menjalankan beberapa nomor WhatsApp sekaligus dalam satu server, Anda bisa mengirim header opsional **`X-Tenant-ID: <nama_tenant>`** atau query `?tenant_id=<nama_tenant>`.
- Contoh: `curl http://localhost:3000/api/status`

## Setup Cepat (Quick Start)

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Siapkan environment & database SQLite:**
   Butuh **Node.js >= 22.13** (pakai `node:sqlite` bawaan, tanpa server database). Jalankan:
   ```bash
   npm run setup
   ```
   Perintah ini akan otomatis:
   - Membuat file `.env` dari `.env.example` (jika belum ada)
   - Membuat file database (`SQLITE_PATH`, default `data/whatsapp.sqlite`) dan seluruh tabel
3. **Jalankan server:**
   ```bash
   npm start
   ```
   (atau `npm run dev` untuk development dengan `nodemon`).
4. **Cek health server:** `GET /health` -> `{ "status": true, "database": "connected" }`.

> **Catatan:** `npm install` di npm 12 perlu `--allow-git=all`, karena Baileys mengambil `libsignal` dari GitHub.

## Struktur Database

- **api_keys**: API key per tenant (tenant_id unique)
- **whitelist**: Nomor whitelist per tenant
- **daily_limits**: Counter harian per tenant per nomor (reset tiap hari otomatis)

## Auth state (login WhatsApp) — disimpan di database

**Auth state** (kredensial + key session setelah scan QR) disimpan di **SQLite** (`data/whatsapp.sqlite`), bukan folder `auth_info`.

- **Tabel:** `auth_creds` (satu baris per tenant) dan `auth_keys` (banyak baris per tenant untuk pre-key, session, dll). Lihat `docs/DATABASE.md`.
- **Fungsi:** Setelah scan QR sekali, kredensial disimpan di DB. Saat server restart atau reconnect, **tidak perlu scan QR lagi**.
- **Backup:** Cukup backup file `data/whatsapp.sqlite`; tidak perlu backup folder `auth_info`.
- **Migrasi dari folder lama:** Kalau sebelumnya pakai `auth_info/`, jalankan `npm run migrate-auth-to-db` untuk pindahkan ke database (tanpa perlu scan QR ulang).

## Menjalankan

```bash
npm install
npm start
```

Server default: `http://localhost:3000`

## Cara scan QR untuk masuk WhatsApp

1. **Jalankan server** (`npm start`).
2. **Buka halaman QR di browser**:
   ```
   http://localhost:3000/api/qr/page
   ```
   (Atau ganti `localhost:3000` dengan domain/IP server Anda.)
3. **Scan QR** dengan HP: buka WhatsApp → Pengaturan → Linked devices → Link a device → scan QR yang muncul di halaman.
4. **Selesai.** Setelah berhasil, halaman bisa ditutup. Koneksi tersimpan di database; next time tidak perlu scan lagi (kecuali logout atau ganti HP).

### Opsi lain (tanpa halaman HTML)

- **Cek status dulu:** `GET /api/status`. Respons berisi `qrImageUrl` dan `connected` (`true`/`false`).
- **Ambil gambar QR saja:** `GET /api/qr/image`. Mengembalikan gambar PNG; bisa ditampilkan di aplikasi sendiri.

## Dokumentasi API (Postman)

- **Import:** Postman → Import → File → pilih `docs/openapi.yaml`.
- Semua endpoint didokumentasikan di OpenAPI 3.0.

## Environment (.env)

| Variabel | Default | Keterangan |
|----------|---------|------------|
| `PORT` | `3000` | Port server (investastar memakai `6010`) |
| `BASE_URL` | `http://localhost:3000` | URL dasar (untuk `qrUrl` & log). Buka halaman QR dengan host yang sama persis. |
| `SQLITE_PATH` | `data/whatsapp.sqlite` | File database SQLite (dibuat otomatis) |
| `DELAY_NOT_IN_CONTACTS_MS` | `2000` | Delay (ms) ke nomor di luar kontak |
| `LIMIT_IN_CONTACTS_PER_DAY` | `10` | Batas harian ke nomor di kontak HP |
| `LIMIT_NOT_IN_CONTACTS_PER_DAY` | `10` | Batas harian ke nomor di luar kontak |

## Endpoint Ringkas

| Method | Endpoint            | Keterangan                    |
|--------|---------------------|-------------------------------|
| GET    | /api/status         | Status + URL QR               |
| GET    | /api/qr             | Data QR (JSON)                |
| GET    | /api/qr/image       | Gambar QR (PNG)               |
| GET    | /api/qr/page        | Halaman QR + auto-refresh     |
| GET    | /api/contacts       | Kontak tersimpan di HP        |
| GET    | /api/chats          | Daftar chat                   |
| GET    | /api/groups         | Daftar grup                   |
| GET    | /api/whitelist      | Daftar nomor whitelist        |
| POST   | /api/whitelist      | Tambah nomor (body: number)   |
| DELETE | /api/whitelist      | Hapus nomor (body/query: number) |
| GET    | /api/quota/:number  | Kuota harian ke nomor         |
| POST   | /api/logout         | Logout                        |
| POST   | /api/reconnect      | Reconnect                     |
| POST   | /api/send-message   | Teks (body: number, message)  |
| POST   | /api/send-image     | Gambar — form-data            |
| POST   | /api/send-document  | Dokumen — form-data           |
| POST   | /api/send-audio     | Audio — form-data             |
| POST   | /api/send-video     | Video — form-data             |

## Batas & Delay (anti-block)

- **Nomor di kontak HP (GET /api/contacts)**: kirim langsung, max **5** chat/hari ke nomor yang sama.
- **Nomor tidak di kontak HP**: delay **2 detik** lalu kirim, max **3** chat/hari.
- Tidak lagi pakai whitelist file; sistem cek otomatis dari kontak tersimpan di HP.
- Cek kuota: `GET /api/quota/:number` (lihat `isInContacts: true/false` dan `remaining`).
- Panduan: [docs/ANTI_BLOCK.md](docs/ANTI_BLOCK.md).

## Scalable & Production Ready

- **Database:** SQLite (WAL mode), satu file, cukup untuk satu instance.
- **Multi-tenant:** Satu instance bisa handle banyak pelanggan (tiap pelanggan = satu key = satu WhatsApp).
- **Kontak & Groups:** Endpoint `/api/contacts` ambil kontak tersimpan di HP, `/api/groups` ambil daftar grup.
- **Error handling:** Semua endpoint ada try-catch, error dicatat di console.
- **Connection recovery:** Auto-reconnect saat disconnect (kecuali logout).
