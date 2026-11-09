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
    const isText =
      file.type.startsWith("text/") ||
      /\.(md|txt|json|js|jsx|ts|tsx|py|c|cpp|h|hpp|cs|go|rs|java|kt|rb|php|sh|sql|yml|yaml|toml|html|css|xml|csv|log)$/i.test(
        file.name,
      );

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
          text: text.slice(0, 200_000),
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
