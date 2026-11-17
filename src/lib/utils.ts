/** Tiny token estimator: ~4 chars per token for latin, ~1.5 for CJK. */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (
      (cp >= 0x3040 && cp <= 0x30ff) ||
      (cp >= 0x4e00 && cp <= 0x9fff) ||
      (cp >= 0xac00 && cp <= 0xd7af) ||
      (cp >= 0xf900 && cp <= 0xfaff)
    ) {
      cjk++;
    }
  }
  const latin = text.length - cjk;
  return Math.ceil(latin / 4 + cjk / 1.5);
}

export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}

export function formatCost(usd: number): string {
  if (usd === 0) return "$0.00";
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(2)}`;
}

export function relativeTime(ts: number): string {
  const diff = Date.now() - ts;
  const min = Math.floor(diff / 60_000);
  if (min < 1) return "now";
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  const d = Math.floor(hr / 24);
  if (d < 7) return `${d}d`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  }
}

export function downloadFile(name: string, content: string, mime = "text/markdown") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const TEXT_FILE_RE =
  /\.(md|txt|json|js|jsx|ts|tsx|py|c|cpp|h|hpp|cs|go|rs|java|kt|rb|php|sh|sql|yml|yaml|toml|html|css|xml|csv|log)$/i;

/** How much of a file's text is attached. The text rides along in every
 * later request of the conversation and in the on-device store, so a file
 * can be accepted at 40 MB while the model still reads a bounded part. */
const ATTACH_TEXT_CAP = 200_000;

interface ZipEntryInfo {
  name: string;
  method: number;
  compSize: number;
  size: number;
  localOffset: number;
}

/** The central directory of a zip, without touching the file data. */
function zipEntries(buf: ArrayBuffer): ZipEntryInfo[] {
  const dv = new DataView(buf);
  const u8 = new Uint8Array(buf);
  let eocd = -1;
  const scan = Math.max(0, buf.byteLength - 65_558);
  for (let i = buf.byteLength - 22; i >= scan; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("Could not read that zip file");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const out: ZipEntryInfo[] = [];
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    out.push({
      name: dec.decode(u8.subarray(p + 46, p + 46 + nameLen)),
      method: dv.getUint16(p + 10, true),
      compSize: dv.getUint32(p + 20, true),
      size: dv.getUint32(p + 24, true),
      localOffset: dv.getUint32(p + 42, true),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function zipEntryBytes(buf: ArrayBuffer, e: ZipEntryInfo): Promise<Uint8Array> {
  const dv = new DataView(buf);
  const nameLen = dv.getUint16(e.localOffset + 26, true);
  const extraLen = dv.getUint16(e.localOffset + 28, true);
  const start = e.localOffset + 30 + nameLen + extraLen;
  const raw = new Uint8Array(buf, start, e.compSize);
  if (e.method === 0) return raw;
  if (e.method === 8) {
    const stream = new Blob([raw as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  throw new Error("Unsupported zip compression");
}

/**
 * A zip becomes text the model can read: the archive listing, then the
 * contents of its text files until the attach budget runs out. Binary
 * files are named in the listing but not inlined — no chat model can read
 * them anyway, and pretending otherwise would just burn the budget.
 */
async function zipToText(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const entries = zipEntries(buf).filter((e) => !e.name.endsWith("/"));
  const dec = new TextDecoder();
  let out = `Archive: ${file.name} — ${entries.length} file${entries.length === 1 ? "" : "s"}\n`;
  for (const e of entries) out += `- ${e.name} (${e.size} bytes)\n`;
  let budget = ATTACH_TEXT_CAP;
  for (const e of entries) {
    if (budget <= 0) break;
    if (!TEXT_FILE_RE.test(e.name) || e.size > 5 * 1024 * 1024) continue;
    try {
      const bytes = await zipEntryBytes(buf, e);
      if (bytes.subarray(0, 512).includes(0)) continue;
      const text = dec.decode(bytes);
      const clipped = text.length > budget ? text.slice(0, budget) : text;
      out += `\n<file path="${e.name}">\n${clipped}\n</file>`;
      if (clipped.length < text.length) out += `\n[truncated — ${e.name} is longer than the remaining attach budget]`;
      budget -= clipped.length;
    } catch {
      /* one unreadable entry must not sink the whole archive */
    }
  }
  return out;
}

export function readFileAsAttachment(file: File): Promise<{
  id: string;
  name: string;
  mime: string;
  size: number;
  data?: string;
  text?: string;
}> {
  return new Promise((resolve, reject) => {
    const id = Math.random().toString(36).slice(2, 10);
    const isText = file.type.startsWith("text/") || TEXT_FILE_RE.test(file.name);
    const isZip =
      /\.zip$/i.test(file.name) ||
      file.type === "application/zip" ||
      file.type === "application/x-zip-compressed";

    if (isZip) {
      zipToText(file)
        .then((text) => resolve({ id, name: file.name, mime: "application/zip", size: file.size, text }))
        .catch(reject);
      return;
    }

    if (file.type.startsWith("image/")) {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result);
        resolve({
          id,
          name: file.name,
          mime: file.type,
          size: file.size,
          data: result.slice(result.indexOf(",") + 1),
        });
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
      return;
    }

    if (isText) {
      const reader = new FileReader();
      reader.onload = () => {
        const text = String(reader.result);
        resolve({
          id,
          name: file.name,
          mime: file.type || "text/plain",
          size: file.size,
          text:
            text.length > ATTACH_TEXT_CAP
              ? text.slice(0, ATTACH_TEXT_CAP) +
                `\n[truncated — the file has ${text.length} characters; the first ${ATTACH_TEXT_CAP} are attached]`
              : text,
        });
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsText(file);
      return;
    }

    reject(new Error("Unsupported file type"));
  });
}

/**
 * Elapsed seconds, formatted for the reply footer.
 *
 * Under a minute reads as a bare count ("12"), because the label next to it
 * already says what is being counted. Past that a unit is needed or the number
 * stops meaning anything ("1m 04s").
 */
export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return String(s);
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return rest === 0 ? `${m}m` : `${m}m ${String(rest).padStart(2, "0")}s`;
}

/** Absolute clock time, shown on hover so a relative stamp stays checkable. */
export function clockTime(ts: number): string {
  return new Date(ts).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * The answer part of a reply, with any <think>…</think> reasoning removed.
 *
 * Mirrors splitThinking in markdown.tsx (which also collects the blocks for
 * display); this copy lives here, dependency-free, because the send path
 * needs it too: the garble check below must judge the answer, not the
 * reasoning. Reasoning models think in whatever language they like —
 * DeepSeek's often mixes in Chinese — and counting that against the answer
 * throws away perfectly good replies.
 */
export function stripThinking(text: string): string {
  // Closed blocks first.
  let answer = text.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, "");
  // An opening tag with no closing tag yet (streaming, or a reply that ran
  // out of room mid-thought): everything from the tag on is reasoning.
  const open = answer.match(/<think(?:ing)?>([\s\S]*)$/i);
  if (open) answer = answer.slice(0, open.index);
  // A closing tag with no opener: everything before it was reasoning.
  answer = answer.replace(/[\s\S]*?<\/think(?:ing)?>/gi, "");
  return answer;
}

/**
 * Whether a reply has fallen apart.
 *
 * A model can start coherent and then derail into mixed-script word salad —
 * Chinese and Cyrillic in the middle of an English answer. When that happens
 * the reply is not a bad answer, it is not an answer at all, and the honest
 * move is to say so and let the person retry instead of saving the noise as
 * if it were a reply.
 *
 * Deliberately blunt: a real answer quoting a foreign phrase keeps the rest of
 * its text in the script the user asked in, so it needs a large share of
 * foreign characters to trip this, not a stray word.
 */
export function looksGarbled(
  text: string,
  opts: { minWords?: number; maxForeignRatio?: number } = {},
): boolean {
  const minWords = opts.minWords ?? 40;
  const maxForeignRatio = opts.maxForeignRatio ?? 0.12;

  const words = text.split(/\s+/).filter(Boolean).length;
  if (words < minWords) return false;

  const cjk = (text.match(/[\u4e00-\u9fff\u3040-\u30ff]/g) ?? []).length;
  const cyrillic = (text.match(/[\u0400-\u04ff]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  const total = cjk + cyrillic + latin;
  if (total === 0) return false;

  // CJK and Cyrillic mixed with Latin in one reply is the signature.
  if (cjk > 0 && cyrillic > 0) return true;
  return (cjk + cyrillic) / total > maxForeignRatio;
}
