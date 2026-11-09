/**
 * Artifacts: the code and documents a reply produced, pulled out of the
 * transcript and shown in a panel where they can be read, previewed and copied.
 *
 * The point is that a 300-line file inside a chat bubble has to be scrolled past
 * to reach the next message, and cannot be seen whole. Nothing is generated here
 * that the model did not already write — this only lifts blocks out of the text.
 */

export type ArtifactKind = "html" | "svg" | "markdown" | "code";

export interface Artifact {
  /** stable within one message, used as a React key and for selection */
  id: string;
  /** the fence label the model used, e.g. "tsx" or "python" */
  lang: string;
  /** what to call it in the tab strip */
  title: string;
  kind: ArtifactKind;
  code: string;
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
  if (MD_LANGS.has(l)) return "markdown";
  return "code";
}

/**
 * A human name for the block.
 *
 * Models rarely name their fences, so the first useful signal in the code is
 * used: a class or function name, a title tag, or a heading. Falling back to
 * "Snippet 2" is better than two identical tabs.
 */
function titleFor(lang: string, code: string, index: number): string {
  const title =
    code.match(/<title[^>]*>([^<]{1,60})<\/title>/i)?.[1] ??
    code.match(/^\s*#{1,2}\s+(.{1,60})$/m)?.[1] ??
    code.match(/(?:function|class|def|const|interface|type)\s+([A-Za-z_$][\w$]{1,40})/)?.[1] ??
    code.match(/<h1[^>]*>([^<]{1,60})<\/h1>/i)?.[1] ??
    /*
      * Three more places a name hides, in order of how much it tells the user.
      *
      * Four tabs all reading "Snippet 1" is worse than no titles: the tabs
      * become indistinguishable and the panel is unusable for picking one. A
      * document that mentions itself in a comment or a heading always has a
      * better name than the word "Snippet".
      */
    code.match(/<!--\s*([^<>]{3,60}?)\s*-->/)?.[1] ??
    code.match(/^\s*\/\/\s*([^\n]{3,60})$/m)?.[1] ??
    code.match(/^\s*\*\s*([^\n]{3,60})$/m)?.[1] ??
    code.match(/^\s*(?:\.|#)?([A-Za-z][\w-]{2,30})\s*\{/m)?.[1];

  if (title) {
    const clean = title.replace(/\s+/g, " ").trim();
    if (clean) return clean.slice(0, 42);
  }
  const label = lang && lang !== "text" ? lang.toUpperCase() : "Snippet";
  return `${label} ${index + 1}`;
}

/** Every block from one reply, in the order it appeared. */
export function collectArtifacts(messageId: string, blocks: { lang: string; code: string }[]): Artifact[] {
  return blocks
    // A two-line shell command is not an artifact; the panel is for real files.
    .filter((b) => b.code.trim().length >= 12)
    .map((b, i) => ({
      id: `${messageId}-a${i}`,
      lang: b.lang,
      title: titleFor(b.lang, b.code, i),
      kind: artifactKind(b.lang, b.code),
      code: b.code,
    }));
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
