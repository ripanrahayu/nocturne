import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Conversation, Message, PromptPreset, Settings } from "../lib/types";
import { deepestTail, migrateConversation, pathFromHead, type Store } from "./tree";
import { newPreset } from "./tree";

const STORE_KEY = "nocturne.store.v1";
const MAX_TOKENS_MIGRATED = "nocturne.maxtokens.migrated.v1";

/**
 * A title no other conversation is using.
 *
 * Auto-titles are the first 60 characters of the opening message, so asking
 * "Explain the architecture…" twice produced two identical rows in the sidebar
 * with no way to tell them apart. Only the collision gets a suffix, so the
 * common case stays clean.
 */
export function uniqueTitle(
  conversations: { id: string; title: string }[],
  base: string,
  selfId?: string,
): string {
  const taken = new Set(
    conversations.filter((c) => c.id !== selfId).map((c) => c.title),
  );
  if (!taken.has(base)) return base;
  for (let n = 2; n < 1000; n++) {
    const candidate = `${base} (${n})`;
    if (!taken.has(candidate)) return candidate;
  }
  return base;
}

export const DEFAULT_SETTINGS: Settings = {
  providerId: "anthropic",
  keys: {},
  transcription: {
    enabled: false,
    provider: "groq",
    model: "whisper-large-v3-turbo",
    language: "id",
    apiKey: "",
  },
  customBaseUrl: "http://localhost:11434",
  customModel: "",
  customEndpoints: [],
  systemPrompt: "",
  temperature: 1,
  maxTokens: 16000,
  historyLimit: 20,
  streaming: true,
  fontScale: 1,
};

export function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

export function emptyConversation(model: string, systemPrompt = ""): Conversation {
  const now = Date.now();
  return {
    id: uid(),
    title: "New chat",
    createdAt: now,
    updatedAt: now,
    messages: {},
    headId: null,
    model,
    systemPrompt,
    usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
  };
}

/**
 * Give every stored conversation a title no other one is using.
 *
 * Uniqueness was only applied when a chat was created, so everything written
 * before that fix kept its duplicates — which is exactly what people saw:
 * "Hi" twice, with no way to tell them apart. Repairing on load fixes old data
 * in place without asking anyone to start over.
 */
function repairTitles(conversations: Conversation[]): Conversation[] {
  const out: Conversation[] = [];
  for (const c of conversations) {
    out.push({ ...c, title: uniqueTitle(out, c.title) });
  }
  return out;
}

/**
 * Ids deleted on this device that the server may not know about yet.
 *
 * Deleting only touched local state, so the next pull brought the chat straight
 * back — a pinned chat reappeared under PINNED, which looked like the app
 * refusing to forget. These tombstones keep it dead until the server confirms.
 */
const DELETED_KEY = "nocturne.deleted.v1";

/*
 * Per-account storage.
 *
 * Everything used to live under one key, so signing out and in as someone else
 * showed the first account's chats — and the next sync pushed them into the
 * second account. Now each user id has its own key; the plain key is the
 * signed-out/local scope.
 *
 * Settings live under their own per-account key too. They used to stay
 * device-wide on purpose, but that leaked the other way: a second account on
 * the same browser inherited the first account's provider and API keys — and
 * its River selection, which spends a shared test balance. Keys belong to the
 * account that pasted them, not to the device.
 */
const SETTINGS_KEY = "nocturne.settings.v1";
/** Set once the pre-isolation data has been handed to an account. */
const CLAIMED_KEY = "nocturne.store.claimed.v1";
/** Set once the device-wide settings have been handed to an account. */
const SETTINGS_CLAIMED_KEY = "nocturne.settings.claimed.v1";

export function storeKeyFor(owner: string | null | undefined): string {
  return owner ? `${STORE_KEY}.u.${owner}` : STORE_KEY;
}

export function settingsKeyFor(owner: string | null | undefined): string {
  return owner ? `${SETTINGS_KEY}.u.${owner}` : SETTINGS_KEY;
}

