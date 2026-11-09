import { useEffect, useState } from "react";
import { t } from "../lib/i18n";
import { copyText } from "../lib/utils";
import type { SavedMessage } from "../lib/tree";
import { IconCopy, IconTrash } from "./Icons";

/**
 * Saved replies, in one list.
 *
 * The reason to save an answer is that it was worth keeping away from the
 * conversation it came from, so this list outlives those conversations: it names
 * which chat each came from rather than linking to it, because a link that 404s
 * after a delete is worse than no link.
 *
 * Saved text is copied, not referenced, so nothing here can disappear when a
 * thread is removed or a reply is regenerated.
 */
export function SavedModal({
  items,
  onClose,
  onDelete,
  onOpen,
}: {
  items: SavedMessage[];
  onClose: () => void;
  onDelete: (id: string) => void;
  /** Switch to the conversation it came from, when it still exists. */
  onOpen: (conversationId: string) => void;
}) {
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const preview = (s: string) => {
    const flat = s.replace(/\s+/g, " ").trim();
    return flat.length > 220 ? `${flat.slice(0, 220)}…` : flat;
  };

  return (
    <div className="modal-scrim" onClick={onClose}>
      <div className="modal saved-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{t("saved.title")}</h2>
          <button className="icon-btn" onClick={onClose} title={t("app.close")}>
            ✕
          </button>
        </div>

        <div className="modal-body saved-body">
          {items.length === 0 ? (
            <p className="saved-empty">{t("saved.empty")}</p>
          ) : (
            items.map((item) => (
              <div className="saved-item" key={item.id}>
                <div className="saved-meta">
                  <button
                    className="saved-from"
                    onClick={() => onOpen(item.conversationId)}
                    title={t("saved.goToChat")}
                  >
                    {item.conversationTitle || t("saved.untitled")}
                  </button>
                  <span className="saved-role">
                    {item.role === "user" ? t("app.you") : "Nocturne"}
                  </span>
                </div>
                <p className="saved-text">{preview(item.content)}</p>
                <div className="saved-actions">
                  <button
                    className="ghost-btn"
                    onClick={async () => {
                      await copyText(item.content);
                      setCopied(item.id);
                      setTimeout(() => setCopied(null), 1400);
                    }}
                  >
                    <IconCopy size={14} />
                    {copied === item.id ? t("reply.copied") : t("app.copy")}
                  </button>
                  <button
                    className="ghost-btn danger"
                    onClick={() => onDelete(item.id)}
                    title={t("saved.remove")}
                  >
                    <IconTrash size={14} />
                    {t("saved.remove")}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
