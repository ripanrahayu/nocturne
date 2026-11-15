/**
 * GitHub: connecting an account and pushing files from chats — artifacts,
 * code blocks and whole replies — to a repository the user picks.
 *
 * The browser talks to api.github.com directly with the user's OAuth token
 * (GitHub's REST API allows CORS). The token comes from a Supabase GitHub
 * identity and lives only in githubToken.ts storage; nothing here renders it.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { t } from "./i18n";
import * as sb from "./supabase";
import {
  getGitHubConnectError,
  loadGitHub,
  saveGitHub,
  setGitHubConnectError,
  setOAuthIntent,
  subscribeGitHub,
  type GitHubConnection,
} from "./githubToken";

const API = "https://api.github.com";
/* repo: create repositories and write to existing ones, public or private. */
export const GITHUB_SCOPES = "repo read:user user:email";

export class GitHubError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
  /** The token is gone (revoked, expired, or never had the scope). */
  get needsReconnect(): boolean {
    return this.status === 401;
  }
}

function explain(status: number, body: any, fallback: string): string {
  const msg = String(body?.message ?? "");
  if (status === 401) return t("gh.errExpired");
  if (status === 403 && /rate limit/i.test(msg)) return t("gh.errRate");
  if (status === 403) return t("gh.errForbidden");
  if (status === 404) return t("gh.errNotFound");
  if (status === 422 && /name already exists/i.test(JSON.stringify(body?.errors ?? body))) return t("gh.errNameTaken");
  if (status === 0) return t("gh.errNetwork");
  return msg ? `${fallback}: ${msg}` : fallback;
}

async function gh<T>(token: string, path: string, init: RequestInit = {}, fallback = t("gh.errGeneric")): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      ...init,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...(init.headers as Record<string, string> | undefined),
      },
    });
  } catch {
    throw new GitHubError(explain(0, null, fallback), 0);
  }
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!res.ok) throw new GitHubError(explain(res.status, body, fallback), res.status);
  return body as T;
}

export interface GitHubRepo {
  full_name: string;
  name: string;
  private: boolean;
  html_url: string;
  default_branch: string;
  permissions?: { push?: boolean };
}

export function getUser(token: string) {
  return gh<{ login: string }>(token, "/user");
}

export async function listRepos(token: string): Promise<GitHubRepo[]> {
  const repos = await gh<GitHubRepo[]>(token, "/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator");
  return (repos ?? []).filter((r) => r.permissions?.push !== false);
}

export function createRepo(token: string, name: string, isPrivate: boolean, description: string) {
  return gh<GitHubRepo>(
    token,
    "/user/repos",
    { method: "POST", body: JSON.stringify({ name, private: isPrivate, description, auto_init: false }) },
    t("gh.errCreate"),
  );
}

/** UTF-8 safe base64, for the contents API. */
export function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

/**
 * A push path the contents API will accept: no leading slash, no empty or
 * ".." segments. Anything the user typed that cannot be a path comes back
 * as "" so the dialog can refuse to push.
 */
export function cleanPushPath(raw: string): string {
  const parts = raw
    .trim()
    .replace(/\\/g, "/")
    .split("/")
    .map((p) => p.trim())
    .filter((p) => p !== "" && p !== "." && p !== "..");
  return parts.join("/");
}

/** Branch names of a repository, in the API's order (default branch first is not guaranteed). */
export async function listBranches(token: string, fullName: string): Promise<string[]> {
  const repoPath = fullName.split("/").map(encodeURIComponent).join("/");
  const out = await gh<{ name: string }[]>(token, `/repos/${repoPath}/branches?per_page=100`);
  return (out ?? []).map((b) => b.name);
}

/**
 * Write any file at any path in a repository: creates it, or updates it when
 * it already exists (the contents API needs the current blob sha for that).
 * `branch` omitted means the repository's default branch.
 */
export async function pushFile(
  token: string,
  fullName: string,
  filePath: string,
  content: string,
  message: string,
  branch?: string,
) {
  const repoPath = fullName.split("/").map(encodeURIComponent).join("/");
  const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
  const path = `/repos/${repoPath}/contents/${encodedPath}`;
  let sha: string | undefined;
  try {
    sha = (await gh<{ sha?: string }>(token, branch ? `${path}?ref=${encodeURIComponent(branch)}` : path)).sha;
  } catch (err) {
    // 404 is the normal "no file yet"; an empty new repo answers 404 too.
    if (!(err instanceof GitHubError) || err.status !== 404) throw err;
  }
  const out = await gh<{ content?: { html_url?: string }; commit?: { html_url?: string } }>(
    token,
    path,
    {
      method: "PUT",
      body: JSON.stringify({
        message,
        content: toBase64(content),
        ...(sha ? { sha } : {}),
        ...(branch ? { branch } : {}),
      }),
    },
    t("gh.errPush"),
  );
  return { fileUrl: out?.content?.html_url ?? null, commitUrl: out?.commit?.html_url ?? null };
}

/** The artifact push as it has always been: index.html on the default branch. */
export function pushIndexHtml(token: string, fullName: string, html: string, message: string) {
  return pushFile(token, fullName, "index.html", html, message);
}

const LANG_EXT: Record<string, string> = {
  html: "html",
  css: "css",
  javascript: "js",
  js: "js",
  typescript: "ts",
  ts: "ts",
  jsx: "jsx",
  tsx: "tsx",
  python: "py",
  py: "py",
  json: "json",
  markdown: "md",
  md: "md",
  java: "java",
  c: "c",
  cpp: "cpp",
  "c++": "cpp",
  csharp: "cs",
  "c#": "cs",
  shell: "sh",
  bash: "sh",
  sh: "sh",
  xml: "xml",
  yaml: "yml",
  yml: "yml",
  sql: "sql",
  go: "go",
  rust: "rs",
  php: "php",
  ruby: "rb",
  kotlin: "kt",
  swift: "swift",
  text: "txt",
};

