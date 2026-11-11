import { useState } from "react";
import type { Conversation } from "../lib/types";
import { relativeTime } from "../lib/utils";
import {
  IconChevron,
  IconEdit,
  IconGear,
  IconPin,
  IconPlus,
  IconSearch,
  IconSpark,
  IconTrash,
} from "./Icons";
import { formatCost, formatTokens } from "../lib/utils";
import { t } from "../lib/i18n";

interface Props {
  conversations: Conversation[];
  currentId: string | null;
  collapsed: boolean;
  totalUsage: { inputTokens: number; outputTokens: number; costUsd: number };
  presetCount: number;
  onNew: () => void;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onTogglePin: (id: string) => void;
  onOpenSettings: () => void;
  onOpenPresets: () => void;
  onOpenUsage: () => void;
  onOpenAbout: () => void;
  onOpenAccount: () => void;
  /** null when signed out; the footer then offers a way in */
  accountEmail: string | null;
}

function groupLabel(ts: number): string {
  const now = new Date();
  const d = new Date(ts);
  const sameDay = now.toDateString() === d.toDateString();
  if (sameDay) return t("group.today");
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (yesterday.toDateString() === d.toDateString()) return t("group.yesterday");
  const days = (now.getTime() - ts) / 86_400_000;
  if (days < 7) return t("group.week");
  if (days < 30) return t("group.month");
  return d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

export function Sidebar({
  conversations,
  currentId,
  collapsed,
  totalUsage,
  presetCount,
  onNew,
  onSelect,
  onDelete,
  onRename,
  onTogglePin,
  onOpenSettings,
  onOpenPresets,
  onOpenUsage,
  onOpenAbout,
  onOpenAccount,
  accountEmail,
}: Props) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  /**
   * Sidebar search.
   *
   * It matches the title and the text of every message in the conversation, not
   * just titles: people remember what they asked far more often than the
   * auto-title the app chose for it.
   */
  const [query, setQuery] = useState("");

  const needle = query.trim().toLowerCase();
  const matches = needle
    ? conversations.filter((c) => {
        if (c.title.toLowerCase().includes(needle)) return true;
        return Object.values(c.messages).some((m) =>
          m.content.toLowerCase().includes(needle),
        );
      })
    : conversations;

  const sorted = [...matches].sort((a, b) => {
    if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt - a.updatedAt;
  });

  const groups: { label: string; items: Conversation[] }[] = [];
  for (const conv of sorted) {
    // While searching, the date groups are noise: a flat result list is easier
    // to scan than "Today / Yesterday / Previous 7 days" with one hit each.
    const label = needle ? t("group.results") : conv.pinned ? t("group.pinned") : groupLabel(conv.updatedAt);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(conv);
    else groups.push({ label, items: [conv] });
  }

  const commitRename = () => {
    if (editingId && draft.trim()) onRename(editingId, draft.trim());
    setEditingId(null);
  };

  return (
    <aside className={`sidebar${collapsed ? " collapsed" : ""}`}>
      <div className="sidebar-head">
        <div className="brand">
          <div className="brand-mark">N</div>
          <div className="brand-name">Nocturne</div>
        </div>
      </div>

      <button className="new-chat-btn" onClick={onNew}>
        <IconPlus size={15} />
        {t("app.newChat")}
      </button>

      <div className="conv-search">
        <IconSearch size={14} />
        <input
          type="search"
          value={query}
          placeholder={t("app.search")}
          aria-label={t("app.search")}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setQuery("");
          }}
        />
        {query && (
          <button className="conv-search-clear" aria-label={t("app.clearSearch")} onClick={() => setQuery("")}>
            ×
          </button>
        )}
      </div>

      <div className="conv-list">
        {needle && groups.length === 0 && (
          <div className="conv-empty">{t("app.searchEmpty")}</div>
        )}
        {groups.map((group) => (
          <div key={group.label}>
            <div className="conv-group-label">{group.label}</div>
            {group.items.map((conv) => (
              <div key={conv.id} className="conv-row">
                {editingId === conv.id ? (
                  <input
                    className="input mono"
                    autoFocus
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onBlur={commitRename}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitRename();
                      if (e.key === "Escape") setEditingId(null);
                    }}
                    style={{ marginBottom: 4 }}
                  />
                ) : (
                  <>
                    <div
                      className={`conv-item${conv.id === currentId ? " active" : ""}`}
                      role="button"
                      tabIndex={0}
                      aria-current={conv.id === currentId ? "true" : undefined}
                      onClick={() => onSelect(conv.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onSelect(conv.id);
                        }
                      }}
                      onDoubleClick={() => {
                        setEditingId(conv.id);
                        setDraft(conv.title);
                      }}
                    >
                      {conv.pinned && <IconPin size={12} className="conv-pin" />}
                      <span className="conv-title">{conv.title}</span>
                      <span className="conv-time">{relativeTime(conv.updatedAt)}</span>
                    </div>
                    <div
                      className="conv-actions"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        className="icon-btn-sm"
                        title={t("app.rename")}
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingId(conv.id);
                          setDraft(conv.title);
                        }}
                      >
                        <IconEdit size={13} />
                      </button>
                      <button
                        className="icon-btn-sm"
                        title={conv.pinned ? t("app.unpin") : t("app.pin")}
                        onClick={(e) => {
                          e.stopPropagation();
                          onTogglePin(conv.id);
                        }}
                      >
                        <IconPin size={13} />
                      </button>
                      <button
                        className="icon-btn-sm"
                        title={t("app.delete")}
                        onClick={(e) => {
                          e.stopPropagation();
                          const count = Object.keys(conv.messages).length;
                          // An empty chat has nothing to lose.
                          if (count === 0 || confirm(`${t("app.delete")} "${conv.title}"?`)) {
                            onDelete(conv.id);
                          }
                        }}
                      >
                        <IconTrash size={13} />
                      </button>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        ))}
      </div>

      <div className="sidebar-foot">
        {totalUsage.inputTokens + totalUsage.outputTokens > 0 && (
          <div className="usage-card">
            <div className="usage-row">
              <span>{t("app.sessionTokens")}</span>
              <strong>
                {formatTokens(totalUsage.inputTokens + totalUsage.outputTokens)}
              </strong>
            </div>
            <div className="usage-row">
              <span>{t("app.estCost")}</span>
              <strong>{formatCost(totalUsage.costUsd)}</strong>
            </div>
          </div>
        )}
        <button className="foot-btn account-btn" onClick={onOpenAccount}>
          <span className="account-dot" data-on={accountEmail ? "yes" : "no"} />
          {accountEmail ? (
            <span className="account-label" title={accountEmail}>
              {accountEmail}
            </span>
          ) : (
            <span className="account-label">{t("app.signIn")}</span>
          )}
        </button>
        <button className="foot-btn" onClick={onOpenPresets}>
          <IconSpark size={15} />
          {t("app.promptLibrary")}
          {presetCount > 0 && (
            <span style={{ marginLeft: "auto", color: "var(--ink-500)", fontSize: 12 }}>
              {presetCount}
            </span>
          )}
        </button>
        <button className="foot-btn" onClick={onOpenSettings}>
          <IconGear size={15} />
          {t("app.settings")}
        </button>
        <button className="foot-btn" onClick={onOpenUsage}>
          <IconSpark size={15} />
          {t("app.usage")}
        </button>
        <button className="foot-btn" onClick={onOpenAbout}>
          <IconSpark size={15} />
          {t("app.about")}
        </button>
        <div style={{ height: 4 }} />
        <div className="foot-btn" style={{ fontSize: 11.5, color: "var(--ink-500)", cursor: "default" }}>
          <IconChevron size={12} />
          v0.1.0
        </div>
      </div>
    </aside>
  );
}
