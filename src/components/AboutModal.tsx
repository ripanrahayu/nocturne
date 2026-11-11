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
      <div className="modal about" role="dialog" aria-modal="true" aria-label={t("about.dialogLabel")}>
        <div className="modal-head">
          <div className="modal-title">{t("about.title")}</div>
          <button className="icon-btn" onClick={onClose} aria-label={t("app.close")}>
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
              <div className="about-version">{t("about.version", { v: version })}</div>
            </div>
          </div>

          <p className="about-lede">{t("about.intro")}</p>

          <section className="about-section">
            <h3>{t("about.whereData")}</h3>
            <ul className="about-list">
              {/* Plain words, not browser jargon: "localStorage" and
                  "row-level security" mean nothing to the person reading this,
                  and this dialog is the only place that explains what leaves
                  the device. */}
              <li>{t("about.stays")}</li>
              <li>{t("about.sent")}</li>
              <li>
                {signedInEmail
                  ? t("about.syncedOn", { email: signedInEmail })
                  : syncConfigured
                    ? t("about.syncedOff")
                    : t("about.syncedNone")}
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
                <dd>{signedInEmail ?? t("about.noAccount")}</dd>
              </div>
            </dl>
          </section>

          <p className="about-foot">{t("about.footer")}</p>
        </div>
      </div>
    </div>
  );
}
