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
  model?: string;
  /** stop reason from the API, if any */
  stopReason?: string;
  attachments?: Attachment[];
  error?: string;
  /** usage for this turn */
  usage?: Usage;
  /** the message this one replies to; null for the root of a branch */
  parentId: string | null;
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
}

export interface PromptPreset {
  id: string;
  name: string;
  body: string;
  description?: string;
  createdAt: number;
  usageCount: number;
}

export type ProviderId = "anthropic" | "openai" | "deepseek" | "ollama" | "custom";

export interface ProviderConfig {
  id: ProviderId;
  label: string;
  baseUrl: string;
  /** "anthropic" uses /v1/messages + SSE deltas; "openai" uses /v1/chat/completions */
  protocol: "anthropic" | "openai";
  needsKey: boolean;
  models: string[];
}

export interface Settings {
  providerId: ProviderId;
  keys: Partial<Record<ProviderId, string>>;
  customBaseUrl: string;
  customModel: string;
  systemPrompt: string;
  temperature: number;
  maxTokens: number;
  /** send full history or only the last N turns */
  historyLimit: number;
  streaming: boolean;
  fontScale: number;
}

export interface ModelInfo {
  id: string;
  label: string;
  /** USD per million tokens */
  inputPrice: number;
  outputPrice: number;
  contextWindow: number;
}