/** A sensible default file name for a fenced code block of this language. */
export function fileNameForLang(lang: string): string {
  const key = (lang || "text").toLowerCase();
  const ext = LANG_EXT[key] ?? "txt";
  return key === "html" ? "index.html" : `snippet.${ext}`;
}

/** A valid repository name from an artifact title ("Kalkulator Sederhana" → "kalkulator-sederhana"). */
export function repoNameFrom(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 80);
  return slug || "nocturne-artifact";
}

/* ------------------------------- connection ------------------------------ */

export type GitHubStatus = "none" | "checking" | "ok" | "expired";

/**
 * Start the OAuth round trip that grants repo access.
 *
 * An account that already has a GitHub identity (signed up with GitHub) signs
 * in with it again asking for the repo scope — same user, so nothing switches.
 * Any other account links a GitHub identity to itself, which needs Supabase's
 * "manual linking" setting. Signing in with GitHub there instead could land in
 * a different user and swap the whole chat history.
 */
export async function startGitHubConnect(): Promise<void> {
  const session = sb.loadSession();
  if (!session) throw new Error(t("gh.errSignedOut"));
  const fresh = await sb.ensureFresh(session);
  const redirect = `${window.location.origin}/`;
  const identities = await sb.authIdentities(fresh);
  let url: string;
  if (identities.some((i) => i.provider === "github")) {
    url = sb.githubUrl(redirect, GITHUB_SCOPES);
  } else {
    try {
      url = await sb.githubLinkUrl(fresh, redirect, GITHUB_SCOPES);
    } catch (err) {
      const msg = (err as Error).message || "";
      if (/manual linking/i.test(msg)) throw new Error(t("gh.errManualLinking"));
      throw err;
    }
  }
  setOAuthIntent("github-connect");
  window.location.assign(url);
}

/* ------------------------- per-chat project binding ------------------------ */

export interface ChatRepoBinding {
  fullName: string;
  branch: string;
}

const chatRepoKey = (userId: string, conversationId: string) =>
  `nocturne.ghrepo.v1.u.${userId}.${conversationId}`;

/**
 * The repository this chat is bound to — its project, the way a Hoplite
 * thread belongs to one repo. Pushes from the chat offer it first.
 */
export function loadChatRepo(
  userId: string | null,
  conversationId: string | null,
): ChatRepoBinding | null {
  if (!userId || !conversationId) return null;
  try {
    const raw = window.localStorage.getItem(chatRepoKey(userId, conversationId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ChatRepoBinding;
    return parsed && typeof parsed.fullName === "string" && typeof parsed.branch === "string"
      ? parsed
      : null;
  } catch {
    return null;
  }
}

export function saveChatRepo(
  userId: string | null,
  conversationId: string | null,
  binding: ChatRepoBinding | null,
): void {
  if (!userId || !conversationId) return;
  try {
    if (binding) {
      window.localStorage.setItem(chatRepoKey(userId, conversationId), JSON.stringify(binding));
    } else {
      window.localStorage.removeItem(chatRepoKey(userId, conversationId));
    }
  } catch {
    /* private mode: the binding simply does not persist */
  }
}

const checked = new Map<string, GitHubStatus>();

/** The signed-in user's GitHub connection, checked against GitHub once per page. */
export function useGitHub(userId: string | null) {
  const conn = useSyncExternalStore(
    subscribeGitHub,
    () => (userId ? window.localStorage.getItem(`nocturne.github.v1.u.${userId}`) : null),
    () => null,
  );
  const connectError = useSyncExternalStore(subscribeGitHub, getGitHubConnectError, () => null);
  const connection: GitHubConnection | null = conn ? loadGitHub(userId) : null;
  const [status, setStatus] = useState<GitHubStatus>(() =>
    !connection ? "none" : (checked.get(connection.token) ?? "checking"),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const token = connection?.token ?? null;
  useEffect(() => {
    if (!token || !userId) {
      setStatus("none");
      return;
    }
    const known = checked.get(token);
    if (known) {
      setStatus(known);
      return;
    }
    let live = true;
    setStatus("checking");
    getUser(token)
      .then((u) => {
        checked.set(token, "ok");
        const cur = loadGitHub(userId);
        if (cur && cur.token === token && cur.login !== u.login) saveGitHub(userId, { ...cur, login: u.login });
        if (live) setStatus("ok");
      })
      .catch((err) => {
        if (err instanceof GitHubError && err.needsReconnect) {
          checked.set(token, "expired");
          if (live) setStatus("expired");
        } else if (live) {
          // Offline or GitHub down: keep the connection, say what happened.
          setStatus("ok");
          setError((err as Error).message);
        }
      });
    return () => {
      live = false;
    };
  }, [token, userId]);

  const connect = useCallback(async () => {
    setError(null);
    setGitHubConnectError(null);
    setBusy(true);
    try {
      await startGitHubConnect();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }, []);

  const disconnect = useCallback(() => {
    if (userId) saveGitHub(userId, null);
    setError(null);
    setStatus("none");
  }, [userId]);

  /** Called when a push finds the token rejected. */
  const markExpired = useCallback(() => {
    if (token) checked.set(token, "expired");
    setStatus("expired");
  }, [token]);

  return {
    token,
    login: connection?.login ?? null,
    status,
    busy,
    error: error ?? connectError,
    connect,
    disconnect,
    markExpired,
  };
}
