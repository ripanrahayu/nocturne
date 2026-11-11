import { useEffect, useState } from "react";
import { t } from "../lib/i18n";
import { IconChart, IconGear, IconPlus, IconSlash } from "./Icons";

interface Props {
  email: string | null;
  /** true while the account's chats are still being fetched */
  loading: boolean;
  onNewChat: () => void;
  onLibrary: () => void;
  onSettings: () => void;
  onUsage: () => void;
}

/** First screen after signing in: one big way to start, three small ones around it. */
export function HomeDashboard({ email, loading, onNewChat, onLibrary, onSettings, onUsage }: Props) {
  // A short minimum, so the logo animation reads as loading rather than a flicker.
  const [warm, setWarm] = useState(true);
  useEffect(() => {
    const id = window.setTimeout(() => setWarm(false), 900);
    return () => window.clearTimeout(id);
  }, []);
  const busy = loading || warm;
  const name = email ? email.split("@")[0] : null;

  return (
    <section className="home" aria-label={t("home.title")}>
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
        <button className="home-nav-btn" onClick={onSettings}>
          <IconGear size={16} />
          {t("home.settings")}
        </button>
        <button className="home-nav-btn" onClick={onUsage}>
          <IconChart size={16} />
          {t("home.usage")}
        </button>
      </nav>
    </section>
  );
}
