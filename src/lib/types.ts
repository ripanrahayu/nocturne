import type { EffortLevel } from "./providers";
/**
 * Re-exported rather than declared here.
 *
 * The list of providers and the type describing them belong in one file, or the
 * two drift: adding a provider to the table without widening the union is a bug
 * the compiler would stop catching. `transcribe.ts` owns both, and this file
 * imports the type the same way it already imports `EffortLevel`.
 */
import type { TranscriptionProviderId } from "./transcribe";
export type { TranscriptionProviderId };
export type Role = "user" | "assistant";

export interface Attachment {
  id: string;
  name: string;
  mime: string;
  size: number;
  /** base64 without the data: prefix, for images */
  data?: string;
  /** extracted text, for text/code files */
  text?: string;
}

export interface Message {
  id: string;
  role: Role;
  content: string;
  createdAt: number;
  /**
   * How long the provider took to answer, in ms.
   *
   * Recorded on assistant messages so the transcript can show "12s" long after
   * the fact — useful for judging whether a model or an effort level is slow.
   */
  elapsedMs?: number;
  model?: string;
  /** stop reason from the API, if any */
  stopReason?: string;
  attachments?: Attachment[];
  error?: string;
  /** usage for this turn */
  usage?: Usage;
  /** the message this one replies to; null for the root of a branch */
  parentId: string | null;
  /**
   * Agent tool-call events for this turn.
   *
   * Two sources fill this: the Agent provider (the broker returns the
   * Codex events with the result) and the browser loop (the frontend runs
   * the tool loop itself for any other provider). Both render as
   * Rynex-style tool cards (thought + command/file) above the final
   * answer, so the user can see what the agent actually did instead of
   * only the answer.
   */
  agentEvents?: AgentEvent[];
  /** workspace path the agent ran in, for the file panel (agent turns only) */
  agentWorkspace?: string;
}

/**
 * One agent tool-call event, from the broker's Codex JSONL items (Agent
 * provider) or from the browser loop (any other provider).
 *
 * Three shapes: what the agent was thinking, what command it ran + what
 * came back, and what file it touched + whether it worked. Anything else
 * (thread/turn markers) is dropped at normalisation.
 */
export type AgentEvent =
  | { kind: "thought"; text: string }
  | {
      kind: "command";
      command: string;
      output: string;
      exitCode: number | null;
      status: string;
    }
  | {
      kind: "file";
      action: "write" | "edit" | "delete" | "read" | "list";
      path: string;
      status: "ok" | "error" | "running";
      /** tool result: file size, the read content, or the error */
      detail?: string;
    }
  | {
      kind: "fetch";
      url: string;
      status: "ok" | "error" | "running";
      /** tool result: HTTP status + a snippet of the page, or the error */
      detail?: string;
    }
  | {
      kind: "deploy";
      jobId: string;
      status: "building" | "ready" | "error";
      /** production URL once the deploy is ready */
      url?: string;
      /** tool result: build status, the error, or the deploy URL */
      detail?: string;
    }
  | {
      kind: "approval";
      id: string;
      /** what the agent wants to do: "delete_file" or "deploy" */
      action: string;
      /** human-readable description from the broker, e.g. "Delete notes/todo.md" */
      detail: string;
      status: "pending" | "approved" | "denied";
    };

/**
 * One MCP server registered in the broker's Codex config
 * (~/.codex/config.toml, [mcp_servers.<name>]).
 *
 * Codex reads the config on every invocation, so a server added here
 * applies to the next Agent run with no broker restart. The first
 * server is the fetch server (command "npx", args
 * ["-y", "@modelcontextprotocol/server-fetch"]); GitHub MCP needs a
 * personal access token the user creates, so it is added later.
 */
export interface McpServer {
  name: string;
  command: string;
  args: string[];
  env?: Record<string, string>;
}

/**
 * A conversation is a tree. `messages` is a flat map, and the visible thread is
 * the path from `headId` back to the root. Every send creates a child of the
 * previous message, so editing an old message produces a sibling you can flip
 * between instead of destroying history.
 */

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  /** flat map of every message ever created in this conversation */
  messages: Record<string, Message>;
  /** id of the message currently at the end of the visible thread */
  headId: string | null;
  model: string;
  systemPrompt: string;
  usage: Usage;
  pinned?: boolean;
  /** groups this chat under a project whose instructions apply to it */
  projectId?: string;
  /**
   * When the user last had this conversation open. Stamped at migration
   * time for conversations from before the field existed. (The tab badge
   * no longer reads it — it counts all agent messages — but the marker
   * stays available as data.)
   */
  seenAt?: number;
}

export interface PromptPreset {
  id: string;
  name: string;
  body: string;
  description?: string;
  createdAt: number;
  usageCount: number;
}

