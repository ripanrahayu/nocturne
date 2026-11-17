import { useCallback, useEffect, useRef, useState } from "react";
import type { Conversation, PromptPreset } from "./types";
import type { Store } from "./tree";
import * as sb from "./supabase";
import { saveGitHub, setOAuthIntent } from "./githubToken";
import type { RemoteProfile, Session } from "./supabase";

export type AuthStatus = "off" | "signed-out" | "signed-in";
export type SyncStatus = "idle" | "syncing" | "synced" | "offline" | "error";

export interface Plan {
  tier: "free" | "pro";
  until: string | null;
  /** free tier only — a soft cap so a stray loop can't fill the database */
  maxConversations: number;
}

export const FREE_LIMIT = 100;

/**
 * A Google sign-in comes back as a redirect with the tokens in the URL
 * fragment. It has to be read exactly once, at module load: React StrictMode
 * runs state initialisers twice, and the second run would find the fragment
 * already consumed.
 */
const OAUTH_RESULT = (() => {
  if (!sb.isConfigured()) return { ok: false, error: null } as const;
  const r = sb.consumeOAuthRedirect();
  if (!r) return { ok: false, error: null } as const;
  if ("error" in r) return { ok: false, error: r.error } as const;
  return { ok: true, error: null } as const;
})();

/**
 * Auth + sync, deliberately layered on top of the local store rather than
 * replacing it. Every function here no-ops when Supabase is unconfigured, so
 * the app is fully usable with an empty config.
 */
