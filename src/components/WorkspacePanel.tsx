import { useEffect, useState } from "react";
import { t } from "../lib/i18n";
import type { Settings } from "../lib/types";
import { listAgentFiles, readAgentFile, type AgentFile } from "../lib/api";
import { IconChevron, IconFile, IconFolder, IconRefresh, IconX } from "./Icons";
import "./WorkspacePanel.css";

interface Props {
  settings: Settings;
  onClose: () => void;
}

function fmtSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function fmtDate(ms: number): string {
  try {
    return new Date(ms * 1000).toLocaleString(undefined, {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function errKey(err: unknown): string {
  const m = err instanceof Error ? err.message : "";
  if (m === "missing-token") return "ws.errToken";
  if (m === "unauthorized") return "ws.errAuth";
  if (m === "not-found") return "ws.errNotFound";
  if (m === "too-large") return "ws.errLarge";
  if (m === "binary") return "ws.errBinary";
  return "ws.errLoad";
}

/**
 * The agent workspace on the tall-fox VM: the files the Agent created,
 * listed and viewed from any provider. Writing stays with the agent —
 * this panel reads only.
 */
export function WorkspacePanel({ settings, onClose }: Props) {
  const [workspace, setWorkspace] = useState("");
  const [files, setFiles] = useState<AgentFile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<AgentFile | null>(null);
  const [content, setContent] = useState<string | null>(null);
  const [contentError, setContentError] = useState<string | null>(null);
  const [contentLoading, setContentLoading] = useState(false);

  async function refresh() {
    setLoading(true);
    setError(null);
    try {
      const r = await listAgentFiles(settings);
      setWorkspace(r.workspace);
      setFiles(r.files);
    } catch (err) {
      setFiles(null);
      setError(t(errKey(err)));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
    // Load once when the panel opens; refresh is manual after that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function openFile(f: AgentFile) {
    setSelected(f);
    setContent(null);
    setContentError(null);
    setContentLoading(true);
    try {
      const r = await readAgentFile(settings, f.path);
      setContent(r.content);
    } catch (err) {
      setContentError(t(errKey(err)));
    } finally {
      setContentLoading(false);
    }
  }

  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal ws-panel" role="dialog" aria-modal="true" aria-label={t("ws.title")}>
        <div className="modal-head">
          <div className="modal-title">
            {selected ? (
              <button className="ws-back" onClick={() => setSelected(null)} aria-label={t("ws.back")}>
                <IconChevron size={16} />
              </button>
            ) : (
              <IconFolder size={16} />
            )}
            {selected ? selected.path : t("ws.title")}
          </div>
          <button
            className="icon-btn"
            onClick={() => (selected ? void openFile(selected) : void refresh())}
            title={t("ws.refresh")}
            aria-label={t("ws.refresh")}
            disabled={loading || contentLoading}
          >
            <IconRefresh size={16} />
          </button>
          <button className="icon-btn" onClick={onClose} title={t("app.close")} aria-label={t("app.close")}>
            <IconX size={16} />
          </button>
        </div>
        <div className="modal-body ws-body">
          {workspace && !selected && <div className="ws-path">{workspace}</div>}
          {selected ? (
            <div className="ws-view">
              <div className="ws-meta">
                <span>{fmtSize(selected.size)}</span>
                <span>{fmtDate(selected.mtime)}</span>
              </div>
              {contentLoading && <div className="ws-note">{t("ws.loading")}</div>}
              {contentError && <div className="ws-error">{contentError}</div>}
              {content !== null && <pre className="ws-content">{content}</pre>}
            </div>
          ) : loading ? (
            <div className="ws-note">{t("ws.loading")}</div>
          ) : error ? (
            <div className="ws-error">{error}</div>
          ) : files && files.length === 0 ? (
            <div className="ws-note">{t("ws.empty")}</div>
          ) : (
            <ul className="ws-list">
              {(files ?? []).map((f) => (
                <li key={f.path}>
                  <button className="ws-file" onClick={() => void openFile(f)}>
                    <IconFile size={15} />
                    <span className="ws-file-name">{f.path}</span>
                    <span className="ws-file-size">{fmtSize(f.size)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!selected && files && files.length > 0 && (
            <div className="ws-count">{t("ws.count", { count: files.length })}</div>
          )}
        </div>
      </div>
    </div>
  );
}