export type ProviderId = "anthropic" | "openai" | "deepseek" | "river" | "xingchi" | "ollama" | "custom" | "agent";

/**
 * One saved custom endpoint (Rynex-style).
 *
 * Nocturne used to have a single Custom slot, so switching between Yeta, Sol,
 * Numes and Venice meant re-typing the base URL, key and model every time.
 * A saved endpoint keeps all four together under a name, and the provider
 * picker lists them by name so switching is one tap.
 */
export interface CustomEndpoint {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
}

/**
 * Speech-to-text configuration, separate from the chat provider.
 *
 * The shapes differ enough that sharing one record was not possible: a chat
 * provider has a protocol and a model list used by the picker, while this has a
 * single model choice and its own key. The key lives here, in the same
 * localStorage blob as the chat keys, and is only ever sent to the provider.
 */
export interface TranscriptionSettings {
  enabled: boolean;
  provider: TranscriptionProviderId;
  /** Model id, e.g. "whisper-large-v3-turbo". Blank means the provider default. */
  model: string;
  /**
   * ISO-639-1 language of what is being dictated, e.g. "id".
   *
   * Sent to the provider because Whisper is measurably more accurate and faster
   * when it is told the language rather than guessing. Blank lets it guess,
   * which is right for someone who dictates in more than one language.
   */
  language: string;
  apiKey: string;
}

export interface ProviderConfig {
  id: ProviderId;
  label: string;
  baseUrl: string;
  /** "anthropic" uses /v1/messages + SSE deltas; "openai" uses /v1/chat/completions */
  protocol: "anthropic" | "openai";
  needsKey: boolean;
  models: string[];
  /**
   * Some providers are a single endpoint rather than a base URL we append a
   * path to. The River proxy lives at exactly /api/river, so appending
   * /v1/chat/completions would 404 (and, behind the SPA rewrite, 405).
   */
  exactPath?: boolean;
}

export interface Settings {
  providerId: ProviderId;
  keys: Partial<Record<ProviderId, string>>;
  /**
   * Whether this account has ever picked a provider for itself.
   *
   * Optional so settings written before per-account storage stay valid. The
   * store infers it once on load: an account that inherited or saved settings
   * has chosen; a brand-new account has not, and is asked to pick instead of
   * silently landing on whatever the device used last.
   */
  providerChosen?: boolean;
  /**
   * Speech-to-text settings, kept apart from the chat provider on purpose.
   *
   * Optional so that settings written before dictation existed stay valid:
   * every reader falls back to the Groq default when this is absent, and no
   * migration has to run over localStorage to add it.
   */
  transcription?: TranscriptionSettings;
  customBaseUrl: string;
  customModel: string;
  /**
   * Saved custom endpoints (see CustomEndpoint). Optional so settings written
   * before this existed stay valid — an account without them just has an
   * empty list and the single legacy Custom slot behaves as before.
   */
  customEndpoints?: CustomEndpoint[];
  /**
   * Id of the saved custom endpoint currently active, when providerId is
   * "custom". Undefined means the legacy single Custom slot (customBaseUrl /
   * customModel / keys.custom) is in use instead.
   */
  activeCustomEndpointId?: string;
  systemPrompt: string;
  temperature: number;
  maxTokens: number;
  /**
   * Reasoning depth, only for models that accept it.
   *
   * Stored per model rather than globally: someone may want Thorough on a hard
   * model and Quick on a cheap one, and a single switch would keep resetting it.
   */
  effort?: Record<string, EffortLevel>;
  /** send full history or only the last N turns */
  historyLimit: number;
  streaming: boolean;
  fontScale: number;
}

export interface ModelInfo {
  id: string;
  label: string;
  /**
   * Compact label for narrow screens.
   *
   * The full name ("DeepSeek V4.1 Flash (River)") does not fit beside the
   * sidebar toggle and the effort picker on a phone, and truncating it to
   * "DeepSeek V4.1 Flas…" is worse than saying less.
   */
  short?: string;
  /**
   * One line the picker shows under the name.
   *
   * Chosen between models is impossible from a name alone: nobody can tell that
   * "V4.1 Flash" is the fast cheap one and "Kimi K3.1 Pro" can read images
   * without looking it up. A short honest phrase is cheaper than a docs page
   * nobody opens.
   */
  note?: string;
  /** What effort means for this model, shown under the effort choices. */
  effortHint?: string;
  /** USD per million tokens */
  inputPrice: number;
  outputPrice: number;
  contextWindow: number;
  /**
   * Whether the model can read images.
   *
   * Attaching a picture to a text-only model sends a payload it ignores or
   * rejects, and either way the answer comes back as if no image were there —
   * which reads as the app being broken. Saying so up front is honest.
   */
  vision?: boolean;
}
