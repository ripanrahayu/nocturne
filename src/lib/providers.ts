import type { ModelInfo, ProviderConfig, ProviderId } from "./types";

export const PROVIDERS: Record<ProviderId, ProviderConfig> = {
  anthropic: {
    id: "anthropic",
    label: "Anthropic",
    baseUrl: "https://api.anthropic.com",
    protocol: "anthropic",
    needsKey: true,
    models: [
      "claude-sonnet-4-5-20250929",
      "claude-opus-4-1-20250805",
      "claude-3-7-sonnet-20250219",
      "claude-3-5-haiku-20241022",
    ],
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com",
    protocol: "openai",
    needsKey: true,
    models: ["gpt-4o", "gpt-4o-mini", "gpt-4.1", "gpt-4.1-mini", "o3-mini"],
  },
  deepseek: {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    protocol: "openai", // DeepSeek speaks the OpenAI chat-completions dialect
    needsKey: true,
    models: ["deepseek-chat", "deepseek-reasoner"],
  },
  ollama: {
    id: "ollama",
    label: "Ollama (local)",
    baseUrl: "http://localhost:11434",
    protocol: "openai",
    needsKey: false,
    models: ["llama3.2", "qwen2.5-coder", "mistral", "deepseek-r1"],
  },
  custom: {
    id: "custom",
    label: "Custom endpoint",
    baseUrl: "",
    protocol: "openai",
    // Most third-party gateways (OpenRouter, LiteLLM, vLLM, a company proxy)
    // need a bearer token, so ask for one. Leaving it blank still works for
    // self-hosted servers that do not authenticate.
    needsKey: true,
    models: [],
  },
};

export const MODEL_META: Record<string, ModelInfo> = {
  "claude-sonnet-4-5-20250929": {
    id: "claude-sonnet-4-5-20250929",
    label: "Claude Sonnet 4.5",
    inputPrice: 3,
    outputPrice: 15,
    contextWindow: 200_000,
  },
  "claude-opus-4-1-20250805": {
    id: "claude-opus-4-1-20250805",
    label: "Claude Opus 4.1",
    inputPrice: 15,
    outputPrice: 75,
    contextWindow: 200_000,
  },
  "claude-3-7-sonnet-20250219": {
    id: "claude-3-7-sonnet-20250219",
    label: "Claude 3.7 Sonnet",
    inputPrice: 3,
    outputPrice: 15,
    contextWindow: 200_000,
  },
  "claude-3-5-haiku-20241022": {
    id: "claude-3-5-haiku-20241022",
    label: "Claude 3.5 Haiku",
    inputPrice: 0.8,
    outputPrice: 4,
    contextWindow: 200_000,
  },
  "deepseek-chat": {
    id: "deepseek-chat",
    label: "DeepSeek V3",
    inputPrice: 0.27,
    outputPrice: 1.1,
    contextWindow: 64_000,
  },
  "deepseek-reasoner": {
    id: "deepseek-reasoner",
    label: "DeepSeek R1 (reasoning)",
    inputPrice: 0.55,
    outputPrice: 2.19,
    contextWindow: 64_000,
  },
  "gpt-4o": { id: "gpt-4o", label: "GPT-4o", inputPrice: 2.5, outputPrice: 10, contextWindow: 128_000 },
  "gpt-4o-mini": { id: "gpt-4o-mini", label: "GPT-4o mini", inputPrice: 0.15, outputPrice: 0.6, contextWindow: 128_000 },
  "gpt-4.1": { id: "gpt-4.1", label: "GPT-4.1", inputPrice: 2, outputPrice: 8, contextWindow: 1_000_000 },
  "gpt-4.1-mini": { id: "gpt-4.1-mini", label: "GPT-4.1 mini", inputPrice: 0.4, outputPrice: 1.6, contextWindow: 1_000_000 },
  "o3-mini": { id: "o3-mini", label: "o3-mini", inputPrice: 1.1, outputPrice: 4.4, contextWindow: 200_000 },
};

export function modelInfo(id: string): ModelInfo {
  return (
    MODEL_META[id] ?? { id, label: id, inputPrice: 0, outputPrice: 0, contextWindow: 0 }
  );
}

export function priceFor(model: string, inputTokens: number, outputTokens: number) {
  const meta = modelInfo(model);
  return (inputTokens / 1_000_000) * meta.inputPrice + (outputTokens / 1_000_000) * meta.outputPrice;
}