function deletedKeyFor(owner: string | null | undefined): string {
  return owner ? `${DELETED_KEY}.u.${owner}` : DELETED_KEY;
}

function readJson(key: string): any {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function loadDeleted(owner: string | null | undefined): string[] {
  const parsed = readJson(deletedKeyFor(owner));
  return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : [];
}

function saveDeleted(owner: string | null | undefined, ids: string[]): void {
  try {
    window.localStorage.setItem(deletedKeyFor(owner), JSON.stringify(ids.slice(-500)));
  } catch {
    /* private mode: the tombstone just will not survive a reload */
  }
}

/**
 * Data saved before isolation has no owner. The first account to sign in on
 * this device after the update takes it (the device's usual user), once; the
 * local scope keeps only the settings, so no later account can inherit it.
 */
function claimLegacy(owner: string): any {
  if (window.localStorage.getItem(CLAIMED_KEY)) return null;
  window.localStorage.setItem(CLAIMED_KEY, owner);
  const legacy = readJson(STORE_KEY);
  if (!legacy) return null;
  window.localStorage.setItem(storeKeyFor(owner), JSON.stringify({ ...legacy, owner }));
  window.localStorage.setItem(
    STORE_KEY,
    JSON.stringify({ conversations: [], presets: [], currentId: null, saved: [], settings: legacy.settings }),
  );
  const tomb = readJson(DELETED_KEY);
  if (Array.isArray(tomb) && tomb.length) {
    window.localStorage.setItem(deletedKeyFor(owner), JSON.stringify(tomb));
    window.localStorage.removeItem(DELETED_KEY);
  }
  return legacy;
}

/**
 * Settings saved before they were per-account have no owner either. The first
 * account to sign in on this device after the update takes the local scope's
 * settings — the device's usual user keeps their keys — and every later
 * account starts from the defaults instead of inheriting someone else's
 * provider and keys. The local scope keeps its own copy either way, like the
 * store claim above leaves a settings-only local store.
 */
function claimLegacySettings(owner: string): any {
  if (window.localStorage.getItem(SETTINGS_CLAIMED_KEY)) return null;
  window.localStorage.setItem(SETTINGS_CLAIMED_KEY, owner);
  const legacy = readJson(SETTINGS_KEY) ?? readJson(STORE_KEY)?.settings ?? null;
  if (!legacy) return null;
  window.localStorage.setItem(settingsKeyFor(owner), JSON.stringify(legacy));
  return legacy;
}

function load(owner: string | null): Store {
  try {
    let parsed = readJson(storeKeyFor(owner));
    if (!parsed && owner) parsed = claimLegacy(owner);
    /*
     * Settings come from the account's own key. For a signed-in account the
     * device-wide key is only read through the one-time claim, never as a
     * live fallback — a fallback would hand every later account the first
     * account's keys again. The settings embedded in the store blob are not
     * a fallback either: persist() writes the whole store for whichever
     * account is active, so an older blob's copy is a snapshot of the
     * device settings at that moment, not of that account's own.
     */
    const ownSettings = owner
      ? (readJson(settingsKeyFor(owner)) ?? claimLegacySettings(owner) ?? null)
      : (readJson(SETTINGS_KEY) ?? parsed?.settings ?? readJson(STORE_KEY)?.settings ?? null);
    const settings: Settings = { ...DEFAULT_SETTINGS, ...(ownSettings ?? {}) };
    /*
     * An account with saved settings has picked a provider at some point; one
     * with none has not. Inferring it once makes the distinction durable, so
     * a fresh account can be asked to choose while everyone else is left
     * alone. persist() saves the flag, so this runs only until then.
     */
    if (settings.providerChosen === undefined) settings.providerChosen = ownSettings != null;
    /*
     * The old default was 4096, a quarter of what the proxy allows. Replies
     * stopped mid-code-block for everyone who never opened Settings, so a
     * saved 4096 (or lower) is lifted once. A value chosen afterwards sticks.
     */
    if (!window.localStorage.getItem(MAX_TOKENS_MIGRATED)) {
      if (settings.maxTokens <= 4096) {
        settings.maxTokens = DEFAULT_SETTINGS.maxTokens;
        // Written back at once: load() can run twice (StrictMode), and the
        // second run must see the lifted value, not the flag alone.
        window.localStorage.setItem(settingsKeyFor(owner), JSON.stringify(settings));
        if (parsed) window.localStorage.setItem(storeKeyFor(owner), JSON.stringify({ ...parsed, settings }));
      }
      window.localStorage.setItem(MAX_TOKENS_MIGRATED, "1");
    }
    if (parsed) {
      return {
        conversations: repairTitles((parsed.conversations ?? []).map(migrateConversation)),
        presets: (parsed.presets ?? []) as PromptPreset[],
        currentId: parsed.currentId ?? null,
        settings,
        saved: Array.isArray(parsed.saved) ? parsed.saved : [],
        owner,
      };
    }
    return { conversations: [], presets: [], currentId: null, settings, saved: [], owner };
  } catch {
    // corrupted or unreadable — start fresh
  }
  return { conversations: [], presets: [], currentId: null, settings: DEFAULT_SETTINGS, saved: [], owner };
}

/*
 * The store copy with old image attachments emptied. Image data is the
 * quota bomb: every screenshot the user attaches is stored base64 inside
 * its message, forever, and a long chat plus a full synced library sails
 * past the browser's storage limit. The send path already drops old
 * images (payload.ts), so an old attachment's pixels are never used
 * again — only its name and size matter for display. The newest message
 * of each conversation keeps its data: it is the one a continued chat
 * still sends. Only the serialized copy is slimmed; the live store in
 * memory is untouched.
 */
function withoutOldImageData(store: Store): Store {
  return {
    ...store,
    conversations: store.conversations.map((c) => ({
      ...c,
      messages: Object.fromEntries(
        Object.entries(c.messages).map(([id, m]) => {
          if (id === c.headId || !m.attachments?.length) return [id, m];
          const attachments = m.attachments.map((a) =>
            a.data && a.mime.startsWith("image/") ? { ...a, data: undefined } : a,
          );
          return [id, { ...m, attachments }];
        }),
      ),
    })),
  };
}

function persist(store: Store): void {
  const owner = store.owner ?? null;
  try {
    window.localStorage.setItem(settingsKeyFor(owner), JSON.stringify(store.settings));
  } catch {
    /* quota — the store write below reports nothing either */
  }
  const key = storeKeyFor(owner);
  try {
    window.localStorage.setItem(key, JSON.stringify(store));
    return;
  } catch {
    /* over quota — fall through to the slimmed copies */
  }
  /*
   * Before dropping whole conversations, drop the bytes that do not
   * matter. The old fallback went straight to slicing the list, and
   * when even that did not fit it gave up silently: messages written
   * afterwards lived only in the tab's memory and vanished with it.
   */
  const slim = withoutOldImageData(store);
  try {
    window.localStorage.setItem(key, JSON.stringify(slim));
    return;
  } catch {
    /* still too big — last resort below */
  }
  try {
    const trimmed: Store = { ...slim, conversations: slim.conversations.slice(0, 20) };
    window.localStorage.setItem(key, JSON.stringify(trimmed));
  } catch {
    /* out of quota — nothing sensible left to do */
  }
}

/** Every account's chats on this device, plus settings and tombstones. */
export function wipeLocalData(): void {
  const doomed: string[] = [];
  for (let i = 0; i < window.localStorage.length; i++) {
    const k = window.localStorage.key(i) ?? "";
    if (/^nocturne\.(store|deleted|settings|artifacts)\b/.test(k)) doomed.push(k);
  }
  for (const k of doomed) window.localStorage.removeItem(k);
}

function initialStore(defaultModel: string, owner: string | null): Store {
  const s = load(owner);
  if (!s.conversations.length) {
    const c = emptyConversation(defaultModel, s.settings.systemPrompt);
    return { ...s, conversations: [c], currentId: c.id };
  }
  if (!s.currentId || !s.conversations.some((c) => c.id === s.currentId)) {
    return { ...s, currentId: s.conversations[0].id };
  }
  return s;
}

/**
 * @param owner the signed-in user's id, or null when signed out. Changing it
 *   swaps the whole store to that account's data in the same render, so the
 *   previous account's chats are never shown or synced under the new one.
 */
export function useConversations(defaultModel: string, owner: string | null = null) {
  const [store, setStore] = useState<Store>(() => initialStore(defaultModel, owner));
  const [deleted, setDeleted] = useState<string[]>(() => loadDeleted(owner));
  const ownerRef = useRef(owner);
  ownerRef.current = owner;

  if ((store.owner ?? null) !== owner) {
    persist(store);
    setStore(initialStore(defaultModel, owner));
    setDeleted(loadDeleted(owner));
  }

  const saveTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    // Written under the store's own owner, never the current one.
    saveTimer.current = window.setTimeout(() => persist(store), 250);
    return () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
    };
  }, [store]);

  const conversation =
    store.conversations.find((c) => c.id === store.currentId) ?? store.conversations[0];

  /** Visible thread for the current conversation. */
  const thread = useMemo(() => (conversation ? pathFromHead(conversation) : []), [conversation]);

  const patchConversation = useCallback(
    (
      id: string,
      patch: Partial<Conversation> | ((c: Conversation) => Partial<Conversation>),
    ) => {
      setStore((s) => ({
        ...s,
        conversations: s.conversations.map((c) =>
          c.id === id ? { ...c, ...(typeof patch === "function" ? patch(c) : patch) } : c,
        ),
      }));
    },
    [],
  );

  /** Add a message as a child of `parentId` and move the head to it. */
  const addMessage = useCallback(
    (convId: string, msg: Message, parentId: string | null) => {
      setStore((s) => ({
        ...s,
        conversations: s.conversations.map((c) => {
          if (c.id !== convId) return c;
          const withMsg: Conversation = {
            ...c,
            messages: { ...c.messages, [msg.id]: { ...msg, parentId } },
            headId: msg.id,
            updatedAt: Date.now(),
          };
          if (c.title === "New chat" && msg.role === "user") {
            withMsg.title = uniqueTitle(
              s.conversations,
              msg.content.replace(/\s+/g, " ").trim().slice(0, 60) || "New chat",
              c.id,
            );
          }
          return withMsg;
        }),
      }));
    },
    [],
  );

  const updateMessage = useCallback((convId: string, msgId: string, patch: Partial<Message>) => {
    setStore((s) => ({
      ...s,
      conversations: s.conversations.map((c) => {
        if (c.id !== convId || !c.messages[msgId]) return c;
        return {
          ...c,
          updatedAt: Date.now(),
          messages: { ...c.messages, [msgId]: { ...c.messages[msgId], ...patch } },
        };
      }),
    }));
  }, []);

  const appendToMessage = useCallback((convId: string, msgId: string, delta: string) => {
    setStore((s) => ({
      ...s,
      conversations: s.conversations.map((c) => {
        const existing = c.messages[msgId];
        if (c.id !== convId || !existing) return c;
        return {
          ...c,
          messages: { ...c.messages, [msgId]: { ...existing, content: existing.content + delta } },
        };
      }),
    }));
  }, []);

  /** Remove a message and everything below it on its own branch only. */
  const deleteBranch = useCallback((convId: string, msgId: string) => {
    setStore((s) => ({
      ...s,
      conversations: s.conversations.map((c) => {
        if (c.id !== convId) return c;
        const doomed = new Set<string>();
        const stack = [msgId];
        while (stack.length) {
          const id = stack.pop()!;
          if (doomed.has(id)) continue;
          doomed.add(id);
          for (const m of Object.values(c.messages)) {
            if (m.parentId === id) stack.push(m.id);
          }
        }
        const messages: Record<string, Message> = {};
        for (const [id, m] of Object.entries(c.messages)) {
          if (!doomed.has(id)) messages[id] = m;
        }
        const parent = c.messages[msgId]?.parentId ?? null;
        const headStillExists = c.headId ? messages[c.headId] : false;
        return {
          ...c,
          messages,
          updatedAt: Date.now(),
          headId: headStillExists ? c.headId : parent,
        };
      }),
    }));
  }, []);

  const setHead = useCallback((convId: string, msgId: string) => {
    setStore((s) => ({
      ...s,
      conversations: s.conversations.map((c) =>
        c.id === convId ? { ...c, headId: msgId, updatedAt: Date.now() } : c,
      ),
    }));
  }, []);

  /** Jump to the deepest message on a sibling branch. */
  const switchBranch = useCallback((convId: string, siblingId: string) => {
    setStore((s) => ({
      ...s,
      conversations: s.conversations.map((c) => {
        if (c.id !== convId || !c.messages[siblingId]) return c;
        const tail = deepestTail(c, c.messages[siblingId]);
        return { ...c, headId: tail.id, updatedAt: Date.now() };
      }),
    }));
  }, []);

  const newConversation = useCallback((model: string, systemPrompt: string) => {
    const c = emptyConversation(model, systemPrompt);
    setStore((s) => ({ ...s, conversations: [c, ...s.conversations], currentId: c.id }));
    return c;
  }, []);


  const deleteConversation = useCallback((id: string, fallbackModel: string) => {
    setStore((s) => {
      const remaining = s.conversations.filter((c) => c.id !== id);
      const list = remaining.length ? remaining : [emptyConversation(fallbackModel)];
      return {
        ...s,
        conversations: list,
        currentId: s.currentId === id ? list[0].id : s.currentId,
      };
    });
    // Remember it so a pull cannot bring it back before the server is told.
    setDeleted((prev) => {
      const next = prev.includes(id) ? prev : [...prev, id];
      saveDeleted(ownerRef.current, next);
      return next;
    });
  }, []);

  /** The server has forgotten these ids; stop guarding them. */
  const forgetDeleted = useCallback((ids: string[]) => {
    if (!ids.length) return;
    setDeleted((prev) => {
      const next = prev.filter((x) => !ids.includes(x));
      saveDeleted(ownerRef.current, next);
      return next;
    });
  }, []);

  const selectConversation = useCallback((id: string) => {
    setStore((s) => ({ ...s, currentId: id }));
  }, []);

  const renameConversation = useCallback(
    (id: string, title: string) => patchConversation(id, { title }),
    [patchConversation],
  );

  /** The user has this conversation open: its replies stop counting as unread. */
  const markConversationSeen = useCallback(
    (id: string) => patchConversation(id, { seenAt: Date.now() }),
    [patchConversation],
  );

  /**
   * Save a reply out of the transcript.
   *
   * The text is copied, not referenced. Conversations get deleted, branches get
   * abandoned, replies get regenerated over — a saved answer that vanished with
   * any of those was never really saved.
   */
  const saveMessage = useCallback(
    (m: { id: string; role: "user" | "assistant"; content: string }, conversationTitle: string) => {
      const conversationId = store.currentId ?? "";
      setStore((s) => {
        const already = (s.saved ?? []).some(
          (x) => x.content === m.content && x.conversationId === conversationId,
        );
        if (already) return s;
        return {
          ...s,
          saved: [
            {
              id: uid(),
              conversationId,
              conversationTitle,
              role: m.role,
              content: m.content,
              savedAt: Date.now(),
            },
            ...(s.saved ?? []),
          ].slice(0, 200),
        };
      });
    },
    [store.currentId],
  );

  const deleteSaved = useCallback((id: string) => {
    setStore((s) => ({ ...s, saved: (s.saved ?? []).filter((x) => x.id !== id) }));
  }, []);

  const togglePin = useCallback((id: string) => {
    setStore((s) => ({
      ...s,
      conversations: s.conversations.map((c) =>
        c.id === id ? { ...c, pinned: !c.pinned } : c,
      ),
    }));
  }, []);

  const setSettings = useCallback((patch: Partial<Settings>) => {
    setStore((s) => ({ ...s, settings: { ...s.settings, ...patch } }));
  }, []);

  /* ------------------------------- presets ------------------------------- */

  const addPreset = useCallback((preset: PromptPreset) => {
    setStore((s) => ({ ...s, presets: [preset, ...s.presets] }));
  }, []);

  const createPreset = useCallback(
    (name: string, body: string, description = "") => {
      const p = newPreset(name, body, description);
      setStore((s) => ({ ...s, presets: [p, ...s.presets] }));
      return p;
    },
    [],
  );

  const updatePreset = useCallback((id: string, patch: Partial<PromptPreset>) => {
    setStore((s) => ({
      ...s,
      presets: s.presets.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));
  }, []);

  const deletePreset = useCallback((id: string) => {
    setStore((s) => ({ ...s, presets: s.presets.filter((p) => p.id !== id) }));
  }, []);

  const bumpPreset = useCallback((id: string) => {
    setStore((s) => ({
      ...s,
      presets: s.presets.map((p) =>
        p.id === id ? { ...p, usageCount: p.usageCount + 1 } : p,
      ),
    }));
  }, []);

  const importStore = useCallback((next: { conversations: any[]; settings?: Settings; presets?: any[] }) => {
    setStore((s) => {
      const conversations = (next.conversations ?? []).map(migrateConversation);
      return {
        ...s,
        conversations: conversations.length ? conversations : [emptyConversation("")],
        currentId: conversations[0]?.id ?? null,
        presets: next.presets ?? s.presets,
        settings: { ...s.settings, ...(next.settings ?? {}) },
      };
    });
  }, []);

  /**
   * Replace conversations with a merged set coming from the cloud, keeping the
   * current selection when it survived the merge. Settings and API keys are
   * never touched here — they stay device-local on purpose.
   */
  const applyRemote = useCallback(
    (conversations: Conversation[], presets: PromptPreset[] | null, owner?: string | null) => {
      setStore((s) => {
        // A pull that started under another account must not land here.
        if (owner !== undefined && (s.owner ?? null) !== owner) return s;
        const gone = new Set(loadDeleted(s.owner));
        const list = conversations
          .filter((c) => !gone.has(c.id))
          .map(migrateConversation);
        const keep =
          s.currentId && list.some((c) => c.id === s.currentId)
            ? s.currentId
            : (list[0]?.id ?? null);
        /*
         * Merge presets by id. Never replace the list.
         *
         * This used to be `presets && presets.length ? presets : s.presets`,
         * which threw away anything created since the last push. A user who
         * had one preset in the cloud and made a second one watched it appear
         * and then vanish on the next sync, because the server still only knew
         * about the first. Local wins on conflict: this device is where the
         * edit just happened.
         */
        const merged = new Map<string, PromptPreset>();
        for (const p of presets ?? []) merged.set(p.id, p);
        for (const p of s.presets) merged.set(p.id, p);
        return {
          ...s,
          conversations: list.length ? list : s.conversations,
          currentId: keep,
          presets: [...merged.values()],
        };
      });
    },
    [],
  );

  return {
    conversations: store.conversations,
    presets: store.presets,
    currentId: store.currentId,
    conversation,
    thread,
    settings: store.settings,
    setSettings,
    patchConversation,
    addMessage,
    updateMessage,
    appendToMessage,
    deleteBranch,
    setHead,
    switchBranch,
    newConversation,
    deleteConversation,
    deleted,
    forgetDeleted,
    selectConversation,
    renameConversation,
    markConversationSeen,
    togglePin,
    saved: store.saved ?? [],
    saveMessage,
    deleteSaved,
    createPreset,
    updatePreset,
    deletePreset,
    bumpPreset,
    importStore,
    applyRemote,
    storeRaw: store,
  };
}
