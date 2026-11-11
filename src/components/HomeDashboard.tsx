import { useEffect, useState, type ReactNode } from "react";
import { t } from "../lib/i18n";
import { IconCard, IconChart, IconPlus, IconSlash } from "./Icons";
import { LogoMark } from "./Shell";

interface Props {
  email: string | null;
  /** true while the account's chats are still being fetched */
  loading: boolean;
  onNewChat: () => void;
  onLibrary: () => void;
  onBilling: () => void;
  onUsage: () => void;
  /** the chat history, rendered under the shortcuts */
  children?: ReactNode;
}

/** The dashboard tab: one big way to start, three small shortcuts, then history. */
export function HomeDashboard({ email, loading, onNewChat, onLibrary, onBilling, onUsage, children }: Props) {
  // A short minimum, so the logo animation reads as loading rather than a flicker.
  const [warm, setWarm] = useState(true);
  useEffect(() => {
    const id = window.setTimeout(() => setWarm(false), 900);
    return () => window.clearTimeout(id);
  }, []);
  const busy = loading || warm;
  const name = email ? email.split("@")[0] : null;

  return (
    <section className="home screen" aria-label={t("home.title")}>
      <div className="home-hero">
        <div className={`home-logo${busy ? " loading" : ""}`}>
          <LogoMark size={64} loading={busy} />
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
            <IconCard size={16} />
            {t("dash.billing")}
          </button>
          <button className="home-nav-btn" onClick={onUsage}>
            <IconChart size={16} />
            {t("home.usage")}
          </button>
        </nav>
      </div>
      {children}
    </section>
  );
}
