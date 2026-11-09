import { useState } from "react";
import {
  addProjectFile,
  createProject,
  deleteProject,
  deleteProjectFile,
  updateProject,
  type Project,
  type ProjectFile,
} from "../lib/features";
import type { Session } from "../lib/supabase";
import { IconPlus, IconTrash, IconX } from "./Icons";
import { t } from "../lib/i18n";

interface Props {
  session: Session;
  projects: Project[];
  onClose: () => void;
  /** reload the list after a change the database accepted */
  onChanged: () => void;
}

/**
 * Managing projects: a name, instructions, and reference files.
 *
 * Everything is saved on blur rather than behind a Save button. A dialog with a
 * Save button invites closing it by accident and losing an edit, and these are
 * short fields where an explicit commit adds nothing but a way to get it wrong.
 */
export function ProjectsModal({ session, projects, onClose, onChanged }: Props) {
  const [selected, setSelected] = useState<string | null>(projects[0]?.id ?? null);
  const [files, setFiles] = useState<ProjectFile[]>([]);
  const [nameDraft, setNameDraft] = useState("");
  const [fileName, setFileName] = useState("");
  const [fileBody, setFileBody] = useState("");
  const [error, setError] = useState<string | null>(null);

  const active = projects.find((p) => p.id === selected) ?? null;

  const loadFiles = async (id: string) => {
    try {
      const { listProjectFiles } = await import("../lib/features");
      setFiles(await listProjectFiles(session, id));
    } catch {
      setFiles([]);
    }
  };

  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal projects-modal">
        <div className="modal-head">
          <div className="modal-title">{t("tab.projects")}</div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <IconX size={16} />
          </button>
        </div>

        <div className="projects-body">
          <div className="projects-list">
            <div className="projects-new">
              <input
                value={nameDraft}
                placeholder="New project name"
                maxLength={80}
                onChange={(e) => setNameDraft(e.target.value)}
                onKeyDown={async (e) => {
                  if (e.key !== "Enter" || !nameDraft.trim()) return;
                  try {
                    const row = await createProject(session, nameDraft);
                    setNameDraft("");
                    onChanged();
                    if (row) {
                      setSelected(row.id);
                      setFiles([]);
                    }
                  } catch (err) {
                    setError(err instanceof Error ? err.message : "Could not create the project");
                  }
                }}
              />
              <button
                className="icon-btn"
                disabled={!nameDraft.trim()}
                onClick={async () => {
                  try {
                    const row = await createProject(session, nameDraft);
                    setNameDraft("");
                    onChanged();
                    if (row) {
                      setSelected(row.id);
                      setFiles([]);
                    }
                  } catch (err) {
                    setError(err instanceof Error ? err.message : "Could not create the project");
                  }
                }}
              >
                <IconPlus size={15} />
              </button>
            </div>

            {projects.length === 0 && (
              <p className="hint" style={{ padding: "8px 2px" }}>
                A project groups chats around one thing, with instructions and reference files that
                every chat in it starts from.
              </p>
            )}

            {projects.map((p) => (
              <button
                key={p.id}
                className={`projects-item${p.id === selected ? " active" : ""}`}
                onClick={() => {
                  setSelected(p.id);
                  void loadFiles(p.id);
                }}
              >
                {p.name}
              </button>
            ))}
          </div>

          <div className="projects-pane">
            {!active ? (
              <p className="hint">{t("proj.pick")}</p>
            ) : (
              <>
                <div className="field">
                  <label>{t("acct.name")}</label>
                  <input
                    defaultValue={active.name}
                    maxLength={80}
                    onBlur={async (e) => {
                      const name = e.target.value.trim();
                      if (!name || name === active.name) return;
                      try {
                        await updateProject(session, active.id, { name });
                        onChanged();
                      } catch (err) {
                        setError(err instanceof Error ? err.message : "Could not rename");
                      }
                    }}
                  />
                </div>

                <div className="field">
                  <label>{t("proj.instructions")}</label>
                  <textarea
                    defaultValue={active.instructions}
                    rows={5}
                    maxLength={8000}
                    placeholder="What every chat in this project should know or do."
                    onBlur={async (e) => {
                      const instructions = e.target.value;
                      if (instructions === active.instructions) return;
                      try {
                        await updateProject(session, active.id, { instructions });
                        onChanged();
                      } catch (err) {
                        setError(err instanceof Error ? err.message : "Could not save");
                      }
                    }}
                  />
                  <p className="hint">
                    Prepended to the system prompt of every chat in this project. Costs tokens on
                    every message.
                  </p>
                </div>

                <div className="field">
                  <label>{t("proj.files")}</label>
                  {files.length === 0 && <p className="hint">{t("proj.noFiles")}</p>}
                  <ul className="memory-list">
                    {files.map((f) => (
                      <li key={f.id}>
                        <span>
                          <strong>{f.name}</strong>
                          <br />
                          <span style={{ color: "var(--ink-500)", fontSize: 12 }}>
                            {f.content.length.toLocaleString()} chars
                          </span>
                        </span>
                        <button
                          className="icon-btn"
                          onClick={async () => {
                            try {
                              await deleteProjectFile(session, f.id);
                              setFiles((prev) => prev.filter((x) => x.id !== f.id));
                            } catch {
                              setError("Could not remove that file");
                            }
                          }}
                        >
                          <IconTrash size={13} />
                        </button>
                      </li>
                    ))}
                  </ul>

                  <div className="memory-add" style={{ marginTop: 8 }}>
                    <input
                      value={fileName}
                      placeholder="filename.md"
                      maxLength={120}
                      onChange={(e) => setFileName(e.target.value)}
                    />
                  </div>
                  <textarea
                    value={fileBody}
                    rows={4}
                    placeholder="Paste the file's text here."
                    onChange={(e) => setFileBody(e.target.value)}
                  />
                  <button
                    className="btn primary"
                    style={{ marginTop: 8 }}
                    disabled={!fileName.trim() || !fileBody.trim()}
                    onClick={async () => {
                      try {
                        const row = await addProjectFile(
                          session,
                          active.id,
                          fileName,
                          fileBody,
                        );
                        if (row) setFiles((prev) => [...prev, row]);
                        setFileName("");
                        setFileBody("");
                      } catch (err) {
                        setError(err instanceof Error ? err.message : "Could not add the file");
                      }
                    }}
                  >
                    Add file
                  </button>
                </div>

                <div className="field">
                  <button
                    className="btn ghost danger"
                    onClick={async () => {
                      if (!confirm(`Delete "${active.name}"? Its chats stay, but leave the project.`)) {
                        return;
                      }
                      try {
                        await deleteProject(session, active.id);
                        setSelected(null);
                        setFiles([]);
                        onChanged();
                      } catch (err) {
                        setError(err instanceof Error ? err.message : "Could not delete");
                      }
                    }}
                  >
                    Delete project
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        {error && <p className="projects-error">{error}</p>}
      </div>
    </div>
  );
}
