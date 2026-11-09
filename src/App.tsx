import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Sidebar } from "./components/Sidebar";
import { Composer } from "./components/Composer";
import { MessageView } from "./components/MessageView";
import { SettingsModal } from "./components/SettingsModal";
import { PromptLibrary } from "./components/PromptLibrary";
import { AccountModal } from "./components/AccountModal";
import { UsagePanel } from "./components/UsagePanel";
import { AboutModal } from "./components/AboutModal";
import { LoginScreen } from "./components/LoginScreen";
import { IconDownload, IconMenu, IconPlus, IconSpark } from "./components/Icons";
import { useConversations, uid } from "./lib/store";
import { PROVIDERS, modelInfo, effortOptions, type EffortLevel } from "./lib/providers";
import type { Attachment, Message, Settings } from "./lib/types";
import { downloadFile } from "./lib/utils";
import { streamChat } from "./lib/api";
import { headAt, pathFromHead } from "./lib/tree";
import { useSync } from "./lib/sync";
import { isOwnerEmail, isPrivateInstance } from "./lib/env";
import { getLang, SPEECH_TAG } from "./lib/i18n";

/**
 * Shown when a model derails mid-answer. The text is discarded rather than
 * kept: a wall of mixed-script noise is not a reply, and leaving it there
 * makes the conversation look broken for anyone reading it later.
 */
const GARBLED =
  "That reply came back as mixed-language noise instead of an answer, so it was discarded. Retry, or choose another model in the top bar.";

/**
 * Shown when the model spent its whole output budget before writing anything.
 * Long logs make reasoning models think past the limit; the fix is a shorter
 * question or a model that answers directly, not a retry of the same thing.
 */
const BUDGET =
  "That model used up its whole reply budget on hidden reasoning before writing an answer. Ask something narrower, or switch to a model that answers directly.";

/** Narrow enough that long labels must be shortened. */
const NARROW_QUERY = "(max-width: 560px)";

/*
 * A private build refuses to open without an owner account. The shared River
 * balance belongs to one person; letting strangers in, even just to look, was
 * never intended.
 */
