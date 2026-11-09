import type { Message } from "./types";

/**
 * Turn a transcript into a Markdown file.
 *
 * Deliberately not "the same text with a .md extension": the point of an export
 * is that it reads properly six months later in a text editor, a Git repo or an
 * issue tracker. That means a real title, the date, the model, and each turn
 * clearly separated — not just the messages run together.
 *
 * Reasoning traces are left out. They are already hidden in the app, and an
 * export that contains text the user never saw is an export that misrepresents
 * the conversation.
 */
export interface ExportOptions {
  title: string;
  model?: string;
  createdAt?: number;
  exportedAt?: number;
  /** Label for the user's own turns, already translated. */
  youLabel: string;
  assistantLabel?: string;
  /** Include the clock time under each message. */
  timestamps?: boolean;
}

function localDate(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A filename that survives every filesystem and does not start with a dash. */
export function markdownFilename(title: string, now = Date.now()): string {
  const clean = title
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  const d = new Date(now);
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
  const base = clean || "nocturne";
  // A leading dash is read as a flag by half the command line.
  return `${base.replace(/^-+/, "") || "nocturne"}-${stamp}.md`;
}

export function toMarkdown(messages: Message[], opts: ExportOptions): string {
  const out: string[] = [];
  const title = (opts.title || "Nocturne").trim();

  out.push(`# ${title}`, "");

  const meta: string[] = [];
  if (opts.model) meta.push(`**Model:** ${opts.model}`);
  if (opts.createdAt) meta.push(`**Started:** ${localDate(opts.createdAt)}`);
  meta.push(`**Exported:** ${localDate(opts.exportedAt ?? Date.now())}`);
  out.push(meta.join("  \n"), "");

  const assistantLabel = opts.assistantLabel ?? "Nocturne";

  for (const m of messages) {
    if (m.error) continue;
    const who = m.role === "user" ? opts.youLabel : assistantLabel;
    const when = opts.timestamps && m.createdAt ? ` · ${localDate(m.createdAt)}` : "";
    out.push(`## ${who}${when}`, "");
    /*
     * Fenced at four backticks if the body itself contains a fence. Otherwise an
     * answer about Markdown would break out of its own block and the rest of the
     * document would render as code.
     */
    const body = m.content.trim();
    if (/^```/m.test(body)) {
      out.push("````markdown", body, "````", "");
    } else {
      out.push(body, "");
    }
    out.push("---", "");
  }

  // Nothing after the last rule; a trailing lone "---" reads as a broken document.
  while (out.length && (out[out.length - 1] === "" || out[out.length - 1] === "---")) out.pop();
  out.push("");

  return out.join("\n");
}
