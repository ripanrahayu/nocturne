/**
 * Supabase is optional.
 *
 * Nocturne is local-first: with no credentials it runs entirely in the browser
 * and this module is inert. Fill in the two values below (Supabase dashboard →
 * Project Settings → API) and sign-in + cross-device sync switch on. Nothing
 * else in the app needs changing.
 *
 * The anon key is designed to be public — it is shipped in every Supabase web
 * app. What protects the data is row-level security on the tables (see
 * supabase/schema.sql), not secrecy of this key.
 */

import { supabaseConfig } from "./env";
import { saveGitHub, setGitHubConnectError, takeOAuthIntent } from "./githubToken";

export const SUPABASE_URL = supabaseConfig().url;
export const SUPABASE_ANON_KEY = supabaseConfig().anonKey;

export const isConfigured = (): boolean =>
  SUPABASE_URL.startsWith("https://") && SUPABASE_ANON_KEY.length > 20;

/** Kept out of the store so a backup never contains it. */
const SESSION_KEY = "nocturne.session.v1";

export interface Session {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  user: { id: string; email: string | null };
}

export function loadSession(): Session | null {
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Session;
    if (!s.access_token || !s.user?.id) return null;
    return s;
  } catch {
    return null;
  }
}

export function saveSession(s: Session | null): void {
  cachedUserId = s?.user?.id || null;
  try {
    if (!s) window.localStorage.removeItem(SESSION_KEY);
    else window.localStorage.setItem(SESSION_KEY, JSON.stringify(s));
  } catch {
    /* storage full — session just won't survive a reload */
  }
}

/*
 * The signed-in user's id, read on every App render to pick whose data to
 * show. Cached so that is not a localStorage parse per streamed token; every
 * session change goes through saveSession, which keeps it current.
 */
let cachedUserId: string | null | undefined;
export function currentUserId(): string | null {
  if (cachedUserId === undefined) cachedUserId = loadSession()?.user.id ?? null;
  return cachedUserId;
}

export class SupabaseError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(
  path: string,
  init: RequestInit & { token?: string; apikey?: boolean } = {},
): Promise<T> {
  if (!isConfigured()) throw new SupabaseError("Supabase is not configured", 0);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    apikey: SUPABASE_ANON_KEY,
    ...(init.headers as Record<string, string> | undefined),
  };
  if (init.token) headers.Authorization = `Bearer ${init.token}`;

  /*
   * Every request gets a deadline. A fetch with no timeout can hang forever
   * when Android freezes or discards the tab mid-request — the promise never
   * settles, the sync flag never clears, and the app sits on "Syncing…"
   * until the next full sign-in. Aborting turns the hang into an ordinary
   * failure the callers already know how to surface and retry.
   */
  const ctrl = init.signal ? null : new AbortController();
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 45_000) : undefined;
  try {
    const res = await fetch(`${SUPABASE_URL}${path}`, {
      ...init,
      headers,
      signal: init.signal ?? ctrl?.signal,
    });
    const text = await res.text();
    const body = text ? safeJson(text) : null;

    if (!res.ok) {
      const msg =
        (body && (body.msg || body.error_description || body.error || body.message)) ||
        `Request failed (${res.status})`;
      throw new SupabaseError(String(msg), res.status);
    }
    return body as T;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function safeJson(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/* ------------------------------- auth -------------------------------- */

interface TokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user: { id: string; email: string | null };
}

function toSession(t: TokenResponse | null | undefined): Session {
  if (!t || !t.access_token || !t.user || !t.user.id) {
    throw new SupabaseError(
      "The auth server returned no session. Sign-up email quota may be exhausted, or email confirmation is still on.",
      0,
    );
  }
  return {
    access_token: t.access_token,
    refresh_token: t.refresh_token,
    expires_at: Date.now() + (t.expires_in ?? 3600) * 1000,
    user: { id: t.user.id, email: t.user.email ?? null },
  };
}

export async function signUp(email: string, password: string): Promise<Session | null> {
  const body = (await request<TokenResponse | null>("/auth/v1/signup", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  })) as TokenResponse | null;

  // With "confirm email" on, signup returns a bare user object with no token.
  // It may also return an empty body, so never assume a shape here.
  if (!body || typeof body !== "object") {
    throw new SupabaseError(
      "Sign-up did not return a session. Check Supabase → Authentication → Providers → Email and confirm email is off.",
      0,
    );
  }
  if (!("access_token" in body)) return null;
  const s = toSession(body);
  saveSession(s);
  return s;
}

