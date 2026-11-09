/**
 * Interface language.
 *
 * A translation module, not a dependency. The app has a few hundred strings;
 * i18next and its React bindings would add more weight than the strings
 * themselves, and this stays honest about what it does: look a key up, fall back
 * to English, and interpolate.
 *
 * Rules that keep it usable:
 *
 * - English is the source of truth. A missing Indonesian key shows the English
 *   text rather than an empty space or the raw key, so a half-translated
 *   language degrades instead of breaking.
 * - The language is a preference, not a locale guess: someone whose phone is in
 *   English may still want an Indonesian interface.
 * - It is applied before first paint by the same early-init path as the theme,
 *   so `document.documentElement.lang` is right for screen readers and spell
 *   check from the start.
 */

export type Lang = "en" | "id";

const KEY = "nocturne.lang.v1";

type Dict = Record<string, string>;

const en: Dict = {
  "app.newChat": "New chat",
  "app.newChatTitle": "New chat (Ctrl+Shift+O)",
  "app.toggleSidebar": "Toggle sidebar",
  "app.search": "Search chats",
  "app.searchEmpty": "No chats match that.",
  "app.noChats": "No chats yet.",
  "app.rename": "Rename",
  "app.delete": "Delete",
  "app.pin": "Pin",
  "app.unpin": "Unpin",
  "app.export": "Export",
  "app.signedInAs": "Signed in as {email}",
  "app.syncOff": "Sync is off — chats stay on this device",
  "app.signIn": "Sign in",
  "app.account": "Account",
  "app.settings": "Settings",
  "app.usage": "Usage",
  "app.about": "About",
  "app.signOut": "Sign out",
  "app.promptLibrary": "Prompt library",
  "app.sessionTokens": "Session tokens",
  "app.estCost": "Est. cost",
  "app.you": "You",
  "app.copy": "Copy",
  "app.edit": "Edit",
  "app.regenerate": "Regenerate",
  "app.exportChat": "Export chat as Markdown",
  "app.emptyWhere": "Where do we begin?",
  "app.emptySub":
    "Ask anything. Everything stays on this device — only the request itself goes to your provider.",
  "app.emptyNoKey": "Add your {provider} API key in Settings, or point Nocturne at a local model.",
  "app.starter1": "Debug a tricky bug",
  "app.starter1Body":
    "Here's a stack trace and what I've tried so far. Walk me through finding the root cause.",
  "app.starter2": "Explain a codebase",
  "app.starter2Body":
    "Explain the architecture of this project, file by file, starting with the entry point.",
  "app.starter3": "Draft something",
  "app.starter3Body": "Write a tight, clear README for the project I'm about to describe.",
  "app.starter4": "Think out loud",
  "app.starter4Body":
    "Argue both sides of a decision I'm stuck on, then give me your call and why.",
  "app.savedToLibrary": "Saved to prompt library",
  "app.savedPreset": "Preset",
  "group.today": "Today",
  "group.yesterday": "Yesterday",
  "group.week": "Previous 7 days",
  "group.month": "Previous 30 days",

  "composer.placeholder": "Message Nocturne…",
  "composer.send": "Send",
  "composer.stop": "Stop generating",
  "composer.attach": "Attach images or text files",
  "composer.library": "Prompt library",
  "composer.dictate": "Dictate",
  "composer.stopDictate": "Stop dictation",
  "composer.tokens": "~{n} tok",
  "composer.enterToSend": "Enter to send",
  "composer.longInput": "long input",
  "composer.visionWarn": "{model} reads text only — the image will not be seen.",

  "reply.thinking": "Thinking",
  "reply.answering": "Answering",
  "reply.words": "{n} words",
  "reply.word": "{n} word",
  "reply.copy": "Copy",
  "reply.copied": "Copied",

  "error.garbled":
    "That reply came back as mixed-language noise and was discarded. Lower the temperature, or try another model.",
  "error.budget":
    "That model used up its whole reply budget on hidden reasoning before writing an answer. Ask something narrower, or switch to a model that answers directly.",
  "error.generic": "Something went wrong.",
  "error.noKey": "Add an API key in Settings first.",
  "error.offline": "You appear to be offline.",

  "settings.title": "Settings",
  "settings.provider": "Provider",
  "settings.generation": "Generation",
  "settings.appearance": "Appearance",
  "settings.data": "Data",
  "settings.apiKey": "API key",
  "settings.model": "Model",
  "settings.systemPrompt": "System prompt",
  "settings.temperature": "Temperature",
  "settings.maxTokens": "Max output tokens",
  "settings.streaming": "Stream replies as they arrive",
  "settings.history": "History to send",
  "settings.theme": "Theme",
  "settings.themeDark": "Dark",
  "settings.themeLight": "Light",
  "settings.themeAuto": "Auto",
  "settings.language": "Language",
  "settings.install": "Install",
  "settings.installBtn": "Add to home screen",
  "settings.export": "Export chats",
  "settings.import": "Import chats",
  "settings.wipe": "Delete everything",

  "usage.title": "Usage",
  "usage.spent": "Spent",
  "usage.tokens": "Tokens",
  "usage.refused": "Refused",
  "usage.wasted": "Wasted",
  "usage.nothingWasted": "nothing discarded",

  "theme.dark": "Dark",
  "theme.light": "Light",
  "theme.auto": "Auto",
  "acct.signedInAs": "Signed in as",
  "acct.plan": "Plan",
  "acct.free": "Free",
  "acct.pro": "Pro",
  "acct.syncedChats": "Up to 100 synced chats",
  "acct.syncNow": "Sync now",
  "acct.signOut": "Sign out",
  "acct.syncOff": "Sync is off — chats stay on this device",
  "acct.email": "Email",
  "acct.password": "Password",
  "acct.name": "Name",
  "acct.deviceOnly": "This build keeps everything on your device.",
  "lib.promptName": "Name",
  "lib.promptBody": "Prompt body",
  "lib.useDefault": "Use default",
  "lib.savePreset": "Save as preset",
  "lib.done": "Done",
  "lib.add": "Add",
  "sys.title": "System prompt",
  "sys.hint": "Sent first on every message. Applies to this chat only.",
  "share.title": "Share this chat",
  "share.create": "Create read-only link",
  "share.links": "Links",
  "share.empty": "Nothing to share in an empty chat.",
  "share.notFound": "Link not found",
  "share.revoked": "It may have been revoked, or mistyped.",
  "share.open": "Open Nocturne",
  "share.sharedFrom": "Shared from Nocturne · read-only",
  "tab.provider": "Provider",
  "tab.generation": "Generation",
  "tab.appearance": "Appearance",
  "tab.memory": "Memory",
  "tab.data": "Data",
  "set.memoryEmpty": "Nothing remembered yet.",
  "set.memorySignIn": "Sign in to keep memories across devices.",
  "set.systemPrompt": "System prompt",
  "set.streaming": "Streaming",
  "set.temperature": "Temperature",
  "set.maxTokens": "Max output tokens",
  "set.historyWindow": "History window",
  "set.entireConversation": "Entire conversation",
  "set.exportAll": "Export everything",
  "set.import": "Import",
  "set.erase": "Erase local data",
  "set.install": "Install",
  "set.installed": "Running as an installed app.",
  "set.testConnection": "Test connection",
  "set.modelId": "Model ID",
  "set.baseUrl": "Base URL",
  "set.fontSize": "Text size",
  "font.small": "Small",
  "font.medium": "Medium",
  "font.large": "Large",
  "reply.speak": "Read aloud",
  "reply.stopSpeak": "Stop reading",
  "reply.copyAll": "Copy whole chat",
  "reply.copiedAll": "Whole chat copied",
  "follow.title": "Ask next",
  "model.sheetTitle": "Model and effort",
  "model.fast": "Fast, for everyday chat",
  "model.vision": "Can read images",
  "model.deep": "Slower, thinks harder",
  "mode.quick": "Quick",
  "mode.balanced": "Balanced",
  "mode.thorough": "Thorough",
  "app.sync": "Sync",
  "tab.projects": "Projects",
  "proj.pick": "Pick or create a project.",
  "proj.instructions": "Instructions",
  "proj.files": "Reference files",
  "proj.noFiles": "No files yet.",
};

