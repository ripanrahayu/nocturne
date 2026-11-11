import { t } from "../lib/i18n";
import { useEffect, useState } from "react";
import { previewDocument, type Artifact } from "../lib/artifact";
import { copyText, downloadFile } from "../lib/utils";
import { tokenize } from "../lib/highlight";
import { IconCheck, IconCopy, IconDownload, IconTrash, IconX } from "./Icons";
import { GitHubMark } from "./GitHubConnect";
import { GitHubPushDialog } from "./GitHubPushDialog";

interface Props {
  /** previewable artifacts of the conversation, already de-duplicated */
  artifacts: Artifact[];
  onClose: () => void;
  onDelete: (id: string) => void;
  /** Hidden rather than unmounted when closed; see the comment in App. */
  open?: boolean;
  /** the chat's remembered GitHub project, preselected in the push dialog */
  pushTarget?: { repo: string; branch: string } | null;
  onPushTargetChange?: (target: { repo: string; branch: string }) => void;
}

/**
 * The artifact panel: a document preview beside the chat.
 *
 * The iframe is sandboxed without same-origin access, because its content is
 * model-written and must not be able to reach this app's storage or session.
 * App leaves the reply that is still streaming out of `artifacts`, so a
 * half-written document never mounts and reloads on every token.
 */
export function ArtifactPanel({ artifacts, onClose, onDelete, open = true, pushTarget, onPushTargetChange }: Props) {
  const [selected, setSelected] = useState<string | null>(artifacts[0]?.id ?? null);
  /* Per artifact, so switching tabs does not drag one tab's view onto another. */
  const [modes, setModes] = useState<Record<string, "preview" | "code">>({});
  const [copied, setCopied] = useState(false);
  const [pushing, setPushing] = useState<Artifact | null>(null);

  // A reply can finish and add tabs while the panel is open; keep a valid choice.
  useEffect(() => {
    if (!artifacts.length) return;
    if (!selected || !artifacts.some((a) => a.id === selected)) {
      setSelected(artifacts[artifacts.length - 1].id);
    }
  }, [artifacts, selected]);

  const active = artifacts.find((a) => a.id === selected) ?? artifacts[0];

  if (!active) {
    return (
      <aside className="artifacts" aria-hidden={!open}>
        <div className="artifacts-head">
          <span className="artifacts-title">{t("art.title")}</span>
          <button className="icon-btn" onClick={onClose} aria-label={t("art.close")}>
            <IconX size={15} />
          </button>
        </div>
        <p className="artifacts-empty">{t("art.empty")}</p>
      </aside>
    );
  }

  const mode = modes[active.id] ?? "preview";
  const shown = mode === "preview";
  const setMode = (m: "preview" | "code") => setModes((cur) => ({ ...cur, [active.id]: m }));

  return (
    <aside className="artifacts">
      <div className="artifacts-head">
        <span className="artifacts-title">{t("art.title")}</span>
        <button className="icon-btn" onClick={onClose} aria-label={t("art.close")}>
          <IconX size={15} />
        </button>
      </div>

      <div className="artifacts-tabs" role="tablist">
        {artifacts.map((a) => (
          <div key={a.id} className={`artifacts-tab${a.id === active.id ? " active" : ""}`}>
            <button
              role="tab"
              className="artifacts-tab-name"
              aria-selected={a.id === active.id}
              onClick={() => setSelected(a.id)}
              title={a.title}
            >
              {a.title}
            </button>
            <button
              className="artifacts-tab-del"
              onClick={() => onDelete(a.id)}
              title={t("art.delete")}
              aria-label={`${t("art.delete")}: ${a.title}`}
            >
              <IconX size={11} />
            </button>
          </div>
        ))}
      </div>

      <div className="artifacts-bar">
        <div className="artifacts-modes" role="tablist" aria-label={t("art.view")}>
          <button
            role="tab"
            aria-selected={mode === "preview"}
            className={`seg${mode === "preview" ? " active" : ""}`}
            onClick={() => setMode("preview")}
          >
            {t("art.preview")}
          </button>
          <button
            role="tab"
            aria-selected={mode === "code"}
            className={`seg${mode === "code" ? " active" : ""}`}
            onClick={() => setMode("code")}
          >
            {t("art.code")}
          </button>
        </div>

        <span className="artifacts-spacer" />

        <button
          className="icon-btn"
          title={t("art.copy")}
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
          title={t("art.download")}
          onClick={() => downloadFile(`${safeName(active.title)}.${extFor(active.lang, active.kind)}`, active.code)}
        >
          <IconDownload size={14} />
        </button>
        <button
          className="icon-btn gh-push-btn"
          title={t("gh.push")}
          aria-label={t("gh.push")}
          onClick={() => setPushing(active)}
        >
          <GitHubMark size={14} />
        </button>
        <button className="icon-btn" title={t("art.delete")} onClick={() => onDelete(active.id)}>
          <IconTrash size={14} />
        </button>
      </div>

      <div className={`artifacts-body${shown ? " previewing" : ""}`}>
        {/*
         * One iframe per artifact, all mounted, only the active one visible.
         * Swapping a single frame's srcDoc reloads the document on every tab
         * change and the running state dies with it. Keys come from the
         * content, so a finished reply being renamed does not remount them.
         *
         * No allow-same-origin: each frame gets an opaque origin, so a
         * model-written document cannot touch this app's storage, cookies or
         * session.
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
        {!shown && (
          <div className="artifacts-code-wrap">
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
        )}
      </div>
      {pushing && (
        <GitHubPushDialog
          title={pushing.title}
          content={previewDocument(pushing)}
          defaultPath="index.html"
          defaultTarget={pushTarget}
          onTargetChange={onPushTargetChange}
          onClose={() => setPushing(null)}
        />
      )}
    </aside>
  );
}

function safeName(title: string): string {
  return title.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "artifact";
}

/** A plausible extension, so the downloaded file opens in the right editor. */
function extFor(lang: string, kind: Artifact["kind"]): string {
  if (kind === "svg") return "svg";
  if (kind === "html") return "html";
  return "txt";
}
