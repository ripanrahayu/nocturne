import { useState } from "react";
import type { Conversation } from "../lib/types";
import { relativeTime } from "../lib/utils";
import {
  IconChevron,
  IconEdit,
  IconGear,
  IconPin,
  IconPlus,
  IconSpark,
  IconTrash,
} from "./Icons";
import { formatCost, formatTokens } from "../lib/utils";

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
}

function groupLabel(ts: number): string {
  const now = new Date();
  const d = new Date(ts);
  const sameDay = now.toDateString() === d.toDateString();
  if (sameDay) return "Today";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (yesterday.toDateString() === d.toDateString()) return "Yesterday";
  const days = (now.getTime() - ts) / 86_400_000;
  if (days < 7) return "Previous 7 days";
  if (days < 30) return "Previous 30 days";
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
}: Props) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const sorted = [...conversations].sort((a, b) => {
    if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt - a.updatedAt;
  });

  const groups: { label: string; items: Conversation[] }[] = [];
  for (const conv of sorted) {
    const label = conv.pinned ? "Pinned" : groupLabel(conv.updatedAt);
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
        New chat
      </button>

      <div className="conv-list">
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
                    <button
                      className={`conv-item${conv.id === currentId ? " active" : ""}`}
                      onClick={() => onSelect(conv.id)}
                      onDoubleClick={() => {
                        setEditingId(conv.id);
                        setDraft(conv.title);
                      }}
                    >
                      {conv.pinned && <IconPin size={12} className="conv-pin" />}
                      <span className="conv-title">{conv.title}</span>
                      <span className="conv-time">{relativeTime(conv.updatedAt)}</span>
                    </button>
                    <div className="conv-actions">
                      <button
                        className="icon-btn-sm"
                        title="Rename"
                        onClick={() => {
                          setEditingId(conv.id);
                          setDraft(conv.title);
                        }}
                      >
                        <IconEdit size={13} />
                      </button>
                      <button
                        className="icon-btn-sm"
                        title={conv.pinned ? "Unpin" : "Pin"}
                        onClick={() => onTogglePin(conv.id)}
                      >
                        <IconPin size={13} />
                      </button>
                      <button
                        className="icon-btn-sm"
                        title="Delete"
                        onClick={() => {
                          const count = Object.keys(conv.messages).length;
                          if (count === 0 || confirm(`Delete "${conv.title}"?`)) {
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
              <span>Session tokens</span>
              <strong>
                {formatTokens(totalUsage.inputTokens + totalUsage.outputTokens)}
              </strong>
            </div>
            <div className="usage-row">
              <span>Est. cost</span>
              <strong>{formatCost(totalUsage.costUsd)}</strong>
            </div>
          </div>
        )}
        <button className="foot-btn" onClick={onOpenPresets}>
          <IconSpark size={15} />
          Prompt library
          {presetCount > 0 && (
            <span style={{ marginLeft: "auto", color: "var(--ink-500)", fontSize: 12 }}>
              {presetCount}
            </span>
          )}
        </button>
        <button className="foot-btn" onClick={onOpenSettings}>
          <IconGear size={15} />
          Settings
        </button>
        <button
          className="foot-btn"
          onClick={() =>
            alert(
              "Nocturne — a local-first chat client.\n\n" +
                "Everything (chats, keys, settings) lives in this browser's localStorage. " +
                "No servers, no accounts, no telemetry. Your API key is sent only to the " +
                "provider you configure.",
            )
          }
        >
          <IconSpark size={15} />
          About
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
