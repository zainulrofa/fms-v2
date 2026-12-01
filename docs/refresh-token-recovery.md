# Refresh Token Recovery

Dokumen ini menjelaskan implementasi automatic token refresh di frontend dan BFF
Next.js (C5) serta idempotent refresh-token rotation di backend NestJS
(C6.2.1–C6.2.4), termasuk interaksi keduanya. Isinya mengikuti kode yang ada di
repository, bukan rancangan teoretis.

File implementasi utama:

Backend (C6):

- `apps/api/src/auth/auth.service.ts` — alur login, refresh, recovery, dan revoke.
- `apps/api/src/auth/refresh-recovery.ts` — enkripsi/dekripsi AES-256-GCM dan validasi konfigurasi.
- `apps/api/prisma/schema.prisma` — model `RefreshToken` dan `RefreshTokenRotation`.
- `apps/api/prisma/migrations/20261130120000_refresh_token_rotation_recovery/` — migration tabel recovery.
- `apps/api/src/auth/auth.refresh-concurrency.integration-spec.ts` — integration test PostgreSQL.

Frontend/BFF (C5):

- `apps/web/src/lib/auth/refresh-session.ts` — shared refresh helper.
- `apps/web/src/lib/api/server.ts` — `serverApiRequest` untuk pemakaian server-side.
- `apps/web/src/app/api/proxy/[...path]/route.ts` — BFF proxy untuk endpoint household dan profile.
- `apps/web/src/app/api/auth/refresh/route.ts` — endpoint refresh manual BFF.
- `apps/web/src/app/api/auth/login/route.ts` — penyimpanan token hasil login ke iron-session.

Test terkait:

- `apps/web/src/lib/auth/refresh-session.spec.mjs`
- `apps/web/src/lib/api/server.spec.mjs`
- `apps/web/src/app/api/proxy/[...path]/route.spec.mjs`

## Gambaran arsitektur C5 + C6

Pembagian tanggung jawab:

- **Browser** hanya memegang cookie session `fms_session` yang bersifat HttpOnly.
  JavaScript browser tidak menerima, membaca, atau menyimpan access token maupun
  refresh token. Cookie CSRF (`fms_csrf`, atau `__Host-fms_csrf` di production)
  memang dapat dibaca browser, tetapi isinya hanya token CSRF, bukan token
  autentikasi.
- **Next.js BFF** adalah satu-satunya pihak yang membaca dan menulis iron-session.
  Access token dan refresh token disimpan di dalam cookie terenkripsi/tersegel
  iron-session dan hanya tersedia di server. BFF juga yang menambahkan header
  `Authorization` ke request upstream.
- **NestJS** tetap menjadi sumber kebenaran autentikasi: validasi access token,
  validasi session dan refresh token, rotasi token, serta koordinasi recovery.
- **Tidak ada token sensitif yang dikirim kembali ke browser.** Route BFF untuk
  autentikasi hanya mengembalikan payload yang sudah disanitasi (`{ user }` untuk
  login, `{ refreshed: true }` untuk refresh manual, dan status logout tanpa
  token). BFF proxy memiliki allowlist yang tidak mencakup endpoint penerbit token
  seperti `auth/login` dan `auth/refresh`.

Alur end-to-end untuk satu request:

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant W as Next.js BFF
    participant S as iron-session (server)
    participant A as NestJS API
    participant P as PostgreSQL

    B->>W: Request + cookie fms_session
    W->>S: Baca session
    S-->>W: accessToken, refreshToken
    W->>A: Request upstream (Authorization: Bearer accessToken)
    A-->>W: HTTP 401
    W->>S: refreshAuthSession(session)
    W->>A: POST /auth/refresh { refreshToken }
    A->>P: Rotasi atau recovery dalam transaksi
    P-->>A: Status rotasi / recovery record
    Note over A: NestJS menyelesaikan rotasi atau dekripsi recovery dan menerbitkan access token baru
    A-->>W: 200 { accessToken, refreshToken }
    W->>S: Perbarui token dan simpan cookie
    W->>A: Retry tepat satu kali dengan access token baru
    A-->>W: Response
    W-->>B: Response tersanitasi (tanpa token)
