import { SUPABASE_ANON_KEY, SUPABASE_URL, ensureFresh, isConfigured } from "./supabase";
import type { Session } from "./supabase";

/**
 * Memory, projects and shared links.
 *
 * PostgREST directly, the same way the sync layer works — no edge functions to
 * deploy and no server to keep warm. Every table is protected by row-level
 * security, so the client never filters by owner itself: a forgotten filter
 * would be a data leak, and the database is a better place to be sure.
 *
 * All of it is optional. Without a session these calls do as little as possible
 * and the app keeps working locally, which is the point of the whole client.
 */

export class FeatureError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function rest<T>(
  path: string,
  session: Session,
  init: RequestInit = {},
): Promise<T> {
  if (!isConfigured()) throw new FeatureError("Supabase is not configured", 0);

  /*
   * The access token lives about an hour. Saving a memory from a tab that had
   * been open longer than that sent an expired token, PostgREST answered 401,
   * and the row was refused with nothing said — which is exactly what
   * "Could not save that memory" without a reason looked like from outside.
   *
   * The sync layer already refreshed before writing; these calls did not. They
   * do now, through the same helper.
   */
  const fresh = await ensureFresh(session);

  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${fresh.access_token}`,
      "Content-Type": "application/json",
      ...(init.headers as Record<string, string> | undefined),
    },
  });

  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }

  if (!res.ok) {
    const msg =
      (body && (body.message || body.hint || body.error_description || body.error)) ||
      `Request failed (${res.status})`;
    throw new FeatureError(String(msg), res.status);
  }
  return body as T;
}

/** The columns PostgREST wants set so it returns the written row. */
const RETURNING = { Prefer: "return=representation" } as const;

/* -------------------------------- memory -------------------------------- */

export interface Memory {
  id: string;
  content: string;
  source: "user" | "assistant";
  created_at: string;
}

export async function listMemories(session: Session): Promise<Memory[]> {
  return rest<Memory[]>(
    `memories?select=id,content,source,created_at&order=created_at.desc&limit=200`,
    session,
  );
}

export async function addMemory(
  session: Session,
  content: string,
  source: "user" | "assistant" = "user",
): Promise<Memory | null> {
  const rows = await rest<Memory[]>(`memories`, session, {
    method: "POST",
    headers: RETURNING,
    body: JSON.stringify({
      owner: session.user.id,
      content: content.trim().slice(0, 400),
      source,
    }),
  });
  return rows?.[0] ?? null;
}

export async function deleteMemory(session: Session, id: string): Promise<void> {
  await rest<null>(`memories?id=eq.${encodeURIComponent(id)}`, session, { method: "DELETE" });
}

/**
 * The block prepended to the system prompt.
 *
 * Capped at 40 facts. Beyond that the memories stop being a short briefing and
 * become a second conversation competing with the actual question — and every
 * one of them is billed on every single request.
 */
export function memoryBlock(memories: Memory[]): string {
  const kept = memories.slice(0, 40);
  if (!kept.length) return "";
  return [
    "Things you know about this user from earlier conversations:",
    ...kept.map((m) => `- ${m.content}`),
    "Use them when relevant. Do not list them back unless asked.",
  ].join("\n");
}

/* ------------------------------- projects ------------------------------- */

export interface Project {
  id: string;
  name: string;
  instructions: string;
  created_at: string;
  updated_at: string;
}

export interface ProjectFile {
  id: string;
  project_id: string;
  name: string;
  content: string;
  created_at: string;
}

export async function listProjects(session: Session): Promise<Project[]> {
  return rest<Project[]>(
    `projects?select=id,name,instructions,created_at,updated_at&order=updated_at.desc`,
    session,
  );
}

export async function createProject(session: Session, name: string): Promise<Project | null> {
  const rows = await rest<Project[]>(`projects`, session, {
    method: "POST",
    headers: RETURNING,
    body: JSON.stringify({ owner: session.user.id, name: name.trim().slice(0, 80) }),
  });
  return rows?.[0] ?? null;
}

export async function updateProject(
  session: Session,
  id: string,
  patch: Partial<Pick<Project, "name" | "instructions">>,
): Promise<void> {
  await rest<null>(`projects?id=eq.${encodeURIComponent(id)}`, session, {
    method: "PATCH",
    body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }),
  });
}

export async function deleteProject(session: Session, id: string): Promise<void> {
  // Files go with it: the foreign key cascades.
  await rest<null>(`projects?id=eq.${encodeURIComponent(id)}`, session, { method: "DELETE" });
}

export async function listProjectFiles(
  session: Session,
  projectId: string,
): Promise<ProjectFile[]> {
  return rest<ProjectFile[]>(
    `project_files?select=id,project_id,name,content,created_at&project_id=eq.${encodeURIComponent(projectId)}&order=created_at`,
    session,
  );
}

export async function addProjectFile(
  session: Session,
  projectId: string,
  name: string,
  content: string,
): Promise<ProjectFile | null> {
  const rows = await rest<ProjectFile[]>(`project_files`, session, {
    method: "POST",
    headers: RETURNING,
    body: JSON.stringify({
      owner: session.user.id,
      project_id: projectId,
      name: name.slice(0, 120),
      content,
    }),
  });
  return rows?.[0] ?? null;
}

export async function deleteProjectFile(session: Session, id: string): Promise<void> {
  await rest<null>(`project_files?id=eq.${encodeURIComponent(id)}`, session, { method: "DELETE" });
}

/**
 * A project's contribution to the system prompt: its instructions, plus its
 * reference files.
 *
 * Files are truncated to keep one large upload from crowding out the
 * conversation. 24k characters is roughly 6k tokens of context, which is already
 * a lot to spend on every message.
 */
export function projectBlock(project: Project, files: ProjectFile[], budget = 24_000): string {
  const parts: string[] = [];
  if (project.instructions.trim()) parts.push(project.instructions.trim());

  let left = budget;
  const included: string[] = [];
  for (const file of files) {
    const slice = file.content.slice(0, Math.max(0, left));
    if (!slice) break;
    left -= slice.length;
    included.push(`<file name="${file.name}">\n${slice}\n</file>`);
  }
  if (included.length) {
    parts.push("Reference files for this project:\n" + included.join("\n"));
  }
  return parts.join("\n\n");
}

/* -------------------------------- sharing ------------------------------- */

export interface ShareLink {
  token: string;
  title: string;
  created_at: string;
}

/**
 * A link token.
 *
 * 32 bytes of randomness, hex-encoded, from the platform CSPRNG. `Math.random`
 * would make a link guessable by anyone who has seen one, so it is not used
 * even as a fallback: without crypto this refuses rather than shipping a weak
 * token.
 */
export function makeShareToken(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function createShare(
  session: Session,
  conversationId: string,
  title: string,
  payload: unknown,
): Promise<ShareLink | null> {
  const rows = await rest<ShareLink[]>(`shared_chats`, session, {
    method: "POST",
    headers: RETURNING,
    body: JSON.stringify({
      owner: session.user.id,
      token: makeShareToken(),
      conversation_id: conversationId,
      title: title.slice(0, 120),
      payload,
    }),
  });
  return rows?.[0] ?? null;
}

export async function listShares(session: Session): Promise<ShareLink[]> {
  return rest<ShareLink[]>(
    `shared_chats?select=token,title,created_at&order=created_at.desc`,
    session,
  );
}

export async function deleteShare(session: Session, token: string): Promise<void> {
  await rest<null>(`shared_chats?token=eq.${encodeURIComponent(token)}`, session, {
    method: "DELETE",
  });
}

/**
 * Read a shared chat without a session.
 *
 * This is the only call in the app that runs unauthenticated, and it asks for
 * exactly one row by primary key. There is no listing endpoint to abuse: without
 * a token there is nothing to fetch.
 */
/**
 * Read a shared chat without a session.
 *
 * This is the only call in the app that runs unauthenticated, and it goes
 * through an RPC that takes the token as a required argument.
 *
 * It used to be a plain select filtered by token, which looked equivalent and
 * was not: the filter was a query the client chose to write, and the table's
 * policy was USING (true), so anyone could drop the filter and list every share
 * on the instance. The policy is now gone and the read happens inside a
 * SECURITY DEFINER function, so there is no shape of request that returns a row
 * the caller did not already have a token for.
 *
 * The token shape is checked here as well as in SQL. Not for safety — the
 * database is the gate — but so a malformed link fails instantly instead of
 * spending a round trip to be told nothing.
 */
export async function fetchShared(token: string): Promise<{
  title: string;
  payload: any;
  created_at: string;
} | null> {
  if (!isConfigured() || !/^[0-9a-f]{64}$/.test(token)) return null;

  /*
   * Not `rest()`. That helper refreshes a session before every call, and by
   * design there is no session here: the recipient of a link may not have an
   * account, and asking one to exist would make sharing useless. The anon role
   * is exactly who this call is for.
   */
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/get_shared_chat`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ p_token: token }),
  });
  if (!res.ok) return null;
  const rows = (await res.json()) as { title: string; payload: any; created_at: string }[];
  return rows?.[0] ?? null;
}
