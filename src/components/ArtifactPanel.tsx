import { t } from "../lib/i18n";
import { useEffect, useMemo, useState } from "react";
import { collectArtifacts, previewDocument, type Artifact } from "../lib/artifact";
import { extractCodeBlocks } from "../lib/markdown";
import { copyText, downloadFile } from "../lib/utils";
import { tokenize } from "../lib/highlight";
import { IconCheck, IconCopy, IconDownload, IconX } from "./Icons";

interface Props {
  /** every code block in the conversation, newest reply first */
  blocks: { lang: string; code: string; messageId: string }[];
  onClose: () => void;
  /** Hidden rather than unmounted when closed; see the comment in App. */
  open?: boolean;
}

/**
 * The artifact panel: a code or document preview beside the chat.
 *
 * Two things are deliberate. The iframe is sandboxed without same-origin access,
 * because its content is model-written and must not be able to reach this app's
 * storage or session. And rendering is debounced by selection only — nothing
 * re-runs while a reply is still streaming, so a half-written document does not
 * flash on screen and reload on every token.
 */
export function ArtifactPanel({ blocks, onClose, open = true }: Props) {
  const artifacts = useMemo(() => {
    // One collect per message, so sibling blocks get distinct ids and numbers
    // instead of every block landing on `${messageId}-a0`.
    const byMessage = new Map<string, { lang: string; code: string }[]>();
    for (const b of blocks) {
      const list = byMessage.get(b.messageId) ?? [];
      list.push({ lang: b.lang, code: b.code });
      byMessage.set(b.messageId, list);
    }
    return [...byMessage].flatMap(([messageId, list]) => collectArtifacts(messageId, list));
  }, [blocks]);

  const [selected, setSelected] = useState<string | null>(artifacts[0]?.id ?? null);
  const [mode, setMode] = useState<"preview" | "code">("preview");
  const [copied, setCopied] = useState(false);

  // A reply can finish and add tabs while the panel is open; keep a valid choice.
  useEffect(() => {
    if (!artifacts.length) return;
    if (!selected || !artifacts.some((a) => a.id === selected)) {
      setSelected(artifacts[0].id);
    }
  }, [artifacts, selected]);

  const active = artifacts.find((a) => a.id === selected) ?? artifacts[0];

  if (!artifacts.length) {
    return (
      <aside className="artifacts">
        <div className="artifacts-head">
          <span className="artifacts-title">{t("art.title")}</span>
          <button className="icon-btn" onClick={onClose} aria-label="Close artifacts">
            <IconX size={15} />
          </button>
        </div>
        <p className="artifacts-empty">
          No code or documents in this conversation yet. Ask for a page, a script or a file and it
          will appear here.
        </p>
      </aside>
    );
  }

  const canPreview = active.kind !== "code";
  const shown = canPreview && mode === "preview";

  return (
    <aside className="artifacts">
      <div className="artifacts-head">
        <span className="artifacts-title">{t("art.title")}</span>
        <button className="icon-btn" onClick={onClose} aria-label="Close artifacts">
          <IconX size={15} />
        </button>
      </div>

      {artifacts.length > 1 && (
        <div className="artifacts-tabs" role="tablist">
          {artifacts.map((a) => (
            <button
              key={a.id}
              role="tab"
              aria-selected={a.id === active.id}
              className={`artifacts-tab${a.id === active.id ? " active" : ""}`}
              onClick={() => setSelected(a.id)}
              title={a.title}
            >
              {a.title}
            </button>
          ))}
        </div>
      )}

      <div className="artifacts-bar">
        {canPreview ? (
          <div className="artifacts-modes" role="tablist" aria-label="View">
            <button
              role="tab"
              aria-selected={mode === "preview"}
              className={`seg${mode === "preview" ? " active" : ""}`}
              onClick={() => setMode("preview")}
            >
              Preview
            </button>
            <button
              role="tab"
              aria-selected={mode === "code"}
              className={`seg${mode === "code" ? " active" : ""}`}
              onClick={() => setMode("code")}
            >
              Code
            </button>
          </div>
        ) : (
          <span className="artifacts-lang">{active.lang || "text"}</span>
        )}

        <span className="artifacts-spacer" />

        <button
          className="icon-btn"
          title="Copy"
          onClick={async () => {
            await copyText(active.code);
            setCopied(true);
            setTimeout(() => setCopied(false), 1400);
          }}
        >
          {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
        </button>
        <button
          className="icon-btn"
          title="Download"
          onClick={() => downloadFile(`${safeName(active.title)}.${extFor(active.lang)}`, active.code)}
        >
          <IconDownload size={14} />
        </button>
      </div>

      <div className={`artifacts-body${shown ? " previewing" : ""}`}>
        {/*
         * One iframe per artifact, all mounted, only the active one visible.
         *
         * A single iframe whose srcDoc is swapped looks cheaper, but every tab
         * change reloads the document and the running state dies with it: a
         * calculator had 50 and 10 in it and came back to 0 and 0 after one
         * look at another tab. Keeping each document alive is the only way to
         * preserve what the user typed into it. It also removes the moment
         * where the old document is still painted underneath the new tab.
         *
         * No allow-same-origin: each frame gets an opaque origin, so a
         * model-written document cannot touch this app's storage, cookies or
         * session. That restriction is the whole reason running it is
         * acceptable, and it applies to every frame here.
         */}
        {artifacts.map((a) => (
          <iframe
            key={a.id}
            sandbox="allow-scripts allow-modals allow-popups"
            srcDoc={previewDocument(a)}
            title={a.title}
            className="artifacts-frame"
            style={shown && a.id === active.id ? undefined : { display: "none" }}
          />
        ))}
        <div className="artifacts-code-wrap" style={shown ? { display: "none" } : undefined}>
          <pre className="artifacts-code">
            <code>
              {tokenize(active.code, active.lang).map((tok, i) => (
                <span key={i} className={`tok-${tok.kind}`}>
                  {tok.text}
                </span>
              ))}
            </code>
          </pre>
        </div>
      </div>
    </aside>
  );
}

function safeName(title: string): string {
  return title.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "artifact";
}

/** A plausible extension, so the downloaded file opens in the right editor. */
function extFor(lang: string): string {
  const map: Record<string, string> = {
    html: "html",
    htm: "html",
    svg: "svg",
    css: "css",
    js: "js",
    javascript: "js",
    jsx: "jsx",
    ts: "ts",
    tsx: "tsx",
    python: "py",
    py: "py",
    json: "json",
    md: "md",
    markdown: "md",
    sql: "sql",
    sh: "sh",
    bash: "sh",
    yaml: "yml",
    yml: "yml",
  };
  return map[lang.toLowerCase()] ?? "txt";
}
