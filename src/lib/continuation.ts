/**
 * Helpers for resuming a reply that stopped at the output-token limit.
 */

const FENCE = /^[ \t]*```/gm;

/** True when the text ends inside a fenced code block that was never closed. */
export function hasOpenFence(text: string): boolean {
  return (text.match(FENCE)?.length ?? 0) % 2 === 1;
}

export function isLengthStop(reason: string | undefined): boolean {
  return reason === "length" || reason === "max_tokens";
}

/**
 * Join a continuation onto the truncated text.
 *
 * Models asked to resume often repeat the last few words, or reopen the code
 * block they were in with a fresh "```lang" line. Both would corrupt the
 * answer — a reopened fence actually closes the open one — so they are
 * trimmed before appending.
 */
export function mergeContinuation(base: string, extra: string): string {
  let add = extra;
  if (hasOpenFence(base)) {
    add = add.replace(/^\s*```[\w+#.-]*[ \t]*\r?\n/, "");
  }
  const max = Math.min(base.length, add.length, 400);
  for (let k = max; k >= 12; k--) {
    if (base.endsWith(add.slice(0, k))) {
      add = add.slice(k);
      break;
    }
  }
  return base + add;
}

/** The hidden user turn that asks for the rest of the reply. */
export function continuationPrompt(base: string, lang: "id" | "en"): string {
  const tail = base.slice(-300);
  const inCode = hasOpenFence(base);
  if (lang === "id") {
    return [
      "Balasanmu sebelumnya terpotong karena batas token keluaran.",
      "Lanjutkan PERSIS dari karakter terakhir di bawah ini. Jangan mengulang teks yang sudah ada, jangan menulis kalimat pengantar.",
      inCode
        ? "Kamu sedang berada di dalam blok kode: jangan membuka blok kode baru, teruskan kodenya lalu tutup blok dengan ``` setelah selesai."
        : "",
      `Akhir teks yang sudah tertulis:\n«${tail}»`,
    ]
      .filter(Boolean)
      .join("\n");
  }
  return [
    "Your previous reply was cut off by the output-token limit.",
    "Continue EXACTLY from the last character below. Do not repeat text that is already there and do not add an introduction.",
    inCode
      ? "You are inside a code block: do not open a new one, continue the code and close the block with ``` when it is finished."
      : "",
    `End of what was already written:\n«${tail}»`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** How many automatic continuations a single reply may trigger. */
export const AUTO_CONTINUE_MAX = 3;
