import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChatHistory, type ChatState } from "./components/ChatHistory";
import { ChatTopbar } from "./components/ChatTopbar";
import { SettingsScreen } from "./components/SettingsScreen";
import { LogoMark, Splash, TabBar, type Screen } from "./components/Shell";
import { Composer } from "./components/Composer";
import { MessageView } from "./components/MessageView";
import { SettingsModal } from "./components/SettingsModal";
import { PromptLibrary } from "./components/PromptLibrary";
import { AccountModal } from "./components/AccountModal";
import { UsagePanel } from "./components/UsagePanel";
import { AboutModal } from "./components/AboutModal";
import { SignedOut } from "./components/SignedOut";
import { useAuthRoute } from "./lib/authRoute";
import { SavedModal } from "./components/SavedModal";
import { markdownFilename, toMarkdown } from "./lib/exportmd";
import { useConversations, uid, wipeLocalData } from "./lib/store";
import { PROVIDERS, modelInfo, effortOptions, type EffortLevel } from "./lib/providers";
import { fetchModels } from "./lib/models";
import type { Attachment, Conversation, Message, Settings } from "./lib/types";
import { copyText, downloadFile } from "./lib/utils";
import { streamChat } from "./lib/api";
import { headAt, pathFromHead } from "./lib/tree";
import { useSync } from "./lib/sync";
import { isOwnerEmail, isPrivateInstance } from "./lib/env";
import { getLang, SPEECH_TAG, t } from "./lib/i18n";
import { extractCodeBlocks } from "./lib/markdown";
import { conversationArtifacts, type Artifact } from "./lib/artifact";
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
import { topbarPhase } from "./components/TopbarStatus";
import { HomeDashboard } from "./components/HomeDashboard";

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
 * Shown when a model derails mid-answer. The text is discarded rather than
 * kept: a wall of mixed-script noise is not a reply, and leaving it there
 * makes the conversation look broken for anyone reading it later.
 */
const garbledMessage = () => t("error.garbledReply");

/**
 * Shown when the model spent its whole output budget before writing anything.
 * Long logs make reasoning models think past the limit; the fix is a shorter
 * question or a model that answers directly, not a retry of the same thing.
 */
