import { useEffect, useMemo, useState } from "react";
import { t, getLang } from "../lib/i18n";
import type { Conversation } from "../lib/types";
import { IconChart, IconPencil, IconPin, IconPlus, IconSearch, IconSlash, IconSpark, IconTrash } from "./Icons";

interface Props {
  email: string | null;
  /** true while the account's chats are still being fetched */
  loading: boolean;
  onNewChat: () => void;
  onLibrary: () => void;
  onBilling: () => void;
  onUsage: () => void;
  conversations: Conversation[];
  /** the conversation currently streaming a reply, shown as Running */
  runningId: string | null;
  onSelectChat: (id: string) => void;
  onDeleteChat: (id: string) => void;
  onTogglePin: (id: string) => void;
  onRenameChat: (id: string, title: string) => void;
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
 * The Dashboard tab: greeting and splash mark on top, one big way to start,
 * three small ones around it, then the chat history with live status — the
 * list that used to live in the sidebar, with its search kept.
 */
export function HomeDashboard({
  email,
  loading,
  onNewChat,
  onLibrary,
  onBilling,
  onUsage,
  conversations,
  runningId,
  onSelectChat,
  onDeleteChat,
  onTogglePin,
  onRenameChat,
}: Props) {
  // A short minimum, so the logo animation reads as loading rather than a flicker.
  const [warm, setWarm] = useState(true);
  useEffect(() => {
    const id = window.setTimeout(() => setWarm(false), 900);
    return () => window.clearTimeout(id);
  }, []);
  const busy = loading || warm;
  const name = email ? email.split("@")[0] : null;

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
    <section className="home" aria-label={t("home.title")}>
      <div className="home-scroll">
        <div className={`home-logo${busy ? " loading" : ""}`} aria-hidden="true">
          <span className="home-ring" />
          <span className="home-mark">N</span>
        </div>
        <div className="home-name">Nocturne</div>
        <p className="home-sub" role="status" aria-live="polite">
          {busy ? t("home.loading") : name ? t("home.hello", { name }) : t("home.helloAnon")}
        </p>

        <button className="home-new" onClick={onNewChat}>
          <IconPlus size={20} />
          {t("app.newChat")}
        </button>

        <nav className="home-nav" aria-label={t("home.nav")}>
          <button className="home-nav-btn" onClick={onLibrary}>
            <IconSlash size={16} />
            {t("home.library")}
          </button>
          <button className="home-nav-btn" onClick={onBilling}>
            <IconSpark size={16} />
            {t("dash.billing")}
          </button>
          <button className="home-nav-btn" onClick={onUsage}>
            <IconChart size={16} />
            {t("home.usage")}
          </button>
        </nav>

        <div className="dash-history">
          <h2 className="dash-history-title">{t("dash.history")}</h2>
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
      </div>
    </section>
  );
}
