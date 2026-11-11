import { useEffect, useRef, useState } from "react";
import { t } from "../lib/i18n";
import { SecretInput } from "./SecretInput";
import type { AuthRoute } from "../lib/authRoute";

/**
 * The auth screen for /masuk (sign in) and /daftar (sign up).
 *
 * Social buttons come first, then "or", then the email form — the Oxion order.
 * Nocturne is still local-first, so the quiet "continue without an account"
 * link stays underneath on builds that allow it.
 */
interface Props {
  configured: boolean;
  error: string | null;
  busy: boolean;
  onSignIn: (email: string, password: string) => Promise<void>;
  onSignUp: (email: string, password: string) => Promise<boolean>;
  onGoogle: () => void;
  onGitHub?: () => void;
  /** false when Supabase has no Google client configured */
  googleReady?: boolean;
  githubReady?: boolean;
  /**
   * false when Supabase reports signup_disabled. The form would fill in
   * correctly and then fail with a server message, so the entry points are
   * hidden and /daftar explains that sign-ups are closed.
   */
  signupReady?: boolean;
  onLocal: () => void;
  onClearError: () => void;
  /** Private build: no account-free way in. The owner gate lives in App. */
  privateMode?: boolean;
  mode?: "signin" | "signup";
  onNavigate?: (to: AuthRoute) => void;
}

/** Turn a Supabase signup/signin failure into a sentence a person can act on. */
function friendlyError(err: unknown): string {
  const msg = (err as Error)?.message ?? String(err);
  const status = (err as { status?: number })?.status;
  const low = msg.toLowerCase();
  if (/signups? (not allowed|(is|are) disabled)|signup.*disabled/.test(low)) return t("login.signupsOff");
  if (low.includes("password") && /(weak|at least|characters|short)/.test(low)) return t("login.weak");
  if (/already (been )?registered|already exists/.test(low) || (status === 422 && !low.includes("password"))) {
    return t("login.exists");
  }
  return msg;
}

