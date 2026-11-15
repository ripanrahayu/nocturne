import type { ComponentType } from "react";
import { t } from "../lib/i18n";
import { IconArtifact, IconGear, IconPencil, IconSpark } from "./Icons";

export type TabId = "dashboard" | "chat" | "artifacts" | "settings";

const TABS: { id: TabId; icon: ComponentType<{ size?: number }>; labelKey: string }[] = [
  { id: "dashboard", icon: IconSpark, labelKey: "nav.dashboard" },
  { id: "chat", icon: IconPencil, labelKey: "nav.chat" },
  { id: "artifacts", icon: IconArtifact, labelKey: "nav.artifacts" },
  { id: "settings", icon: IconGear, labelKey: "nav.settings" },
];

/**
 * The bottom tab bar that replaced the sidebar: four destinations, always
 * in thumb reach. "Chat" is a place — tapping it opens the chat list; a
 * new conversation starts from the list's own button, not from the tab.
 * The chat tab carries a Telegram-style badge counting agent replies that
 * finished while the user was elsewhere and have not been opened yet, so
 * an unread answer is visible from anywhere in the app — and stays visible
 * until its chat is opened.
 */
export function TabBar({
  tab,
  onTab,
  chatBadge = 0,
}: {
  tab: TabId;
  onTab: (tab: TabId) => void;
  /** conversations streaming a reply right now; 0 hides the badge */
  chatBadge?: number;
}) {
  return (
    <nav className="tabbar" aria-label="Nocturne">
      {TABS.map(({ id, icon: Icon, labelKey }) => (
        <button
          key={id}
          className={`tabbar-btn${tab === id ? " active" : ""}`}
          onClick={() => onTab(id)}
          aria-current={tab === id ? "page" : undefined}
        >
          <span className="tabbar-icon">
            <Icon size={21} />
            {id === "chat" && chatBadge > 0 && (
              <span className="tabbar-badge" aria-hidden="true">
                {chatBadge}
              </span>
            )}
          </span>
          <span className="tabbar-label">{t(labelKey)}</span>
        </button>
      ))}
    </nav>
  );
}