```

Diagram tersebut menggambarkan satu request. Request paralel dijelaskan pada
bagian 15. Detail backend C6 dijelaskan pada bagian 1–11; detail helper dan
integrasi frontend C5 dijelaskan pada bagian 12–14.

## 1. Tujuan

Refresh token bersifat single-use: setiap refresh yang berhasil menerbitkan refresh
token baru dan menandai token lama sebagai sudah dipakai. Tanpa pengaman tambahan,
dua request sah yang membawa token lama yang sama secara bersamaan akan dianggap
sebagai token reuse. Request pertama berhasil, request kedua mencabut session, dan
pengguna ter-logout.

Implementasi ini membuat rotasi bersifat **idempotent untuk operasi yang sama**:

- Hanya satu rotasi yang benar-benar terjadi.
- Request paralel atau retry dengan token lama yang sama menerima refresh token
  hasil rotasi yang sama.
- Session tidak dicabut hanya karena adanya request paralel yang sah.
- Token lama yang dipakai setelah session maju ke rotasi berikutnya tetap dianggap
  reuse dan tetap mencabut session.

Koordinasinya sepenuhnya menggunakan PostgreSQL. Tidak ada Redis, queue, cache,
KMS, atau layanan eksternal lain.

## 2. Identitas operasi

API refresh hanya menerima `refreshToken`:

```json
{ "refreshToken": "<token>" }
```

Tidak ada operation ID dari client. Karena itu, identitas operasi diturunkan dari
token lama itu sendiri:

1. API menghitung `SHA-256(refreshToken)` dalam bentuk hex.
2. Hash tersebut dipakai untuk mencari baris `RefreshToken`.
3. `RefreshToken.id` (UUID) menjadi identitas operasi rotasi.

Dengan kata lain, dua request yang membawa token lama yang sama dianggap sebagai
operasi yang sama. Dua token lama yang berbeda adalah dua operasi yang berbeda.

`RefreshTokenRotation.refreshTokenId` memiliki unique index. Ini menjadi pengaman
tambahan agar satu token lama tidak dapat memiliki lebih dari satu recovery record.

## 3. Model data

### `RefreshToken`

- `tokenHash` — SHA-256 hex dari refresh token; token asli tidak disimpan.
- `usedAt` — waktu token diklaim untuk rotasi; `null` berarti belum dipakai.
- `sessionId` — session pemilik token.

### `UserSession`

- `refreshTokenHash` — hash refresh token yang sedang aktif untuk session.
- `expiresAt` — masa berlaku session.
- `revokedAt` — waktu session dicabut, jika ada.

### `RefreshTokenRotation`

Record recovery untuk satu operasi rotasi:

| Kolom | Isi |
|---|---|
| `refreshTokenId` | ID token lama; unik, menjadi identitas operasi |
| `sessionId` | Session yang ikut dirotasi |
| `nextTokenHash` | SHA-256 hex dari refresh token baru |
| `ciphertext` | Refresh token baru yang dienkripsi |
| `iv` | IV AES-GCM 12 byte |
| `authTag` | Authentication tag AES-GCM 16 byte |
| `keyVersion` | Versi key yang dipakai saat enkripsi |
| `expiresAt` | Batas akhir recovery window |
| `createdAt` | Waktu record dibuat |

Access token **tidak** disimpan di record ini. Saat recovery, access token baru
ditandatangani ulang dari data user dan session.

## 4. Alur normal

1. Client mengirim refresh token.
2. API menghitung hash SHA-256 dan mencari `RefreshToken` beserta session-nya.
3. Jika token tidak ditemukan, API mengembalikan `401`.
4. Jika `usedAt` sudah terisi, API masuk ke jalur recovery (bagian 5).
5. Jika token belum dipakai, API memeriksa session:
   - session belum dicabut,
   - session belum kedaluwarsa,
   - `session.refreshTokenHash` sama dengan hash token yang dikirim.
6. API membuat refresh token baru dari 32 byte acak (base64url), menghitung
   hash-nya, lalu mengenkripsinya dengan AES-256-GCM.
7. Dalam satu transaksi PostgreSQL:
   - klaim token lama dengan conditional update
     `WHERE id = ... AND usedAt IS NULL`,
   - update `session.refreshTokenHash` dan perpanjang `session.expiresAt` menjadi
     tujuh hari dari waktu rotasi,
   - buat baris `RefreshToken` baru,
   - buat baris `RefreshTokenRotation`,
   - tandatangani access token baru.
8. API mengembalikan access token baru dan refresh token baru.

Response sukses tetap sama seperti sebelumnya:

```json
{
  "accessToken": "<jwt>",
  "tokenType": "Bearer",
  "expiresIn": 900,
  "refreshToken": "<refresh-token-baru>"
}
```

Semua penulisan rotasi berada dalam satu transaksi. Jika salah satu langkah gagal,
seluruh perubahan di-rollback: token lama tetap `usedAt = null`, hash session tidak
berubah, dan tidak ada token atau recovery record parsial.

## 5. Recovery untuk concurrent refresh request

Skenario dua request dengan token lama yang sama:

1. Request A dan B sama-sama membaca token lama dengan `usedAt = null`.
2. A masuk ke transaksi dan mengklaim token lama dengan conditional update. Baris
   token terkunci sampai transaksi A selesai.
3. B mencoba klaim yang sama dan menunggu lock PostgreSQL.
4. A menyelesaikan rotasi dan commit.
5. Conditional update milik B menghasilkan `count = 0`. B tidak mencabut session;
   B menjalankan recovery di dalam transaksinya.
6. Karena transaksi memakai isolation level `READ COMMITTED`, setelah A commit B
   dapat membaca `RefreshTokenRotation` yang baru saja ditulis A.
7. B memvalidasi recovery record, mendekripsi refresh token baru, dan
   menandatangani access token baru.
8. A dan B sama-sama sukses. Keduanya menerima refresh token baru yang sama,
   tetapi access token dapat berbeda.

Recovery **tidak** membuat rotasi kedua dan tidak memperpanjang masa session.
Rotasi tetap satu, dan session tidak dicabut.

Jika B baru masuk setelah A commit, B langsung melihat `usedAt` terisi dan masuk ke
jalur recovery tanpa melewati klaim.

Unique index pada `refreshTokenId` memastikan secara database bahwa satu token lama
hanya dapat memiliki satu recovery record.

## 6. Reuse setelah session maju ke rotasi berikutnya

Contoh:

1. Client memakai T1 dan menerima T2. Session sekarang menyimpan hash T2.
2. Client memakai T2 dan menerima T3. Session sekarang menyimpan hash T3.
3. T1 dikirim lagi.

T1 sudah `usedAt` terisi. Recovery record untuk T1 memang ada, tetapi
`rotation.nextTokenHash` berisi hash T2, sedangkan hash aktif session adalah T3.
Ketidakcocokan ini dianggap reuse:

- session dicabut (`revokedAt` diisi),
- API mengembalikan `401`.

Dengan demikian, recovery window tidak memperpanjang umur token lama setelah
session benar-benar maju ke rotasi berikutnya.

## 7. Perilaku kondisi recovery

| Kondisi | Hasil | Session dicabut? |
|---|---|---|
| Token tidak ditemukan | `401` | Tidak |
| Token belum dipakai, session valid | Rotasi normal | Tidak |
| Token belum dipakai, session dicabut/kedaluwarsa/hash tidak cocok | `401` | Tidak |
| Token sudah dipakai, recovery valid | Sukses; refresh token sama, access token baru | Tidak |
| Token sudah dipakai, recovery record tidak ada | `401` | Ya |
| Token sudah dipakai, recovery window habis | `401` | Ya |
| Token sudah dipakai, session sudah maju ke rotasi lain | `401` | Ya |
| Token sudah dipakai, ciphertext/auth tag tidak valid | `401` | Ya |
| Token sudah dipakai, hasil dekripsi tidak cocok dengan `nextTokenHash` | `401` | Ya |
| Token sudah dipakai, session sudah dicabut/kedaluwarsa atau user tidak ada | `401` | Tidak; session sudah tidak valid |
| Konfigurasi key/version/window tidak valid | `500` | Tidak; transaksi di-rollback |

Catatan:

- `401` menggunakan pesan generik `Refresh token tidak valid` agar detail internal
  tidak bocor.
- Revocation bersifat fail-closed untuk indikasi reuse atau kerusakan data
  recovery.
- Error konfigurasi sengaja tidak diubah menjadi revocation. Key yang salah atau
  belum dikonfigurasi adalah masalah operasional, bukan bukti token reuse.

## 8. Kriptografi recovery record

- **Algoritma:** AES-256-GCM.
- **Key:** base64 dari tepat 32 byte acak, dibaca dari
  `REFRESH_RECOVERY_ENCRYPTION_KEY`.
- **IV:** 12 byte acak baru untuk setiap enkripsi, disimpan di kolom `iv`.
- **Authentication tag:** 16 byte, disimpan di kolom `authTag`. GCM memverifikasi
  integritas ciphertext dan AAD saat dekripsi.
- **AAD:** `fms-refresh-rotation:v1:<sessionId>:<refreshTokenId>`.
  - `v1` adalah versi format AAD, terpisah dari versi key.
  - Session ID dan ID token lama mengikat ciphertext ke operasi yang benar.
- **Key version:** disimpan di kolom `keyVersion`. Saat dekripsi, versi record
  harus sama dengan `REFRESH_RECOVERY_ENCRYPTION_KEY_VERSION` yang aktif. Jika
  berbeda, API melempar error konfigurasi.
- **Token hash:** SHA-256 hex. Perbandingan hash memakai validasi 64 karakter
  hexadecimal dan `timingSafeEqual`.

Yang disimpan di database hanya hash token dan ciphertext token baru. Refresh token
dalam bentuk plaintext tidak pernah disimpan. Access token juga tidak disimpan di
recovery record.

## 9. Konfigurasi

Variabel dibaca oleh proses API (`apps/api`). Nilai pada root `.env.example`
hanya template/referensi: salin atau definisikan nilainya pada `apps/api/.env`
(atau environment proses API). Root `.env.example` tidak otomatis dimuat oleh API.

| Variabel | Wajib | Default | Validasi |
|---|---|---|---|
| `REFRESH_RECOVERY_ENCRYPTION_KEY` | Ya | — | base64 yang decode menjadi tepat 32 byte |
| `REFRESH_RECOVERY_ENCRYPTION_KEY_VERSION` | Tidak | `1` | 1–32 karakter `A-Z`, `a-z`, `0-9`, `.`, `_`, `-` |
| `REFRESH_RECOVERY_WINDOW_SECONDS` | Tidak | `60` | bilangan bulat 1–300 detik |

Perilaku error:

- Key hilang, bukan base64, atau panjangnya bukan 32 byte → error konfigurasi.
- Versi key tidak valid → error konfigurasi.
- Recovery window bukan bilangan bulat atau di luar 1–300 → error konfigurasi.
- Key version pada record berbeda dengan versi aktif → error konfigurasi.
- Error konfigurasi menghasilkan `500`, bukan `401`, dan tidak mencabut session.
- Pada alur rotasi normal, key dibaca saat enkripsi sebelum transaksi. Jika key
  gagal divalidasi, belum ada perubahan database.
- Validasi recovery window terjadi di dalam transaksi. Jika gagal, transaksi
  di-rollback dan tidak ada perubahan yang tersisa.
- Pada alur recovery, error konfigurasi dilempar kembali dan transaksi di-rollback.

Operasional key:

- Mengganti nilai key tanpa menaikkan version membuat record lama gagal
  autentikasi GCM. Saat record tersebut dipulihkan, kegagalan autentikasi
  diperlakukan sebagai ciphertext tidak valid sehingga session dicabut dan API
  mengembalikan `401`.
- Menaikkan version tanpa menyediakan key yang sesuai membuat record lama gagal
  dengan error konfigurasi.
- Belum ada mekanisme rotasi key otomatis, re-enkripsi record lama, atau key
  history.

## 10. Batasan keamanan yang diketahui

1. **Replay token lama selama recovery window.** Siapa pun yang memiliki token
   lama dapat mengirimnya dalam window dan menerima refresh token baru beserta
   access token baru. Request tersebut tidak dapat dibedakan dari retry sah karena
   API tidak menerima operation ID atau bukti kepemilikan tambahan
   (misalnya DPoP).
2. **Bukan pengganti deteksi pencurian token.** Mekanisme ini mengutamakan
   ketersediaan untuk request paralel dan retry. Replay dalam window adalah
   kompromi yang diketahui, bukan bug yang tidak disadari.
3. **Recovery window habis → session dicabut.** Client yang terlambat retry harus
   login ulang.
4. **Record recovery menumpuk.** Belum ada cleanup job. Kolom `expiresAt` sudah
   di-index untuk memudahkan cleanup di masa depan. Record ikut terhapus melalui
   cascade saat token atau session dihapus.
5. **Key rotation manual.** Belum ada key history atau re-enkripsi otomatis.
6. **Ketergantungan waktu aplikasi.** Perbandingan expiry memakai `Date.now()` di
   proses API. Jam aplikasi dan database sebaiknya disinkronkan.
7. **Belum ada rate limiting khusus** pada endpoint refresh di implementasi saat
   ini.
8. **Integration test berjalan dalam satu proses** dengan beberapa request
   paralel ke satu PostgreSQL. Test ini membuktikan koordinasi database, tetapi
   belum mensimulasikan beberapa instance API, network partition, atau failover.
9. **Tidak ada Redis atau layanan eksternal.** Koordinasi, lock, dan penyimpanan
   recovery seluruhnya berada di PostgreSQL.

## 11. Integration test

File: `apps/api/src/auth/auth.refresh-concurrency.integration-spec.ts`
Config: `apps/api/vitest.config.integration.ts`
Script: `apps/api/package.json` → `test:integration`

### Prasyarat

- PostgreSQL berjalan dan dapat diakses.
- Tersedia **database test terpisah**, misalnya `fms_test`. Jangan memakai
  database development.
- Schema database test sudah memiliki seluruh migration, termasuk migration
  `20261130120000_refresh_token_rotation_recovery`.

Test tidak menjalankan migration otomatis dan tidak melakukan reset, truncate,
drop, atau operasi destruktif lain.

### Menerapkan migration ke database test

Contoh membuat database test pada container PostgreSQL proyek:

```bash
docker exec fms-v2-postgres psql -U fms_user -d postgres \
  -c "CREATE DATABASE fms_test OWNER fms_user"
