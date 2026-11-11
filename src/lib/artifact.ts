/**
 * Artifacts: the runnable documents a reply produced, pulled out of the
 * transcript and shown in a panel where they can be previewed and copied.
 *
 * Only things the panel can actually render become artifacts — a full HTML
 * page or an SVG. A Python script, a checklist or a markdown explanation reads
 * fine in the chat bubble already; lifting it into a tab with nothing to
 * preview only buried the real artifacts among "Snippet 2" and "JS 4".
 */

import { t } from "./i18n";

export type ArtifactKind = "html" | "svg" | "markdown" | "code";

export interface Artifact {
  /**
   * Derived from the content, not the message id. A streaming reply is stored
   * under a temporary id and renamed when it finishes; an id built from that
   * changed under the panel and remounted every frame, which reset its state.
   */
  id: string;
  /** the fence label the model used, e.g. "html" or "svg" */
  lang: string;
  /** what to call it in the tab strip */
  title: string;
  kind: ArtifactKind;
  code: string;
  messageId?: string;
}

const HTML_LANGS = new Set(["html", "htm", "xhtml"]);
const SVG_LANGS = new Set(["svg"]);
const MD_LANGS = new Set(["md", "markdown", "mdx"]);

/*
 * Only a full document is previewable. A fragment like `<div>hi</div>` rendered
 * on its own loses the stylesheet it was written against, so it would look
 * broken and teach the user that the preview is unreliable.
 */
export function looksLikeDocument(code: string): boolean {
  return /<(!doctype|html|head|body)\b/i.test(code);
}

export function artifactKind(lang: string, code: string): ArtifactKind {
  const l = lang.toLowerCase();
  if (SVG_LANGS.has(l)) return "svg";
  if (HTML_LANGS.has(l)) return looksLikeDocument(code) ? "html" : "code";
  /*
   * A model often labels an HTML page "xml" or leaves the fence blank. Trusting
   * the label alone would hide the preview on exactly the replies that need it.
   */
  if (looksLikeDocument(code) && /<html|<body|<head/i.test(code)) return "html";
  if (/^\s*(<\?xml[^>]*>\s*)?<svg\b/i.test(code) && /<\/svg>\s*$/i.test(code)) return "svg";
  if (MD_LANGS.has(l)) return "markdown";
  return "code";
}

export function isPreviewable(kind: ArtifactKind): boolean {
  return kind === "html" || kind === "svg";
}

/** Short, stable content hash (FNV-1a) — enough to key and de-duplicate. */
export function hashCode(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function decode(text: string): string {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function clean(text: string | undefined): string {
  if (!text) return "";
  return decode(text.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

function shorten(text: string, max = 42): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > 20 ? cut.slice(0, space) : cut).trim()}…`;
}

/**
 * A human name for the document, read from what the user will see in it: the
 * page title, then its main heading, then an aria label, then its first words.
 */
export function titleFor(kind: ArtifactKind, code: string): string | null {
  const candidates = [
    code.match(/<title[^>]*>([\s\S]{1,120}?)<\/title>/i)?.[1],
    code.match(/<h1[^>]*>([\s\S]{1,160}?)<\/h1>/i)?.[1],
    code.match(/<h2[^>]*>([\s\S]{1,160}?)<\/h2>/i)?.[1],
    code.match(/<h3[^>]*>([\s\S]{1,160}?)<\/h3>/i)?.[1],
    code.match(/aria-label\s*=\s*"([^"]{3,80})"/i)?.[1],
  ];
  for (const c of candidates) {
    const t = clean(c);
    if (t.length >= 2) return shorten(t);
  }
  if (kind === "html") {
    const body = code.match(/<body[^>]*>([\s\S]*)/i)?.[1] ?? code;
    const text = clean(
      body
        .replace(/<(script|style|svg|noscript)[\s\S]*?<\/\1>/gi, " ")
        .replace(/<!--[\s\S]*?-->/g, " "),
    );
    const words = text.split(" ").filter((w) => /[\p{L}\p{N}]/u.test(w)).slice(0, 6).join(" ");
    if (words.length >= 3) return shorten(words);
  }
  return null;
}

function fallbackTitle(kind: ArtifactKind, n: number): string {
  const base = kind === "svg" ? t("art.svgName") : t("art.pageName");
  return n > 1 ? `${base} ${n}` : base;
}

/** The previewable blocks from one reply, in the order they appeared. */
export function collectArtifacts(
  messageId: string,
  blocks: { lang: string; code: string }[],
): Artifact[] {
  const out: Artifact[] = [];
  for (const b of blocks) {
    if (b.code.trim().length < 12) continue;
    const kind = artifactKind(b.lang, b.code);
    if (!isPreviewable(kind)) continue;
    out.push({
      id: `art-${hashCode(b.code.trim())}`,
      lang: b.lang,
      title: titleFor(kind, b.code) ?? "",
      kind,
      code: b.code,
      messageId,
    });
  }
  return out;
}

/**
 * Every artifact in a conversation: previewable only, identical documents
 * listed once, dismissed ones left out, and titles made distinct so two tabs
 * never read the same.
 */
export function conversationArtifacts(
  blocks: { lang: string; code: string; messageId: string }[],
  dismissed: ReadonlySet<string> = new Set(),
): Artifact[] {
  const byMessage = new Map<string, { lang: string; code: string }[]>();
  for (const b of blocks) {
    const list = byMessage.get(b.messageId) ?? [];
    list.push({ lang: b.lang, code: b.code });
    byMessage.set(b.messageId, list);
  }
  const seen = new Set<string>();
  const out: Artifact[] = [];
  for (const [messageId, list] of byMessage) {
    for (const a of collectArtifacts(messageId, list)) {
      if (seen.has(a.id) || dismissed.has(a.id)) continue;
      seen.add(a.id);
      out.push(a);
    }
  }
  const used = new Map<string, number>();
  let unnamed = 0;
  for (const a of out) {
    if (!a.title) a.title = fallbackTitle(a.kind, ++unnamed);
    const n = (used.get(a.title) ?? 0) + 1;
    used.set(a.title, n);
    if (n > 1) a.title = `${a.title} (${n})`;
  }
  return out;
}

/**
 * The document handed to the preview iframe.
 *
 * A sandboxed iframe with `allow-scripts` and no `allow-same-origin` is what
 * makes running model-written JavaScript acceptable: the frame gets an opaque
 * origin, so it cannot read this app's localStorage, its session, or its keys.
 * That same originless state is why it also cannot load relative URLs, so a
 * minimal baseline style is injected to keep bare documents readable in dark
 * mode instead of white-on-white.
 */
export function previewDocument(artifact: Artifact): string {
  if (artifact.kind === "svg") {
    return `<!doctype html><meta charset="utf-8"><style>
      html,body{margin:0;height:100%;display:grid;place-items:center;background:#0b0b0e}
      svg{max-width:100%;max-height:100%}
    </style>${artifact.code}`;
  }
  return artifact.code;
}
