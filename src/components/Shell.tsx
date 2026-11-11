import { t } from "../lib/i18n";
import { useAvatar } from "../lib/avatar";
import { IconArtifact, IconChats, IconGear, IconHome } from "./Icons";

export type Screen = "dashboard" | "chat" | "artifacts" | "settings";

/** Initial-letter avatar, or the account's photo when one is set. */
export function Avatar({ userId, email, size = 30 }: { userId: string | null; email: string | null; size?: number }) {
  const photo = useAvatar(userId);
  const letter = (email ?? "?").trim().charAt(0).toUpperCase() || "?";
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }} aria-hidden="true">
      {photo ? <img src={photo} alt="" /> : letter}
    </span>
  );
}

/** The animated N mark: splash, dashboard and every tab change. */
export function LogoMark({ size = 72, loading = false, className = "" }: { size?: number; loading?: boolean; className?: string }) {
  return (
    <span
      className={`n-logo${loading ? " loading" : ""} ${className}`}
      style={{ width: size * 1.33, height: size * 1.33 }}
      aria-hidden="true"
    >
      <span className="n-logo-ring" />
      <span className="n-logo-mark" style={{ width: size, height: size, fontSize: size * 0.56, borderRadius: size * 0.3 }}>
        N
      </span>
    </span>
  );
}

/** Full-screen logo while the app or an account loads. */
export function Splash() {
  return (
    <div className="splash" aria-hidden="true">
      <LogoMark size={64} loading />
      <span className="splash-name">Nocturne</span>
    </div>
  );
}

interface TabBarProps {
  screen: Screen;
  artifactCount: number;
  onDashboard: () => void;
  onChats: () => void;
  onArtifacts: () => void;
  onSettings: () => void;
}

/** Bottom tabs, Telegram-style. Hidden inside an open chat. */
export function TabBar({ screen, artifactCount, onDashboard, onChats, onArtifacts, onSettings }: TabBarProps) {
  const tab = (id: Screen, label: string, icon: JSX.Element, onClick: () => void, badge?: number) => (
    <button
      className={`tab-item${screen === id ? " active" : ""}`}
      onClick={onClick}
      aria-current={screen === id ? "page" : undefined}
      data-tab={id}
    >
      <span className="tab-icon">
        {icon}
        {!!badge && <span className="tab-badge">{badge > 99 ? "99+" : badge}</span>}
      </span>
      <span className="tab-label">{label}</span>
    </button>
  );
  return (
    <nav className="tabbar" aria-label={t("tab.nav")}>
      {tab("dashboard", t("tab.dashboard"), <IconHome size={22} />, onDashboard)}
      {tab("chat", t("tab.chats"), <IconChats size={22} />, onChats)}
      {tab("artifacts", t("tab.artifacts"), <IconArtifact size={22} />, onArtifacts, artifactCount)}
      {tab("settings", t("tab.settings"), <IconGear size={22} />, onSettings)}
    </nav>
  );
}
