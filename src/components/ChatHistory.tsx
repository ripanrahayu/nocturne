import { useState } from "react";
import type { Conversation } from "../lib/types";
import { relativeTime } from "../lib/utils";
import { t } from "../lib/i18n";
import { IconEdit, IconPin, IconSearch, IconTrash } from "./Icons";

export interface ChatState {
  label: string;
  /** running | thinking | done | failed | stopped | idle */
  kind: string;
}

interface Props {
  conversations: Conversation[];
  stateOf: (c: Conversation) => ChatState;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onTogglePin: (id: string) => void;
}

/** Chat history on the dashboard: title, and under it what that chat is doing. */
export function ChatHistory({ conversations, stateOf, onSelect, onDelete, onRename, onTogglePin }: Props) {
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [actionsFor, setActionsFor] = useState<string | null>(null);

  const needle = query.trim().toLowerCase();
  // Empty chats are not history; they are drafts waiting for a first message.
  const list = conversations
    .filter((c) => Object.keys(c.messages).length > 0)
    .filter(
      (c) =>
        !needle ||
        c.title.toLowerCase().includes(needle) ||
        Object.values(c.messages).some((m) => m.content.toLowerCase().includes(needle)),
    )
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt);

  const commitRename = () => {
    if (editingId && draft.trim()) onRename(editingId, draft.trim());
    setEditingId(null);
  };

  return (
    <section className="history" aria-label={t("dash.history")}>
      <div className="history-head">
        <span className="history-title">{t("dash.history")}</span>
      </div>
      {conversations.some((c) => Object.keys(c.messages).length > 0) && (
        <div className="conv-search history-search">
          <IconSearch size={14} />
          <input
            type="search"
            value={query}
            placeholder={t("app.search")}
            aria-label={t("app.search")}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setQuery("")}
          />
        </div>
      )}
      {list.length === 0 ? (
        <p className="history-empty">{needle ? t("app.searchEmpty") : t("dash.historyEmpty")}</p>
      ) : (
        <ul className="history-list">
          {list.map((conv) => {
            const state = stateOf(conv);
            return (
              <li key={conv.id} className="history-row">
                {editingId === conv.id ? (
                  <input
                    className="input"
                    autoFocus
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onBlur={commitRename}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitRename();
                      if (e.key === "Escape") setEditingId(null);
                    }}
                  />
                ) : (
                  <>
                    <button className="conv-item history-item" onClick={() => onSelect(conv.id)}>
                      <span className="history-line">
                        {conv.pinned && <IconPin size={12} className="conv-pin" />}
                        <span className="conv-title">{conv.title}</span>
                        <span className="conv-time">{relativeTime(conv.updatedAt)}</span>
                      </span>
                      <span className={`history-state k-${state.kind}`}>
                        <i aria-hidden="true" />
                        {state.label}
                      </span>
                    </button>
                    <button
                      className="history-more"
                      aria-label={t("app.more")}
                      aria-expanded={actionsFor === conv.id}
                      onClick={() => setActionsFor((v) => (v === conv.id ? null : conv.id))}
                    >
                      ⋯
                    </button>
                    {actionsFor === conv.id && (
                      <div className="history-actions">
                        <button
                          onClick={() => {
                            setActionsFor(null);
                            setEditingId(conv.id);
                            setDraft(conv.title);
                          }}
                        >
                          <IconEdit size={14} />
                          {t("app.rename")}
                        </button>
                        <button
                          onClick={() => {
                            setActionsFor(null);
                            onTogglePin(conv.id);
                          }}
                        >
                          <IconPin size={14} />
                          {conv.pinned ? t("app.unpin") : t("app.pin")}
                        </button>
                        <button
                          className="danger"
                          onClick={() => {
                            setActionsFor(null);
                            if (confirm(`${t("app.delete")} "${conv.title}"?`)) onDelete(conv.id);
                          }}
                        >
                          <IconTrash size={14} />
                          {t("app.delete")}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