const budgetMessage = () => t("error.budgetReply");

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
  const [libraryOpen, setLibraryOpen] = useState(false);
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
  /* Bumped when a reply starts being read, so the composer stops listening. */
  const [speakTick, setSpeakTick] = useState(0);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [modelSheetOpen, setModelSheetOpen] = useState(false);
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
  const [usageOpen, setUsageOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  /*
   * Which screen is showing. The dashboard opens after every sign-in and on a
   * fresh tab; the other tabs are Artifacts and Settings; "chat" is an open
   * conversation, where the tab bar steps aside for the composer.
   */
  const [screen, setScreenState] = useState<Screen>(() => {
    try {
      return window.sessionStorage.getItem(HOME_SEEN_KEY) ? "chat" : "dashboard";
    } catch {
      return "dashboard";
    }
  });
  /* Bumped on every tab change so the screen's N mark plays its entrance again. */
  const [screenTick, setScreenTick] = useState(0);
  const setScreen = useCallback((next: Screen) => {
    setScreenState(next);
    setScreenTick((n) => n + 1);
    if (next === "chat") {
      try {
        window.sessionStorage.setItem(HOME_SEEN_KEY, "1");
      } catch {
        /* without sessionStorage the dashboard simply shows on every load */
      }
    }
  }, []);
  const leaveHome = useCallback(() => setScreen("chat"), [setScreen]);
  const homeOpen = screen === "dashboard";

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
  /*
   * Models the provider says it has, read with the user's own key. Best effort:
   * an unreachable endpoint or a key without the scope leaves the built-in list
   * untouched, which is exactly what happened before this existed.
   */
  const [discovered, setDiscovered] = useState<string[]>([]);
  const [refreshModels, setRefreshModels] = useState(false);
  const [discoverError, setDiscoverError] = useState<string | null>(null);

  const loadModels = useCallback(
    (signal?: AbortSignal) => {
      setRefreshModels(true);
      setDiscoverError(null);
      fetchModels(
        {
          provider,
          apiKey: settings.keys[settings.providerId],
          baseUrl: settings.providerId === "custom" ? settings.customBaseUrl : provider.baseUrl,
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
        .finally(() => setRefreshModels(false));
    },
    [provider, settings.keys, settings.providerId, settings.customBaseUrl],
  );

  /* Ask once when the sheet opens, not on every render of it. */
  useEffect(() => {
    if (!modelSheetOpen) return;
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
      await streamChat(
        { settings, model: modelId, systemPrompt: sysPrompt, messages: history, signal: controller.signal },
        {
          onDelta: (text) => {
            turnText += text;
            store.appendToMessage(convId, assistantId, text);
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
            store.updateMessage(convId, assistantId, {
              stopReason,
              error: isLengthStop(stopReason) && !turnText.trim() ? budgetMessage() : undefined,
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
          // Checked after the stream ends: a garbled reply is not a reply, and
          // keeping it as one wastes the next person's read.
          onGarbled: () => {
            turnFailed = true;
            store.updateMessage(convId, assistantId, { error: garbledMessage(), content: "" });
          },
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

      let turnText = "";
      let turnStop: string | undefined;
      let turnFailed = false;
      void streamChat(
        {
          settings,
          model: conversation.model,
          systemPrompt: conversation.systemPrompt || settings.systemPrompt,
          messages: history,
          signal: controller.signal,
        },
        {
          onDelta: (t) => {
            turnText += t;
            store.appendToMessage(conversation.id, assistantId, t);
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
            store.updateMessage(conversation.id, assistantId, {
              stopReason,
              error: isLengthStop(stopReason) && !turnText.trim() ? budgetMessage() : undefined,
            });
          },
          onGarbled: () => {
            turnFailed = true;
            store.updateMessage(conversation.id, assistantId, { error: garbledMessage(), content: "" });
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
    [busy, conversation, settings, store],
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
          onGarbled: () => {
            failed = true;
            extra = "";
            showToast(t("reply.continueGarbled"));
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
    /*
     * Reuse an empty chat rather than piling up blank ones: tapping the Chats
     * tab twice should not leave two "New chat" drafts behind.
     */
    const blank = store.conversations.find((c) => Object.keys(c.messages).length === 0);
    if (blank) store.selectConversation(blank.id);
    else store.newConversation(model, settings.systemPrompt);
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

  const syncLabel =
    syncApi.sync === "syncing"
      ? t("sync.syncing")
      : syncApi.sync === "synced"
        ? t("sync.synced")
        : syncApi.sync === "offline"
          ? t("sync.offline")
          : t("sync.idle");

  const copyChat = async () => {
    const text = thread
      .map((m) => `${m.role === "user" ? t("app.you") : "Nocturne"}:\n${m.content}`)
      .join("\n\n---\n\n");
    await copyText(text);
    showToast(t("reply.copiedAll"));
  };

  /* What each chat in the dashboard history is doing. */
  const chatStateOf = (c: Conversation): ChatState => {
    const path = pathFromHead(c);
    const last = [...path].reverse().find((m) => m.role === "assistant") ?? null;
    const live = busy && c.id === conversation?.id;
    const phase = topbarPhase(live, live ? streamText : "", last);
    if (phase === "running") return { kind: "running", label: t("state.running") };
    if (phase === "thinking") return { kind: "thinking", label: t("state.thinking") };
    if (phase === "failed") return { kind: "failed", label: t("state.failed") };
    if (phase === "stopped") return { kind: "stopped", label: t("state.stopped") };
    if (last?.stopReason === "length" || last?.stopReason === "max_tokens") {
      return { kind: "truncated", label: t("state.truncated") };
    }
    return { kind: "done", label: t("state.done") };
  };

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
  /*
   * The Artifacts tab shows every chat's artifacts, newest chat first. The
   * reply still being written is left out until it finishes, so a half-written
   * page never mounts a frame that reloads on every token.
   */
  const { artifacts, artifactOwner } = useMemo(() => {
    const owner = new Map<string, string>();
    const list: Artifact[] = [];
    const convs = [...store.conversations].sort((a, b) => b.updatedAt - a.updatedAt);
    for (const c of convs) {
      const blocks = pathFromHead(c)
        .filter((m) => m.role === "assistant" && !m.error && m.id !== streamId)
        .flatMap((m) => extractCodeBlocks(m.content).map((b) => ({ ...b, messageId: m.id })))
        .filter((b) => b.code.trim().length >= 12);
      if (!blocks.length) continue;
      for (const a of conversationArtifacts(blocks, new Set(dismissedArtifacts[c.id] ?? []))) {
        if (owner.has(a.id)) continue;
        owner.set(a.id, c.id);
        list.push(a);
      }
    }
    return { artifacts: list, artifactOwner: owner };
  }, [store.conversations, streamId, dismissedArtifacts]);
  const deleteArtifact = useCallback(
    (id: string) => {
      const convId = artifactOwner.get(id);
      if (!convId) return;
      setDismissedArtifacts((cur) => {
        const next = { ...cur, [convId]: [...(cur[convId] ?? []), id] };
        try {
          localStorage.setItem(DISMISSED_KEY, JSON.stringify(next));
        } catch {
          /* storage full or blocked: the deletion still holds for this session */
        }
        return next;
      });
      showToast(t("art.deleted"));
    },
    [artifactOwner, showToast],
  );

  useEffect(() => {
    if (syncApi.session) authRoute.home();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncApi.session]);

  /* Signing in (or switching account) in this tab opens on the dashboard. */
  const homeUser = useRef(syncApi.session?.user.id ?? null);
  const firstSyncDone = useRef(false);
  /* The N splash: on every load and every sign-in, briefly, over the app. */
  const [splash, setSplash] = useState(true);
  useEffect(() => {
    if (!splash) return;
    const id = window.setTimeout(() => setSplash(false), 900);
    return () => window.clearTimeout(id);
  }, [splash]);
  useEffect(() => {
    const id = syncApi.session?.user.id ?? null;
    if (id !== homeUser.current) {
      homeUser.current = id;
      firstSyncDone.current = false;
      if (id) {
        setScreen("dashboard");
        setSplash(true);
      }
    }
  }, [syncApi.session?.user.id, setScreen]);
  if (syncApi.sync === "synced" || syncApi.sync === "offline" || syncApi.sync === "error") {
    firstSyncDone.current = true;
  }

  /*
   * No session, no app. There is no "continue without an account" door any
   * more: every chat belongs to a signed-in account.
   */
  if (!syncApi.session) {
    return (
      <SignedOut
        route={authRoute.route}
        navigate={authRoute.navigate}
        syncApi={syncApi}
        privateMode={privateMode}
      />
    );
  }

  // A signed-in account that is not the owner is turned away rather than
  // handed the owner's balance.
  if (privateMode && syncApi.session && !isOwnerEmail(syncApi.session.user.email)) {
    return <PrivateNotice />;
  }

  return (
    <div className={`app shell s-${screen}`}>
      <main className="main">
        {screen === "chat" && (
          <ChatTopbar
            title={topbarTitle}
            replyCount={thread.filter((m) => m.role === "assistant" && !m.error && m.id !== streamId).length}
            busy={busy}
            streamText={streamText}
            last={lastReply}
            userId={syncApi.session?.user.id ?? null}
            email={syncApi.session?.user.email ?? null}
            hidden={usageOpen}
            onBack={() => setScreen("dashboard")}
            onProfile={() => setScreen("settings")}
          />
        )}

        {/* Hidden, not unmounted, behind the other tabs: a half-typed draft survives. */}
        <div className="workspace" hidden={screen !== "chat"}>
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
            <PushProvider value={pushApi}>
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
                  conversation={conversation!}
                  message={m}
                  isStreaming={streamId === m.id}
                  isLast={m.id === lastAssistantId}
                  busy={busy}
                  onRegenerate={regenerate}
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
                  onSpeak={(text) => onSpeakMessage(m.id, text)}
                  onStopSpeak={speech.stop}
                  followUps={suggestions}
                  onFollowUp={(q) => void send(q, [])}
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
                  onContinue={() => continueReply(m.id)}
                  onSave={onSaveMessage}
                  onSavePreset={onSavePresetMessage}
                />
                </Fragment>
                );
              })}
            </div>
            </PushProvider>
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
          footer={<GitHubProjectBar value={conversation?.github ?? null} onChange={setChatGithub} />}
        />
        </div>

        {screen === "dashboard" && (
          <HomeDashboard
            key={`dash-${screenTick}`}
            email={syncApi.session?.user.email ?? null}
            loading={!firstSyncDone.current}
            onNewChat={newChat}
            onLibrary={() => setLibraryOpen(true)}
            onBilling={() => showToast(t("dash.billingSoon"))}
            onUsage={() => setUsageOpen(true)}
          >
            <ChatHistory
              conversations={store.conversations}
              stateOf={chatStateOf}
              onSelect={(id) => {
                store.selectConversation(id);
                leaveHome();
              }}
              onDelete={(id) => store.deleteConversation(id, model)}
              onRename={store.renameConversation}
              onTogglePin={store.togglePin}
            />
          </HomeDashboard>
        )}

        {screen === "artifacts" && (
          <section className="artifacts-screen screen" key={`art-${screenTick}`} aria-label={t("tab.artifacts")}>
            <header className="screen-head">
              <LogoMark size={22} className="screen-logo" />
              <h1>{t("tab.artifacts")}</h1>
            </header>
            {artifacts.length === 0 ? (
              <p className="screen-empty">{t("art2.empty")}</p>
            ) : (
              <ArtifactPanel
                artifacts={artifacts}
                onClose={() => setScreen("dashboard")}
                onDelete={deleteArtifact}
                open
                pushTarget={conversation?.github ?? null}
                onPushTargetChange={setChatGithub}
              />
            )}
          </section>
        )}

        {screen === "settings" && (
          <SettingsScreen
            key={`set-${screenTick}`}
            userId={syncApi.session?.user.id ?? null}
            email={syncApi.session?.user.email ?? null}
            planLabel={syncApi.plan.tier === "pro" ? t("acct.pro") : t("acct.free")}
            syncLabel={syncLabel}
            savedCount={savedMessages.length}
            chat={
              conversation
                ? {
                    title: topbarTitle ?? t("app.newChat"),
                    hasMessages: thread.length > 0,
                    hasSystemPrompt: !!activeSysPrompt,
                    onCopy: () => void copyChat(),
                    onSystemPrompt: () => setSysOpen(true),
                    onExport: exportConversation,
                    onShare: () => setShareOpen(true),
                  }
                : null
            }
            onAccount={() => setAccountOpen(true)}
            onPreferences={() => setSettingsOpen(true)}
            onLibrary={() => setLibraryOpen(true)}
            onUsage={() => setUsageOpen(true)}
            onSaved={() => setSavedOpen(true)}
            onAbout={() => setAboutOpen(true)}
            onSignOut={() => void syncApi.logout()}
            onToast={showToast}
          />
        )}

        {screen !== "chat" && (
          <TabBar
            screen={screen}
            artifactCount={artifacts.length}
            onDashboard={() => setScreen("dashboard")}
            onChats={newChat}
            onArtifacts={() => setScreen("artifacts")}
            onSettings={() => setScreen("settings")}
          />
        )}
      </main>
      {splash && <Splash />}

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
          syncLabel={syncLabel}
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
