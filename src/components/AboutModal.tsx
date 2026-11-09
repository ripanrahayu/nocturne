import { t } from "../lib/i18n";
import { IconX } from "./Icons";

/**
 * About used to be a window.alert().
 *
 * An alert cannot scroll, cannot be copied and cannot be styled; worse, its text
 * still claimed Nocturne had "no servers, no accounts" long after sign-in sync
 * shipped. A dialog is not decoration here — it is the only place the app
 * explains what leaves the device, so it has to be accurate and readable.
 */
interface Props {
  version: string;
  signedInEmail: string | null;
  syncConfigured: boolean;
  providerLabel: string;
  modelLabel: string;
  onClose: () => void;
}

export function AboutModal({
  version,
  signedInEmail,
  syncConfigured,
  providerLabel,
  modelLabel,
  onClose,
}: Props) {
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal about" role="dialog" aria-modal="true" aria-label="About Nocturne">
        <div className="modal-head">
          <div className="modal-title">{t("about.title")}</div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <IconX size={17} />
          </button>
        </div>

        <div className="about-body">
          <div className="about-hero">
            <span className="about-mark" aria-hidden="true">
              N
            </span>
            <div>
              <div className="about-name">Nocturne</div>
              <div className="about-version">Version {version}</div>
            </div>
          </div>

          <p className="about-lede">
            A local-first chat client with branching conversations and a prompt library. Bring your
            own key, or use the built-in gateway.
          </p>

          <section className="about-section">
            <h3>{t("about.whereData")}</h3>
            <ul className="about-list">
              <li>
                <strong>Stays on this device.</strong> Conversations, prompts and API keys live in
                this browser's localStorage. Keys are never uploaded.
              </li>
              <li>
                <strong>Sent to your provider.</strong> The model you pick receives the messages of
                the conversation you are in, and nothing else.
              </li>
              <li>
                <strong>Synced, if signed in.</strong>{" "}
                {signedInEmail
                  ? `Conversations are synced to the Nocturne project for ${signedInEmail}, protected by row-level security.`
                  : syncConfigured
                    ? "Sign in to sync conversations. Without an account, nothing leaves this device except the chat request itself."
                    : "Sync is not configured in this build, so nothing leaves this device except the chat request itself."}
              </li>
            </ul>
          </section>

          <section className="about-section">
            <h3>{t("about.now")}</h3>
            <dl className="about-facts">
              <div>
                <dt>{t("about.provider")}</dt>
                <dd>{providerLabel}</dd>
              </div>
              <div>
                <dt>{t("about.model")}</dt>
                <dd>{modelLabel}</dd>
              </div>
              <div>
                <dt>{t("about.account")}</dt>
                <dd>{signedInEmail ?? "Not signed in"}</dd>
              </div>
            </dl>
          </section>

          <p className="about-foot">
            No analytics, no tracking, no third-party scripts. Built as a personal client, shared as
            is.
          </p>
        </div>
      </div>
    </div>
  );
}
