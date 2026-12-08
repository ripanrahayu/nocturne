import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Composer } from "./components/Composer";
import { MessageView } from "./components/MessageView";
import { SettingsModal } from "./components/SettingsModal";
import { WorkspacePanel } from "./components/WorkspacePanel";
import { PromptLibrary } from "./components/PromptLibrary";
import { AccountModal } from "./components/AccountModal";
import { UsagePanel } from "./components/UsagePanel";
import { AboutModal } from "./components/AboutModal";
import { SignedOut } from "./components/SignedOut";
import { useAuthRoute } from "./lib/authRoute";
import {
  IconArtifact,
  IconChart,
  IconCopy,
  IconDownload,
  IconFolder,
  IconChevron,
  IconGear,
  IconMore,
  IconPencil,
  IconPin,
  IconPlus,
  IconShare,
  IconSpark,
  IconUser,
} from "./components/Icons";
import { SavedModal } from "./components/SavedModal";
import { markdownFilename, toMarkdown } from "./lib/exportmd";
import { useConversations, uid, wipeLocalData } from "./lib/store";
import { PROVIDERS, activeCustomEndpoint, modelInfo, resolveProvider, effortOptions, type EffortLevel } from "./lib/providers";
import { fetchModels } from "./lib/models";
import type { Attachment, Message, Settings } from "./lib/types";
import { copyText, downloadFile } from "./lib/utils";
import { runBrowserAgent, streamChat } from "./lib/api";
import { headAt, pathFromHead, siblingIndex, siblingsOf } from "./lib/tree";
import { useSync } from "./lib/sync";
import { isOwnerEmail, isPrivateInstance } from "./lib/env";
import { getLang, SPEECH_TAG, t } from "./lib/i18n";
import { extractCodeBlocks } from "./lib/markdown";
import { conversationArtifacts } from "./lib/artifact";
import { currentUserId } from "./lib/supabase";
import {
  AUTO_CONTINUE_MAX,
  continuationPrompt,
  hasOpenFence,
  isLengthStop,
  mergeContinuation,
} from "./lib/continuation";
import {
  addMemory,
  deleteMemory,
  listMemories,
  listProjectFiles,
  listProjects,
  memoryBlock,
  projectBlock,
  type Memory,
  type Project,
} from "./lib/features";
import { ArtifactPanel } from "./components/ArtifactPanel";
import { TopbarStatus } from "./components/TopbarStatus";
import { HomeDashboard } from "./components/HomeDashboard";
import { TabBar, type TabId } from "./components/TabBar";
import { Splash } from "./components/Splash";
import { ChatListHome } from "./components/ChatListHome";
import { SettingsHome } from "./components/SettingsHome";
import { ArtifactsHome, type ArtifactEntry } from "./components/ArtifactsHome";
import { GitHubMark } from "./components/GitHubConnect";
import { GitHubPushDialog } from "./components/GitHubPushDialog";
import { GitHubProjectDialog } from "./components/GitHubProjectDialog";
import { fileNameForLang, loadChatRepo, repoNameFrom } from "./lib/github";
import { loadGitHub } from "./lib/githubToken";

/**
 * "9 Nov 2026" for the divider above each day of messages, in the interface
 * language. Dates are the one place a locale guess is safe: the browser knows
 * the month names and their order.
 */
