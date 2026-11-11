import { useState } from "react";
import type { Plan } from "../lib/sync";
import { FREE_LIMIT } from "../lib/sync";
import { IconX } from "./Icons";
import { t } from "../lib/i18n";
import { SecretInput } from "./SecretInput";
import { GitHubConnect } from "./GitHubConnect";

export interface AccountUI {
  configured: boolean;
  onChange: (open: boolean) => void;
  onGoogle: () => void;
  onSignIn: (email: string, password: string) => Promise<void>;
  onSignUp: (email: string, password: string) => Promise<boolean>;
  onSignOut: () => void;
}

interface Props {
  configured: boolean;
  email: string | null;
  plan: Plan;
  syncLabel: string;
  error: string | null;
  onGoogle: () => void;
  onSignIn: (email: string, password: string) => Promise<void>;
  onSignUp: (email: string, password: string) => Promise<boolean>;
  onSignOut: () => void;
  onSyncNow: () => void;
  onClose: () => void;
}

export function AccountModal({
  configured,
  email,
  plan,
  syncLabel,
  error,
  onGoogle,
  onSignIn,
  onSignUp,
  onSignOut,
  onSyncNow,
  onClose,
}: Props) {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [mail, setMail] = useState("");
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const submit = async () => {
    if (!mail.trim() || pass.length < 6) {
      setMessage(t("acct.needBoth"));
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      if (mode === "signin") {
        await onSignIn(mail.trim(), pass);
        onClose();
      } else {
        const ok = await onSignUp(mail.trim(), pass);
        if (ok) onClose();
        else setMessage(t("acct.checkInbox"));
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : t("error.generic"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" style={{ maxWidth: 470 }}>
        <div className="modal-head">
          <div className="modal-title">{email ? t("app.account") : t("app.signIn")}</div>
          <button className="icon-btn" onClick={onClose} aria-label={t("app.close")}>
            <IconX size={17} />
          </button>
        </div>

        <div className="modal-body">
          {!configured ? (
            <div className="hint" style={{ lineHeight: 1.65 }}>
              {t("acct.noSync1")} <code>supabase/schema.sql</code> {t("acct.noSync2")}{" "}
              <code>src/lib/supabase.ts</code>.
              <br />
              <br />
              {t("acct.noSync3")}
            </div>
          ) : email ? (
            <>
              <div className="field">
                <label>{t("acct.signedInAs")}</label>
                <div className="input" style={{ display: "flex", alignItems: "center" }}>
                  {email}
                </div>
              </div>
              <div className="field">
                <label>{t("acct.plan")}</label>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span
                    className="pill"
                    style={{
                      background: plan.tier === "pro" ? "var(--ember-dim)" : "var(--ink-850)",
                      color: plan.tier === "pro" ? "var(--ember)" : "var(--ink-300)",
                    }}
                  >
                    {plan.tier === "pro" ? t("acct.pro") : t("acct.free")}
                  </span>
                  <span className="hint">
                    {plan.tier === "pro"
                      ? plan.until
                        ? t("acct.until", { date: new Date(plan.until).toLocaleDateString() })
                        : t("acct.noExpiry")
                      : t("acct.syncedChats")}
                  </span>
                </div>
              </div>
              <div className="field">
                <label>{t("app.sync")}</label>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span className="hint">{syncLabel}</span>
                  <button className="btn ghost" onClick={onSyncNow} style={{ marginLeft: "auto" }}>
                    {t("acct.syncNow")}
                  </button>
                </div>
              </div>
              <div className="hint" style={{ marginTop: 4 }}>
                {t("acct.deviceOnly")}
              </div>
              <GitHubConnect />
              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}>
                <button className="btn ghost" onClick={onSignOut}>
                  {t("acct.signOut")}
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                className="btn primary"
                onClick={onGoogle}
                style={{ width: "100%", justifyContent: "center", marginBottom: 14 }}
              >
                {t("login.google")}
              </button>
              <div
                className="hint"
                style={{ textAlign: "center", margin: "10px 0 14px", letterSpacing: "0.08em" }}
              >
                {t("acct.or")}
              </div>

              <div className="field">
                <label>{t("acct.email")}</label>
                <input
                  className="input"
                  type="email"
                  autoComplete="email"
                  value={mail}
                  onChange={(e) => setMail(e.target.value)}
                  placeholder={t("login.emailPlaceholder")}
                />
              </div>
              <div className="field">
                <label>{t("acct.password")}</label>
                <SecretInput
                  className="input"
                  
                  autoComplete={mode === "signin" ? "current-password" : "new-password"}
                  value={pass}
                  onChange={(e) => setPass(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && void submit()}
                  placeholder={t("acct.passPlaceholder")}
                />
              </div>

              {(message || error) && (
                <div className="error-box" style={{ marginBottom: 12 }}>
                  {message ?? error}
                </div>
              )}

              <button
                className="btn primary"
                onClick={() => void submit()}
                disabled={busy}
                style={{ width: "100%", justifyContent: "center" }}
              >
                {busy ? t("acct.working") : mode === "signin" ? t("app.signIn") : t("login.createAccount")}
              </button>

              <div className="hint" style={{ textAlign: "center", marginTop: 12 }}>
                {mode === "signin" ? (
                  <>
                    {t("acct.noAccountQ")}{" "}
                    <button className="link" onClick={() => setMode("signup")}>
                      {t("acct.createOne")}
                    </button>
                  </>
                ) : (
                  <>
                    {t("acct.haveOne")}{" "}
                    <button className="link" onClick={() => setMode("signin")}>
                      {t("app.signIn")}
                    </button>
                  </>
                )}
              </div>
              <div className="hint" style={{ textAlign: "center", marginTop: 10 }}>
                {t("acct.optional")}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
