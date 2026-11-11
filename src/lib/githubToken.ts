/**
 * Storage for the GitHub access token used to push artifacts.
 *
 * Kept apart from everything else on purpose: it never goes into the store
 * (so it is not in a backup or synced), it is scoped to the signed-in user, and
 * nothing renders it. It has no imports so both the OAuth redirect reader and
 * the GitHub client can use it without a cycle.
 */

export interface GitHubConnection {
  token: string;
  /** GitHub username, filled in after the first successful check */
  login: string | null;
  connectedAt: number;
}

/** Which OAuth round trip is in flight; the redirect itself does not say. */
export const OAUTH_INTENT_KEY = "nocturne.oauth.intent.v1";
export type OAuthIntent = "google" | "github-login" | "github-connect";

const keyFor = (userId: string) => `nocturne.github.v1.u.${userId}`;

export function setOAuthIntent(intent: OAuthIntent): void {
  try {
    window.sessionStorage.setItem(OAUTH_INTENT_KEY, intent);
  } catch {
    /* without sessionStorage a connect simply has to be retried */
  }
}

export function takeOAuthIntent(): OAuthIntent | null {
  try {
    const v = window.sessionStorage.getItem(OAUTH_INTENT_KEY) as OAuthIntent | null;
    window.sessionStorage.removeItem(OAUTH_INTENT_KEY);
    return v;
  } catch {
    return null;
  }
}

export function loadGitHub(userId: string | null): GitHubConnection | null {
  if (!userId) return null;
  try {
    const raw = window.localStorage.getItem(keyFor(userId));
    const c = raw ? (JSON.parse(raw) as GitHubConnection) : null;
    return c && typeof c.token === "string" && c.token ? c : null;
  } catch {
    return null;
  }
}

export function saveGitHub(userId: string, conn: GitHubConnection | null): void {
  try {
    if (conn) window.localStorage.setItem(keyFor(userId), JSON.stringify(conn));
    else window.localStorage.removeItem(keyFor(userId));
  } catch {
    /* storage full: the connection lasts for this page only */
  }
  for (const fn of listeners) fn();
}

/* A connect that came back with an error, shown once in the account panel. */
let pendingError: string | null = null;
export function setGitHubConnectError(msg: string | null): void {
  pendingError = msg;
  for (const fn of listeners) fn();
}
export function getGitHubConnectError(): string | null {
  return pendingError;
}

const listeners = new Set<() => void>();
/* A connect or disconnect in another tab updates this one too. */
const onStorage = (e: StorageEvent) => {
  if (!e.key || e.key.startsWith("nocturne.github.v1.")) for (const fn of listeners) fn();
};
export function subscribeGitHub(fn: () => void): () => void {
  if (!listeners.size) window.addEventListener("storage", onStorage);
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
    if (!listeners.size) window.removeEventListener("storage", onStorage);
  };
}