```

Terapkan migration hanya ke database test dengan mengarahkan `DATABASE_URL` pada
perintah migration. Jangan mengedit `.env` development.

PowerShell:

```powershell
cd apps/api
$env:DATABASE_URL = "postgresql://fms_user:<password>@localhost:5433/fms_test?schema=public"
..\..\node_modules\.bin\prisma.cmd migrate deploy
```

POSIX shell:

```bash
cd apps/api
DATABASE_URL="postgresql://fms_user:<password>@localhost:5433/fms_test?schema=public" \
  ../../node_modules/.bin/prisma migrate deploy
```

`prisma migrate deploy` hanya menerapkan migration yang belum ada. Migration
refresh-token recovery bersifat additive: membuat tabel, index, dan foreign key
baru tanpa mengubah tabel yang sudah ada. Jangan gunakan `prisma migrate reset`,
`prisma db push`, atau drop database pada database development. Perintah di atas
memakai binary Prisma lokal yang tersedia di repository.

Setelah migration selesai, gunakan terminal terpisah untuk menjalankan API
development, atau hapus override tersebut agar proses lain tidak ikut memakai
database test:

```powershell
Remove-Item Env:DATABASE_URL
```

### Menjalankan test

`test:integration` hanya berjalan jika `RUN_DB_INTEGRATION_TESTS=1`. Tanpa flag
tersebut, suite di-skip.

PowerShell:

```powershell
$env:RUN_DB_INTEGRATION_TESTS = "1"
$env:TEST_DATABASE_URL = "postgresql://fms_user:<password>@localhost:5433/fms_test?schema=public"
npm run test:integration --workspace=api
```

POSIX shell:

```bash
RUN_DB_INTEGRATION_TESTS=1 \
TEST_DATABASE_URL="postgresql://fms_user:<password>@localhost:5433/fms_test?schema=public" \
npm run test:integration --workspace=api
```

Dari direktori `apps/api`, script yang sama juga dapat dijalankan dengan
`npm run test:integration`.

### Fungsi environment variable

- `RUN_DB_INTEGRATION_TESTS=1` — opt-in. Tanpa nilai ini, test integration tidak
  dijalankan.
- `TEST_DATABASE_URL` — koneksi ke database test dedicated. Nilai ini wajib saat
  opt-in. Jika tidak ada, suite gagal dengan pesan konfigurasi, bukan skip diam-diam.
- `DATABASE_URL` — tetap berisi koneksi development. Test membandingkannya dengan
  `TEST_DATABASE_URL` sebelum melakukan koneksi database.

### Pengaman database development

Sebelum `PrismaService` dibuat, test mem-parse kedua URL dan membandingkan
identitas database:

- protocol (`postgres:` dan `postgresql:` dianggap sama),
- hostname (`localhost`, `127.0.0.1`, dan `::1` dinormalisasi sebagai loopback),
- port (default `5432` bila kosong),
- nama database.

Kredensial dan query parameter tidak dibandingkan. Jika identitasnya sama, atau
URL tidak dapat diverifikasi (hilang, bukan URL valid, bukan protocol PostgreSQL,
tanpa hostname, atau tanpa nama database), test berhenti dengan error yang jelas
sebelum operasi database. Setelah lolos pengaman, `DATABASE_URL` proses test
diarahkan ke `TEST_DATABASE_URL` hanya di dalam `beforeAll`.

### Cakupan test

1. **Concurrency:** lima refresh bersamaan dengan token lama yang sama
   menghasilkan satu refresh token baru, satu recovery record, dua baris refresh
   token (lama dan baru), session tidak dicabut, dan retry berikutnya tetap
   menerima token yang sama.
2. **Reuse setelah rotasi berikutnya:** token lama dipakai lagi setelah session
   maju ke rotasi lain → `401` dan session dicabut.
3. **Recovery window kedaluwarsa:** record recovery dibuat kedaluwarsa → `401`
   dan session dicabut.
4. **Transaction rollback:** pembuatan recovery record dipaksa gagal melalui
   konflik unique index. Test memverifikasi token lama tetap belum dipakai, hash
   session tidak berubah, session tidak dicabut, dan tidak ada token parsial.

Setelah selesai, `afterAll` hanya menghapus user yang dibuat oleh test tersebut.
Session, refresh token, dan recovery record ikut terhapus melalui foreign key
cascade.

## 12. C5 — Shared refresh helper

File: `apps/web/src/lib/auth/refresh-session.ts` (server-only). Helper ini adalah
satu-satunya mekanisme refresh token di frontend; tidak ada implementasi refresh
lain di route atau komponen.

Bentuk pemakaian:

```ts
refreshAuthSession(session): Promise<
  { ok: true } | { ok: false; status: number; message: string }
