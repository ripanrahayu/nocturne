import { useEffect, useState } from "react";
import { t } from "../lib/i18n";
import type { McpServer, Settings } from "../lib/types";
import { addMcpServer, listAgentFiles, listMcpServers, readAgentFile, type AgentFile } from "../lib/api";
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
 * this panel reads only. The MCP tab lists the MCP servers registered
 * in the broker's Codex config and adds new ones; Codex reads them on
 * its next run, and the browser loop fetches web pages without any
 * server at all (broker POST /v1/agent/web_fetch).
 */
export function WorkspacePanel({ settings, onClose }: Props) {
  const [tab, setTab] = useState<"files" | "mcp">("files");
  const [workspace, setWorkspace] = useState("");
  const [files, setFiles] = useState<AgentFile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<AgentFile | null>(null);
  const [content, setContent] = useState<string | null>(null);
  const [contentError, setContentError] = useState<string | null>(null);
  const [contentLoading, setContentLoading] = useState(false);
  const [servers, setServers] = useState<McpServer[] | null>(null);
  const [mcpError, setMcpError] = useState<string | null>(null);
  const [mcpLoading, setMcpLoading] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [formName, setFormName] = useState("");
  const [formCommand, setFormCommand] = useState("");
  const [formArgs, setFormArgs] = useState("");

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
    void refreshMcp();
    // Load once when the panel opens; refresh is manual after that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function refreshMcp() {
    setMcpLoading(true);
    setMcpError(null);
    try {
      setServers(await listMcpServers(settings));
    } catch {
      setServers(null);
      setMcpError(t("mcp.errLoad"));
    } finally {
      setMcpLoading(false);
    }
  }

  async function submitAdd() {
    const name = formName.trim();
    const command = formCommand.trim();
    const args = formArgs
      .split(",")
      .map((a) => a.trim())
      .filter(Boolean);
    if (!name || !command) {
      setAddError(t("mcp.errAdd"));
      return;
    }
    setAdding(true);
    setAddError(null);
    try {
      await addMcpServer(settings, { name, command, args });
      setFormName("");
      setFormCommand("");
      setFormArgs("");
      await refreshMcp();
    } catch {
      setAddError(t("mcp.errAdd"));
    } finally {
      setAdding(false);
    }
  }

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
            {selected ? selected.path : tab === "mcp" ? t("mcp.title") : t("ws.title")}
          </div>
          <button
            className="icon-btn"
            onClick={() => (selected ? void openFile(selected) : tab === "mcp" ? void refreshMcp() : void refresh())}
            title={t("ws.refresh")}
            aria-label={t("ws.refresh")}
            disabled={loading || contentLoading || mcpLoading}
          >
            <IconRefresh size={16} />
          </button>
          <button className="icon-btn" onClick={onClose} title={t("app.close")} aria-label={t("app.close")}>
            <IconX size={16} />
          </button>
        </div>
        <div className="modal-body ws-body">
          {!selected && (
            <div className="ws-tabs" role="tablist">
              <button
                role="tab"
                aria-selected={tab === "files"}
                className={tab === "files" ? "ws-tab on" : "ws-tab"}
                onClick={() => setTab("files")}
              >
                {t("mcp.tabFiles")}
              </button>
              <button
                role="tab"
                aria-selected={tab === "mcp"}
                className={tab === "mcp" ? "ws-tab on" : "ws-tab"}
                onClick={() => setTab("mcp")}
              >
                {t("mcp.tabMcp")}
              </button>
            </div>
          )}
          {workspace && !selected && tab === "files" && <div className="ws-path">{workspace}</div>}
          {tab === "mcp" && !selected ? (
            <div className="ws-mcp">
              <p className="ws-note">{t("mcp.hint")}</p>
              {mcpLoading && <div className="ws-note">{t("ws.loading")}</div>}
              {mcpError && <div className="ws-error">{mcpError}</div>}
              {servers && servers.length === 0 && !mcpLoading && !mcpError && (
                <div className="ws-note">{t("mcp.empty")}</div>
              )}
              {(servers ?? []).length > 0 && (
                <ul className="ws-list">
                  {servers!.map((s) => (
                    <li key={s.name}>
                      <div className="ws-file">
                        <IconFile size={15} />
                        <span className="ws-file-name">{s.name}</span>
                        <span className="ws-file-size">
                          {s.command}
                          {s.args.length > 0 ? ` ${s.args.join(" ")}` : ""}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <div className="ws-mcp-form">
                <input
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder={t("mcp.name")}
                  aria-label={t("mcp.name")}
                />
                <input
                  value={formCommand}
                  onChange={(e) => setFormCommand(e.target.value)}
                  placeholder={t("mcp.command")}
                  aria-label={t("mcp.command")}
                />
                <input
                  value={formArgs}
                  onChange={(e) => setFormArgs(e.target.value)}
                  placeholder={t("mcp.args")}
                  aria-label={t("mcp.args")}
                />
                <button className="ws-mcp-add" onClick={() => void submitAdd()} disabled={adding}>
                  {t("mcp.add")}
                </button>
                {addError && <div className="ws-error">{addError}</div>}
              </div>
            </div>
          ) : selected ? (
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
          {!selected && tab === "files" && files && files.length > 0 && (
            <div className="ws-count">{t("ws.count", { count: files.length })}</div>
          )}
        </div>
      </div>
    </div>
  );
}
