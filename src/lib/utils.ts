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
