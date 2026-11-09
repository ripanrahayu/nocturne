import { useState } from "react";
import { IconSpark } from "./Icons";

/**
 * The front door.
 *
 * Nocturne is local-first, so this screen has to do a harder job than a
 * normal login: it must let someone start chatting *without* an account while
 * still making the account route obvious. Claude and ChatGPT both lead with
 * the offer rather than a wall, and that is the pattern here — the form is
 * the centre, the escape hatch is a quiet link underneath.
 */
interface Props {
  configured: boolean;
  error: string | null;
  busy: boolean;
  onSignIn: (email: string, password: string) => Promise<void>;
  onSignUp: (email: string, password: string) => Promise<boolean>;
  onGoogle: () => void;
  /** false when Supabase has no Google client configured */
  googleReady?: boolean;
  /**
   * false when Supabase reports signup_disabled.
   *
   * Distinct from `privateMode`, which is this app choosing to close the door.
   * This is the auth server refusing: the form would fill in correctly and then
   * come back with "Signups not allowed for this instance", which reads as a
   * broken app rather than a setting someone turned off.
   */
  signupReady?: boolean;
  onLocal: () => void;
  onClearError: () => void;
  /**
   * Private build: there is no account-free way in. Offering one here is what
   * let a stranger past the login screen onto the owner s balance.
   *
   * Sign-up goes the same way, and for the same reason. The gate in App only
   * lets an allowed address through, but a stranger could still reach the form,
   * create an account in Supabase, and be told to confirm an email — a dead end
   * that also leaves junk accounts behind. Hiding the way in is honest; the
   * real lock is disable_signup in Supabase, which this cannot reach.
   */
  privateMode?: boolean;
}

export function LoginScreen({
  configured,
  error,
  busy,
  onSignIn,
  onSignUp,
  onGoogle,
  googleReady = false,
  signupReady = true,
  onLocal,
  privateMode,
  onClearError,
}: Props) {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [mail, setMail] = useState("");
  const [pass, setPass] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  const disabled = busy || working;

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    onClearError();
    setNotice(null);

    if (!mail.trim()) return setNotice("Enter your email.");
    if (pass.length < 6) return setNotice("Passwords are at least 6 characters.");

    /*
     * Belt and braces. The switch that puts this form into sign-up mode is not
     * rendered on a private build, but nothing stops a script from calling the
     * button, and every account created here is a row in someone else's
     * database. Refusing locally is cheaper than cleaning up afterwards.
     */
    if (mode === "signup" && privateMode) {
      return setNotice("This build is invite-only. Ask the owner for an account.");
    }
    /*
     * The switch is hidden when signup is closed, but a stale tab could still
     * be sitting in signup mode from before the setting changed. Fail with a
     * sentence that names the real cause instead of forwarding the request to
     * collect Supabase's "Signups not allowed for this instance".
     */
    if (mode === "signup" && !signupReady) {
      return setNotice("Sign-ups are closed. Ask the owner to create an account for you.");
    }

    setWorking(true);
    try {
      if (mode === "signin") {
        await onSignIn(mail.trim(), pass);
      } else {
        const confirmed = await onSignUp(mail.trim(), pass);
        if (confirmed) return; // signed straight in, App swaps screens
        setNotice("Account created. Check your email to confirm, then sign in.");
        setMode("signin");
      }
    } catch (err) {
      setNotice((err as Error).message);
    } finally {
      setWorking(false);
    }
  }

  if (!configured) {
    return (
      <div className="login">
        <div className="login-card">
          <Brand />
          <h1 className="login-title">No account needed</h1>
          <p className="login-sub">
            This copy of Nocturne has no sync server configured. Everything stays on this
            device, and you bring your own API key.
          </p>
          <button className="login-submit" onClick={onLocal}>
            Start chatting
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="login">
      <div className="login-glow" aria-hidden="true" />
      <div className="login-card">
        <Brand />

        <h1 className="login-title">
          {mode === "signin" ? "Welcome back" : "Create your account"}
        </h1>
        <p className="login-sub">
          {mode === "signin"
            ? "Sign in to sync your conversations across devices."
            : "One account, all your chats, on every device."}
        </p>

        <form className="login-form" onSubmit={submit}>
          <label className="login-field">
            <span>Email</span>
            <input
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              placeholder="you@example.com"
              value={mail}
              onChange={(e) => setMail(e.target.value)}
              disabled={disabled}
            />
          </label>
          <label className="login-field">
            <span>Password</span>
            <input
              type="password"
              autoComplete={mode === "signin" ? "current-password" : "new-password"}
              placeholder={mode === "signup" ? "At least 6 characters" : "Your password"}
              value={pass}
              onChange={(e) => setPass(e.target.value)}
              disabled={disabled}
            />
          </label>

          {(notice || error) && (
            <p className="login-error" role="alert">
              {notice || error}
            </p>
          )}

          <button
            className="login-submit"
            type="submit"
            disabled={disabled}
          >
            {working
              ? "One moment…"
              : mode === "signin"
                ? "Sign in"
                : "Create account"}
          </button>
        </form>

        {googleReady && (
          <>
            <div className="login-divider">
              <span>or</span>
            </div>

            <button className="login-google" onClick={onGoogle} disabled={disabled}>
              <GoogleMark />
              Continue with Google
            </button>
          </>
        )}

        {/*
          * Both doors can be shut, for different reasons: this build may be
          * invite-only, or the auth server may refuse signups outright. Either
          * way the switch is a dead end, so it is not shown.
          */}
        {!privateMode && signupReady && (
          <p className="login-switch">
            {mode === "signin" ? "No account yet?" : "Already have one?"}{" "}
            <button
              type="button"
              onClick={() => {
                setMode(mode === "signin" ? "signup" : "signin");
                setNotice(null);
                onClearError();
              }}
            >
              {mode === "signin" ? "Create one" : "Sign in"}
            </button>
          </p>
        )}

        {!privateMode && (
          <button className="login-local" onClick={onLocal}>
            Continue without an account — chats stay on this device
          </button>
        )}
      </div>

      <p className="login-foot">
        Nocturne stores chats locally and sends your key only to the provider you choose.
      </p>
    </div>
  );
}

function Brand() {
  return (
    <div className="login-brand">
      <span className="login-mark" aria-hidden="true">
        N
      </span>
      <span className="login-name">Nocturne</span>
    </div>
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
