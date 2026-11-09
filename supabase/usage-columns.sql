-- Jalankan ini sekali di Supabase SQL Editor.
-- Project: jtbkxyhxegkxsocarrke → SQL Editor → New query → tempel → Run.
--
-- Kenapa perlu:
--   Proxy River menulis satu baris per panggilan ke river_usage. Sejak kolom
--   diagnostik ditambahkan, INSERT-nya ditolak PostgREST karena kolomnya belum
--   ada — dan karena kegagalan log tidak boleh mengganggu chat, error-nya
--   ditelan. Akibatnya SEMUA panggilan berhenti tercatat diam-diam: log
--   berhenti di 20:22 UTC, dan panggilan sampah tidak pernah terekam.
--
--   Kode sudah diperbaiki agar tetap menulis tanpa kolom ini dan berteriak di
--   log Vercel, tapi kolomnya tetap dibutuhkan untuk mendiagnosis jawaban
--   rusak. Aman dijalankan berulang.

alter table public.river_usage add column if not exists content_chars   integer not null default 0;
alter table public.river_usage add column if not exists reasoning_chars integer not null default 0;
alter table public.river_usage add column if not exists foreign_chars   integer not null default 0;

-- Ukuran yang diminta klien. Kalau request_chars besar tapi input_tokens
-- kecil, berarti lampiran tidak sampai ke model.
alter table public.river_usage add column if not exists request_chars  integer not null default 0;
alter table public.river_usage add column if not exists wire_chars     integer not null default 0;

-- 1 kalau jawaban terpotong karena kehabisan max_tokens, bukan selesai wajar.
alter table public.river_usage add column if not exists reasoning_tokens integer not null default 0;

-- PostgREST menyimpan cache skema; tanpa ini kolom baru belum terlihat API.
notify pgrst, 'reload schema';
