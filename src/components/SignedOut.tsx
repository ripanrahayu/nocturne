import { LoginScreen } from "./LoginScreen";
import { Landing } from "./Landing";
import type { AuthRoute } from "../lib/authRoute";
import type { useSync } from "../lib/sync";

interface Props {
  route: AuthRoute;
  navigate: (to: AuthRoute) => void;
  syncApi: ReturnType<typeof useSync>;
  privateMode: boolean;
}

/** Everything a signed-out visitor can see: landing, sign in, sign up. */
export function SignedOut({ route, navigate, syncApi, privateMode }: Props) {
  /*
   * A cancelled or failed Google/GitHub sign-in comes back to "/" with an
   * error. The landing page has nowhere to show it, so the sign-in card does.
   */
  if (syncApi.configured && route === "/" && !syncApi.error) return <Landing onNavigate={navigate} />;

  return (
    <LoginScreen
      configured={syncApi.configured}
      error={syncApi.error}
      busy={false}
      onSignIn={syncApi.signIn}
      onSignUp={syncApi.signUp}
      onGoogle={syncApi.signInWithGoogle}
      onGitHub={syncApi.signInWithGitHub}
      googleReady={syncApi.googleAvailable}
      githubReady={syncApi.githubAvailable}
      signupReady={syncApi.signupAvailable}
      privateMode={privateMode}
      mode={route === "/daftar" ? "signup" : "signin"}
      onNavigate={navigate}
      onClearError={syncApi.clearError}
    />
  );
}
