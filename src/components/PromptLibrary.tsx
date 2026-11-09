import { useMemo, useState } from "react";
import type { PromptPreset } from "../lib/types";
import { extractVariables, fillVariables } from "../lib/tree";
import { copyText, downloadFile } from "../lib/utils";
import { t } from "../lib/i18n";
import { IconCheck, IconPlus, IconSearch, IconTrash, IconX } from "./Icons";

interface Props {
  presets: PromptPreset[];
  onCreate: (name: string, body: string, description?: string) => PromptPreset;
  onUpdate: (id: string, patch: Partial<PromptPreset>) => void;
  onDelete: (id: string) => void;
  onUse: (text: string, presetId: string) => void;
  onClose: () => void;
}

export function PromptLibrary({ presets, onCreate, onUpdate, onDelete, onUse, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<PromptPreset | null>(null);
  const [composing, setComposing] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [filling, setFilling] = useState<PromptPreset | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = [...presets].sort((a, b) => b.usageCount - a.usageCount || b.createdAt - a.createdAt);
    if (!q) return list;
    return list.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.body.toLowerCase().includes(q) ||
        (p.description ?? "").toLowerCase().includes(q),
    );
  }, [presets, query]);

  const startNew = () => {
    setComposing(true);
    setEditing({
      id: "",
      name: "",
      body: "",
      description: "",
      createdAt: Date.now(),
      usageCount: 0,
    });
    setValues({});
  };

  const save = () => {
    if (!editing) return;
    const name = editing.name.trim() || "Untitled preset";
    if (editing.id) {
      onUpdate(editing.id, { name, body: editing.body, description: editing.description });
    } else {
      onCreate(name, editing.body, editing.description);
    }
    setEditing(null);
    setComposing(false);
  };

  const beginUse = (preset: PromptPreset) => {
    const vars = extractVariables(preset.body);
    if (vars.length === 0) {
      onUse(preset.body, preset.id);
      onClose();
      return;
    }
    setFilling(preset);
    setValues(Object.fromEntries(vars.map((v) => [v, ""])));
  };

  const commitFill = () => {
    if (!filling) return;
    onUse(fillVariables(filling.body, values), filling.id);
    setFilling(null);
    onClose();
  };

  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" style={{ maxWidth: 680 }}>
        <div className="modal-head">
          <div className="modal-title">{t("app.promptLibrary")}</div>
          <button className="btn ghost" onClick={startNew} style={{ marginRight: 8 }}>
            <IconPlus size={13} /> New
          </button>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <IconX size={17} />
          </button>
        </div>

        {editing ? (
          <div className="modal-body">
            <div className="field">
              <label>{t("lib.promptName")}</label>
              <input
                className="input"
                autoFocus
                placeholder="e.g. Code review"
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              />
            </div>
            <div className="field">
              <label>Description (optional)</label>
              <input
                className="input"
                placeholder="What this preset is for"
                value={editing.description ?? ""}
                onChange={(e) => setEditing({ ...editing, description: e.target.value })}
              />
            </div>
            <div className="field">
              <label>{t("lib.promptBody")}</label>
              <textarea
                className="textarea"
                style={{ minHeight: 200 }}
                placeholder={"Review this {{language}} code for bugs and unclear names:\n\n{{code}}"}
                value={editing.body}
                onChange={(e) => setEditing({ ...editing, body: e.target.value })}
              />
              <div className="hint">
                Use <code>{"{{variable}}"}</code> for values you fill in each time.{" "}
                {extractVariables(editing.body).length > 0 && (
                  <>Detected: {extractVariables(editing.body).map((v) => `{{${v}}}`).join(", ")}</>
                )}
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button
                className="btn ghost"
                onClick={() => {
                  setEditing(null);
                  setComposing(false);
                }}
              >
                Cancel
              </button>
              <button className="btn primary" onClick={save} disabled={!editing.body.trim()}>
                {composing ? "Create" : "Save"}
              </button>
            </div>
          </div>
        ) : filling ? (
          <div className="modal-body">
            <div className="field">
              <label>{filling.name}</label>
              <pre className="code-block" style={{ marginBottom: 4, maxHeight: 160 }}>
                <code>{filling.body}</code>
              </pre>
            </div>
            {extractVariables(filling.body).map((v) => (
              <div className="field" key={v}>
                <label>{v}</label>
                <textarea
                  className="textarea"
                  style={{ minHeight: 64 }}
                  autoFocus={v === extractVariables(filling.body)[0]}
                  value={values[v] ?? ""}
                  onChange={(e) => setValues({ ...values, [v]: e.target.value })}
                />
              </div>
            ))}
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button className="btn ghost" onClick={() => setFilling(null)}>
                Back
              </button>
              <button className="btn primary" onClick={commitFill}>
                Insert into composer
              </button>
            </div>
          </div>
        ) : (
          <>
            <div style={{ padding: "14px 18px 0" }}>
              <div style={{ position: "relative" }}>
                <IconSearch
                  size={15}
                  style={{
                    position: "absolute",
                    left: 11,
                    top: "50%",
                    transform: "translateY(-50%)",
                    color: "var(--ink-400)",
                  }}
                />
                <input
                  className="input"
                  style={{ paddingLeft: 33 }}
                  placeholder="Search presets…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
            </div>
            <div className="modal-body">
              {filtered.length === 0 ? (
                <div className="hint" style={{ textAlign: "center", padding: "24px 0" }}>
                  {presets.length === 0
                    ? "No presets yet. Click New, or use “Save as preset” on any message you sent."
                    : "Nothing matches that search."}
                </div>
              ) : (
                filtered.map((p) => {
                  const vars = extractVariables(p.body);
                  return (
                    <div
                      key={p.id}
                      style={{
                        border: "1px solid var(--ink-800)",
                        borderRadius: "var(--radius)",
                        padding: "12px 14px",
                        background: "var(--ink-900)",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <strong style={{ color: "var(--paper)", fontWeight: 500 }}>{p.name}</strong>
                        {vars.length > 0 && (
                          <span className="hint" style={{ marginLeft: 4 }}>
                            {vars.length} var{vars.length > 1 ? "s" : ""}
                          </span>
                        )}
                        {p.usageCount > 0 && (
                          <span className="hint">· used {p.usageCount}×</span>
                        )}
                        <div style={{ marginLeft: "auto", display: "flex", gap: 2 }}>
                          <button
                            className="act"
                            onClick={async () => {
                              if (await copyText(p.body)) {
                                setCopiedId(p.id);
                                setTimeout(() => setCopiedId(null), 1400);
                              }
                            }}
                          >
                            {copiedId === p.id ? <IconCheck size={12} /> : "Copy"}
                          </button>
                          <button className="act" onClick={() => setEditing(p)}>
                            Edit
                          </button>
                          <button
                            className="act"
                            onClick={() => {
                              if (confirm(`Delete preset "${p.name}"?`)) onDelete(p.id);
                            }}
                          >
                            <IconTrash size={12} />
                          </button>
                        </div>
                      </div>
                      {p.description && (
                        <div className="hint" style={{ marginTop: 2 }}>
                          {p.description}
                        </div>
                      )}
                      <div
                        style={{
                          marginTop: 8,
                          fontSize: 12.5,
                          color: "var(--ink-300)",
                          fontFamily: "var(--mono)",
                          whiteSpace: "pre-wrap",
                          maxHeight: 72,
                          overflow: "hidden",
                          maskImage: "linear-gradient(to bottom, #000 60%, transparent)",
                          WebkitMaskImage: "linear-gradient(to bottom, #000 60%, transparent)",
                        }}
                      >
                        {p.body}
                      </div>
                      <div style={{ marginTop: 10 }}>
                        <button className="btn primary" onClick={() => beginUse(p)}>
                          Use
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}

        <div className="modal-foot">
          <button
            className="btn ghost"
            onClick={() =>
              downloadFile(
                `nocturne-presets-${new Date().toISOString().slice(0, 10)}.json`,
                JSON.stringify({ version: 1, presets }, null, 2),
                "application/json",
              )
            }
          >
            Export presets
          </button>
          <button className="btn primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