export async function signIn(email: string, password: string): Promise<Session> {
  const body = await request<TokenResponse>("/auth/v1/token?grant_type=password", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  const s = toSession(body);
  saveSession(s);
  return s;
}

export async function refresh(session: Session): Promise<Session> {
  const body = await request<TokenResponse>("/auth/v1/token?grant_type=refresh_token", {
    method: "POST",
    body: JSON.stringify({ refresh_token: session.refresh_token }),
  });
  const s = toSession(body);
  saveSession(s);
  return s;
}

export async function signOut(session: Session | null): Promise<void> {
  if (session && isConfigured()) {
    try {
      await request("/auth/v1/logout", { method: "POST", token: session.access_token });
    } catch {
      /* token may already be dead — clearing locally is enough */
    }
  }
  saveSession(null);
}

/** Returns a session guaranteed valid for at least another minute. */
export async function ensureFresh(session: Session): Promise<Session> {
  if (session.expires_at - Date.now() > 60_000) return session;
  return refresh(session);
}

/**
 * Whether Supabase has a Google client configured.
 *
 * The button used to be unconditional: clicking it sent people to a Supabase
 * error page ("Unsupported provider") with no way back. Asking the auth server
 * first lets the screen say what is true instead.
 */
export async function googleEnabled(): Promise<boolean> {
  const settings = await authSettings();
  return settings?.external?.google === true;
}

/**
 * Whether the auth server is accepting new accounts at all.
 *
 * Signup can be closed in the Supabase dashboard, and this instance had it
 * closed after a probe found it open. The login screen kept offering "Create
 * one" regardless, so the form filled in fine and then failed with Supabase's
 * own copy: "Signups not allowed for this instance". That reads like a bug in
 * the app rather than a setting, and the fix is to not offer a door that is
 * nailed shut.
 *
 * Defaults to `true` — "assume open" — when the settings cannot be read. A
 * self-hoster whose network hiccups should still see the sign-up form they
 * expect; only an explicit `disable_signup: true` hides it.
 */
export async function signupEnabled(): Promise<boolean> {
  const settings = await authSettings();
  if (!settings) return true;
  return settings.disable_signup !== true;
}

/**
 * The public half of `/auth/v1/settings`.
 *
 * Read with the anon key and no session: this endpoint is meant to be public,
 * and it is what lets the login screen describe itself honestly instead of
 * offering buttons that cannot work.
 *
 * Cached for the lifetime of the page. The login screen asks about Google and
 * about sign-up on the same mount, and the answer cannot change while the page
 * is open — two identical requests to describe one static setting is one more
 * than necessary, and on a slow phone the second one is visible as a button
 * that appears late.
 */
let settingsPromise: Promise<{
  external?: Record<string, boolean>;
  disable_signup?: boolean;
  mailer_autoconfirm?: boolean;
} | null> | null = null;

function authSettings(): Promise<{
  external?: Record<string, boolean>;
  disable_signup?: boolean;
  mailer_autoconfirm?: boolean;
} | null> {
  settingsPromise ??= (async () => {
    try {
      const res = await fetch(`${SUPABASE_URL}/auth/v1/settings`, {
        headers: { apikey: SUPABASE_ANON_KEY },
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  })();
  return settingsPromise;
}

export function googleUrl(redirectTo: string): string {
  const params = new URLSearchParams({
    provider: "google",
    redirect_to: redirectTo,
    scopes: "email profile",
  });
  return `${SUPABASE_URL}/auth/v1/authorize?${params.toString()}`;
}

/** Whether Supabase has the GitHub provider configured. */
export async function githubEnabled(): Promise<boolean> {
  const settings = await authSettings();
  return settings?.external?.github === true;
}

/**
 * Sign in with GitHub. Only the identity scopes: signing in must not ask for
 * repository access — that is a separate, explicit "Connect GitHub".
 */
export function githubUrl(redirectTo: string, scopes = "read:user user:email"): string {
  const params = new URLSearchParams({ provider: "github", redirect_to: redirectTo, scopes });
  return `${SUPABASE_URL}/auth/v1/authorize?${params.toString()}`;
}

/** The signed-in user's linked identities (email, google, github…). */
export async function authIdentities(session: Session): Promise<{ provider: string }[]> {
  const user = await request<{ identities?: { provider: string }[] }>("/auth/v1/user", {
    token: session.access_token,
  });
  return Array.isArray(user?.identities) ? user.identities : [];
}

/**
 * The provider URL that links a GitHub identity to the signed-in account.
 * Needs "Allow manual linking" in Supabase Auth; the error says so if not.
 */
export async function githubLinkUrl(session: Session, redirectTo: string, scopes: string): Promise<string> {
  const params = new URLSearchParams({
    provider: "github",
    redirect_to: redirectTo,
    scopes,
    skip_http_redirect: "true",
  });
  const body = await request<{ url?: string }>(`/auth/v1/user/identities/authorize?${params.toString()}`, {
    token: session.access_token,
  });
  if (!body?.url) throw new SupabaseError("Supabase did not return a GitHub link URL.", 0);
  return body.url;
}

/**
 * Reads the session Supabase hands back after an OAuth redirect. The tokens
 * arrive in the URL fragment (never the query string, so they are not sent to
 * the server or written to logs): #access_token=...&refresh_token=...
 *
 * Returns null when there is nothing to consume. The fragment is erased from
 * the address bar either way, so a refresh does not replay it.
 */
export function consumeOAuthRedirect(): Session | { error: string } | null {
  if (typeof window === "undefined") return null;
  const hash = window.location.hash.replace(/^#/, "");
  if (!hash || !/access_token=|error=/.test(hash)) return null;

  const p = new URLSearchParams(hash);
  const err = p.get("error_description") || p.get("error");
  const access = p.get("access_token");
  const refreshToken = p.get("refresh_token");
  const expiresIn = Number(p.get("expires_in") ?? 3600);

  window.history.replaceState(null, "", window.location.pathname + window.location.search);

  /*
   * Google and GitHub both hand back a `provider_token`; only a GitHub
   * *connect* (which asked for repo access) is kept, and only for this user.
   * A failed connect is reported in the GitHub panel instead of as a sign-in
   * error, because the user is still signed in.
   */
  const intent = takeOAuthIntent();
  if (err) {
    if (intent === "github-connect") {
      setGitHubConnectError(err.replace(/\+/g, " "));
      return null;
    }
    return { error: err.replace(/\+/g, " ") };
  }
  if (!access || !refreshToken) return { error: "Sign-in was cancelled." };

  // The user id lives in the JWT payload; decoding it avoids an extra request.
  let userId = "";
  let email: string | null = null;
  try {
    const payload = JSON.parse(atob(access.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    userId = payload.sub ?? "";
    email = payload.email ?? null;
  } catch {
    return { error: "Could not read the session from the redirect." };
  }
  if (!userId) return { error: "Could not read the session from the redirect." };

  const s: Session = {
    access_token: access,
    refresh_token: refreshToken,
    expires_at: Date.now() + expiresIn * 1000,
    user: { id: userId, email },
  };
  saveSession(s);
  const providerToken = p.get("provider_token");
  if (intent === "github-connect") {
    if (providerToken) {
      saveGitHub(userId, { token: providerToken, login: null, connectedAt: Date.now() });
      setGitHubConnectError(null);
    } else {
      setGitHubConnectError("GitHub did not return an access token. Try reconnecting.");
    }
  }
  return s;
}

/* ------------------------------- data -------------------------------- */

export interface RemoteProfile {
  id: string;
  email: string | null;
  plan: "free" | "pro";
  /** server clock, so a client can't fake a subscription */
  plan_until: string | null;
}

export async function fetchProfile(session: Session): Promise<RemoteProfile | null> {
  const rows = await request<RemoteProfile[]>(
    `/rest/v1/profiles?id=eq.${encodeURIComponent(session.user.id)}&select=id,email,plan,plan_until`,
    { token: session.access_token },
  );
  if (Array.isArray(rows) && rows.length) return rows[0];
  // Trigger-created profiles can lag a moment behind signup.
  await request("/rest/v1/profiles", {
    method: "POST",
    token: session.access_token,
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ id: session.user.id, email: session.user.email }),
  }).catch(() => undefined);
  return null;
}

export interface RemoteDoc {
  conversation_id: string;
  title: string;
  updated_at: number;
  payload: unknown;
}

/**
 * Pull every conversation for this user. The payload is the same shape the
 * local store uses, so merging is a straight comparison on updated_at.
 */
export async function pullConversations(session: Session): Promise<RemoteDoc[]> {
  const rows = await request<RemoteDoc[]>(
    `/rest/v1/conversations?owner=eq.${encodeURIComponent(session.user.id)}` +
      `&select=conversation_id,title,updated_at,payload&order=updated_at.desc&limit=500`,
    { token: session.access_token },
  );
  return Array.isArray(rows) ? rows : [];
}

/** Upsert a batch — one request, so a sync is one round trip. */
export async function pushConversations(
  session: Session,
  docs: RemoteDoc[],
): Promise<void> {
  if (!docs.length) return;
  await request("/rest/v1/conversations?on_conflict=owner,conversation_id", {
    method: "POST",
    token: session.access_token,
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(
      docs.map((d) => ({
        owner: session.user.id,
        conversation_id: d.conversation_id,
        title: d.title,
        updated_at: d.updated_at,
        payload: d.payload,
      })),
    ),
  });
}

export async function deleteRemote(session: Session, conversationId: string): Promise<void> {
  await request(
    `/rest/v1/conversations?owner=eq.${encodeURIComponent(session.user.id)}` +
      `&conversation_id=eq.${encodeURIComponent(conversationId)}`,
    { method: "DELETE", token: session.access_token },
  );
}

/** Presets sync as one document — small, and users edit them rarely. */
export async function pullPresets(session: Session): Promise<any[] | null> {
  const rows = await request<{ payload: any[] }[]>(
    `/rest/v1/presets?owner=eq.${encodeURIComponent(session.user.id)}&select=payload`,
    { token: session.access_token },
  );
  return Array.isArray(rows) && rows.length ? rows[0].payload : null;
}

export async function pushPresets(session: Session, presets: unknown[]): Promise<void> {
  await request("/rest/v1/presets?on_conflict=owner", {
    method: "POST",
    token: session.access_token,
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ owner: session.user.id, payload: presets, updated_at: Date.now() }),
  });
}

/**
 * One row of the shared-balance ledger, written by the proxy with the service
 * key and readable by the owner through row level security.
 */
export interface UsageRow {
  id: number;
  email: string | null;
  model: string;
  status: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number | string;
  duration_ms: number;
  created_at: string;
  /**
   * Set when the reply was thrown away as derailed. Optional because the
   * column is added by a migration: reading it before it exists would break
   * the whole page, and this screen must keep working for an operator who
   * has not run the latest SQL yet.
   */
  discarded?: boolean | null;
}

/**
 * Rows the signed-in user is allowed to read. RLS decides that, not this
 * query: a filter here would be cosmetic, since anyone can call the API
 * directly. The limit keeps the page fast on a phone.
 */
export async function fetchUsage(session: Session, limit = 500): Promise<UsageRow[]> {
  const rows = await request<UsageRow[]>(
    `/rest/v1/river_usage?select=id,email,model,status,input_tokens,output_tokens,cost_usd,duration_ms,created_at,discarded` +
      `&order=created_at.desc&limit=${limit}`,
    { token: session.access_token },
  );
  return Array.isArray(rows) ? rows : [];
}
