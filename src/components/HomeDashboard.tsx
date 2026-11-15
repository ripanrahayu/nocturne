import { useEffect, useState } from "react";
import { t } from "../lib/i18n";
import { IconChart, IconPlus, IconSlash, IconSpark } from "./Icons";

interface Props {
  email: string | null;
  /** true while the account's chats are still being fetched */
  loading: boolean;
  onNewChat: () => void;
  onLibrary: () => void;
  onBilling: () => void;
  onUsage: () => void;
}

/**
 * The Dashboard tab: a compact brand in the top-left corner, a greeting,
 * one big way to start, three small ones around it. The chat history used
 * to live here under the buttons; the owner's verdict was that it made the
 * page feel crowded, so the list moved to the Obrolan tab where it belongs
 * and this page is just the doorway.
 */
export function HomeDashboard({ email, loading, onNewChat, onLibrary, onBilling, onUsage }: Props) {
  // A short minimum, so the mark's loading pulse reads as loading rather than a flicker.
  const [warm, setWarm] = useState(true);
  useEffect(() => {
    const id = window.setTimeout(() => setWarm(false), 900);
    return () => window.clearTimeout(id);
  }, []);
  const busy = loading || warm;
  const name = email ? email.split("@")[0] : null;

  return (
    <section className="home dash-home" aria-label={t("home.title")}>
      <div className="home-scroll dash-scroll">
        <header className="dash-brand">
          <span className={`dash-mark${busy ? " loading" : ""}`} aria-hidden="true">
            N
          </span>
          <span className="dash-word">Nocturne</span>
        </header>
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
      </div>
    </section>
  );
}