>
```

`session` minimal menyediakan `accessToken`, `refreshToken`, `save()`, dan
`destroy()`, yaitu bentuk yang dipenuhi iron-session dari `getAuthSession()`.
Hasil helper tidak pernah memuat access token atau refresh token.

Helper dipanggil ketika:

- `serverApiRequest()` menerima HTTP 401 dari upstream (bagian 13),
- BFF proxy menerima HTTP 401 dari upstream (bagian 14),
- route manual `POST /api/auth/refresh` dipanggil (bagian 14).

Helper tidak dipanggil untuk HTTP 403 atau status non-401 lainnya.

Alur internal:

1. Jika `refreshToken` tidak ada, session langsung dihancurkan.
2. Helper memanggil `POST {API_BASE_URL}/auth/refresh` dengan body
   `{ "refreshToken": "<token>" }`, header `Content-Type` dan `Accept`
   `application/json`, `cache: "no-store"`, dan timeout 10 detik.
3. Respons sukses harus berisi `accessToken` dan `refreshToken` berupa string
   tidak kosong, `tokenType` bernilai `"Bearer"`, dan `expiresIn` bernilai `900`.
4. Token baru disimpan ke session, lalu `session.save()` dipanggil agar cookie
   iron-session diperbarui.

Pemetaan status dan pesan mengikuti kode aktual:

| Kondisi | Hasil `status` / `message` | Session |
|---|---|---|
| `refreshToken` kosong | `401` — `Sesi tidak valid.` | `destroy()` |
| `backendUrl` gagal, network error, atau timeout 10 detik | `503` — `Layanan autentikasi tidak tersedia.` | dipertahankan |
| Backend merespons `401` | `401` — `Sesi tidak valid. Silakan login kembali.` | `destroy()` |
| Backend merespons `400` atau `422` | status yang sama — `Permintaan pembaruan sesi tidak valid.` | dipertahankan |
| Backend merespons `429` | `429` — `Terlalu banyak permintaan. Coba perbarui sesi kembali sebentar lagi.` | dipertahankan |
| Backend merespons `503` | `503` — `Sesi tidak dapat diperbarui saat ini.` | dipertahankan |
| Backend merespons status non-ok lain (termasuk `500`, `502`, `504`) | `502` — `Sesi tidak dapat diperbarui saat ini.` | dipertahankan |
| Respons sukses (2xx) tetapi JSON rusak atau payload tidak valid | `502` — `Sesi tidak dapat diperbarui.` | `destroy()` |
| `session.save()` gagal setelah rotasi backend berhasil | `503` — `Layanan autentikasi tidak tersedia.` | `destroy()` |
| Sukses | `{ ok: true }` | token diperbarui dan disimpan |

Catatan:

- Session dihancurkan ketika refresh token tidak ada, backend menolak refresh
  token (`401`), payload sukses tidak valid, atau penyimpanan cookie gagal.
- Session dipertahankan pada kegagalan sementara (network, timeout, `429`, `5xx`,
  dan validasi `400`/`422`) agar request berikutnya masih dapat mencoba refresh.
- Helper tidak mencatat token dan tidak mengembalikan respons mentah backend.
  Pesan error di atas adalah pesan tetap yang tidak memuat detail internal.

## 13. C5 — Integrasi `serverApiRequest`

`serverApiRequest()` di `apps/web/src/lib/api/server.ts` adalah jalur request
server-side (misalnya untuk Server Component dan pengecekan profil melalui
`verifyServerSession()`). Alurnya:

1. Session dibaca dari iron-session. Jika pembacaan session gagal,
   `serverApiRequest()` melempar `ApiError` dengan pesan
   `Layanan autentikasi tidak tersedia.` dan kind `network`.
2. Request pertama memakai access token dari session. Header `Authorization`
   yang diberikan pemanggil dihapus terlebih dahulu, lalu diisi dari session.
   Header lain, method, query, dan body tetap diteruskan.
3. Timeout 10 detik dibuat per percobaan bila pemanggil tidak menyediakan
   `signal`. `cache` default `no-store` dan `redirect` selalu `error`.
4. Hanya `ApiError` dengan status `401` yang memicu `refreshAuthSession()`.
   `403` dan status lain langsung dipetakan menjadi error tanpa refresh.
5. Jika refresh berhasil, request yang sama dicoba ulang tepat satu kali dengan
   access token terbaru dari session.
6. Jika retry juga gagal, error dipetakan dan dilempar. Retry yang masih `401`
   tidak memicu refresh kedua.
7. Jika refresh gagal, `ApiError` dilempar dengan status, kind, dan pesan aman
   dari helper. Respons backend mentah tidak diteruskan.

Pemetaan error pada `serverApiRequest()`:

- Error dengan status HTTP memakai pesan default per status
  (`getDefaultHttpErrorMessage`), bukan body backend.
- Error tanpa status (misalnya network) memakai pesan
  `Layanan backend tidak tersedia. Coba kembali beberapa saat lagi.`
- Error non-`ApiError` dipetakan menjadi `ApiError` dengan kind `network` dan
  pesan `Layanan backend tidak tersedia.`
- Detail respons backend tidak disertakan pada error yang dilempar, sehingga
  token atau detail internal tidak bocor.

Berbeda dengan BFF proxy, `serverApiRequest()` tidak memeriksa keberadaan access
token di awal. Jika token kosong, request pertama tetap dikirim tanpa header
`Authorization`; `401` dari upstream kemudian memicu refresh dan retry.

## 14. C5 — Integrasi BFF proxy

Route: `apps/web/src/app/api/proxy/[...path]/route.ts`.

Sebelum request diteruskan, route memeriksa allowlist endpoint/method, menolak
credential pada query string, dan memverifikasi CSRF. BFF proxy tidak melayani
endpoint penerbit token (`auth/login`, `auth/register`, `auth/refresh`,
`auth/logout`); endpoint tersebut ditangani route BFF tersendiri.

Alur request:

1. Session dibaca dari iron-session. Jika pembacaan session gagal, route
   mengembalikan `503` dengan pesan `Layanan autentikasi tidak tersedia.` Jika
   tidak ada `accessToken`, route mengembalikan `401` dengan pesan
   `Autentikasi diperlukan.` dan **tidak** melakukan refresh. Refresh hanya
   dipicu oleh `401` dari upstream.
2. Body request non-GET dibaca satu kali menjadi `ArrayBuffer` sebelum percobaan
   pertama, sehingga dapat dikirim ulang saat retry. Body kosong dikirim sebagai
   tanpa body. Kegagalan membaca body menghasilkan `503`.
3. Target URL mempertahankan path dan query string asli. Method dipertahankan.
4. Header yang diteruskan hanya `Accept` (dari browser atau default
   `application/json`), `Content-Type` (jika ada), dan `Authorization` yang
   berasal dari session. Header `Authorization` dari browser tidak pernah
   diteruskan ke upstream.
5. Request pertama memakai access token session, `cache: "no-store"`,
   `redirect: "error"`, dan timeout 10 detik per percobaan.
6. Hanya respons upstream `401` yang memicu `refreshAuthSession()`. Body respons
   `401` dibatalkan sebelum retry.
7. Jika refresh gagal, route mengembalikan status dan pesan aman dari helper.
   Jika refresh berhasil, request dicoba ulang tepat satu kali dengan access
   token terbaru.
8. Retry yang masih `401` dipetakan sebagai error biasa; tidak ada refresh kedua.
9. Network error atau timeout pada percobaan pertama maupun retry menghasilkan
   `503` dengan pesan `Layanan backend tidak tersedia.`

Pemetaan respons upstream non-ok:

| Status upstream | Status BFF | Pesan |
|---|---|---|
| `400`, `401`, `403`, `404`, `409`, `422`, `429` | sama | pesan aman sesuai status (`safeErrors`) |
| `503` | `503` | `Permintaan ke backend tidak dapat diproses.` |
| `500`, `502`, `504`, dan `5xx` lain | `502` | `Layanan backend sementara tidak tersedia. Coba kembali beberapa saat lagi.` |
| Status non-ok lain | sama | `Permintaan ke backend tidak dapat diproses.` |

Body error upstream tidak pernah diteruskan. Pada respons sukses, body upstream
di-stream ke browser dengan header `Cache-Control: no-store`,
`X-Content-Type-Options: nosniff`, dan `Content-Type` dari upstream.

Route manual `POST /api/auth/refresh` memverifikasi CSRF, membaca session, lalu
memanggil `refreshAuthSession()`. Route ini mengembalikan `{ refreshed: true }`
saat berhasil, atau `{ error: <pesan aman> }` dengan status dari helper saat
gagal. Route ini bukan bagian dari rantai retry otomatis; retry otomatis memanggil
NestJS langsung melalui helper.

## 15. C5 + C6 — Concurrency

Frontend tidak memiliki in-memory lock, mutex, atau deduplikasi refresh. Setiap
request Next.js memiliki instance iron-session sendiri yang dibaca dari cookie
request tersebut, dan setiap request memanggil `refreshAuthSession()` secara
independen ketika menerima `401`.

Konsekuensinya:

- Beberapa request browser dapat mengalami `401` hampir bersamaan.
- Masing-masing dapat mengirim refresh token lama yang sama ke
  `POST /auth/refresh`, karena cookie yang dibacanya belum tentu sudah diperbarui
  oleh request lain.
- Frontend tidak mencoba menyelesaikan balapan ini sendiri.

Koordinasi dilakukan oleh backend C6 menggunakan PostgreSQL (bagian 5):

- Hanya satu rotasi yang benar-benar terjadi untuk token lama yang sama.
- Request paralel yang sah masuk ke jalur recovery dan menerima refresh token
  hasil rotasi yang sama.
- Access token yang ditandatangani pada respons recovery dapat berbeda antar
  request, tetapi tetap valid.
- Session tidak dicabut hanya karena adanya request paralel yang sah.

Setiap request BFF lalu menyimpan hasilnya ke cookie session masing-masing.
Browser menyimpan `Set-Cookie` terakhir yang diterimanya. Karena refresh token
hasil rotasi sama pada semua respons recovery, nilai cookie tetap konsisten untuk
refresh berikutnya; access token yang tersimpan mungkin berasal dari salah satu
respons, dan access token tersebut tetap valid sampai kedaluwarsa.

Pembagian bukti pengujian:

- Test frontend (`refresh-session.spec.mjs`, `server.spec.mjs`, dan
  `route.spec.mjs`) memakai mock helper/backend terkontrol. Test ini membuktikan
  orkestrasi frontend: tidak ada lock, masing-masing request melakukan refresh
  dengan token lama, dan retry memakai access token hasil rotasi. Test ini
  **bukan** bukti koordinasi PostgreSQL.
- Bukti koordinasi PostgreSQL ada pada integration test backend
  `apps/api/src/auth/auth.refresh-concurrency.integration-spec.ts` yang
  membutuhkan database test khusus (bagian 11).

## 16. Perintah test dan verifikasi

Semua perintah dijalankan dari root repository kecuali disebutkan lain. Gunakan
binary lokal yang tersedia; jangan memakai `npx` atau `npx.cmd`.

API unit test:

```bash
npm run test:api
```

API E2E test:

```bash
npm run test:e2e --workspace=api
```

API integration test (membutuhkan database test khusus; lihat bagian 11 untuk
prasyarat, migration, dan pengaman database development):

PowerShell:

```powershell
$env:RUN_DB_INTEGRATION_TESTS = "1"
$env:TEST_DATABASE_URL = "postgresql://<user>:<password>@localhost:5433/fms_test?schema=public"
npm run test:integration --workspace=api
```

POSIX shell:

```bash
RUN_DB_INTEGRATION_TESTS=1 \
TEST_DATABASE_URL="postgresql://<user>:<password>@localhost:5433/fms_test?schema=public" \
npm run test:integration --workspace=api
```

Web Vitest test (dari direktori `apps/web`; `apps/web` belum memiliki dependency
Vitest sendiri, sehingga memakai binary lokal milik `apps/api`):

PowerShell:

```powershell
cd apps/web
..\api\node_modules\.bin\vitest.cmd run
```

POSIX shell:

```bash
cd apps/web
../api/node_modules/.bin/vitest run
```

Konfigurasi Vitest web mengecualikan `session-cookie.spec.mjs` karena file itu
berbasis `node:test`. Jalankan file tersebut secara terpisah dari `apps/web`:

```bash
node --test src/lib/auth/session-cookie.spec.mjs
```

Web lint dan production build (dari root repository):

```bash
npm run lint:web
npm run build:web
```

Pemeriksaan API yang juga tersedia:

```bash
npm run lint:api
npm run build:api
```

`next build` menjalankan pemeriksaan TypeScript untuk aplikasi web.

## 17. Batasan dan catatan operasional C5

- Retry hanya dilakukan satu kali per request, baik pada `serverApiRequest()`
  maupun BFF proxy. Tidak ada loop retry.
- Refresh otomatis hanya dipicu oleh HTTP `401`. `403` dan status lain tidak
  memicu refresh, sehingga masalah izin atau gangguan backend tidak diperbaiki
  dengan refresh token.
- Tidak ada frontend in-memory lock. N request paralel yang menerima `401` dapat
  menghasilkan N panggilan refresh ke NestJS; penyelesaiannya bergantung pada
  recovery C6 di backend.
- Refresh memiliki timeout 10 detik. Pada BFF proxy, setiap percobaan request
  juga memiliki timeout 10 detik, sehingga latensi total dapat melebihi satu
  timeout ketika terjadi refresh dan retry.
- Jika `session.save()` gagal setelah backend berhasil merotasi token, helper
  menghancurkan session. Pengguna harus login ulang walaupun rotasi backend sudah
  terjadi, karena token hasil rotasi tidak berhasil disimpan pada cookie.
- Jika backend sudah merotasi token tetapi respons refresh gagal diterima
  (misalnya network error), helper mempertahankan session dengan token lama dan
  mengembalikan `503`. Request berikutnya masih dapat memakai token lama selama
  recovery window C6 belum habis. Setelah recovery window habis, backend
  menganggapnya reuse, mencabut session, dan mengembalikan `401`; pengguna harus
  login ulang.
- BFF proxy memerlukan `accessToken` yang sudah ada di session. Jika session
  hanya memiliki refresh token tanpa access token, proxy mengembalikan `401`
  tanpa mencoba refresh.
- Route `POST /api/auth/refresh` adalah refresh manual dan tetap memerlukan CSRF.
  Route ini terpisah dari rantai retry otomatis.
- Token tidak pernah dikembalikan ke JavaScript browser, tidak dicatat, dan tidak
  disertakan pada pesan error yang dikembalikan BFF maupun `serverApiRequest()`.
