import { useMemo, useState } from "react";
import { t, getLang } from "../lib/i18n";
import type { Conversation } from "../lib/types";
import { IconChart, IconPencil, IconPin, IconPlus, IconSearch, IconSlash, IconSpark, IconTrash } from "./Icons";

interface Props {
  conversations: Conversation[];
  /** the conversation currently streaming a reply, shown as Running */
  runningId: string | null;
  onSelectChat: (id: string) => void;
  onDeleteChat: (id: string) => void;
  onTogglePin: (id: string) => void;
  onRenameChat: (id: string, title: string) => void;
  onNewChat: () => void;
  onLibrary: () => void;
  onBilling: () => void;
  onUsage: () => void;
}

/** "12 Nov, 04.12" in the app's language — a history row needs a when, not a timestamp. */
function whenLabel(ts: number): string {
  const d = new Date(ts);
  const day = d.toLocaleDateString(getLang() === "id" ? "id-ID" : "en-GB", {
    day: "numeric",
    month: "short",
  });
  const time = d.toLocaleTimeString(getLang() === "id" ? "id-ID" : "en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });
  return `${day}, ${time}`;
}

/**
 * The Obrolan tab's root: the chat history itself — search on top, then the
 * list with live status. It lived on the Dashboard in the first tab build;
 * the owner's verdict was that the Dashboard felt crowded and a chat tab
 * should open on the chats, so the list moved here. In stage 2.2 the way in
 * moved here too: a slim Chat baru and the three shortcut buttons sit above
 * the search, smaller than the Dashboard's old doorway, and the Dashboard
 * became a status page. Tapping a row opens that conversation over this list.
 */
export function ChatListHome({
  conversations,
  runningId,
  onSelectChat,
  onDeleteChat,
  onTogglePin,
  onRenameChat,
  onNewChat,
  onLibrary,
  onBilling,
  onUsage,
}: Props) {
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const history = useMemo(() => {
    const q = query.trim().toLowerCase();
    return conversations
      .filter((c) => !q || c.title.toLowerCase().includes(q))
      .slice()
      .sort((a, b) => Number(b.pinned ?? false) - Number(a.pinned ?? false) || b.updatedAt - a.updatedAt);
  }, [conversations, query]);

  return (
    <section className="chatlist-home" aria-label={t("nav.chat")}>
      <div className="page-scroll">
        <h1 className="page-title">{t("dash.history")}</h1>
        <div className="chatlist-actions">
          <button className="home-new chatlist-new" onClick={onNewChat}>
            <IconPlus size={17} />
            {t("app.newChat")}
          </button>
          <nav className="home-nav chatlist-nav" aria-label={t("home.nav")}>
            <button className="home-nav-btn" onClick={onLibrary}>
              <IconSlash size={15} />
              {t("home.library")}
            </button>
            <button className="home-nav-btn" onClick={onBilling}>
              <IconSpark size={15} />
              {t("dash.billing")}
            </button>
            <button className="home-nav-btn" onClick={onUsage}>
              <IconChart size={15} />
              {t("home.usage")}
            </button>
          </nav>
        </div>
        <label className="dash-search">
          <IconSearch size={15} />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("dash.search")}
            aria-label={t("dash.search")}
          />
        </label>
        {history.length === 0 ? (
          <p className="dash-empty">{query ? t("dash.noResults") : t("dash.noChats")}</p>
        ) : (
          <ul className="dash-list">
            {history.map((c) => {
              const running = runningId === c.id;
              return (
                <li key={c.id} className="dash-row">
                  {editingId === c.id ? (
                    <input
                      className="dash-row-edit"
                      value={editText}
                      autoFocus
                      onChange={(e) => setEditText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          onRenameChat(c.id, editText.trim() || c.title);
                          setEditingId(null);
                        }
                        if (e.key === "Escape") setEditingId(null);
                      }}
                      onBlur={() => {
                        onRenameChat(c.id, editText.trim() || c.title);
                        setEditingId(null);
                      }}
                      aria-label={t("app.rename")}
                    />
                  ) : (
                    <button className="dash-row-main" onClick={() => onSelectChat(c.id)}>
                      <span className="dash-row-title">
                        {c.pinned && <IconPin size={13} />}
                        {c.title}
                      </span>
                      <span className={`dash-row-status${running ? " running" : ""}`}>
                        {running ? (
                          <>
                            <span className="dash-dot" aria-hidden="true" />
                            {t("dash.running")}
                          </>
                        ) : (
                          `${t("dash.done")} · ${whenLabel(c.updatedAt)}`
                        )}
                      </span>
                    </button>
                  )}
                  <button
                    className="icon-btn dash-row-act"
                    onClick={() => {
                      setEditingId(c.id);
                      setEditText(c.title);
                    }}
                    title={t("app.rename")}
                  >
                    <IconPencil size={15} />
                  </button>
                  <button
                    className={`icon-btn dash-row-act${c.pinned ? " active" : ""}`}
                    onClick={() => onTogglePin(c.id)}
                    title={t("app.pin")}
                    aria-pressed={!!c.pinned}
                  >
                    <IconPin size={15} />
                  </button>
                  <button
                    className="icon-btn dash-row-act"
                    onClick={() => {
                      // The sidebar asked before destroying a chat with
                      // messages in it; an empty one goes without a prompt.
                      if (Object.keys(c.messages).length === 0 || confirm(`${t("app.delete")} "${c.title}"?`)) {
                        onDeleteChat(c.id);
                      }
                    }}
                    title={t("app.delete")}
                  >
                    <IconTrash size={15} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