function PrivateNotice() {
  return (
    <div className="login-wrap">
      <div className="login-card">
        <h1 className="login-title">Nocturne</h1>
        <p className="login-sub">
          This is a private instance. Sign in with the owner account to use it.
        </p>
      </div>
    </div>
  );
}

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(
    () => typeof window.matchMedia === "function" && window.matchMedia(NARROW_QUERY).matches,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(NARROW_QUERY);
    const onChange = () => setNarrow(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return narrow;
}

function Toast({ text }: { text: string }) {
  return <div className="toast">{text}</div>;
}

const STARTERS = [
  {
    title: "Debug a tricky bug",
    body: "Here's a stack trace and what I've tried so far. Walk me through finding the root cause.",
  },
  {
    title: "Explain a codebase",
    body: "Explain the architecture of this project, file by file, starting with the entry point.",
  },
  {
    title: "Draft something",
    body: "Write a tight, clear README for the project I'm about to describe.",
  },
  {
    title: "Think out loud",
    body: "Argue both sides of a decision I'm stuck on, then give me your call and why.",
  },
];

export default function App() {
  const defaultModel = PROVIDERS.anthropic.models[0];
  const privateMode = isPrivateInstance();
  const lang = getLang();
  const store = useConversations(defaultModel);
  const narrow = useNarrow();
  const { conversation, settings, thread } = store;

  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth > 820);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [draft, setDraft] = useState("");
  // Bumped whenever an outside source fills the composer, so it can take focus.
  const [fillTick, setFillTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [sysOpen, setSysOpen] = useState(false);
  const [pendingPresetId, setPendingPresetId] = useState<string | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [usageOpen, setUsageOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [localMode, setLocalMode] = useState(() => {
    try {
      return window.localStorage.getItem("nocturne.localmode.v1") === "1";
    } catch {
      return false;
    }
  });

  const syncApi = useSync({
    store: store.storeRaw,
    applyRemote: store.applyRemote,
    deleted: store.deleted,
    forgetDeleted: store.forgetDeleted,
  });

  // If a Google sign-in came back with an error, show the account modal so the
  // message is visible instead of silently dropping the user on the app.
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinnedToBottom = useRef(true);
  const [streamId, setStreamId] = useState<string | null>(null);

  const showToast = useCallback((text: string) => {
    setToast(text);
    setTimeout(() => setToast((t) => (t === text ? null : t)), 2200);
  }, []);

  useEffect(() => {
    if (!syncApi.error) return;
    // A failed delete is the one sync error worth interrupting for: the chat is
    // hidden locally, so silence would look like it worked.
    if (/delete/i.test(syncApi.error)) showToast(syncApi.error);
    else setAccountOpen(true);
  }, [syncApi.error, showToast]);


  const model = conversation?.model ?? defaultModel;
  const provider = PROVIDERS[settings.providerId];

  useEffect(() => {
    // A custom endpoint gets its model id from a free-text field, so keep the
    // conversation pointing at it. Otherwise the topbar (and every saved
    // transcript) still claims to be on the previous provider's model.
    if (settings.providerId !== "custom" || !settings.customModel) return;
    const id = store.currentId;
    if (!id) return;
    const c = store.conversations.find((x) => x.id === id);
    if (c && c.model !== settings.customModel) {
      store.patchConversation(id, { model: settings.customModel });
    }
  }, [settings.providerId, settings.customModel, store.currentId, store.conversations]);
  const modelOptions = useMemo(() => {
    const base = provider.models.length ? provider.models : [model];
    return base.includes(model) ? base : [model, ...base];
  }, [provider, model]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      pinnedToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!pinnedToBottom.current) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread.length, thread[thread.length - 1]?.content, conversation?.id]);

  useEffect(() => {
    if (!conversation) return;
    document.title =
      conversation.title === "New chat" ? "Nocturne" : `${conversation.title} — Nocturne`;
  }, [conversation?.title, conversation]);

  /* ------------------------------ the turn ------------------------------ */

  /**
   * Create `user` as a child of `parentId`, then stream the reply as its child.
   * Everything already under `parentId` stays put — a new sibling branch appears.
   */
  const runTurn = useCallback(
    async (convId: string, parentId: string | null, userMsg: Message, history: Message[]) => {
      const modelId = store.conversations.find((c) => c.id === convId)?.model ?? defaultModel;
      const ownPrompt =
        store.conversations.find((c) => c.id === convId)?.systemPrompt || settings.systemPrompt;
      /*
       * The interface language is also the language to answer in. Without this,
       * picking Indonesian only translated the buttons while every reply stayed
       * in English, which is not what the setting means. An explicit system
       * prompt wins, since someone who wrote instructions has already said what
       * they want.
       */
      const sysPrompt = ownPrompt.trim()
        ? ownPrompt
        : lang === "id"
          ? "Jawab dalam bahasa Indonesia yang natural, kecuali pengguna memakai bahasa lain."
          : "";

      store.addMessage(convId, userMsg, parentId);

      const controller = new AbortController();
      abortRef.current = controller;
      setBusy(true);

      const startedAt = Date.now();
      const assistantId = `stream-${uid()}`;
      setStreamId(assistantId);
      store.addMessage(
        convId,
        { id: assistantId, role: "assistant", content: "", createdAt: startedAt, model: modelId, parentId: userMsg.id },
        userMsg.id,
      );
      pinnedToBottom.current = true;

      await streamChat(
        { settings, model: modelId, systemPrompt: sysPrompt, messages: history, signal: controller.signal },
        {
          onDelta: (text) => store.appendToMessage(convId, assistantId, text),
          onUsage: (usage) => {
            store.updateMessage(convId, assistantId, { usage });
            store.patchConversation(convId, (c) => ({
              usage: {
                inputTokens: c.usage.inputTokens + usage.inputTokens,
                outputTokens: c.usage.outputTokens + usage.outputTokens,
                costUsd: c.usage.costUsd + usage.costUsd,
              },
            }));
          },
          onDone: (stopReason) => store.updateMessage(convId, assistantId, { stopReason }),
          onError: (message) => store.updateMessage(convId, assistantId, { error: message, content: "" }),
          // Checked after the stream ends: a garbled reply is not a reply, and
          // keeping it as one wastes the next person's read.
          onGarbled: () => store.updateMessage(convId, assistantId, { error: GARBLED, content: "" }),
        },
      );

      // Swap the temp streaming id for a permanent one.
      store.patchConversation(convId, (c) => {
        const live = c.messages[assistantId];
        if (!live) return {};
        const realId = uid();
        const messages = { ...c.messages };
        delete messages[assistantId];
        messages[realId] = {
          ...live,
          id: realId,
          // A failed turn says nothing about how long a real answer takes.
          elapsedMs: live.error ? undefined : Date.now() - startedAt,
        };
        return {
          messages,
          headId: c.headId === assistantId ? realId : c.headId,
        };
      });

      abortRef.current = null;
      setStreamId(null);
      setBusy(false);
    },
    [defaultModel, settings, store],
  );

  const send = useCallback(
    (text: string, attachments: Attachment[]) => {
      if (!conversation) return;
      const parentId = conversation.headId;
      const history = pathFromHead(conversation);
      const userMsg: Message = {
        id: uid(),
        role: "user",
        content: text,
        createdAt: Date.now(),
        attachments: attachments.length ? attachments : undefined,
        parentId,
      };
      const presetId = pendingPresetId;
      setPendingPresetId(null);
      if (presetId) store.bumpPreset(presetId);
      void runTurn(conversation.id, parentId, userMsg, [...history, userMsg]);
    },
    [conversation, pendingPresetId, runTurn, store],
  );

  /** Regenerate an assistant message: new sibling under the same user message. */
  const regenerate = useCallback(
    (msg: Message) => {
      if (!conversation || busy) return;
      const parent = msg.parentId ? conversation.messages[msg.parentId] : null;
      if (!parent) return;
      const history = pathFromHead({ ...conversation, headId: parent.id });
      store.setHead(conversation.id, parent.id);

      const controller = new AbortController();
      abortRef.current = controller;
      setBusy(true);
      const startedAt = Date.now();
      const assistantId = `stream-${uid()}`;
      setStreamId(assistantId);
      store.addMessage(
        conversation.id,
        {
          id: assistantId,
          role: "assistant",
          content: "",
          createdAt: startedAt,
          model: conversation.model,
          parentId: parent.id,
        },
        parent.id,
      );

      void streamChat(
        {
          settings,
          model: conversation.model,
          systemPrompt: conversation.systemPrompt || settings.systemPrompt,
          messages: history,
          signal: controller.signal,
        },
        {
          onDelta: (t) => store.appendToMessage(conversation.id, assistantId, t),
          onUsage: (usage) => store.updateMessage(conversation.id, assistantId, { usage }),
          onDone: (stopReason) => {
            /*
             * "length" means the model ran out of output budget — on a long
             * log a reasoning model can spend the whole allowance thinking and
             * emit nothing, which used to look like the model answering with
             * silence. Say what happened instead of leaving an empty bubble.
             */
            if (stopReason === "length") {
              const live = conversation.messages[assistantId];
              const empty = !live || live.content.trim().length === 0;
              store.updateMessage(conversation.id, assistantId, {
                stopReason,
                error: empty ? BUDGET : undefined,
              });
              return;
            }
            store.updateMessage(conversation.id, assistantId, { stopReason });
          },
          onGarbled: () =>
            store.updateMessage(conversation.id, assistantId, { error: GARBLED, content: "" }),
          onError: (message) =>
            store.updateMessage(conversation.id, assistantId, { error: message, content: "" }),
        },
      ).then(() => {
        store.patchConversation(conversation.id, (c) => {
          const live = c.messages[assistantId];
          if (!live) return {};
          const realId = uid();
          const messages = { ...c.messages };
          delete messages[assistantId];
          messages[realId] = {
            ...live,
            id: realId,
            elapsedMs: live.error ? undefined : Date.now() - startedAt,
          };
          return { messages, headId: c.headId === assistantId ? realId : c.headId };
        });
        abortRef.current = null;
        setStreamId(null);
        setBusy(false);
      });
    },
    [busy, conversation, settings, store],
  );

  /** Editing an old message forks a new branch from its parent. */
  const editAndResend = useCallback(
    (msg: Message, newText: string) => {
      if (!conversation || busy) return;
      const parentId = msg.parentId;
      const history = parentId
        ? pathFromHead({ ...conversation, headId: parentId })
        : [];
      const edited: Message = {
        ...msg,
        id: uid(),
        content: newText,
        createdAt: Date.now(),
        usage: undefined,
        error: undefined,
        stopReason: undefined,
      };
      void runTurn(conversation.id, parentId, edited, [...history, edited]);
    },
    [busy, conversation, runTurn],
  );

  const stop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const jumpTo = useCallback(
    (msgId: string) => {
      if (conversation) store.setHead(conversation.id, msgId);
    },
    [conversation, store],
  );

  /* ----------------------------- shortcuts ----------------------------- */

  const newChat = useCallback(() => {
    if (busy) stop();
    store.newConversation(model, settings.systemPrompt);
  }, [busy, model, settings.systemPrompt, stop, store]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.shiftKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        newChat();
      }
      if (mod && e.key === ",") {
        e.preventDefault();
        setSettingsOpen(true);
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setLibraryOpen(true);
      }
      if (e.key === "Escape" && busy) stop();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, newChat, stop]);

  /* ------------------------------ actions ------------------------------ */

  const exportConversation = () => {
    if (!conversation) return;
    const md = [
      `# ${conversation.title}`,
      `_${new Date(conversation.createdAt).toLocaleString()} · ${modelInfo(conversation.model).label}_`,
      "",
      ...thread.map((m) =>
        m.role === "user" ? `## You\n\n${m.content}\n` : `## Assistant\n\n${m.content}\n`,
      ),
    ].join("\n");
    downloadFile(`${conversation.title.replace(/[^\w\- ]+/g, "").trim() || "chat"}.md`, md);
    showToast("Exported as Markdown");
  };

  const exportAll = () => {
    downloadFile(
      `nocturne-backup-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(
        {
          version: 2,
          exportedAt: Date.now(),
          settings,
          presets: store.presets,
          conversations: store.conversations,
        },
        null,
        2,
      ),
      "application/json",
    );
    showToast("Backup downloaded");
  };

  const importAll = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const json = JSON.parse(String(reader.result));
        if (!Array.isArray(json.conversations) && !Array.isArray(json.presets))
          throw new Error("Not a Nocturne backup");
        store.importStore({
          conversations: json.conversations ?? [],
          presets: json.presets,
          settings: json.settings,
        });
        showToast("Import complete");
      } catch (err) {
        showToast(`Import failed: ${(err as Error).message}`);
      }
    };
    reader.readAsText(file);
  };

  const wipe = () => {
    if (!confirm("Delete every conversation, preset, key and setting? This cannot be undone."))
      return;
    window.localStorage.removeItem("nocturne.store.v1");
    location.reload();
  };

  const totalUsage = store.conversations.reduce(
    (acc, c) => ({
      inputTokens: acc.inputTokens + c.usage.inputTokens,
      outputTokens: acc.outputTokens + c.usage.outputTokens,
      costUsd: acc.costUsd + c.usage.costUsd,
    }),
    { inputTokens: 0, outputTokens: 0, costUsd: 0 },
  );

  const activeSysPrompt = conversation?.systemPrompt ?? "";
  const hasKey = !provider.needsKey || Boolean(settings.keys[settings.providerId]?.trim());
  const lastAssistantId = [...thread].reverse().find((m) => m.role === "assistant")?.id;

  /*
   * Private build: no session, no app — and no "continue without an account"
   * door either, which is what let a stranger past the login screen.
   */
  if (privateMode && !syncApi.session) {
    return (
      <LoginScreen
        configured={syncApi.configured}
        error={syncApi.error}
        busy={false}
        onSignIn={syncApi.signIn}
        onSignUp={syncApi.signUp}
        onGoogle={syncApi.signInWithGoogle}
        googleReady={syncApi.googleAvailable}
        privateMode
        onLocal={() => {}}
        onClearError={syncApi.clearError}
      />
    );
  }

  // A signed-in account that is not the owner is turned away rather than
  // handed the owner's balance.
  if (privateMode && syncApi.session && !isOwnerEmail(syncApi.session.user.email)) {
    return <PrivateNotice />;
  }

  if (syncApi.configured && !syncApi.session && !localMode) {
    return (
      <LoginScreen
        configured={syncApi.configured}
        error={syncApi.error}
        busy={false}
        onSignIn={syncApi.signIn}
        onSignUp={syncApi.signUp}
        onGoogle={syncApi.signInWithGoogle}
        googleReady={syncApi.googleAvailable}
        onLocal={() => {
          try {
            window.localStorage.setItem("nocturne.localmode.v1", "1");
          } catch {
            /* private mode: the choice just will not persist */
          }
          setLocalMode(true);
        }}
        onClearError={syncApi.clearError}
      />
    );
  }

  return (
    <div className="app">
      <Sidebar
        conversations={store.conversations}
        currentId={store.currentId}
        collapsed={!sidebarOpen}
        totalUsage={totalUsage}
        onNew={() => {
          newChat();
          if (window.innerWidth <= 820) setSidebarOpen(false);
        }}
        onSelect={(id) => {
          store.selectConversation(id);
          if (window.innerWidth <= 820) setSidebarOpen(false);
        }}
        onDelete={(id) => store.deleteConversation(id, model)}
        onRename={store.renameConversation}
        onTogglePin={store.togglePin}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenPresets={() => setLibraryOpen(true)}
        onOpenUsage={() => setUsageOpen(true)}
        onOpenAbout={() => setAboutOpen(true)}
        onOpenAccount={() => setAccountOpen(true)}
        accountEmail={syncApi.session?.user.email ?? null}
        presetCount={store.presets.length}
      />
      {sidebarOpen && window.innerWidth <= 820 && (
        <div className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} />
      )}

      <main className="main">
        <div className="topbar">
          <button className="icon-btn" onClick={() => setSidebarOpen((v) => !v)} title="Toggle sidebar">
            <IconMenu size={18} />
          </button>
          <button className="icon-btn" onClick={newChat} title="New chat (⌘/Ctrl+Shift+O)">
            <IconPlus size={18} />
          </button>

          <div className="model-pill">
            <span
              className="status-dot"
              style={{ background: hasKey ? "var(--moss)" : "var(--ember)" }}
            />
            <select value={model} onChange={(e) => conversation && store.patchConversation(conversation.id, { model: e.target.value })}>
              {modelOptions.map((m) => (
                <option key={m} value={m}>
                  {narrow ? modelInfo(m).short ?? modelInfo(m).label : modelInfo(m).label}
                </option>
              ))}
            </select>
          </div>

          {effortOptions(model) && (
            <div className="effort-pill" title="How hard the model thinks before answering">
              <IconSpark size={13} />
              <select
                aria-label="Reasoning effort"
                value={settings.effort?.[model] ?? "medium"}
                onChange={(e) =>
                  store.setSettings({
                    effort: { ...(settings.effort ?? {}), [model]: e.target.value as EffortLevel },
                  })
                }
              >
                {effortOptions(model)!.map((opt) => (
                  <option key={opt.level} value={opt.level}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="topbar-spacer" />

          <button
            className={`sync-pill${syncApi.sync === "error" || syncApi.sync === "offline" ? " warn" : ""}`}
            onClick={() => setAccountOpen(true)}
            title={
              syncApi.configured
                ? syncApi.session
                  ? `Signed in as ${syncApi.session.user.email ?? "you"}`
                  : "Sign in to sync across devices"
                : "Sync is not configured — chats stay on this device"
            }
          >
            <span
              className="status-dot"
              style={{
                background: !syncApi.configured
                  ? "var(--ink-500)"
                  : syncApi.sync === "syncing"
                    ? "var(--ember)"
                    : syncApi.sync === "synced"
                      ? "var(--moss)"
                      : syncApi.sync === "offline" || syncApi.sync === "error"
                        ? "var(--ember)"
                        : "var(--ink-400)",
              }}
            />
            <span className="sync-label">
              {!syncApi.configured
                ? "Local"
                : !syncApi.session
                  ? "Sign in"
                  : syncApi.sync === "syncing"
                    ? "Syncing…"
                    : syncApi.sync === "synced"
                      ? "Synced"
                      : syncApi.sync === "offline"
                        ? "Offline"
                        : syncApi.plan.tier === "pro"
                          ? "Pro"
                          : "Synced"}
            </span>
          </button>

          <button className="icon-btn" onClick={() => setLibraryOpen(true)} title="Prompt library (⌘/Ctrl+Shift+P)">
            <IconSpark size={17} />
          </button>
          <button
            className={`icon-btn${activeSysPrompt ? " on" : ""}`}
            title={activeSysPrompt ? "Edit system prompt" : "Add a system prompt"}
            onClick={() => setSysOpen(true)}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
              <path d="M4 6h16M4 12h10M4 18h13" />
            </svg>
          </button>
          <button className="icon-btn" onClick={exportConversation} title="Export chat as Markdown">
            <IconDownload size={17} />
          </button>
        </div>

        <div className="scroller" ref={scrollRef}>
          {thread.length === 0 ? (
            <div className="empty">
              <div className="empty-mark">
                Where do we <em>begin</em>?
              </div>
              <div className="empty-sub">
                {hasKey
                  ? "Ask anything. Everything stays on this device — only the request itself goes to your provider."
                  : `Add your ${provider.label} API key in Settings, or point Nocturne at a local model.`}
              </div>
              <div className="starters">
                {STARTERS.map((s) => (
                  <button
                    key={s.title}
                    className="starter"
                    onClick={() => {
                      setDraft(s.body);
                      setFillTick((n) => n + 1);
                    }}
                  >
                    <strong>{s.title}</strong>
                    {s.body}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="thread">
              {thread.map((m) => (
                <MessageView
                  key={m.id}
                  conversation={conversation!}
                  message={m}
                  isStreaming={streamId === m.id}
                  isLast={m.id === lastAssistantId}
                  busy={busy}
                  onRegenerate={regenerate}
                  onEdit={editAndResend}
                  onSwitchBranch={(id) => conversation && store.switchBranch(conversation.id, id)}
                  onDeleteBranch={(id) => conversation && store.deleteBranch(conversation.id, id)}
                  onSavePreset={(text) => {
                    const name = text.replace(/\s+/g, " ").trim().slice(0, 42) || "Preset";
                    store.createPreset(name, text);
                    showToast("Saved to prompt library");
                  }}
                />
              ))}
            </div>
          )}
        </div>

        <Composer
          onSend={send}
          onStop={stop}
          busy={busy}
          disabled={!conversation}
          contextLimit={modelInfo(model).contextWindow}
          draft={draft}
          setDraft={setDraft}
          fillTick={fillTick}
          model={model}
          dictationLang={SPEECH_TAG[lang]}
          onOpenLibrary={() => setLibraryOpen(true)}
        />
      </main>

      {sysOpen && conversation && (
        <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && setSysOpen(false)}>
          <div className="modal" style={{ maxWidth: 540 }}>
            <div className="modal-head">
              <div className="modal-title">System prompt</div>
            </div>
            <div className="modal-body">
              <div className="field">
                <label>Applies to this conversation</label>
                <textarea
                  className="textarea"
                  autoFocus
                  style={{ minHeight: 160 }}
                  value={conversation.systemPrompt}
                  onChange={(e) =>
                    store.patchConversation(conversation.id, { systemPrompt: e.target.value })
                  }
                  placeholder="Leave empty for a plain assistant."
                />
                <div className="hint">
                  ~{Math.ceil((conversation.systemPrompt || "").length / 4)} tokens. A tight system
                  prompt usually beats a long one.
                </div>
              </div>
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                <button
                  className="btn ghost"
                  onClick={() =>
                    store.patchConversation(conversation.id, { systemPrompt: settings.systemPrompt })
                  }
                >
                  Use default
                </button>
                <button className="btn primary" onClick={() => setSysOpen(false)}>
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {libraryOpen && (
        <PromptLibrary
          presets={store.presets}
          onCreate={store.createPreset}
          onUpdate={store.updatePreset}
          onDelete={store.deletePreset}
          onUse={(text, presetId) => {
            setDraft((d) => (d ? `${d}\n\n${text}` : text));
            setFillTick((n) => n + 1);
            setPendingPresetId(presetId);
          }}
          onClose={() => setLibraryOpen(false)}
        />
      )}

      {usageOpen && <UsagePanel onClose={() => setUsageOpen(false)} />}

      {aboutOpen && (
        <AboutModal
          version="0.1.0"
          signedInEmail={syncApi.session?.user.email ?? null}
          syncConfigured={syncApi.configured}
          providerLabel={provider.label}
          modelLabel={model}
          onClose={() => setAboutOpen(false)}
        />
      )}

      {accountOpen && (
        <AccountModal
          configured={syncApi.configured}
          email={syncApi.session?.user.email ?? null}
          plan={syncApi.plan}
          syncLabel={
            syncApi.sync === "syncing"
              ? "Syncing…"
              : syncApi.sync === "synced"
                ? "Up to date"
                : syncApi.sync === "offline"
                  ? "Offline — changes are queued locally"
                  : "Not synced yet"
          }
          error={syncApi.error}
          onGoogle={syncApi.signInWithGoogle}
          onSignIn={syncApi.signIn}
          onSignUp={syncApi.signUp}
          onSignOut={() => {
            void syncApi.logout();
            setAccountOpen(false);
          }}
          onSyncNow={() => void syncApi.runSync("both")}
          onClose={() => setAccountOpen(false)}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          settings={settings}
          activeModel={conversation?.model}
          onChange={(patch) => {
            // Switching provider must move the conversation onto a model that
            // provider actually serves, otherwise the picker keeps showing a
            // Claude model while DeepSeek is selected.
            if (patch.providerId && patch.providerId !== settings.providerId) {
              // A custom endpoint has no fixed model list, so take whatever the
              // user typed there rather than the previous provider's model,
              // which the new server would reject.
              const next =
                patch.providerId === "custom"
                  ? settings.customModel
                  : PROVIDERS[patch.providerId].models[0];
              if (next && conversation) store.patchConversation(conversation.id, { model: next });
            }
            store.setSettings(patch);
          }}
          onClose={() => setSettingsOpen(false)}
          onExport={exportAll}
          onImport={importAll}
          onWipe={wipe}
        />
      )}

      {toast && <Toast text={toast} />}
    </div>
  );
}