function dayLabel(ts: number): string {
  return new Date(ts).toLocaleDateString(getLang() === "id" ? "id-ID" : "en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
import { ProjectsModal } from "./components/ProjectsModal";
import { ShareModal } from "./components/ShareModal";
import { ModelSheet } from "./components/ModelSheet";
import { useSpeech } from "./lib/speech";
import { followUps } from "./lib/followups";

/**
 * Shown when the model spent its whole output budget before writing anything.
 * Long logs make reasoning models think past the limit; the fix is a shorter
 * question or a model that answers directly, not a retry of the same thing.
 */
const budgetMessage = () => t("error.budgetReply");
  // An empty turn is an error whatever stopped it, not only when the model
  // ran out of output budget: otherwise the chat shows an empty bubble.
  // `failed` is true when onError already reported a (more specific) error,
  // which must not be overwritten here.
  const emptyTurnError = (stopReason: string | undefined, text: string, failed: boolean): string | undefined => {
    if (failed || text.trim()) return undefined;
    return isLengthStop(stopReason) ? budgetMessage() : t("error.emptyReply");
  };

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
          {t("private.notice")}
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

const EMPTY_FOLLOWUPS: string[] = [];
const DISMISSED_KEY = "nocturne.artifacts.dismissed.v1";
const HOME_SEEN_KEY = "nocturne.home.seen.v1";

const STARTERS = [
  { titleKey: "app.starter1", bodyKey: "app.starter1Body" },
  { titleKey: "app.starter2", bodyKey: "app.starter2Body" },
  { titleKey: "app.starter3", bodyKey: "app.starter3Body" },
  { titleKey: "app.starter4", bodyKey: "app.starter4Body" },
];

export default function App() {
  const defaultModel = PROVIDERS.anthropic.models[0];
  const privateMode = isPrivateInstance();
  const lang = getLang();
  /*
   * Whose data to show. Read from the saved session on every render: a sign-in
   * or sign-out saves the session before useSync re-renders App, so the store
   * swaps accounts in that same render instead of one frame late.
   */
  const store = useConversations(defaultModel, currentUserId());
  const narrow = useNarrow();
  const { conversation, settings, thread, saved: savedMessages } = store;

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  /**
   * Agent mode: when on, sends go through the browser agent loop, so the
   * current provider can create and edit files in the workspace. Off by
   * default — a normal chat must stay a normal chat. The Agent provider
   * itself never uses the loop; it already runs its own in Codex.
   */
  const [agentMode, setAgentMode] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"provider" | "generation" | "appearance" | "memory" | "data">("provider");
  /*
   * A signed-in account that has never picked a provider is asked to, once:
   * its settings start empty, so without the prompt it would sit on a
   * keyless default and every send would fail — or, before settings were
   * per-account, on whatever provider (and keys) the previous account on
   * this browser used. Accounts that carried settings in are never
   * prompted; they chose long ago. Once per account per page load, so
   * closing the prompt is respected until the next visit.
   */
  const providerPromptedFor = useRef<string | null>(null);
  useEffect(() => {
    const owner = store.storeRaw.owner ?? null;
    if (!owner || settings.providerChosen !== false) return;
    if (providerPromptedFor.current === owner) return;
    providerPromptedFor.current = owner;
    setSettingsOpen(true);
  }, [store.storeRaw.owner, settings.providerChosen]);

  const [libraryOpen, setLibraryOpen] = useState(false);
  /* Stage 3: what a Push tap in a message wants to send to GitHub. */
  const [pushTarget, setPushTarget] = useState<{ title: string; content: string; defaultPath: string } | null>(null);
  const [draft, setDraft] = useState("");
  // Bumped whenever an outside source fills the composer, so it can take focus.
  const [fillTick, setFillTick] = useState(0);
  const [fillText, setFillText] = useState("");
  /*
   * The composer owns its text, so App cannot read it to append. A counter is
   * enough: App says "append this", the composer does the appending against
   * whatever the user has typed since.
   */
  const [appendTick, setAppendTick] = useState(0);
  /*
   * Append, and nothing else. This used to bump fillTick as well, and the two
   * composer effects raced: append wrote the preset into the box, then fill
   * overwrote it from a draft prop that had not re-rendered yet. The result was
   * an empty composer and a preset that silently went nowhere.
   */
  const setDraftAppend = (text: string) => {
    setDraft(text);
    setAppendTick((n) => n + 1);
  };
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [sysOpen, setSysOpen] = useState(false);
  const [artifactsOpen, setArtifactsOpen] = useState(false);
  /* Bumped when a reply starts being read, so the composer stops listening. */
  const [speakTick, setSpeakTick] = useState(0);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [modelSheetOpen, setModelSheetOpen] = useState(false);
  const [chatMenuOpen, setChatMenuOpen] = useState(false);
  const [savedOpen, setSavedOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  /*
   * One speech session for the whole app, not one per message. Two replies each
   * holding their own synthesiser would talk over each other, and the app could
   * not stop a reading it no longer owns.
   */
  /*
   * A device with no speech data accepts speak() and stays silent forever.
   * Silence after pressing a button is indistinguishable from a crash, so the
   * hook reports it and this shows the one instruction that can fix it.
   */
  const speech = useSpeech(SPEECH_TAG[getLang()], () =>
    setToast(t("composer.noVoice")),
  );
  const [memories, setMemories] = useState<Memory[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  /* The project whose instructions and files apply to the open chat. */
  const [projectBrief, setProjectBrief] = useState("");
  const [pendingPresetId, setPendingPresetId] = useState<string | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [projectOpen, setProjectOpen] = useState(false);
  const [usageOpen, setUsageOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  /*
   * The bottom tabs replaced the sidebar. The Dashboard is the first screen
   * after signing in, once per browser tab; after that the app reopens on
   * the chat you were in. Picking or starting a chat leaves the Dashboard.
   */
  const [tab, setTab] = useState<TabId>(() => {
    try {
      return !window.sessionStorage.getItem(HOME_SEEN_KEY) ? "dashboard" : "chat";
    } catch {
      return "dashboard";
    }
  });
  const homeOpen = tab === "dashboard";
  /*
   * Inside the Obrolan tab there are two levels: the chat list (its root)
   * and one open conversation. The first tab build made the tab itself
   * start a new chat; the owner asked for the list instead — a new chat
   * already has its own buttons. A returning tab (dashboard seen) reopens
   * the conversation that was open, as before.
   */
  const [chatOpen, setChatOpen] = useState<boolean>(() => {
    try {
      return !!window.sessionStorage.getItem(HOME_SEEN_KEY);
    } catch {
      return false;
    }
  });
  const leaveHome = useCallback(() => {
    setTab("chat");
    try {
      window.sessionStorage.setItem(HOME_SEEN_KEY, "1");
    } catch {
      /* without sessionStorage the dashboard simply shows on every load */
    }
  }, []);

  const authRoute = useAuthRoute();
  const syncApi = useSync({
    store: store.storeRaw,
    applyRemote: store.applyRemote,
    deleted: store.deleted,
    forgetDeleted: store.forgetDeleted,
  });

  // If a Google sign-in came back with an error, show the account modal so the
  // message is visible instead of silently dropping the user on the app.
  const abortRef = useRef<AbortController | null>(null);
  /*
   * Pending approval cards, by approval id. The browser loop waits on
   * the promise a card creates; the card's Setuju/Tolak tap resolves
   * it, and the loop then tells the broker and retries the action once
   * (approved) or drops it (denied). A ref, not state: the map must
   * survive re-renders and the loop holds the promise, not the UI.
   */
  const approvalResolvers = useRef(new Map<string, (approved: boolean) => void>());
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinnedToBottom = useRef(true);
  const [streamId, setStreamId] = useState<string | null>(null);
  /* A reply to resume automatically once the current request settles. */
  const [autoContinue, setAutoContinue] = useState<{ id: string; round: number } | null>(null);
  /*
   * The shared balance's hourly budget, as last reported by the proxy. Null
   * until a River call has happened, so nothing is shown for a personal key.
   */
  const [rateLeft, setRateLeft] = useState<{
    remaining: number;
    limit: number;
    resetAt: number | null;
  } | null>(null);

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
  // resolveProvider builds a fresh object for custom endpoints / a custom
  // base URL, so memoize it: a fresh provider identity on every render gave
  // loadModels a new identity too, and the sheet-open effect kept re-running.
  const provider = useMemo(() => resolveProvider(settings), [settings]);
  const activeEndpoint = activeCustomEndpoint(settings);

  /* Model id of the active custom endpoint, else the legacy custom field. */
  const customModel = activeEndpoint?.model || settings.customModel;

  useEffect(() => {
    // A custom endpoint gets its model id from a free-text field, so keep the
    // conversation pointing at it. Otherwise the topbar (and every saved
    // transcript) still claims to be on the previous provider's model.
    if (settings.providerId !== "custom" || !customModel) return;
    const id = store.currentId;
    if (!id) return;
    const c = store.conversations.find((x) => x.id === id);
    if (c && c.model !== customModel) {
      store.patchConversation(id, { model: customModel });
    }
  }, [settings.providerId, customModel, store.currentId, store.conversations]);
  /*
   * Models the provider says it has, read with the user's own key. Best effort:
   * an unreachable endpoint or a key without the scope leaves the built-in list
   * untouched, which is exactly what happened before this existed.
   */
  const [discovered, setDiscovered] = useState<string[]>([]);
  const [refreshModels, setRefreshModels] = useState(false);
  const [discoverError, setDiscoverError] = useState<string | null>(null);

  const loadModelsInFlightRef = useRef(false);
  const loadModels = useCallback(
    (signal?: AbortSignal) => {
      if (loadModelsInFlightRef.current) return;
      loadModelsInFlightRef.current = true;
      setRefreshModels(true);
      setDiscoverError(null);
      fetchModels(
        {
          provider,
          apiKey: activeEndpoint?.apiKey ?? settings.keys[settings.providerId],
          baseUrl:
            settings.providerId === "ollama"
              ? settings.customBaseUrl || provider.baseUrl
              : provider.baseUrl,
        },
        signal,
      )
        .then((result) => {
          if (signal?.aborted) return;
          setDiscovered(result.ids);
          if (result.error === "unauthorized") setDiscoverError(t("model.errAuth"));
          else if (result.error === "network") setDiscoverError(t("model.errNetwork"));
          else if (result.error) setDiscoverError(t("model.errOther"));
          else setDiscoverError(null);
        })
        .catch(() => setDiscoverError(t("model.errOther")))
        .finally(() => {
          loadModelsInFlightRef.current = false;
          setRefreshModels(false);
        });
    },
    [provider, settings.keys, settings.providerId, settings.customBaseUrl, activeEndpoint?.apiKey],
  );

  const modelSheetLoadedRef = useRef(false);
  /* Ask once when the sheet opens, not on every render of it. */
  useEffect(() => {
    if (!modelSheetOpen) {
      modelSheetLoadedRef.current = false;
      return;
    }
    if (modelSheetLoadedRef.current) return;
    modelSheetLoadedRef.current = true;
    const controller = new AbortController();
    loadModels(controller.signal);
    return () => controller.abort();
  }, [modelSheetOpen, loadModels]);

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

  /*
   * Entering a chat lands on its newest message. The workspace is hidden
   * (not unmounted) while the list or another tab is up, and a hidden
   * scroller loses its position — without this, coming back to a chat
   * dropped the reader at the very first message instead of the latest.
   */
  useEffect(() => {
    if (!chatOpen) return;
    pinnedToBottom.current = true;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chatOpen, conversation?.id]);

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
  /**
   * The browser loop's approval hook: it asks, the approval card waits
   * for the tap, and this promise resolves with the verdict. Stable
   * identity so the memoised MessageView does not re-render on it.
   */
  const requestApproval = useCallback(
    (approval: { id: string; action: string; detail: string }) =>
      new Promise<boolean>((resolve) => {
        approvalResolvers.current.set(approval.id, resolve);
      }),
    [],
  );

  const handleApprovalDecision = useCallback((id: string, approved: boolean) => {
    const resolve = approvalResolvers.current.get(id);
    if (resolve) {
      approvalResolvers.current.delete(id);
      resolve(approved);
    }
  }, []);

  const runTurn = useCallback(
    async (convId: string, parentId: string | null, userMsg: Message, history: Message[]) => {
      const modelId = store.conversations.find((c) => c.id === convId)?.model ?? defaultModel;
      const ownPrompt =
        store.conversations.find((c) => c.id === convId)?.systemPrompt || settings.systemPrompt;
      /*
       * The interface language is the language to answer in, and this is not
       * negotiable with the custom prompt.
       *
       * The previous version replaced the language rule with the user's own
       * system prompt entirely. So the moment someone wrote any instruction of
       * their own, the answer language became whatever the model felt like —
       * the same Indonesian question came back in Indonesian at 15:46 and in
       * English at 17:08. A custom prompt is about *what* to do, not which
       * language to say it in, so both are now sent: the user's instructions
       * first, then the language rule as a hard requirement.
       *
       * Naming code comments and technical terms explicitly matters because
       * models treat them as exempt from a language instruction — that is
       * where the switches to English were happening.
       */
      /*
       * Read at send time, not at render time. The render-time value can be
       * stale: changing the language and sending in the same tick would build
       * the prompt from the previous setting, which is one more way for a
       * reply to arrive in the wrong language.
       */
      const answerLang = getLang();
      const language =
        answerLang === "id"
          ? [
              "ATURAN BAHASA (WAJIB, mengalahkan instruksi lain di atas):",
              "Jawab SELALU dalam bahasa Indonesia, termasuk penjelasan kode,",
              "komentar kode, langkah-langkah, dan istilah teknis. Istilah Inggris",
              "boleh disisipkan di dalam kalimat Indonesia bila memang lebih jelas,",
              "(misalnya \"endpoint\", \"cache\", \"callback\"), tetapi kalimatnya tetap",
              "bahasa Indonesia. Jangan menjawab dalam bahasa Inggris walau kode atau",
              "pertanyaannya berbahasa Inggris. Bila pengguna menulis dalam bahasa",
              "Inggris, tetap jawab dalam bahasa Indonesia kecuali ia meminta lain.",
            ].join(" ")
          : [
              "LANGUAGE RULE (MANDATORY, overrides any instruction above):",
              "Always answer in English, including code comments and technical",
              "explanations, unless the user explicitly asks for another language.",
            ].join(" ");

      /*
       * Layered in a fixed order: the project brief (what this chat is about),
       * then what is known about the user, then the language rule. Memory goes
       * last-but-one because a specific instruction from the project should win
       * over a general fact remembered from months ago.
       */
      /*
       * A generated calculator arrived twice with a working dial and no
       * arithmetic: it updated the display and stopped, leaving "Pilih operasi
       * hitung di atas." on screen. That is a model choosing the easy half of
       * the task — the UI — and skipping the logic.
       *
       * These artifacts are shown in a preview iframe, so the rules are the
       * ones that actually break them: state that is never read, handlers that
       * only set a variable, and dependencies that are not available offline.
       */
      const artifactRules = [
        "ATURAN UNTUK KODE YANG DIHASILKAN:",
        "Tulis kode yang benar-benar berjalan, bukan kerangka. Setiap tombol harus",
        "memanggil fungsi yang mengubah state dan memperbarui tampilan; setiap",
        "operasi harus menghasilkan hasil yang terlihat.",
        "Untuk kalkulator: simpan angka pertama, operator, dan angka kedua; saat",
        "tombol sama-dengan ditekan, hitung hasilnya dengan operator yang dipilih",
        "lalu tampilkan. Jangan hanya menampilkan angka yang diketik.",
        "Sebelum menutup blok kode, periksa ulang bahwa semua elemen yang",
        "direferensikan ada, semua variabel yang dipakai sudah didefinisikan, dan",
        "setiap jalur dari klik pengguna sampai hasil akhir tersambung.",
        "Gunakan satu file HTML mandiri tanpa CDN atau library eksternal, karena",
        "pratinjau tidak selalu punya koneksi internet.",
        "Instruksi, checklist, dan penjelasan ditulis sebagai teks biasa atau",
        "daftar Markdown, jangan dibungkus blok kode.",
      ].join(" ");

      const sysPrompt = [
        ownPrompt,
        projectBrief,
        memoryBlock(memories),
        artifactRules,
        language,
      ]
        .filter((part) => part.trim())
        .join("\n\n");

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

      let turnText = "";
      let turnStop: string | undefined;
      let turnFailed = false;
      /*
       * Agent mode routes this turn through the browser loop instead of a
       * plain chat, so any provider can create and edit files. The Agent
       * provider keeps its own path: its loop already lives in Codex.
       */
      const loopProvider = resolveProvider(settings);
      const useLoop = agentMode && loopProvider.id !== "agent";
      await (useLoop ? runBrowserAgent : streamChat)(
        {
          settings,
          model: modelId,
          systemPrompt: sysPrompt,
          messages: history,
          signal: controller.signal,
          onApproval: requestApproval,
        },
        {
          onDelta: (text) => {
            turnText += text;
            store.appendToMessage(convId, assistantId, text);
          },
          onAgentEvents: (events, workspace) => {
            store.updateMessage(convId, assistantId, { agentEvents: events, agentWorkspace: workspace });
          },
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
          onDone: (stopReason) => {
            turnStop = stopReason;
            const emptyError = emptyTurnError(stopReason, turnText, turnFailed);
            store.updateMessage(convId, assistantId, {
              stopReason,
              ...(emptyError !== undefined ? { error: emptyError } : {}),
            });
          },
          onError: (message) => {
            turnFailed = true;
            store.updateMessage(convId, assistantId, { error: message, content: "" });
          },
          /*
           * The hourly budget, straight from the proxy.
           *
           * Only River sends these, so the counter appears for the shared
           * balance and stays hidden for a personal key — which is the honest
           * behaviour: there is no budget of ours to count when the request is
           * going to someone else's account.
           */
          onRateLimit: (info) =>
            setRateLeft({ remaining: info.remaining, limit: info.limit, resetAt: info.resetAt }),
        },
      );

      // Swap the temp streaming id for a permanent one.
      const realId = uid();
      store.patchConversation(convId, (c) => {
        const live = c.messages[assistantId];
        if (!live) return {};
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
      // Cut off inside a code block: carry on without waiting for a tap.
      if (!turnFailed && isLengthStop(turnStop) && turnText.trim() && hasOpenFence(turnText)) {
        setAutoContinue({ id: realId, round: 1 });
      }
    },
    [defaultModel, settings, store, agentMode],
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

      let turnText = "";
      let turnStop: string | undefined;
      let turnFailed = false;
      // Same branch as runTurn: agent mode re-runs the turn through the
      // browser loop (except the Agent provider, which has its own loop).
      const regenProvider = resolveProvider(settings);
      const regenLoop = agentMode && regenProvider.id !== "agent";
      void (regenLoop ? runBrowserAgent : streamChat)(
        {
          settings,
          model: conversation.model,
          systemPrompt: conversation.systemPrompt || settings.systemPrompt,
          messages: history,
          signal: controller.signal,
          onApproval: requestApproval,
        },
        {
          onDelta: (t) => {
            turnText += t;
            store.appendToMessage(conversation.id, assistantId, t);
          },
          onAgentEvents: (events, workspace) => {
            store.updateMessage(conversation.id, assistantId, { agentEvents: events, agentWorkspace: workspace });
          },
          onUsage: (usage) => store.updateMessage(conversation.id, assistantId, { usage }),
          onDone: (stopReason) => {
            /*
             * "length" means the model ran out of output budget — on a long
             * log a reasoning model can spend the whole allowance thinking and
             * emit nothing, which used to look like the model answering with
             * silence. Say what happened instead of leaving an empty bubble.
             * The text is tracked here: the `conversation` captured by this
             * closure predates the stream, so reading the message from it
             * always looked empty and hid every truncated regeneration.
             */
            turnStop = stopReason;
            const emptyError = emptyTurnError(stopReason, turnText, turnFailed);
            store.updateMessage(conversation.id, assistantId, {
              stopReason,
              ...(emptyError !== undefined ? { error: emptyError } : {}),
            });
          },
          onError: (message) => {
            turnFailed = true;
            store.updateMessage(conversation.id, assistantId, { error: message, content: "" });
          },
        },
      ).then(() => {
        const realId = uid();
        store.patchConversation(conversation.id, (c) => {
          const live = c.messages[assistantId];
          if (!live) return {};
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
        if (!turnFailed && isLengthStop(turnStop) && turnText.trim() && hasOpenFence(turnText)) {
          setAutoContinue({ id: realId, round: 1 });
        }
      });
    },
    [busy, conversation, settings, store, agentMode],
  );

  /**
    * Resume a reply that stopped at the output limit.
    *
    * The old version called send(), which added another user message and asked
    * the model for a fresh answer from that new turn. Tapping Continue did
    * nothing visible because the model restarted rather than resumed, and the
    * extra user bubble made it look like a new question.
    *
    * A continuation is not a new turn. The request carries the same history
    * with one instruction appended, and the text that comes back is **appended
    * to the truncated message**, so the answer reads as one piece when it is
    * done.
    */
  const continueReply = useCallback(
    async (messageId: string, round = 0) => {
      if (!conversation || busy) return;
      const live = conversation.messages[messageId];
      if (!live || !live.content.trim()) return;

      const convId = conversation.id;
      /*
       * The truncated reply, then a hidden user turn asking for the rest.
       *
       * Ending the request on the assistant message (a "prefill") only works on
       * Anthropic. The OpenAI-style models behind River answer it by starting a
       * fresh reply, or with nothing at all — which is why tapping Continue
       * looked dead. A trailing user turn works everywhere; it never becomes a
       * bubble, and what comes back is appended to the truncated message.
       */
      const history = pathFromHead({ ...conversation, headId: messageId });
      const answerLang = getLang() === "id" ? "id" : "en";
      const nudge: Message = {
        id: `continue-${uid()}`,
        role: "user",
        content: continuationPrompt(live.content, answerLang),
        createdAt: Date.now(),
        parentId: messageId,
      };
      const sysPrompt =
        store.conversations.find((c) => c.id === convId)?.systemPrompt || settings.systemPrompt || "";

      const controller = new AbortController();
      abortRef.current = controller;
      setBusy(true);
      setStreamId(messageId);

      const base = live.content;
      let extra = "";
      let coalesceQueued = false;
      let stopReason: string | undefined;
      let failed = false;
      /*
       * Coalesce writes. appendToMessage on every token would re-render the
       * whole thread per delta for a reply that is already thousands of
       * characters long.
       */
      const flush = () => {
        if (!coalesceQueued) return;
        coalesceQueued = false;
        const merged = mergeContinuation(base, extra);
        store.patchConversation(convId, (c) => {
          const m = c.messages[messageId];
          if (!m) return {};
          return { messages: { ...c.messages, [messageId]: { ...m, content: merged } } };
        });
      };
      const timer = window.setInterval(flush, 90);

      const modelId = store.conversations.find((c) => c.id === convId)?.model ?? defaultModel;

      await streamChat(
        {
          settings,
          model: modelId,
          systemPrompt: sysPrompt,
          messages: [...history, nudge],
          signal: controller.signal,
        },
        {
          onDelta: (text) => {
            extra += text;
            coalesceQueued = true;
          },
          onUsage: (usage) => {
            store.updateMessage(convId, messageId, {
              usage: live.usage
                ? {
                    inputTokens: live.usage.inputTokens + usage.inputTokens,
                    outputTokens: live.usage.outputTokens + usage.outputTokens,
                    costUsd: live.usage.costUsd + usage.costUsd,
                  }
                : usage,
            });
          },
          onDone: (reason) => {
            stopReason = reason;
          },
          // A failed continuation must not wipe the text that was already there.
          onError: (message) => {
            failed = true;
            showToast(message.split("\n")[0].slice(0, 160));
          },
        },
      );

      window.clearInterval(timer);
      coalesceQueued = true;
      flush();
      const finalText = mergeContinuation(base, extra);
      const added = finalText.length > base.length;
      if (!failed && stopReason !== "aborted") {
        // Still cut off keeps the Continue button; finished clears it.
        store.updateMessage(convId, messageId, { stopReason: stopReason ?? "stop" });
      }
      abortRef.current = null;
      setStreamId(null);
      setBusy(false);

      if (failed || stopReason === "aborted") return;
      if (!added && isLengthStop(stopReason)) {
        showToast(t("reply.continueEmpty"));
        return;
      }
      if (isLengthStop(stopReason) && hasOpenFence(finalText) && round < AUTO_CONTINUE_MAX) {
        setAutoContinue({ id: messageId, round: round + 1 });
      }
    },
    [busy, conversation, defaultModel, settings, showToast, store],
  );

  /*
   * Automatic continuation, for replies cut off inside a code block. Run from
   * an effect so it uses the conversation as it is after the last write.
   */
  useEffect(() => {
    if (!autoContinue || busy) return;
    const { id, round } = autoContinue;
    setAutoContinue(null);
    void continueReply(id, round);
  }, [autoContinue, busy, continueReply]);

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
    setChatOpen(true);
    leaveHome();
  }, [busy, leaveHome, model, settings.systemPrompt, stop, store]);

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

  /**
   * The conversation as a Markdown file.
   *
   * One code path for every way of exporting, so the file on disk is the same
   * whether it came from the menu or from a keyboard shortcut.
   */
  const exportConversation = () => {
    if (!conversation) return;
    const md = toMarkdown(thread, {
      title: conversation.title,
      model: modelInfo(conversation.model).label,
      createdAt: conversation.createdAt,
      youLabel: t("app.you"),
      timestamps: true,
    });
    downloadFile(markdownFilename(conversation.title), md);
    showToast(t("app.exported"));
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
    showToast(t("app.backupDone"));
  };

  const importAll = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const json = JSON.parse(String(reader.result));
        if (!Array.isArray(json.conversations) && !Array.isArray(json.presets))
          throw new Error(t("app.notBackup"));
        store.importStore({
          conversations: json.conversations ?? [],
          presets: json.presets,
          settings: json.settings,
        });
        showToast(t("app.importDone"));
      } catch (err) {
        showToast(t("app.importFailed", { msg: (err as Error).message }));
      }
    };
    reader.readAsText(file);
  };

  const wipe = () => {
    if (!confirm(t("app.confirmWipe")))
      return;
    wipeLocalData();
    location.reload();
  };

  const activeSysPrompt = conversation?.systemPrompt ?? "";
  const hasKey = !provider.needsKey || Boolean(settings.keys[settings.providerId]?.trim());
  const lastAssistantId = [...thread].reverse().find((m) => m.role === "assistant")?.id;

  /* For the top bar: the open chat's name and the state of its latest reply. */
  const lastReply = lastAssistantId ? (conversation?.messages[lastAssistantId] ?? null) : null;
  const streamText = streamId ? (conversation?.messages[streamId]?.content ?? "") : "";
  const topbarTitle = !conversation
    ? null
    : !conversation.title || conversation.title === "New chat"
      ? thread.length
        ? t("app.newChat")
        : null
      : conversation.title;

  /*
   * One fetch per signed-in session, not per message. If it fails the chat still
   * works; losing memory is a degraded state, not a broken one.
   */
  useEffect(() => {
    const session = syncApi.session;
    if (!session) {
      setMemories([]);
      return;
    }
    let alive = true;
    listMemories(session)
      .then((rows) => {
        if (alive) setMemories(rows);
      })
      .catch(() => {
        /* memory is an enhancement; silence is correct here */
      });
    listProjects(session)
      .then((rows) => {
        if (alive) setProjects(rows);
      })
      .catch(() => {
        /* projects are optional too */
      });
    return () => {
      alive = false;
    };
  }, [syncApi.session?.user.id, syncApi.session?.access_token]);

  useEffect(() => {
    const session = syncApi.session;
    const projectId = conversation?.projectId;
    if (!session || !projectId) {
      setProjectBrief("");
      return;
    }
    const project = projects.find((p) => p.id === projectId);
    if (!project) {
      setProjectBrief("");
      return;
    }
    let alive = true;
    listProjectFiles(session, projectId)
      .then((files) => {
        if (alive) setProjectBrief(projectBlock(project, files));
      })
      .catch(() => {
        // Instructions alone still help if the files cannot be reached.
        if (alive) setProjectBrief(project.instructions);
      });
    return () => {
      alive = false;
    };
  }, [syncApi.session?.user.id, conversation?.projectId, projects]);

  /*
   * Follow-up chips for the last assistant reply only. Older replies keep theirs
   * in the history but offering them there would suggest the conversation
   * continues from a message it has already moved past.
   */
  const suggestions = useMemo(() => {
    const last = thread[thread.length - 1];
    if (!last || last.role !== "assistant" || busy) return [] as string[];
    return followUps(last.content, getLang()).questions;
  }, [thread, busy]);

  /*
   * One stable reference per callback.
   *
   * MessageView is memoised, and memo only helps if its props keep their
   * identity. Inline arrow props defeat it completely: a fresh function every
   * render means every message re-renders on every keystroke — highlight,
   * markdown parse and all. These are the props that must not move.
   */
  const onSwitchBranch = useCallback(
    (id: string) => conversation && store.switchBranch(conversation.id, id),
    [conversation?.id, store],
  );
  const onDeleteBranch = useCallback(
    (id: string) => conversation && store.deleteBranch(conversation.id, id),
    [conversation?.id, store],
  );
  const onSpeakMessage = useCallback(
    (id: string, text: string) => {
      setSpeakTick((n) => n + 1);
      speech.speak(id, text);
    },
    [speech.speak],
  );
  const onSaveMessage = useCallback(
    (m: { id: string; role: "user" | "assistant"; content: string }) => {
      store.saveMessage(m as Message, conversation?.title ?? "");
      showToast(t("saved.saved"));
    },
    [store, conversation?.title],
  );
  const onSavePresetMessage = useCallback(
    (text: string) => {
      const name = text.replace(/\s+/g, " ").trim().slice(0, 42) || t("app.savedPreset");
      store.createPreset(name, text);
      showToast(t("app.savedToLibrary"));
    },
    [store],
  );
  /*
   * The remaining MessageView props, kept stable the same way. The push and
   * follow-up handlers used to be inline arrows at the call site — a fresh
   * identity every render, which silently disabled MessageView's memo and
   * made every stream token (and every tab switch) re-render, re-parse and
   * re-highlight the whole thread. The push handlers read the conversation
   * through a ref so their identity never moves at all.
   */
  const conversationRef = useRef(conversation);
  conversationRef.current = conversation;
  const onFollowUpMessage = useCallback(
    (q: string) => {
      void send(q, []);
    },
    [send],
  );
  const onPushMessageStable = useCallback((text: string) => {
    const c = conversationRef.current;
    if (!c) return;
    setPushTarget({
      title: c.title,
      content: text,
      defaultPath: `${repoNameFrom(c.title)}.md`,
    });
  }, []);
  const onPushCodeStable = useCallback((lang: string, code: string) => {
    const c = conversationRef.current;
    if (!c) return;
    setPushTarget({
      title: c.title,
      content: code,
      defaultPath: fileNameForLang(lang),
    });
  }, []);

  const artifactBlocks = useMemo(
    () =>
      thread
        // The reply still being written is left out until it finishes, so a
        // half-written page never mounts a frame that reloads on every token.
        .filter((m) => m.role === "assistant" && !m.error && m.id !== streamId)
        .flatMap((m) =>
          extractCodeBlocks(m.content).map((b) => ({ ...b, messageId: m.id })),
        )
        .filter((b) => b.code.trim().length >= 12),
    [thread, streamId],
  );

  /*
   * Deleted artifacts, per conversation, by content id. Kept on this device
   * only: the reply text is untouched, this just hides the tab.
   */
  const [dismissedArtifacts, setDismissedArtifacts] = useState<Record<string, string[]>>(() => {
    try {
      return JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? "{}") ?? {};
    } catch {
      return {};
    }
  });
  const artifacts = useMemo(
    () =>
      conversationArtifacts(
        artifactBlocks,
        new Set(conversation ? dismissedArtifacts[conversation.id] ?? [] : []),
      ),
    [artifactBlocks, conversation?.id, dismissedArtifacts],
  );
  /* Every artifact in every chat, for the Artifacts tab's global list. */
  const artifactEntries = useMemo<ArtifactEntry[]>(() => {
    const out: ArtifactEntry[] = [];
    for (const c of store.conversations) {
      const blocks = Object.values(c.messages)
        .filter((m) => m.role === "assistant" && !m.error)
        .flatMap((m) => extractCodeBlocks(m.content).map((b) => ({ ...b, messageId: m.id })))
        .filter((b) => b.code.trim().length >= 12);
      for (const a of conversationArtifacts(blocks, new Set(dismissedArtifacts[c.id] ?? []))) {
        out.push({ artifact: a, chatId: c.id, chatTitle: c.title });
      }
    }
    return out;
  }, [store.conversations, dismissedArtifacts]);

  /*
   * The counter beside the chat's back button: the agent's messages in
   * THIS chat, permanently shown. Telegram-style in looks — the owner's
   * own preview puts the number right next to the back arrow — and it
   * never clears on read; it just tracks this conversation's count.
   * (Was the total across every chat until the owner asked for per-chat.)
   */
  const agentCount = useMemo(() => {
    if (!conversation) return 0;
    let total = 0;
    for (const m of pathFromHead(conversation)) {
      if (m.role === "assistant") total++;
    }
    return total;
  }, [conversation]);

  const deleteArtifact = useCallback(
    (id: string) => {
      if (!conversation) return;
      setDismissedArtifacts((cur) => {
        const next = { ...cur, [conversation.id]: [...(cur[conversation.id] ?? []), id] };
        try {
          localStorage.setItem(DISMISSED_KEY, JSON.stringify(next));
        } catch {
          /* storage full or blocked: the deletion still holds for this session */
        }
        return next;
      });
      showToast(t("art.deleted"));
    },
    [conversation, showToast],
  );
  useEffect(() => {
    if (artifactsOpen && artifacts.length === 0) setArtifactsOpen(false);
  }, [artifactsOpen, artifacts.length]);

  useEffect(() => {
    if (syncApi.session) authRoute.home();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncApi.session]);

  /* Signing in (or switching account) in this tab opens on the dashboard. */
  const homeUser = useRef(syncApi.session?.user.id ?? null);
  const firstSyncDone = useRef(false);
  useEffect(() => {
    const id = syncApi.session?.user.id ?? null;
    if (id !== homeUser.current) {
      homeUser.current = id;
      firstSyncDone.current = false;
      if (id) {
        setTab("dashboard");
        setChatOpen(false);
      }
    }
  }, [syncApi.session?.user.id]);
  if (syncApi.sync === "synced" || syncApi.sync === "offline" || syncApi.sync === "error") {
    firstSyncDone.current = true;
  }

  /*
   * The boot splash (owner's ask: the logo must animate on refresh and
   * through the sign-in → dashboard hop, like other AI webs — not a plain
   * blank). It starts up on mount, comes back whenever a (different)
   * account signs in, and lifts once the screen underneath has settled —
   * for a signed-in account that means the first sync landed — and the
   * drop-in has had its minimum moment to read as an animation.
   */
  const [splash, setSplash] = useState<"up" | "leaving" | "gone">("up");
  const splashShownAt = useRef(Date.now());
  const splashUser = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const id = syncApi.session?.user.id ?? null;
    if (splashUser.current === undefined) {
      splashUser.current = id;
      return;
    }
    if (id && id !== splashUser.current) {
      splashShownAt.current = Date.now();
      setSplash("up");
    }
    splashUser.current = id;
  }, [syncApi.session?.user.id]);
  // A boolean, deliberately: keying the timers on the session object would
  // restart them every time sync rebuilds it, and the splash would never lift.
  const splashSettled = syncApi.session ? firstSyncDone.current : true;
  useEffect(() => {
    if (splash !== "up" || !splashSettled) return;
    const wait = Math.max(0, 850 - (Date.now() - splashShownAt.current));
    const a = window.setTimeout(() => setSplash("leaving"), wait);
    return () => window.clearTimeout(a);
  }, [splash, splashSettled]);
  // Separate effect: scheduling both steps in one effect lets the first
  // step's state change cancel the second step's timer via cleanup.
  useEffect(() => {
    if (splash !== "leaving") return;
    const b = window.setTimeout(() => setSplash("gone"), 380);
    return () => window.clearTimeout(b);
  }, [splash]);
  const splashEl = splash !== "gone" ? <Splash leaving={splash === "leaving"} /> : null;

  /*
   * No session, no app. There is no "continue without an account" door any
   * more: every chat belongs to a signed-in account.
   */
  if (!syncApi.session) {
    return (
      <>
        {splashEl}
        <SignedOut
          route={authRoute.route}
          navigate={authRoute.navigate}
          syncApi={syncApi}
          privateMode={privateMode}
        />
      </>
    );
  }

  // A signed-in account that is not the owner is turned away rather than
  // handed the owner's balance.
  if (privateMode && syncApi.session && !isOwnerEmail(syncApi.session.user.email)) {
    return (
      <>
        {splashEl}
        <PrivateNotice />
      </>
    );
  }

  const ghConn = loadGitHub(currentUserId());
  const chatRepo = conversation ? loadChatRepo(currentUserId(), conversation.id) : null;

  return (
    <div className="app">
      {splashEl}
      <main className="main">
        {tab === "chat" && chatOpen && (
        <div className="topbar" data-under-sheet={usageOpen || undefined}>
          <button
            className="icon-btn back-btn"
            onClick={() => setChatOpen(false)}
            title={t("home.back")}
            aria-label={t("home.back")}
          >
            <IconChevron size={24} />
          </button>
          {/* Telegram-style: the agent-message counter sits beside the back
              button (the owner's own Telegram preview: "‹ 72"). */}
          {agentCount > 0 && <span className="back-badge">{agentCount}</span>}
          {/*
            * No new-chat button here.
            *
            * No new-chat button here.
            *
            * The Dashboard's big button starts chats, and this app opens on
            * a phone where the top bar is the scarcest space there is.
            * Two controls for one action made the row look crowded and pushed
            * Artifacts towards the middle. Back goes to the chat list, the
            * Obrolan tab's root — not out of the tab altogether.
            */}
          {/*
            Centred: the logo, then the open chat's name, then what the AI is
            doing. Absolutely positioned, so the buttons keep their places.
          */}
          <div className="topbar-center">
            <button
              className="topbar-wordmark"
              aria-label={`Nocturne — ${t("home.back")}`}
              title={t("home.back")}
              onClick={() => setChatOpen(false)}
            >
              <span className="topbar-mark" aria-hidden="true">N</span>
              <span className="topbar-name">Nocturne</span>
            </button>
            {!homeOpen && (
              <TopbarStatus title={topbarTitle} busy={busy} streamText={streamText} last={lastReply} />
            )}
          </div>

          {/*

          {/*
            Workspace: the agent workspace files on the tall-fox VM. Shown
            for every provider — the files belong to the workspace, not to
            one provider — so a file the Agent made stays reachable while
            chatting with Yeta or anyone else.
          */}
          <button
            className={`icon-btn workspace-btn${workspaceOpen ? " active" : ""}`}
            onClick={() => setWorkspaceOpen((v) => !v)}
            title={t("ws.title")}
            aria-label={t("ws.title")}
            aria-pressed={workspaceOpen}
          >
            <IconFolder size={17} />
          </button>

          <div className="chat-menu">
            <button
              className={`icon-btn${chatMenuOpen ? " active" : ""}`}
              onClick={() => setChatMenuOpen((v) => !v)}
              title={t("app.more")}
              aria-haspopup="menu"
              aria-expanded={chatMenuOpen}
            >
              <IconMore size={18} />
            </button>

            {chatMenuOpen && (
              <>
                {/* Clicking anywhere else closes it; a menu you cannot dismiss
                    without finding the button again is a trap. */}
                <div className="chat-menu-away" onClick={() => setChatMenuOpen(false)} />
                <div className="chat-menu-list" role="menu">
                  {conversation && thread.length > 0 && (
                    <button
                      role="menuitem"
                      onClick={async () => {
                        setChatMenuOpen(false);
                        const text = thread
                          .map((m) => {
                            const who = m.role === "user" ? t("app.you") : "Nocturne";
                            return `${who}:\n${m.content}`;
                          })
                          .join("\n\n---\n\n");
                        await copyText(text);
                        showToast(t("reply.copiedAll"));
                      }}
                    >
                      <IconCopy size={15} />
                      {t("reply.copyAll")}
                    </button>
                  )}
                  {conversation && (
                    <button
                      role="menuitem"
                      onClick={() => {
                        setChatMenuOpen(false);
                        setSysOpen(true);
                      }}
                    >
                      <IconPencil size={15} />
                      {activeSysPrompt ? t("app.editSystemPrompt") : t("app.addSystemPrompt")}
                    </button>
                  )}
                  {conversation && thread.length > 0 && (
                    <button
                      role="menuitem"
                      onClick={() => {
                        setChatMenuOpen(false);
                        exportConversation();
                      }}
                    >
                      <IconDownload size={15} />
                      {t("app.exportChat")}
                    </button>
                  )}
                  {/*
                    A second "export as Markdown" row lived here. It called the
                    same function as the one above with a different label, so
                    the menu offered one action twice — the kind of duplicate
                    that looks like a feature until someone taps both.
                  */}
                  {conversation && thread.length > 0 && (
                    <button
                      role="menuitem"
                      onClick={() => {
                        setChatMenuOpen(false);
                        setShareOpen(true);
                      }}
                    >
                      <IconShare size={15} />
                      {t("share.title")}
                    </button>
                  )}
                  {savedMessages.length > 0 && (
                    <button
                      role="menuitem"
                      onClick={() => {
                        setChatMenuOpen(false);
                        setSavedOpen(true);
                      }}
                    >
                      <IconPin size={15} />
                      {t("saved.title")} ({savedMessages.length})
                    </button>
                  )}
                  <button
                    role="menuitem"
                    onClick={() => {
                      setChatMenuOpen(false);
                      setAccountOpen(true);
                    }}
                  >
                    <IconUser size={15} />
                    {syncApi.session ? t("app.account") : t("app.signIn")}
                  </button>
                  <button
                    role="menuitem"
                    onClick={() => {
                      setChatMenuOpen(false);
                      setSettingsOpen(true);
                    }}
                  >
                    <IconGear size={15} />
                    {t("app.settings")}
                  </button>
                  <button
                    role="menuitem"
                    onClick={() => {
                      setChatMenuOpen(false);
                      setUsageOpen(true);
                    }}
                  >
                    <IconChart size={15} />
                    {t("app.usage")}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
        )}

        {/* Hidden, not unmounted, behind the other tabs and behind the chat
            list: a half-typed draft survives, and a reply keeps streaming. */}
        <div className="workspace" hidden={tab !== "chat" || !chatOpen}>
        <div className="scroller" ref={scrollRef}>
          {thread.length === 0 ? (
            <div className="empty">
              <div className="empty-mark">{t("app.emptyWhere")}</div>
              <div className="empty-sub">
                {hasKey ? t("app.emptySub") : t("app.emptyNoKey", { provider: provider.label })}
              </div>
              <div className="starters">
                {STARTERS.map((s) => {
                  /*
                   * The button is filled with the translated body, so a user
                   * who cannot read English is not handed an English prompt to
                   * send.
                   */
                  const title = t(s.titleKey);
                  const body = t(s.bodyKey);
                  return (
                    <button
                      key={s.titleKey}
                      className="starter"
                      /*
                       * A suggestion replaces the box rather than appending:
                       * tapping a second card used to stack both prompts. The
                       * text and the tick are set in one batch, so the
                       * composer's fill effect sees the new text.
                       */
                      onClick={() => {
                        setFillText(body);
                        setFillTick((n) => n + 1);
                      }}
                    >
                      <strong>{title}</strong>
                      {body}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="thread">
              {thread.map((m, i) => {
                /*
                 * A date divider, only when the day changes. Repeating the date
                 * next to every message is noise; showing it nowhere loses the
                 * thread of a long conversation. One per day is both.
                 */
                const prev = thread[i - 1];
                const newDay =
                  !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
                return (
                <Fragment key={m.id}>
                {newDay && (
                  <div className="day-sep">
                    <span>{dayLabel(m.createdAt)}</span>
                  </div>
                )}
                <MessageView
                  key={m.id}
                  siblingKey={siblingsOf(conversation!, m).map((s) => s.id).join("|")}
                  siblingIdx={siblingIndex(conversation!, m)}
                  message={m}
                  isStreaming={streamId === m.id}
                  isLast={m.id === lastAssistantId}
                  busy={busy}
                  onRegenerate={regenerate}
                  onApprovalDecision={handleApprovalDecision}
                  onEdit={editAndResend}
                  onSwitchBranch={onSwitchBranch}
                  onDeleteBranch={onDeleteBranch}
                  speaking={speech.speakingId === m.id}
                  /*
                   * Reading aloud must not compete with dictation: both use the
                   * platform audio path, and on Android starting one while the
                   * other is live leaves the mic strip on screen forever. The
                   * mic lives inside Composer, so this raises a flag it watches.
                   */
                  onSpeak={onSpeakMessage}
                  onStopSpeak={speech.stop}
                  followUps={m.id === lastAssistantId ? suggestions : EMPTY_FOLLOWUPS}
                  onFollowUp={onFollowUpMessage}
                  /*
                   * Every provider spells this differently and nothing
                   * normalises it: Anthropic sends "max_tokens", the
                   * OpenAI-compatible endpoints behind River send "length".
                   * Testing for only "length" meant the button never rendered
                   * from an Anthropic truncation — and a truncated reply with no
                   * way to continue is just a reply that stops.
                   */
                  truncated={
                    m.stopReason === "max_tokens" || m.stopReason === "length"
                  }
                  onContinue={continueReply}
                  onSave={onSaveMessage}
                  onSavePreset={onSavePresetMessage}
                  onPushMessage={onPushMessageStable}
                  onPushCode={onPushCodeStable}
                />
                </Fragment>
                );
              })}
            </div>
          )}
        </div>

        <div className="gh-bar">
          <GitHubMark size={15} />
          <span className="gh-bar-text">
            {t("dash.githubBar")}
            {ghConn?.login ? ` · @${ghConn.login}` : ""}
            {chatRepo ? ` · ${chatRepo.fullName.split("/")[1] ?? chatRepo.fullName}` : ""}
          </span>
          {ghConn ? (
            <>
              <button className="gh-bar-btn" onClick={() => setProjectOpen(true)}>
                {chatRepo ? t("gh.changeProject") : t("gh.pickProject")}
              </button>
              <button className="gh-bar-btn" onClick={() => setAccountOpen(true)}>
                {t("app.account")}
              </button>
            </>
          ) : (
            <button className="gh-bar-btn" onClick={() => setAccountOpen(true)}>
              {t("dash.githubConnect")}
            </button>
          )}
        </div>

        <Composer
          onOpenModel={() => setModelSheetOpen(true)}
          modelLabel={modelInfo(model).short ?? modelInfo(model).label}
          effortLabel={effortOptions(model)?.find((o) => o.level === (settings.effort?.[model] ?? "medium"))?.label}
          onSend={send}
          onStop={stop}
          busy={busy}
          disabled={!conversation}
          contextLimit={modelInfo(model).contextWindow}
          fillTick={fillTick}
          draft={fillText}
          appendTick={appendTick}
          appendText={draft}
          model={model}
          dictationLang={SPEECH_TAG[lang]}
          settings={settings}
          muteDictation={speakTick}
          onOpenLibrary={() => setLibraryOpen(true)}
          rateLeft={rateLeft}
          agentMode={agentMode}
          onToggleAgentMode={() => setAgentMode((v) => !v)}
        />
        </div>
        {tab === "chat" && !chatOpen && (
          <ChatListHome
            conversations={store.conversations}
            runningId={busy ? store.currentId : null}
            onSelectChat={(id) => {
              store.selectConversation(id);
              setChatOpen(true);
            }}
            onDeleteChat={(id) => store.deleteConversation(id, model)}
            onTogglePin={store.togglePin}
            onRenameChat={store.renameConversation}
            onNewChat={newChat}
            onLibrary={() => setLibraryOpen(true)}
            onBilling={() => showToast(t("dash.billingSoon"))}
            onUsage={() => setUsageOpen(true)}
          />
        )}
        {tab === "dashboard" && (
          <HomeDashboard
            email={syncApi.session?.user.email ?? null}
            loading={!firstSyncDone.current}
            providerId={settings.providerId}
            providerChosen={settings.providerChosen !== false}
            chatCount={store.conversations.length}
            artifactCount={artifactEntries.length}
            promptCount={store.presets.length}
          />
        )}
        {tab === "artifacts" && (
          <ArtifactsHome
            entries={artifactEntries}
            onOpen={(e) => {
              store.selectConversation(e.chatId);
              setChatOpen(true);
              leaveHome();
              setArtifactsOpen(true);
            }}
          />
        )}
        {tab === "settings" && (
          <SettingsHome
            email={syncApi.session?.user.email ?? null}
            onOpenAccount={() => setAccountOpen(true)}
            onOpenSettings={(next) => {
              setSettingsTab(next);
              setSettingsOpen(true);
            }}
            onOpenLibrary={() => setLibraryOpen(true)}
            onOpenUsage={() => setUsageOpen(true)}
            onOpenAbout={() => setAboutOpen(true)}
          />
        )}
      </main>
      {/*
        * Mounted while the chat has artifacts, hidden when closed.
        *
        * Unmounting on close threw away the preview document, the chosen tab and
        * the scroll position, and — with the keyboard resizing the viewport
        * mid-transition — a rapid open/close could show the panel twice for a
        * frame. Keeping it mounted and hiding it fixes both, the same way the
        * Preview/Code tabs were fixed.
        */}
      {artifacts.length > 0 && (
        <div className="artifacts-holder" hidden={!artifactsOpen} aria-hidden={!artifactsOpen}>
          <ArtifactPanel
            artifacts={artifacts}
            onClose={() => setArtifactsOpen(false)}
            onDelete={deleteArtifact}
            open={artifactsOpen}
            pushInitial={chatRepo}
          />
        </div>
      )}

      <ModelSheet
        open={modelSheetOpen}
        model={model}
        models={modelOptions}
        effort={settings.effort?.[model] ?? "medium"}
        narrow={narrow}
        onPickModel={(next) => {
          if (conversation) store.patchConversation(conversation.id, { model: next });
        }}
        onPickEffort={(level) => {
          store.setSettings({ effort: { ...(settings.effort ?? {}), [model]: level } });
        }}
        onClose={() => setModelSheetOpen(false)}
        discovered={discovered}
        onRefreshModels={() => loadModels()}
        refreshing={refreshModels}
        discoverError={discoverError}
      />

      {projectsOpen && syncApi.session && (
        <ProjectsModal
          session={syncApi.session}
          projects={projects}
          onClose={() => setProjectsOpen(false)}
          onChanged={() => {
            const session = syncApi.session;
            if (!session) return;
            listProjects(session).then(setProjects).catch(() => {});
          }}
        />
      )}

        {savedOpen && (
          <SavedModal
            items={savedMessages}
            onClose={() => setSavedOpen(false)}
            onDelete={store.deleteSaved}
            onOpen={(id) => {
              setSavedOpen(false);
              if (store.conversations.some((c) => c.id === id)) store.selectConversation(id);
            }}
          />
        )}

      {shareOpen && syncApi.session && conversation && (
        <ShareModal
          session={syncApi.session}
          conversation={conversation}
          messages={thread.map((m) => ({ role: m.role, content: m.content }))}
          onClose={() => setShareOpen(false)}
        />
      )}

      {sysOpen && conversation && (
        <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && setSysOpen(false)}>
          <div className="modal" style={{ maxWidth: 540 }}>
            <div className="modal-head">
              <div className="modal-title">{t("sysp.title")}</div>
            </div>
            <div className="modal-body">
              <div className="field">
                <label>{t("sysp.applies")}</label>
                <textarea
                  className="textarea"
                  autoFocus
                  style={{ minHeight: 160 }}
                  value={conversation.systemPrompt}
                  onChange={(e) =>
                    store.patchConversation(conversation.id, { systemPrompt: e.target.value })
                  }
                  placeholder={t("sysp.placeholder")}
                />
                <div className="hint">
                  {t("sysp.tokens", { n: Math.ceil((conversation.systemPrompt || "").length / 4) })}
                </div>
              </div>
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                <button
                  className="btn ghost"
                  onClick={() =>
                    store.patchConversation(conversation.id, { systemPrompt: settings.systemPrompt })
                  }
                >
                  {t("sysp.useDefault")}
                </button>
                <button className="btn primary" onClick={() => setSysOpen(false)}>
                  {t("sysp.done")}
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
            /*
             * Append only. Bumping fillTick as well made the two composer
             * effects fight: the append landed, then the fill overwrote it with
             * a draft prop that had not re-rendered yet, and the preset
             * disappeared from the box.
             */
            setDraftAppend(text);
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
              ? t("sync.syncing")
              : syncApi.sync === "synced"
                ? t("sync.synced")
                : syncApi.sync === "offline"
                  ? t("sync.offline")
                  : t("sync.idle")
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

      {workspaceOpen && (
        <WorkspacePanel settings={settings} onClose={() => setWorkspaceOpen(false)} />
      )}

      {settingsOpen && (
        <SettingsModal
          memories={memories}
          signedIn={!!syncApi.session}
          onAddMemory={(text) => {
            const session = syncApi.session;
            if (!session) return;
            /*
             * Shown before the write returns: a memory that appears only after a
             * round trip feels like it did not take, and the user presses again.
             */
            const optimistic: Memory = {
              id: `local-${Date.now()}`,
              content: text.trim(),
              source: "user",
              created_at: new Date().toISOString(),
            };
            setMemories((prev) => [optimistic, ...prev]);
            addMemory(session, text)
              .then((row) => {
                if (!row) return;
                setMemories((prev) => prev.map((m) => (m.id === optimistic.id ? row : m)));
              })
              .catch((err) => {
                setMemories((prev) => prev.filter((m) => m.id !== optimistic.id));
                /*
                 * The reason is shown, not swallowed. "Could not save" alone
                 * left no way to tell a missing table from an expired session
                 * from a network drop, and that cost a whole round of guessing.
                 */
                const detail = err instanceof Error ? err.message : String(err);
                showToast(t("app.memSaveFail", { detail }));
              });
          }}
          onDeleteMemory={(id) => {
            const session = syncApi.session;
            if (!session) return;
            const gone = memories.find((m) => m.id === id);
            setMemories((prev) => prev.filter((m) => m.id !== id));
            // A local-only row has no server copy to remove.
            if (id.startsWith("local-")) return;
            deleteMemory(session, id).catch((err) => {
              if (gone) setMemories((prev) => [gone, ...prev]);
              const detail = err instanceof Error ? err.message : String(err);
              showToast(t("app.memRemoveFail", { detail }));
            });
          }}
          settings={settings}
          initialTab={settingsTab}
          activeModel={conversation?.model}
          onChange={(patch) => {
            // Switching provider must move the conversation onto a model that
            // provider actually serves, otherwise the picker keeps showing a
            // Claude model while DeepSeek is selected. Switching between saved
            // custom endpoints counts as a switch too.
            const nextProviderId = patch.providerId ?? settings.providerId;
            const nextEndpointId =
              patch.activeCustomEndpointId !== undefined
                ? patch.activeCustomEndpointId
                : settings.activeCustomEndpointId;
            const switched =
              nextProviderId !== settings.providerId ||
              nextEndpointId !== settings.activeCustomEndpointId;
            if (switched) {
              // A custom endpoint has no fixed model list, so take whatever the
              // user typed there rather than the previous provider's model,
              // which the new server would reject.
              let next: string | undefined;
              if (nextProviderId === "custom") {
                const eps = patch.customEndpoints ?? settings.customEndpoints ?? [];
                const ep = nextEndpointId
                  ? eps.find((e) => e.id === nextEndpointId)
                  : undefined;
                next = ep?.model || settings.customModel;
              } else {
                next = PROVIDERS[nextProviderId].models[0];
              }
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

      <TabBar
        tab={tab}
        artifactBadge={artifactEntries.length}
        onTab={(next) => {
          if (next === "chat") {
            // The Obrolan tab opens on its root, the chat list — starting a
            // new chat is the Dashboard button's job, not the tab's.
            setTab("chat");
            setChatOpen(false);
          } else setTab(next);
        }}
      />

      {toast && <Toast text={toast} />}

      {pushTarget && (
        <GitHubPushDialog
          title={pushTarget.title}
          content={pushTarget.content}
          defaultPath={pushTarget.defaultPath}
          onClose={() => setPushTarget(null)}
          initial={chatRepo}
        />
      )}

      {projectOpen && conversation && (
        <GitHubProjectDialog
          conversationId={conversation.id}
          onClose={() => setProjectOpen(false)}
        />
      )}
    </div>
  );
}
