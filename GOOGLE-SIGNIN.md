# Mengaktifkan "Continue with Google" di Nocturne

Waktu: sekitar 15 menit. Tidak perlu kartu kredit. Gratis.

Hasil akhirnya: tombol **Continue with Google** muncul di layar login, dan
siapa pun bisa masuk dengan akun Google tanpa membuat password.

---

## Sebelum mulai

Kamu perlu:
- Akun Google yang punya akses ke Google Cloud Console
- Akses ke dashboard Supabase project `jtbkxyhxegkxsocarrke`

Dua nilai ini akan kamu pakai bolak-balik. Salin dulu ke catatan:

```
Redirect URI:
https://jtbkxyhxegkxsocarrke.supabase.co/auth/v1/callback

Alamat aplikasi:
https://nocturne-liard.vercel.app
```

**Penting:** redirect URI di atas menunjuk ke **Supabase**, bukan ke Vercel.
Google mengirim orang kembali ke Supabase, lalu Supabase meneruskan ke Nocturne.
Ini yang paling sering salah.

---

## Langkah 1 — Buat project di Google Cloud Console

1. Buka https://console.cloud.google.com
2. Di bar atas, klik pemilih project → **New Project**
3. Nama: `Nocturne` (bebas)
4. Klik **Create**, tunggu beberapa detik, lalu **pastikan project Nocturne
   yang terpilih** di bar atas. Salah project = salah semua.

---

## Langkah 2 — Isi layar izin (OAuth consent screen)

Google mewajibkan ini sebelum boleh membuat kredensial.

1. Menu kiri → **APIs & Services** → **OAuth consent screen**
2. Pilih **External** → **Create**
3. Isi:
   - **App name:** `Nocturne`
   - **User support email:** email kamu
   - **Developer contact email:** email kamu (di bagian bawah)
4. **Save and Continue**
5. Halaman **Scopes** → langsung **Save and Continue** (tidak perlu menambah apa pun)
6. Halaman **Test users** → **Save and Continue**
7. Kembali ke ringkasan → **Back to Dashboard**

Catatan: selama statusnya masih **Testing**, hanya akun yang kamu daftarkan di
langkah 6 yang bisa masuk. Untuk mencoba sendiri itu cukup. Kalau nanti mau
dibuka untuk umum, klik **Publish app** (Google mungkin minta verifikasi kalau
memakai scope sensitif — untuk email + profil biasanya tidak perlu).

---

## Langkah 3 — Buat kredensial OAuth

1. Menu kiri → **APIs & Services** → **Credentials**
2. Klik **+ Create Credentials** → **OAuth client ID**
3. **Application type:** `Web application`
4. **Name:** `Nocturne Web`
5. Bagian **Authorized JavaScript origins** → **Add URI**:
   ```
   https://nocturne-liard.vercel.app
   ```
6. Bagian **Authorized redirect URIs** → **Add URI**:
   ```
   https://jtbkxyhxegkxsocarrke.supabase.co/auth/v1/callback
   ```
7. Klik **Create**
8. Muncul kotak berisi **Client ID** dan **Client secret**.

**Salin keduanya sekarang.** Secret hanya ditampilkan sekali. Kalau hilang,
kamu harus membuat client baru.

```
Client ID:     ______________________________.apps.googleusercontent.com
Client Secret: ______________________________
```

---

## Langkah 4 — Tempel ke Supabase

1. Buka https://supabase.com/dashboard → pilih project `jtbkxyhxegkxsocarrke`
2. Menu kiri → **Authentication** → **Providers**
3. Cari **Google** → klik untuk membuka
4. Nyalakan **Enable Sign In with Google**
5. Tempel **Client ID** dan **Client Secret** dari langkah 3
6. Klik **Save**

Di halaman yang sama, pastikan **Callback URL** yang ditampilkan Supabase
sama persis dengan yang kamu isi di Google:

```
https://jtbkxyhxegkxsocarrke.supabase.co/auth/v1/callback
```

---

## Langkah 5 — Pastikan alamat balik diizinkan

Supabase hanya mau mengembalikan orang ke alamat yang dikenal.

1. Masih di **Authentication** → **URL Configuration**
2. **Site URL** → `https://nocturne-liard.vercel.app`
3. **Redirect URLs** → tambahkan:
   ```
   https://nocturne-liard.vercel.app
   https://nocturne-liard.vercel.app/**
   ```
4. **Save**

Kalau kamu juga mencoba di lokal, tambahkan `http://localhost:5173`.

---

## Langkah 6 — Uji

1. Buka https://nocturne-liard.vercel.app **di jendela incognito**
   (agar tidak memakai sesi lama)
2. **Hard refresh** (tarik ke bawah di HP, atau Ctrl+Shift+R di desktop)
3. Layar login seharusnya sekarang punya tombol **Continue with Google**
   dengan garis "or" di atasnya
4. Klik tombol itu → pilih akun Google → kembali ke Nocturne dalam keadaan
   sudah masuk

Tombolnya muncul sendiri. Aplikasi menanyakan ke Supabase apakah Google aktif
(`/auth/v1/settings`), dan hanya menampilkan tombol kalau jawabannya ya. Tidak
ada yang perlu diubah di kode.

---

## Kalau gagal

**Tombol Google tidak muncul sama sekali**
Berarti aplikasi masih menganggap Google belum aktif. Cek:
- Langkah 4 sudah **Save**? Coba muat ulang dashboard Supabase.
- Buka `https://jtbkxyhxegkxsocarrke.supabase.co/auth/v1/settings` dengan header
  `apikey: <anon key>` — cari `"google":true`.

**Muncul layar "Unsupported provider"**
Langkah 4 belum tersimpan, atau kredensialnya ditolak Google. Ulangi langkah 3-4.

**Muncul `redirect_uri_mismatch`**
Redirect URI di Google (langkah 3 nomor 6) tidak sama persis dengan yang
dipakai Supabase. Harus **persis**, termasuk `https://` dan tanpa garis miring
di akhir.

**Sudah login Google tapi kembali ke layar login**
Biasanya **Site URL** salah (langkah 5). Supabase menolak mengembalikan ke
alamat yang tidak terdaftar.

**`Access blocked: Nocturne has not completed the Google verification process`**
App masih **Testing** dan akunmu belum masuk daftar test user. Tambahkan di
OAuth consent screen → Test users.

---

## Yang aman dan yang tidak

Yang disimpan Google hanya **email dan nama** — Nocturne tidak meminta akses ke
Drive, Gmail, atau apa pun. Itu sebabnya hanya ada dua scope (`email profile`).

Client Secret disimpan di Supabase, bukan di kode aplikasi. Jangan pernah
menempelkannya ke repo GitHub atau mengirimnya lewat chat.

Kalau nanti ingin mencabut akses: hapus client di Google Cloud Console, lalu
matikan Google di Supabase. Pengguna yang sudah masuk lewat email tetap bisa
masuk seperti biasa.