export function LoginScreen({
  configured,
  error,
  busy,
  onSignIn,
  onSignUp,
  onGoogle,
  onGitHub,
  googleReady = false,
  githubReady = false,
  signupReady = true,
  onLocal,
  privateMode,
  onClearError,
  mode = "signin",
  onNavigate,
}: Props) {
  const [mail, setMail] = useState("");
  const [pass, setPass] = useState("");
  const [confirm, setConfirm] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const keepNotice = useRef(false);

  const disabled = busy || working;
  const signup = mode === "signup";
  const go = (to: AuthRoute) => onNavigate?.(to);

  useEffect(() => {
    if (keepNotice.current) {
      keepNotice.current = false;
      return;
    }
    setNotice(null);
    setConfirm("");
  }, [mode]);

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    onClearError();
    setNotice(null);

    if (!mail.trim()) return setNotice(t("login.needEmail"));
    if (pass.length < 6) return setNotice(t("login.needPass"));
    if (signup) {
      if (!signupReady) return setNotice(t("login.signupClosed"));
      if (pass !== confirm) return setNotice(t("login.mismatch"));
    }

    setWorking(true);
    try {
      if (!signup) {
        await onSignIn(mail.trim(), pass);
      } else {
        const confirmed = await onSignUp(mail.trim(), pass);
        if (confirmed) return; // signed straight in, App swaps screens
        keepNotice.current = true;
        setNotice(t("login.created"));
        setPass("");
        setConfirm("");
        go("/masuk");
      }
    } catch (err) {
      setNotice(signup ? friendlyError(err) : (err as Error).message);
    } finally {
      setWorking(false);
    }
  }

  if (!configured) {
    return (
      <div className="login">
        <div className="login-card">
          <Brand />
          <h1 className="login-title">{t("login.noAccount")}</h1>
          <p className="login-sub">{t("login.noSyncBody")}</p>
          <button className="login-submit" onClick={onLocal}>
            {t("login.start")}
          </button>
        </div>
      </div>
    );
  }

  const social = googleReady || (githubReady && !!onGitHub);
  const closed = signup && !signupReady;

  return (
    <div className="login">
      <div className="login-glow" aria-hidden="true" />
      <div className="login-card">
        <Brand onClick={onNavigate ? () => go("/") : undefined} />

        <h1 className="login-title">{signup ? t("login.signupTitle") : t("login.welcome")}</h1>
        <p className="login-sub">{signup ? t("login.subSignup") : t("login.subSignin")}</p>

        {closed ? (
          <p className="login-error" role="alert">
            {t("login.signupsOff")}
          </p>
        ) : (
          <>
            {googleReady && (
              <button type="button" className="login-google" onClick={onGoogle} disabled={disabled}>
                <GoogleMark />
                {t("login.google")}
              </button>
            )}
            {githubReady && onGitHub && (
              <button type="button" className="login-google login-github" onClick={onGitHub} disabled={disabled}>
                <GitHubMark />
                {t("login.github")}
              </button>
            )}

            {social && (
              <div className="login-divider">
                <span>{t("login.or")}</span>
              </div>
            )}

            <form className="login-form" onSubmit={submit}>
              <label className="login-field">
                <span>{t("acct.email")}</span>
                <input
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  placeholder={t("login.emailPlaceholder")}
                  value={mail}
                  onChange={(e) => setMail(e.target.value)}
                  disabled={disabled}
                />
              </label>
              <label className="login-field">
                <span>{t("acct.password")}</span>
                <SecretInput
                  autoComplete={signup ? "new-password" : "current-password"}
                  placeholder={signup ? t("login.passNew") : t("login.passCurrent")}
                  value={pass}
                  onChange={(e) => setPass(e.target.value)}
                  disabled={disabled}
                />
              </label>
              {signup && (
                <label className="login-field">
                  <span>{t("login.confirm")}</span>
                  <SecretInput
                    autoComplete="new-password"
                    placeholder={t("login.confirmPlaceholder")}
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    disabled={disabled}
                  />
                </label>
              )}

              {(notice || error) && (
                <p className="login-error" role="alert">
                  {notice || error}
                </p>
              )}

              <button className="login-submit" type="submit" disabled={disabled}>
                {working ? t("login.working") : signup ? t("login.createAccount") : t("app.signIn")}
              </button>
            </form>
          </>
        )}

        {onNavigate && (signup || signupReady) && (
          <p className="login-switch">
            {signup ? t("acct.haveOne") : t("login.noAccountYet")}{" "}
            <button
              type="button"
              onClick={() => {
                onClearError();
                go(signup ? "/masuk" : "/daftar");
              }}
            >
              {signup ? t("app.signIn") : t("acct.createOne")}
            </button>
          </p>
        )}

        {!privateMode && (
          <button className="login-local" onClick={onLocal}>
            {t("login.local")}
          </button>
        )}
      </div>

      <p className="login-foot">{t("login.foot")}</p>
    </div>
  );
}

function Brand({ onClick }: { onClick?: () => void }) {
  const inner = (
    <>
      <span className="login-mark" aria-hidden="true">
        N
      </span>
      <span className="login-name">Nocturne</span>
    </>
  );
  if (!onClick) return <div className="login-brand">{inner}</div>;
  return (
    <button type="button" className="login-brand login-brand-link" onClick={onClick} aria-label={t("login.backHome")}>
      {inner}
    </button>
  );
}

/** Inline so the login screen has no external image to fail on. */
function GoogleMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M45.1 24.5c0-1.6-.1-2.8-.4-4H24v7.6h12c-.2 2-1.5 5-4.4 7l-.1.3 6.4 5 .4.1c4-3.8 6.8-9.3 6.8-16z"
      />
      <path
        fill="#34A853"
        d="M24 46c5.9 0 10.9-2 14.5-5.4l-6.9-5.4c-1.9 1.3-4.4 2.2-7.6 2.2-5.7 0-10.6-3.8-12.3-9l-.3.1-6.6 5-.1.3C7.3 41 15 46 24 46z"
      />
      <path
        fill="#FBBC05"
        d="M11.7 28.4c-.5-1.4-.7-2.9-.7-4.4s.3-3 .7-4.4l-.1-.3-6.7-5.2-.2.1C2.9 17.4 2 20.6 2 24s.9 6.6 2.7 9.7l7-5.3z"
      />
      <path
        fill="#EA4335"
        d="M24 10.6c4 0 6.7 1.7 8.2 3.1l5.9-5.8C34.8 4.4 29.9 2 24 2 15 2 7.3 7 3.7 14.7l7 5.3c1.7-5.2 6.6-9.4 13.3-9.4z"
      />
    </svg>
  );
}

function GitHubMark() {
  return (
    <svg width="17" height="17" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}
