import type { Conversation, Message, PromptPreset, Settings } from "./types";

/** Walk from the head back to the root — this is the thread the user sees. */
export function pathFromHead(conv: Conversation): Message[] {
  const out: Message[] = [];
  let id = conv.headId;
  const seen = new Set<string>();
  while (id) {
    const m = conv.messages[id];
    if (!m || seen.has(m.id)) break;
    seen.add(m.id);
    out.push(m);
    id = m.parentId;
  }
  return out.reverse();
}

export function childrenOf(conv: Conversation, parentId: string | null): Message[] {
  return Object.values(conv.messages)
    .filter((m) => m.parentId === parentId)
    .sort((a, b) => a.createdAt - b.createdAt);
}

/** All siblings of a message, in creation order (itself included). */
export function siblingsOf(conv: Conversation, msg: Message): Message[] {
  return childrenOf(conv, msg.parentId);
}

export function siblingIndex(conv: Conversation, msg: Message): number {
  return siblingsOf(conv, msg).findIndex((m) => m.id === msg.id);
}

/** Depth of a message in the tree (root = 0). */
export function depthOf(conv: Conversation, msg: Message): number {
  let d = 0;
  let cur: Message | undefined = msg;
  const seen = new Set<string>();
  while (cur?.parentId) {
    if (seen.has(cur.id)) break;
    seen.add(cur.id);
    cur = conv.messages[cur.parentId];
    d++;
  }
  return d;
}

/**
 * Point the conversation at a different message: everything above it stays,
 * everything below is simply not on the visible path any more (but is kept).
 */
export function headAt(conv: Conversation, messageId: string): Conversation {
  return { ...conv, headId: messageId, updatedAt: Date.now() };
}

/** Latest descendant on a branch — used when switching siblings. */
export function deepestTail(conv: Conversation, from: Message): Message {
  let cur = from;
  const seen = new Set<string>();
  for (;;) {
    if (seen.has(cur.id)) break;
    seen.add(cur.id);
    const kids = childrenOf(conv, cur.id);
    if (!kids.length) break;
    cur = kids[kids.length - 1];
  }
  return cur;
}

export function countBranches(conv: Conversation): number {
  const parents = new Set<Message["parentId"]>();
  let extra = 0;
  for (const m of Object.values(conv.messages)) {
    if (parents.has(m.parentId)) extra++;
    parents.add(m.parentId);
  }
  return extra;
}

export function titleOf(conv: Conversation): string {
  if (conv.title !== "New chat") return conv.title;
  const first = pathFromHead(conv).find((m) => m.role === "user");
  return first?.content.replace(/\s+/g, " ").trim().slice(0, 60) || "New chat";
}

/* --------------------------- prompt templates --------------------------- */

const VAR_RE = /\{\{\s*([\w.-]+)\s*\}\}/g;

export function extractVariables(body: string): string[] {
  const found = new Set<string>();
  let m: RegExpExecArray | null;
  VAR_RE.lastIndex = 0;
  while ((m = VAR_RE.exec(body))) found.add(m[1]);
  return [...found];
}

export function fillVariables(body: string, values: Record<string, string>): string {
  return body.replace(VAR_RE, (whole, name: string) => {
    const v = values[name];
    return v !== undefined && v !== "" ? v : whole;
  });
}

export function newPreset(name: string, body: string, description = ""): PromptPreset {
  return {
    id: Math.random().toString(36).slice(2, 10),
    name,
    body,
    description,
    createdAt: Date.now(),
    usageCount: 0,
  };
}

/* ------------------------------ migration ------------------------------ */

/**
 * v1 stored `messages` as an array with no parent links. Convert to a tree with
 * a linear chain so nothing is lost.
 */
/** The unread baseline for a pre-badge conversation: its newest reply is seen. */
function seenBaseline(messages: Record<string, Message>): number {
  let max = 0;
  for (const m of Object.values(messages)) {
    if (m.role === "assistant" && m.createdAt > max) max = m.createdAt;
  }
  return max;
}

export function migrateConversation(raw: any): Conversation {
  if (Array.isArray(raw?.messages)) {
    const map: Record<string, Message> = {};
    let prev: string | null = null;
    for (const m of raw.messages as Message[]) {
      const msg: Message = { ...m, parentId: prev };
      map[msg.id] = msg;
      prev = msg.id;
    }
    return {
      ...raw,
      messages: map,
      headId: prev,
      seenAt: raw.seenAt ?? seenBaseline(map),
    } as Conversation;
  }
  if (raw && typeof raw.messages === "object" && raw.messages !== null) {
    return {
      ...raw,
      messages: raw.messages,
      headId: raw.headId ?? null,
      seenAt: raw.seenAt ?? seenBaseline(raw.messages),
    } as Conversation;
  }
  return {
    id: raw?.id ?? Math.random().toString(36).slice(2, 10),
    title: raw?.title ?? "New chat",
    createdAt: raw?.createdAt ?? Date.now(),
    updatedAt: raw?.updatedAt ?? Date.now(),
    messages: {},
    headId: null,
    model: raw?.model ?? "",
    systemPrompt: raw?.systemPrompt ?? "",
    usage: raw?.usage ?? { inputTokens: 0, outputTokens: 0, costUsd: 0 },
    // Carried through by hand: a field missing here is silently dropped on
    // every reload, which is how a project assignment would vanish.
    projectId: typeof raw?.projectId === "string" ? raw.projectId : undefined,
  };
}

export type Store = {
  conversations: Conversation[];
  presets: PromptPreset[];
  currentId: string | null;
  settings: Settings;
  /**
   * Saved replies, held flat rather than on the message.
   *
   * A pinned reply has to survive the conversation being deleted, branching away
   * from it, or regenerating over it — the whole point of saving something is
   * that it is no longer only in one thread. Copying the text here is what makes
   * that true; a flag on the message would lose it in all three cases.
   */
  /** Saved replies — distinct from a pinned conversation, which already exists. */
  saved?: SavedMessage[];
  /**
   * The signed-in user this data belongs to; null is the signed-out/local
   * scope. Each owner has its own storage key, and sync refuses to push a
   * store whose owner is not the session's user.
   */
  owner?: string | null;
};

export interface SavedMessage {
  /** Unique to the pin, not to the message — the same text can be saved twice. */
  id: string;
  conversationId: string;
  conversationTitle: string;
  role: "user" | "assistant";
  content: string;
  savedAt: number;
}
