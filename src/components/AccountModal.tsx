import { useState } from "react";
import type { Plan } from "../lib/sync";
import { FREE_LIMIT } from "../lib/sync";
import { IconX } from "./Icons";
import { t } from "../lib/i18n";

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
      setMessage("Enter an email and a password of at least 6 characters.");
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
        else setMessage("Check your inbox to confirm the account, then sign in.");
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" style={{ maxWidth: 470 }}>
        <div className="modal-head">
          <div className="modal-title">{email ? t("app.account") : t("app.signIn")}</div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <IconX size={17} />
          </button>
        </div>

        <div className="modal-body">
          {!configured ? (
            <div className="hint" style={{ lineHeight: 1.65 }}>
              Sync is not configured. To switch it on, create a free Supabase
              project, run <code>supabase/schema.sql</code> in its SQL editor, then
              paste the project URL and anon key at the top of{" "}
              <code>src/lib/supabase.ts</code>.
              <br />
              <br />
              Everything keeps working without this — chats just stay on this
              device.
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
                        ? `until ${new Date(plan.until).toLocaleDateString()}`
                        : "no expiry"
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
                Continue with Google
              </button>
              <div
                className="hint"
                style={{ textAlign: "center", margin: "10px 0 14px", letterSpacing: "0.08em" }}
              >
                OR
              </div>

              <div className="field">
                <label>{t("acct.email")}</label>
                <input
                  className="input"
                  type="email"
                  autoComplete="email"
                  value={mail}
                  onChange={(e) => setMail(e.target.value)}
                  placeholder="you@example.com"
                />
              </div>
              <div className="field">
                <label>{t("acct.password")}</label>
                <input
                  className="input"
                  type="password"
                  autoComplete={mode === "signin" ? "current-password" : "new-password"}
                  value={pass}
                  onChange={(e) => setPass(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && void submit()}
                  placeholder="at least 6 characters"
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
                {busy ? "Working…" : mode === "signin" ? "Sign in" : "Create account"}
              </button>

              <div className="hint" style={{ textAlign: "center", marginTop: 12 }}>
                {mode === "signin" ? (
                  <>
                    No account?{" "}
                    <button className="link" onClick={() => setMode("signup")}>
                      Create one
                    </button>
                  </>
                ) : (
                  <>
                    Already have one?{" "}
                    <button className="link" onClick={() => setMode("signin")}>
                      Sign in
                    </button>
                  </>
                )}
              </div>
              <div className="hint" style={{ textAlign: "center", marginTop: 10 }}>
                Signing in is optional — without it, everything stays on this device.
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
