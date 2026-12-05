import type { CustomEndpoint, ModelInfo, ProviderConfig, ProviderId, Settings } from "./types";

/**
 * River does not send CORS headers, so the browser cannot reach it directly.
 * These requests go to our own /api/river function, which holds the key
 * server-side. It is a test path, not a public service.
 */
export const RIVER_PROXY_PATH = "/api/river";

/**
 * Xingchi does not send CORS headers either, so the browser cannot reach it
 * directly. These requests go to our own /api/xingchi function, which
 * forwards the user's own Xingchi key server-side. Same pattern as River,
 * but BYOK: there is no shared key or shared balance here.
 */
export const XINGCHI_PROXY_PATH = "/api/xingchi";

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
  river: {
    id: "river",
    label: "River",
    baseUrl: RIVER_PROXY_PATH,
    protocol: "openai",
    exactPath: true,
    // The proxy authenticates with the signed-in user s session, not a key.
    needsKey: false,
    models: [
      // Default: DeepSeek V4.1 Flash emitted multilingual word salad on long
      // prompts through this endpoint while answering greetings cleanly.
      // Nemotron answered the same prompts correctly, so it leads the list.
      "nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4",
      "deepseek-ai/DeepSeek-V4.1-Flash",
      "zai-org/GLM-5.3-Flash",
      "GLM-5.3",
      "Qwen/Qwen3.8-27B-FP8",
      "moonshotai/Kimi-K3",
    ],
  },
  ollama: {
    id: "ollama",
    label: "Ollama (local)",
    baseUrl: "http://localhost:11434",
    protocol: "openai",
    needsKey: false,
    models: ["llama3.2", "qwen2.5-coder", "mistral", "deepseek-r1"],
  },
  xingchi: {
    id: "xingchi",
    label: "Xingchi",
    baseUrl: XINGCHI_PROXY_PATH,
    protocol: "openai",
    exactPath: true,
    // BYOK: the user's own Xingchi key, forwarded by the proxy. The proxy
    // verifies the signed-in user so it cannot be used as an open relay.
    needsKey: true,
    models: [
      // First is the default a provider switch selects.
      "gpt-6.1-sol",
      "gpt-6-sol",
      "gpt-6-astra",
      "gpt-6-luna",
      "gpt-6.1-terra",
      "gpt-6.2-sol",
    ],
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
  agent: {
    id: "agent",
    label: "Agent (Sol)",
    baseUrl: "https://sol.tall-fox.nyc.boxd.sh/v1/agent/run",
    protocol: "openai",
    exactPath: true,
    // BYOK: the broker token, same value as the Custom endpoint key. The
    // agent runs Codex on the tall-fox VM (workspace, file edits, shell).
    // streamChat handles this provider by id (see api.ts), not as a
    // chat-completions endpoint.
    needsKey: true,
    models: ["gpt-6.1-sol"],
  },
};

/**
 * The saved custom endpoint currently active, if any.
 *
 * Undefined when providerId is not "custom", when no endpoint is selected,
 * or when the selected id no longer exists (deleted elsewhere).
 */
export function activeCustomEndpoint(settings: Settings): CustomEndpoint | undefined {
  if (settings.providerId !== "custom" || !settings.activeCustomEndpointId) return undefined;
  return (settings.customEndpoints ?? []).find((e) => e.id === settings.activeCustomEndpointId);
}

/**
 * Resolve the provider a chat call actually talks to.
 *
 * A saved custom endpoint synthesises its own config from the endpoint's
 * name, base URL and model, so it behaves like a first-class provider. With
 * no endpoint active, the legacy single Custom slot (customBaseUrl) applies.
 */
export function resolveProvider(settings: Settings): ProviderConfig {
  const p = PROVIDERS[settings.providerId];
  if (p.id === "custom") {
    const ep = activeCustomEndpoint(settings);
    if (ep) {
      return {
        id: "custom",
        label: ep.name,
        baseUrl: ep.baseUrl,
        protocol: "openai",
        needsKey: true,
        models: ep.model ? [ep.model] : [],
      };
    }
    if (settings.customBaseUrl) {
      return { ...p, baseUrl: settings.customBaseUrl };
    }
  }
  return p;
}

/** The API key for the provider a chat call actually talks to. */
export function apiKeyForProvider(settings: Settings): string {
  const ep = activeCustomEndpoint(settings);
  if (ep) return ep.apiKey.trim();
  return (settings.keys[settings.providerId] ?? "").trim();
}