const id: Dict = {
  "app.newChat": "Chat baru",
  "app.newChatTitle": "Chat baru (Ctrl+Shift+O)",
  "app.toggleSidebar": "Buka/tutup sidebar",
  "app.search": "Cari chat",
  "app.searchEmpty": "Tidak ada chat yang cocok.",
  "app.noChats": "Belum ada chat.",
  "app.rename": "Ganti nama",
  "app.delete": "Hapus",
  "app.pin": "Sematkan",
  "app.unpin": "Lepas sematan",
  "app.export": "Ekspor",
  "app.signedInAs": "Masuk sebagai {email}",
  "app.syncOff": "Sinkronisasi mati — chat hanya di perangkat ini",
  "app.signIn": "Masuk",
  "app.account": "Akun",
  "app.settings": "Pengaturan",
  "app.usage": "Pemakaian",
  "app.about": "Tentang",
  "app.signOut": "Keluar",
  "app.promptLibrary": "Pustaka prompt",
  "app.sessionTokens": "Token sesi",
  "app.estCost": "Perkiraan biaya",
  "app.you": "Kamu",
  "app.copy": "Salin",
  "app.edit": "Ubah",
  "app.regenerate": "Ulangi",
  "app.exportChat": "Ekspor chat sebagai Markdown",
  "app.emptyWhere": "Mulai dari mana?",
  "app.emptySub":
    "Tanya apa saja. Semuanya tetap di perangkat ini — hanya permintaannya yang dikirim ke penyedia.",
  "app.emptyNoKey": "Tambahkan API key {provider} di Pengaturan, atau arahkan Nocturne ke model lokal.",
  "app.starter1": "Benahi bug yang rumit",
  "app.starter1Body":
    "Ini stack trace dan yang sudah saya coba. Tuntun saya menemukan akar masalahnya.",
  "app.starter2": "Jelaskan sebuah codebase",
  "app.starter2Body":
    "Jelaskan arsitektur proyek ini, file per file, mulai dari entry point.",
  "app.starter3": "Tulis sesuatu",
  "app.starter3Body": "Buatkan README yang rapi dan jelas untuk proyek yang akan saya jelaskan.",
  "app.starter4": "Berpikir bersama",
  "app.starter4Body":
    "Adu dua sisi dari keputusan yang saya bingungkan, lalu beri rekomendasimu dan alasannya.",
  "app.savedToLibrary": "Tersimpan di pustaka prompt",
  "app.savedPreset": "Preset",
  "group.today": "Hari ini",
  "group.yesterday": "Kemarin",
  "group.week": "7 hari terakhir",
  "group.month": "30 hari terakhir",

  "composer.placeholder": "Tulis pesan…",
  "composer.send": "Kirim",
  "composer.stop": "Hentikan",
  "composer.attach": "Lampirkan gambar atau file teks",
  "composer.library": "Pustaka prompt",
  "composer.dictate": "Dikte",
  "composer.stopDictate": "Hentikan dikte",
  "composer.tokens": "~{n} tok",
  "composer.enterToSend": "Enter untuk kirim",
  "composer.longInput": "input panjang",
  "composer.visionWarn": "{model} hanya membaca teks — gambar tidak akan terbaca.",

  "reply.thinking": "Berpikir",
  "reply.answering": "Menjawab",
  "reply.words": "{n} kata",
  "reply.word": "{n} kata",
  "reply.copy": "Salin",
  "reply.copied": "Tersalin",

  "error.garbled":
    "Balasan itu keluar sebagai campuran bahasa dan sudah dibuang. Turunkan temperature, atau ganti model.",
  "error.budget":
    "Model itu menghabiskan seluruh jatah balasan untuk penalaran tersembunyi sebelum menulis jawaban. Tanyakan hal yang lebih sempit, atau ganti ke model yang langsung menjawab.",
  "error.generic": "Ada yang salah.",
  "error.noKey": "Tambahkan API key di Pengaturan dulu.",
  "error.offline": "Sepertinya kamu sedang offline.",

  "settings.title": "Pengaturan",
  "settings.provider": "Penyedia",
  "settings.generation": "Generasi",
  "settings.appearance": "Tampilan",
  "settings.data": "Data",
  "settings.apiKey": "API key",
  "settings.model": "Model",
  "settings.systemPrompt": "System prompt",
  "settings.temperature": "Temperature",
  "settings.maxTokens": "Maks token keluaran",
  "settings.streaming": "Alirkan balasan saat tiba",
  "settings.history": "Riwayat yang dikirim",
  "settings.theme": "Tema",
  "settings.themeDark": "Gelap",
  "settings.themeLight": "Terang",
  "settings.themeAuto": "Otomatis",
  "settings.language": "Bahasa",
  "settings.install": "Pasang",
  "settings.installBtn": "Tambah ke layar utama",
  "settings.export": "Ekspor chat",
  "settings.import": "Impor chat",
  "settings.wipe": "Hapus semuanya",

  "usage.title": "Pemakaian",
  "usage.spent": "Terpakai",
  "usage.tokens": "Token",
  "usage.refused": "Ditolak",
  "usage.wasted": "Terbuang",
  "usage.nothingWasted": "tidak ada yang dibuang",

  "theme.dark": "Gelap",
  "theme.light": "Terang",
  "theme.auto": "Otomatis",
  "acct.signedInAs": "Masuk sebagai",
  "acct.plan": "Paket",
  "acct.free": "Gratis",
  "acct.pro": "Pro",
  "acct.syncedChats": "Sampai 100 chat tersinkron",
  "acct.syncNow": "Sinkron sekarang",
  "acct.signOut": "Keluar",
  "acct.syncOff": "Sinkronisasi mati — chat tetap di perangkat ini",
  "acct.email": "Email",
  "acct.password": "Kata sandi",
  "acct.name": "Nama",
  "acct.deviceOnly": "Build ini menyimpan semuanya di perangkatmu.",
  "lib.promptName": "Nama",
  "lib.promptBody": "Isi prompt",
  "lib.useDefault": "Pakai bawaan",
  "lib.savePreset": "Simpan sebagai preset",
  "lib.done": "Selesai",
  "lib.add": "Tambah",
  "sys.title": "System prompt",
  "sys.hint": "Dikirim paling awal di setiap pesan. Hanya berlaku untuk chat ini.",
  "share.title": "Bagikan chat ini",
  "share.create": "Buat link baca-saja",
  "share.links": "Link",
  "share.empty": "Tidak ada yang bisa dibagikan di chat kosong.",
  "share.notFound": "Link tidak ditemukan",
  "share.revoked": "Mungkin sudah dicabut, atau salah ketik.",
  "share.open": "Buka Nocturne",
  "share.sharedFrom": "Dibagikan dari Nocturne · hanya baca",
  "tab.provider": "Penyedia",
  "tab.generation": "Generasi",
  "tab.appearance": "Tampilan",
  "tab.memory": "Memori",
  "tab.data": "Data",
  "set.memoryEmpty": "Belum ada yang diingat.",
  "set.memorySignIn": "Masuk supaya memori ikut di semua perangkat.",
  "set.systemPrompt": "System prompt",
  "set.streaming": "Streaming",
  "set.temperature": "Temperature",
  "set.maxTokens": "Batas token keluaran",
  "set.historyWindow": "Jendela riwayat",
  "set.entireConversation": "Seluruh percakapan",
  "set.exportAll": "Ekspor semua",
  "set.import": "Impor",
  "set.erase": "Hapus data lokal",
  "set.install": "Pasang",
  "set.installed": "Berjalan sebagai aplikasi terpasang.",
  "set.testConnection": "Tes koneksi",
  "set.modelId": "ID model",
  "set.baseUrl": "Base URL",
  "set.fontSize": "Ukuran teks",
  "font.small": "Kecil",
  "font.medium": "Sedang",
  "font.large": "Besar",
  "reply.speak": "Bacakan",
  "reply.stopSpeak": "Hentikan bacaan",
  "reply.copyAll": "Salin seluruh chat",
  "reply.copiedAll": "Seluruh chat tersalin",
  "follow.title": "Tanya lanjut",
  "model.sheetTitle": "Model dan usaha",
  "model.fast": "Cepat, buat chat harian",
  "model.vision": "Bisa baca gambar",
  "model.deep": "Lebih lambat, lebih teliti",
  "mode.quick": "Cepat",
  "mode.balanced": "Seimbang",
  "mode.thorough": "Menyeluruh",
  "app.sync": "Sinkron",
  "tab.projects": "Proyek",
  "proj.pick": "Pilih atau buat proyek.",
  "proj.instructions": "Instruksi",
  "proj.files": "File referensi",
  "proj.noFiles": "Belum ada file.",
};

