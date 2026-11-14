import type { ReactNode } from "react";
import { t } from "../lib/i18n";
import { GitHubMark } from "./GitHubConnect";
import { IconChart, IconChevron, IconGear, IconSlash, IconUser } from "./Icons";
import type { SettingsTab } from "./SettingsModal";

interface Props {
  email: string | null;
  onOpenAccount: () => void;
  onOpenSettings: (tab: SettingsTab) => void;
  onOpenLibrary: () => void;
  onOpenUsage: () => void;
  onOpenAbout: () => void;
}

/**
 * The Settings tab: the signed-in profile on top, then one row per place
 * the sidebar and menus used to hide. Every row opens the same modal that
 * always handled it — this page is a map, not a second implementation.
 */
export function SettingsHome({ email, onOpenAccount, onOpenSettings, onOpenLibrary, onOpenUsage, onOpenAbout }: Props) {
  const initial = (email?.trim()?.[0] ?? "N").toUpperCase();
  const rows: { key: string; icon: ReactNode; label: string; onClick: () => void }[] = [
    { key: "account", icon: <IconUser size={18} />, label: t("app.account"), onClick: onOpenAccount },
    { key: "github", icon: <GitHubMark size={18} />, label: "GitHub", onClick: onOpenAccount },
    { key: "library", icon: <IconSlash size={18} />, label: t("home.library"), onClick: onOpenLibrary },
    { key: "provider", icon: <IconGear size={18} />, label: t("tab.provider"), onClick: () => onOpenSettings("provider") },
    { key: "generation", icon: <IconGear size={18} />, label: t("tab.generation"), onClick: () => onOpenSettings("generation") },
    { key: "appearance", icon: <IconGear size={18} />, label: t("tab.appearance"), onClick: () => onOpenSettings("appearance") },
    { key: "memory", icon: <IconGear size={18} />, label: t("tab.memory"), onClick: () => onOpenSettings("memory") },
    { key: "data", icon: <IconGear size={18} />, label: t("tab.data"), onClick: () => onOpenSettings("data") },
    { key: "usage", icon: <IconChart size={18} />, label: t("home.usage"), onClick: onOpenUsage },
    { key: "about", icon: <span className="settings-row-mark">N</span>, label: t("app.about"), onClick: onOpenAbout },
  ];
  return (
    <section className="settings-home" aria-label={t("nav.settings")}>
      <div className="page-scroll">
        <div className="settings-profile">
          <span className="settings-avatar" aria-hidden="true">{initial}</span>
          <div className="settings-profile-text">
            <div className="settings-profile-name">Nocturne</div>
            <div className="settings-profile-email">{email ?? t("dash.settingsSub")}</div>
          </div>
        </div>
        <div className="settings-rows">
          {rows.map((r) => (
            <button key={r.key} className="settings-row" onClick={r.onClick}>
              <span className="settings-row-icon">{r.icon}</span>
              <span className="settings-row-label">{r.label}</span>
              <span className="chev-right">
                <IconChevron size={16} />
              </span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