export function useSync({
  store,
  applyRemote,
  deleted,
  forgetDeleted,
}: {
  store: Store;
  applyRemote: (
    merged: Store["conversations"],
    presets: PromptPreset[] | null,
    owner?: string | null,
  ) => void;
  /** ids deleted here but maybe not yet on the server */
  deleted: string[];
  /** called once the server confirms they are gone */
  forgetDeleted: (ids: string[]) => void;
}) {
  const [session, setSession] = useState<Session | null>(() => sb.loadSession());
  const [status, setStatus] = useState<AuthStatus>(() =>
    !sb.isConfigured() ? "off" : sb.loadSession() ? "signed-in" : "signed-out",
  );
  const deletedRef = useRef(deleted);
  deletedRef.current = deleted;
  const forgetDeletedRef = useRef(forgetDeleted);
  forgetDeletedRef.current = forgetDeleted;

  const [sync, setSync] = useState<SyncStatus>("idle");
  const [profile, setProfile] = useState<RemoteProfile | null>(null);
  const [error, setError] = useState<string | null>(() => OAUTH_RESULT.error ?? null);

  const storeRef = useRef(store);
  storeRef.current = store;
  const inFlight = useRef(false);
  const inFlightSince = useRef(0);
  const lastPushed = useRef(new Map<string, number>());

  const plan: Plan = {
    tier: profile?.plan ?? "free",
    until: profile?.plan_until ?? null,
    maxConversations: profile?.plan === "pro" ? Infinity : FREE_LIMIT,
  };

  /* ---------------------------- session ---------------------------- */

  const withSession = useCallback(async (): Promise<Session | null> => {
    if (!session) return null;
    try {
      const fresh = await sb.ensureFresh(session);
      if (!fresh || !fresh.access_token) return null;
      if (fresh.access_token !== session.access_token) setSession(fresh);
      return fresh;
    } catch (err) {
      // refresh token dead — treat as signed out, keep local data untouched
      if (err instanceof sb.SupabaseError && (err.status === 400 || err.status === 401)) {
        sb.saveSession(null);
        setSession(null);
        setStatus("signed-out");
      }
      return null;
    }
  }, [session]);

  const signIn = useCallback(async (email: string, password: string) => {
    setError(null);
    const s = await sb.signIn(email, password);
    setSession(s);
    setStatus("signed-in");
  }, []);

  const signUp = useCallback(async (email: string, password: string) => {
    setError(null);
    const s = await sb.signUp(email, password);
    if (!s) {
      setError("Check your email to confirm the account, then sign in.");
      return false;
    }
    setSession(s);
    setStatus("signed-in");
    return true;
  }, []);

  const logout = useCallback(async () => {
    // The repo-scoped GitHub token does not outlive the sign-in on this device.
    if (session?.user.id) saveGitHub(session.user.id, null);
    await sb.signOut(session);
    setSession(null);
    setStatus(sb.isConfigured() ? "signed-out" : "off");
    setProfile(null);
    setSync("idle");
    lastPushed.current.clear();
  }, [session]);

  // Default false, not true: showing a button that cannot work is worse than
  // hiding one that could.
  const [googleAvailable, setGoogleAvailable] = useState(false);
  const [githubAvailable, setGithubAvailable] = useState(false);

  /*
   * Whether the auth server accepts new accounts. Default true — the form is
   * the expected state — and only an explicit disable_signup hides it. See
   * signupEnabled() for why the default leans this way.
   */
  const [signupAvailable, setSignupAvailable] = useState(true);

  useEffect(() => {
    if (!sb.isConfigured()) return;
    let live = true;
    void sb.googleEnabled().then((yes) => {
      if (live) setGoogleAvailable(yes);
    });
    void sb.signupEnabled().then((yes) => {
      if (live) setSignupAvailable(yes);
    });
    void sb.githubEnabled().then((yes) => {
      if (live) setGithubAvailable(yes);
    });
    return () => {
      live = false;
    };
  }, []);

  const signInWithGoogle = useCallback(() => {
    // Overwrites an abandoned GitHub connect, so Google's provider token is never kept.
    setOAuthIntent("google");
    const url = sb.googleUrl(`${window.location.origin}/`);
    window.location.href = url;
  }, []);

  const signInWithGitHub = useCallback(() => {
    setOAuthIntent("github-login");
    window.location.href = sb.githubUrl(`${window.location.origin}/`);
  }, []);

  /* -------------------------- google return ------------------------- */

  useEffect(() => {
    if (!sb.isConfigured()) return;
    const hash = window.location.hash;
    if (!hash.includes("access_token")) return;
    const p = new URLSearchParams(hash.slice(1));
    const access = p.get("access_token");
    const refreshTok = p.get("refresh_token");
    if (!access || !refreshTok) return;

    // The id token carries the user id; decode without verifying locally —
    // the server already refused it if it were forged.
    let userId = "";
    let email: string | null = null;
    const idToken = p.get("id_token");
    if (idToken) {
      try {
        const claims = JSON.parse(atob(idToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
        userId = claims.sub ?? "";
        email = claims.email ?? null;
      } catch {
        /* fall through to the profile lookup */
      }
    }
    // Without an id token, the access token (also a JWT) carries the user id.
    if (!userId) {
      try {
        const claims = JSON.parse(atob(access.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
        userId = claims.sub ?? "";
        email = email ?? claims.email ?? null;
      } catch {
        /* an unreadable token leaves the session without an owner */
      }
    }
    if (!userId) return;
    const s: Session = {
      access_token: access,
      refresh_token: refreshTok,
      expires_at: Date.now() + Number(p.get("expires_in") ?? 3600) * 1000,
      user: { id: userId, email },
    };
    sb.saveSession(s);
    setSession(s);
    setStatus("signed-in");
    // Strip the tokens from the URL so a refresh doesn't replay them.
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }, []);

  /* --------------------------- the sync ---------------------------- */

  const runSync = useCallback(
    async (direction: "both" | "push" = "both") => {
      if (!session || !sb.isConfigured()) return;
      /*
       * A sync orphaned by a frozen or discarded tab can leave the flag set
       * with nobody ever clearing it — every later run, including the manual
       * "Sync now", then no-ops and the status sticks at "Syncing…". A run
       * older than a minute is stale by definition: clear the way.
       */
      if (inFlight.current && Date.now() - inFlightSince.current < 60_000) return;
      inFlight.current = true;
      inFlightSince.current = Date.now();
      setSync("syncing");
      setError(null);

      try {
        const s = await withSession();
        if (!s) {
          setSync("offline");
          return;
        }
        /*
         * Never sync a store that belongs to someone else. Before per-account
         * storage, signing in as a second account pushed every chat on the
         * device into it.
         */
        if ((storeRef.current.owner ?? null) !== s.user.id) {
          setSync("idle");
          return;
        }

        // Deletions go first: a pull would otherwise re-add the chat the user
        // just removed, and a push would re-upload it as if nothing happened.
        const pendingDeletes = deletedRef.current;
        if (pendingDeletes.length) {
          const done: string[] = [];
          for (const id of pendingDeletes.slice(0, 40)) {
            try {
              await sb.deleteRemote(s, id);
              lastPushed.current.delete(id);
              done.push(id);
            } catch (err) {
              // Keep the tombstone: the chat stays hidden locally and the
              // delete is retried on the next sync.
              setError(
                err instanceof Error
                  ? `Could not delete on the server: ${err.message}`
                  : "Could not delete on the server.",
              );
            }
          }
          if (done.length) forgetDeletedRef.current(done);
        }

        if (direction === "both") {
          const [prof, remote, remotePresets] = await Promise.all([
            sb.fetchProfile(s).catch(() => null),
            sb.pullConversations(s),
            sb.pullPresets(s).catch(() => null),
          ]);
          if (prof) setProfile(prof);

          // Merge: last write wins per conversation, local wins on a tie
          // because the local copy is the one the user just touched.
          const local = storeRef.current.conversations;
          const byId = new Map(local.map((c) => [c.id, c]));
          for (const doc of remote) {
            const existing = byId.get(doc.conversation_id);
            const restored = doc.payload as Conversation;
            if (!restored || !restored.id || !restored.messages) continue;
            if (!existing) {
              byId.set(doc.conversation_id, restored);
              continue;
            }
            if ((doc.updated_at ?? 0) <= existing.updatedAt) continue;
            /*
             * A pull must never delete messages. A server copy can be
             * newer by the clock yet older in content — pushed by a
             * session whose own view was stale — and replacing the whole
             * conversation on the timestamp alone can erase messages
             * that exist only here. The remote copy takes over only
             * when it holds every message the local one does.
             */
            const remoteIds = new Set(Object.keys(restored.messages));
            const coversLocal = Object.keys(existing.messages).every((id) => remoteIds.has(id));
            if (coversLocal) byId.set(doc.conversation_id, restored);
          }
          applyRemote([...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt), remotePresets, s.user.id);
        }

        // Free tier caps how many chats live in the cloud. Nothing is deleted
        // locally — older chats simply stay on the device they were written on.
        const cap = plan.tier === "pro" ? Infinity : FREE_LIMIT;
        const eligible = storeRef.current.conversations.slice(0, cap === Infinity ? undefined : cap);
        // Push everything the server hasn't seen at this version.
        const docs = eligible
          .filter((c) => lastPushed.current.get(c.id) !== c.updatedAt)
          .slice(0, 40)
          .map((c) => ({
            conversation_id: c.id,
            title: c.title,
            updated_at: c.updatedAt,
            payload: c,
          }));
        await sb.pushConversations(s, docs);
        for (const d of docs) lastPushed.current.set(d.conversation_id, d.updated_at);
        await sb.pushPresets(s, storeRef.current.presets).catch(() => undefined);

        setSync("synced");
      } catch (err) {
        setSync("offline");
        setError(err instanceof Error ? err.message : "Sync failed");
      } finally {
        inFlight.current = false;
      }
    },
    [applyRemote, session, withSession, plan.tier],
  );

  // Debounced push whenever the local store changes.
  const pushTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!session) return;
    if (pushTimer.current) window.clearTimeout(pushTimer.current);
    pushTimer.current = window.setTimeout(() => void runSync("push"), 2500);
    return () => {
      if (pushTimer.current) window.clearTimeout(pushTimer.current);
    };
  }, [store.conversations, store.presets, session, runSync]);

  // Pull on sign-in, on tab focus, when the tab becomes visible again, and
  // when the network comes back. On Android, returning from Recents fires
  // visibilitychange reliably but window focus only sometimes — focus alone
  // left the app showing a stale sync state until the next sign-in.
  useEffect(() => {
    if (!session) return;
    void runSync("both");
    const onFocus = () => void runSync("both");
    const onOnline = () => void runSync("both");
    const onVisible = () => {
      if (document.visibilityState === "visible") void runSync("both");
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, store.owner]);

  return {
    configured: sb.isConfigured(),
    status,
    session,
    sync,
    plan,
    profile,
    error,
    signIn,
    signUp,
    signInWithGoogle,
    signInWithGitHub,
    githubAvailable,
    googleAvailable,
    signupAvailable,
    logout,
    runSync,
    clearError: () => setError(null),
  };
}