const DICTS: Record<Lang, Dict> = { en, id };

/** Language for a model to speak, and the BCP-47 tag dictation expects. */
export const LANG_LABEL: Record<Lang, string> = { en: "English", id: "Indonesia" };
export const SPEECH_TAG: Record<Lang, string> = { en: "en-US", id: "id-ID" };

let current: Lang = "en";

export function storedLang(): Lang {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw === "id" || raw === "en") return raw;
  } catch {
    /* private mode */
  }
  // No guess from navigator.language: an English phone does not mean an English
  // speaker, and the switch is one tap away.
  return "en";
}

export function setLang(lang: Lang): void {
  current = lang;
  try {
    window.localStorage.setItem(KEY, lang);
  } catch {
    /* the choice just will not persist */
  }
  if (typeof document !== "undefined") document.documentElement.lang = lang;
}

export function getLang(): Lang {
  return current;
}

/**
 * Translate a key, filling {placeholders}.
 *
 * A missing key returns the English text, and a key missing from both returns
 * the key itself — visible enough to be fixed, rather than silently blank.
 */
export function t(key: string, vars?: Record<string, string | number>): string {
  const text = DICTS[current][key] ?? DICTS.en[key] ?? key;
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in vars ? String(vars[name]) : whole,
  );
}

/** Called before first paint so the document language and stored choice agree. */
export function initLang(): void {
  current = storedLang();
  if (typeof document !== "undefined") document.documentElement.lang = current;
}
