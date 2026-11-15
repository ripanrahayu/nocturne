import { useEffect, useState } from "react";
import { t } from "../lib/i18n";
import { PROVIDERS } from "../lib/providers";
import type { ProviderId } from "../lib/types";

interface Props {
  email: string | null;
  /** true while the account's chats are still being fetched */
  loading: boolean;
  /** the account's chosen provider, shown on the status card */
  providerId: ProviderId;
  /** false only when the account has never picked a provider */
  providerChosen: boolean;
  chatCount: number;
  artifactCount: number;
  promptCount: number;
}

/** The greeting follows the clock: pagi / siang / sore / malam. */
function greetKey(hour: number): string {
  if (hour >= 5 && hour < 11) return "home.greetMorning";
  if (hour >= 11 && hour < 15) return "home.greetMidday";
  if (hour >= 15 && hour < 19) return "home.greetEvening";
  return "home.greetNight";
}

/**
 * The Dashboard tab: a compact brand in the top-left corner, a greeting that
 * follows the time of day, and a premium status card — who is signed in,
 * which provider answers, whether everything is ready — over a thin strip of
 * counts. The way in (Chat baru and the shortcuts) used to live here; the
 * owner's stage-2.2 verdict moved it to the Obrolan tab, above the history,
 * and asked for this page to feel premium instead of busy.
 */
export function HomeDashboard({
  email,
  loading,
  providerId,
  providerChosen,
  chatCount,
  artifactCount,
  promptCount,
}: Props) {
  // A short minimum, so the mark's loading pulse reads as loading rather than a flicker.
  const [warm, setWarm] = useState(true);
  useEffect(() => {
    const id = window.setTimeout(() => setWarm(false), 900);
    return () => window.clearTimeout(id);
  }, []);
  const busy = loading || warm;
  const name = email ? email.split("@")[0] : null;
  const greet = t(greetKey(new Date().getHours()));
  const provider = PROVIDERS[providerId];
  const chip =
    providerId === "river" ? `${provider.label} — ${t("set.riverOwnerOnly")}` : provider.label;

  return (
    <section className="home dash-home" aria-label={t("home.title")}>
      <div className="home-scroll dash-scroll">
        <header className="dash-brand">
          <span className={`dash-mark${busy ? " loading" : ""}`} aria-hidden="true">
            N
          </span>
          <span className="dash-word">Nocturne</span>
        </header>
        <p className="home-sub dash-greet" role="status" aria-live="polite">
          {busy ? t("home.loading") : name ? `${greet}, ${name}` : greet}
        </p>
        {!busy && <p className="dash-startq">{t("home.startQ")}</p>}

        <div className="dash-card-wrap">
          <div className="dash-card">
            <div className="dash-card-name">{name ?? "—"}</div>
            <div className="dash-card-mail">{email ?? ""}</div>
            <div className="dash-card-row">
              <span className="dash-chip">{chip}</span>
              <span className={`dash-ready${providerChosen ? "" : " setup"}`}>
                <span className="dash-ready-dot" aria-hidden="true" />
                {providerChosen ? t("dash.cardReady") : t("dash.cardSetup")}
              </span>
            </div>
          </div>
        </div>

        <div className="dash-stats">
          <div className="dash-stat">
            <b>{chatCount}</b>
            <span>{t("nav.chat")}</span>
          </div>
          <div className="dash-stat">
            <b>{artifactCount}</b>
            <span>{t("nav.artifacts")}</span>
          </div>
          <div className="dash-stat">
            <b>{promptCount}</b>
            <span>{t("dash.statPrompts")}</span>
          </div>
        </div>
      </div>
    </section>
  );
}