/** The model id for the provider a chat call actually talks to. */
export function modelForProvider(settings: Settings, fallback: string): string {
  const ep = activeCustomEndpoint(settings);
  if (ep) return ep.model || fallback;
  if (settings.providerId === "custom") return settings.customModel || fallback;
  return fallback;
}

export const MODEL_META: Record<string, ModelInfo> = {
  "claude-sonnet-4-5-20250929": {
    id: "claude-sonnet-4-5-20250929",
    label: "Claude Sonnet 4.5",
    inputPrice: 3,
    outputPrice: 15,
    contextWindow: 200_000,
    note: "Best all-rounder, costs the most",
    effortHint: "The default. Strong writing and code.",
  },
  "claude-opus-4-1-20250805": {
    id: "claude-opus-4-1-20250805",
    label: "Claude Opus 4.1",
    inputPrice: 15,
    outputPrice: 75,
    contextWindow: 200_000,
    note: "Slowest, deepest reasoning",
    effortHint: "Worth it only for hard problems.",
  },
  "claude-3-7-sonnet-20250219": {
    id: "claude-3-7-sonnet-20250219",
    label: "Claude 3.7 Sonnet",
    inputPrice: 3,
    outputPrice: 15,
    contextWindow: 200_000,
    note: "Older Sonnet",
    effortHint: "Cheaper than 4.5, less capable.",
  },
  "claude-3-5-haiku-20241022": {
    id: "claude-3-5-haiku-20241022",
    label: "Claude 3.5 Haiku",
    inputPrice: 0.8,
    outputPrice: 4,
    contextWindow: 200_000,
    note: "Fastest Claude",
    effortHint: "Quick answers, lighter reasoning.",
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
  "deepseek-ai/DeepSeek-V4.1-Flash": {
    id: "deepseek-ai/DeepSeek-V4.1-Flash",
    label: "DeepSeek V4.1 Flash (River)",
    short: "V4.1 Flash",
    inputPrice: 0.27,
    outputPrice: 1.1,
    contextWindow: 1_048_576,
    note: "Fast and very cheap",
    effortHint: "Everyday chat and code.",
  },
  "gpt-4o": { id: "gpt-4o", label: "GPT-4o", inputPrice: 2.5, outputPrice: 10, contextWindow: 128_000,
    note: "Fast, reads images", effortHint: "Good general chat.",
  },
  "gpt-4o-mini": { id: "gpt-4o-mini", label: "GPT-4o mini", inputPrice: 0.15, outputPrice: 0.6, contextWindow: 128_000,
    note: "Cheapest OpenAI", effortHint: "Fine for short tasks.",
  },
  "gpt-4.1": { id: "gpt-4.1", label: "GPT-4.1", inputPrice: 2, outputPrice: 8, contextWindow: 1_000_000,
    note: "Strong code, reads images", effortHint: "Long context.",
  },
  "gpt-4.1-mini": { id: "gpt-4.1-mini", label: "GPT-4.1 mini", inputPrice: 0.4, outputPrice: 1.6, contextWindow: 1_000_000,
    note: "Cheap and quick", effortHint: "Handles everyday work.",
  },
  "deepseek-ai/DeepSeek-V4.1-Flash-1017": {
    id: "deepseek-ai/DeepSeek-V4.1-Flash-1017",
    label: "DeepSeek V4.1 Flash 1017 (River)",
    short: "V4.1 1017",
    inputPrice: 0.27,
    outputPrice: 1.1,
    contextWindow: 1048576,
    note: "Pinned Flash build",
    effortHint: "Same as Flash, frozen snapshot.",
  },
  "zai-org/GLM-5.3-Flash": {
    id: "zai-org/GLM-5.3-Flash",
    label: "GLM 5.3 Flash (River)",
    short: "GLM Flash",
    inputPrice: 0.2,
    outputPrice: 0.8,
    contextWindow: 200000,
    note: "Fast, cheap alternative",
    effortHint: "A different writing voice.",
  },
  "GLM-5.3": {
    id: "GLM-5.3",
    label: "GLM 5.3 (River)",
    short: "GLM 5.3",
    inputPrice: 0.6,
    outputPrice: 2.2,
    contextWindow: 200000,
    note: "Mid-size, reliable",
    effortHint: "Balanced speed and depth.",
  },
  "moonshotai/Kimi-K3": {
    id: "moonshotai/Kimi-K3",
    label: "Kimi K3 (River)",
    short: "Kimi K3",
    inputPrice: 0.6,
    outputPrice: 2.5,
    contextWindow: 256000,
    note: "Long answers, cheap",
    effortHint: "Good for drafts and summaries.",
  },
  "moonshotai/Kimi-K3.1-Pro": {
    id: "moonshotai/Kimi-K3.1-Pro",
    label: "Kimi K3.1 Pro (River)",
    short: "Kimi Pro",
    inputPrice: 1.2,
    outputPrice: 5,
    contextWindow: 256000,
    note: "Reads images, strong",
    effortHint: "Best pick for screenshots.",
  },
  "Qwen/Qwen3.8-27B-FP8": {
    id: "Qwen/Qwen3.8-27B-FP8",
    label: "Qwen 3.8 27B (River)",
    short: "Qwen 3.8",
    inputPrice: 0.15,
    outputPrice: 0.6,
    contextWindow: 128000,
    note: "Compact, quick",
    effortHint: "Solid at code and reasoning.",
  },
  "nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4": {
    id: "nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4",
    label: "Nemotron 3.5 VL (River)",
    short: "Nemotron VL",
    inputPrice: 0.4,
    outputPrice: 1.6,
    contextWindow: 128000,
    note: "Reads images",
    effortHint: "Vision first — slower for plain text.",
  },
  "o3-mini": { id: "o3-mini", label: "o3-mini", inputPrice: 1.1, outputPrice: 4.4, contextWindow: 200_000 },
  /*
   * Xingchi pool prices are the pool's advertised 0.25× of the standard
   * OpenAI rates, so the cost shown is approximate — the pool bills cache
   * and retries on its own schedule. gpt-6.2-sol has no published standard
   * rate to scale from, so its price reads 0 until confirmed.
   */
  "gpt-6.1-sol": {
    id: "gpt-6.1-sol",
    label: "GPT 6.1 Sol (Xingchi)",
    short: "6.1 Sol",
    inputPrice: 0.5,
    outputPrice: 2.5,
    contextWindow: 1_050_000,
    note: "The thinking model, at the pool's 0.25× rate",
    effortHint: "Everyday chat and code.",
  },
  "gpt-6-sol": {
    id: "gpt-6-sol",
    label: "GPT 6 Sol (Xingchi)",
    short: "6 Sol",
    inputPrice: 0.5,
    outputPrice: 2.5,
    contextWindow: 1_050_000,
    note: "Balanced Sol, at the pool's 0.25× rate",
    effortHint: "Everyday chat and code.",
  },
  "gpt-6-astra": {
    id: "gpt-6-astra",
    label: "GPT 6 Astra (Xingchi)",
    short: "6 Astra",
    inputPrice: 2.5,
    outputPrice: 12.5,
    contextWindow: 1_050_000,
    note: "Strongest, at the pool's 0.25× rate",
    effortHint: "Worth it only for hard problems.",
  },
  "gpt-6-luna": {
    id: "gpt-6-luna",
    label: "GPT 6 Luna (Xingchi)",
    short: "6 Luna",
    inputPrice: 0.025,
    outputPrice: 0.125,
    contextWindow: 1_050_000,
    note: "Cheapest, at the pool's 0.25× rate",
    effortHint: "Fine for short tasks.",
  },
  "gpt-6.1-terra": {
    id: "gpt-6.1-terra",
    label: "GPT 6.1 Terra (Xingchi)",
    short: "6.1 Terra",
    inputPrice: 0.25,
    outputPrice: 1.25,
    contextWindow: 1_050_000,
    note: "Visual reasoning, at the pool's 0.25× rate",
    effortHint: "Best pick for screenshots.",
  },
  "gpt-6.2-sol": {
    id: "gpt-6.2-sol",
    label: "GPT 6.2 Sol (Xingchi)",
    short: "6.2 Sol",
    inputPrice: 0,
    outputPrice: 0,
    contextWindow: 1_050_000,
    note: "Newer Sol; price not confirmed yet",
    effortHint: "Everyday chat and code.",
  },
};

/** Models that accept images. Everything else is text-only. */
const VISION_MODELS = new Set([
  "gpt-4o",
  "gpt-4o-mini",
  "gpt-4.1",
  "gpt-4.1-mini",
  "claude-sonnet-4-5-20250929",
  "claude-opus-4-1-20250805",
  "claude-3-7-sonnet-20250219",
  "claude-3-5-haiku-20241022",
  "nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4",
  "gpt-6.1-sol",
  "gpt-6.1-terra",
  "gpt-6.2-sol",
]);

/**
 * Highest temperature a model still answers coherently at.
 *
 * Reasoning-heavy models derail well before the slider's maximum: DeepSeek
 * V4.1 Flash is documented at 1.5, and past that it starts repeating itself
 * and drifting between languages — which reads as "garbage answer" rather than
 * "setting too high". The UI warns above this instead of letting the user find
 * out from a wasted call.
 */
const TEMP_CEILING: Record<string, number> = {
  "deepseek-ai/DeepSeek-V4.1-Flash": 1.5,
  "deepseek-ai/DeepSeek-V4.1-Flash-1017": 1.5,
  "Qwen/Qwen3.8-27B-FP8": 1.5,
  "moonshotai/Kimi-K3": 1.5,
  "moonshotai/Kimi-K3.1-Pro": 1.5,
  "GLM-5.3": 1.5,
  "zai-org/GLM-5.3-Flash": 1.5,
  "nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4": 1.2,
};

/** Undefined means the model has no known ceiling; do not guess one. */
export function safeTemperature(model: string): number | undefined {
  return TEMP_CEILING[model];
}

export function supportsVision(model: string): boolean {
  return VISION_MODELS.has(model);
}

export function modelInfo(id: string): ModelInfo {
  const meta =
    MODEL_META[id] ?? { id, label: id, inputPrice: 0, outputPrice: 0, contextWindow: 0 };
  return { ...meta, vision: VISION_MODELS.has(id) };
}

export function priceFor(model: string, inputTokens: number, outputTokens: number) {
  const meta = modelInfo(model);
  return (inputTokens / 1_000_000) * meta.inputPrice + (outputTokens / 1_000_000) * meta.outputPrice;
}

/**
 * Effort levels, for models that accept them.
 *
 * These are not universal. DeepSeek V4 takes low/high/max; OpenAI takes
 * low/medium/high; plenty of models take nothing at all and will either ignore
 * the parameter or reject the request. So support is declared per model rather
 * than offered everywhere: a control that does nothing is worse than no control,
 * because it teaches the user not to trust the UI.
 */
export type EffortLevel = "low" | "medium" | "high";

export interface EffortSpec {
  /** the UI level; also the value stored in settings */
  level: EffortLevel;
  /** label shown in the picker */
  label: string;
  /** one line explaining the trade */
  hint: string;
}

const LEVEL_LABELS: Record<EffortLevel, { label: string; hint: string }> = {
  low: { label: "Quick", hint: "Fastest and cheapest. Fine for short questions." },
  medium: { label: "Balanced", hint: "Default thinking depth for everyday work." },
  high: { label: "Thorough", hint: "Thinks longest. Best for hard problems, costs most." },
};

/**
 * Which models accept a reasoning effort, and what the three UI levels map to.
 *
 * DeepSeek V4 replaced low/medium/high with low/high/max, so its "Balanced"
 * sends "high" — the model's own default — rather than a value it rejects.
 */
const EFFORT_SUPPORT: Record<string, Partial<Record<EffortLevel, string>>> = {
  "deepseek-ai/DeepSeek-V4.1-Flash": { low: "low", medium: "high", high: "max" },
  "deepseek-ai/DeepSeek-V4.1-Flash-1017": { low: "low", medium: "high", high: "max" },
  "deepseek-chat": { low: "low", medium: "medium", high: "high" },
  "deepseek-reasoner": { low: "low", medium: "medium", high: "high" },
  "zai-org/GLM-5.3-Flash": { low: "low", medium: "medium", high: "high" },
  "GLM-5.3": { low: "low", medium: "medium", high: "high" },
  "moonshotai/Kimi-K3": { low: "low", medium: "medium", high: "high" },
  "moonshotai/Kimi-K3.1-Pro": { low: "low", medium: "medium", high: "high" },
  "Qwen/Qwen3.8-27B-FP8": { low: "low", medium: "medium", high: "high" },
  "nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4": {
    low: "low",
    medium: "medium",
    high: "high",
  },
};

/** Returns null when the model has no effort control. */
export function effortOptions(model: string): EffortSpec[] | null {
  const map = EFFORT_SUPPORT[model];
  if (!map) return null;
  return (["low", "medium", "high"] as EffortLevel[]).map((lvl) => ({
    level: lvl,
    label: LEVEL_LABELS[lvl].label,
    hint: LEVEL_LABELS[lvl].hint,
  }));
}

/** Translate a UI level into the provider's own vocabulary. */
export function effortValue(model: string, level: EffortLevel): string | undefined {
  return EFFORT_SUPPORT[model]?.[level];
}

export function supportsEffort(model: string): boolean {
  return model in EFFORT_SUPPORT;
}
