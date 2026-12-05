import type { ProviderConfig } from "./types";

/** What fetchModels actually needs: the provider and its key, nothing else. */
export interface ModelSource {
  provider: ProviderConfig;
  apiKey?: string;
  baseUrl?: string;
}

/**
 * Model discovery from the provider's own `/v1/models` endpoint.
 *
 * A hardcoded list is always going to be behind. A valid Anthropic key can call
 * any Claude model that exists, including ones released after this file was
 * written, and making people wait for a new build to use what they are already
 * paying for is a policy, not a limit. So: ask the provider, using the user's
 * own key, and merge the answer with the built-in list.
 *
 * Everything here is best effort. Ollama may be unreachable, a key may lack the
 * scope, a provider may not implement the endpoint at all — in every one of
 * those cases the caller keeps its built-in list and nothing is worse than
 * before. Nothing here is allowed to throw into a render.
 */

export interface ModelListResult {
  /** Model ids, de-duplicated, newest-looking first is NOT guaranteed. */
  ids: string[];
  /** Why the list is missing, for a hint under the field. null when it worked. */
  error: string | null;
}

/** Where each provider's model list lives, and how to authenticate. */
function endpoint({ provider, apiKey, baseUrl }: ModelSource): { url: string; headers: Record<string, string> } | null {
  const key = apiKey?.trim() ?? "";
  switch (provider.id) {
    case "anthropic":
      return {
        url: "https://api.anthropic.com/v1/models?limit=100",
        headers: {
          "x-api-key": key,
          "anthropic-version": "2023-06-01",
          // Anthropic blocks browser origins unless this is set. It is a CORS
          // opt-in, not a security bypass: the key is still required.
          "anthropic-dangerous-direct-browser-access": "true",
        },
      };
    case "openai":
      return { url: "https://api.openai.com/v1/models", headers: { authorization: `Bearer ${key}` } };
    case "deepseek":
      return { url: "https://api.deepseek.com/models", headers: { authorization: `Bearer ${key}` } };
    case "river":
      // The proxy adds the server-side key; the browser never sees it.
      return { url: "/api/river-models", headers: {} };
    case "ollama":
      return { url: `${baseUrl || "http://localhost:11434"}/api/tags`, headers: {} };
    case "custom":
      // OpenAI-compatible servers list models at /v1/models, the same path
      // the chat call appends. "/models" without the /v1 is the provider's
      // website or a 404, so the sheet's "Check the provider for models"
      // silently found nothing for every custom endpoint (Yeta returned its
      // HTML homepage, Sol 404'd) while Test connection (listOpenAiModels,
      // /v1/models) worked fine.
      return baseUrl
        ? { url: `${baseUrl.replace(/\/+$/, "")}/v1/models`, headers: key ? { authorization: `Bearer ${key}` } : {} }
        : null;
    default:
      return null;
  }
}

/**
 * Pull ids out of whatever shape came back. OpenAI-style is `{data:[{id}]}`,
 * Anthropic's is the same, Ollama's is `{models:[{name}]}`, and a few providers
 * return a bare array.
 */
function readIds(json: unknown): string[] {
  const anyJson = json as Record<string, unknown> | null;
  if (!anyJson) return [];
  const list = Array.isArray(json)
    ? json
    : Array.isArray(anyJson.data)
      ? (anyJson.data as unknown[])
      : Array.isArray(anyJson.models)
        ? (anyJson.models as unknown[])
        : [];

  const ids: string[] = [];
  for (const entry of list) {
    if (typeof entry === "string") {
      ids.push(entry);
      continue;
    }
    const obj = entry as Record<string, unknown> | null;
    if (!obj) continue;
    const id = obj.id ?? obj.name ?? obj.model ?? obj.slug;
    if (typeof id === "string" && id.trim()) ids.push(id.trim());
  }
  return ids;
}

/**
 * Which of these does the app already know how to price, label and reason
 * about? Used only to sort, so a familiar model is not buried under an
 * alphabetical flood of embeddings and audio models.
 */
function looksChatModel(id: string): boolean {
  const lower = id.toLowerCase();
  // Embedding, audio and image endpoints never answer a chat request and would
  // just clutter the picker.
  if (/(embed|whisper|tts|dall-e|moderation|audio|image|transcribe|rerank)/.test(lower)) {
    return false;
  }
  return true;
}

export async function fetchModels(source: ModelSource, signal?: AbortSignal): Promise<ModelListResult> {
  const target = endpoint(source);
  if (!target) return { ids: [], error: null };

  try {
    // A model list is an answer about one account's key — for River it is
    // also the allowlist's answer. No cache layer may keep a copy of it.
    const res = await fetch(target.url, { headers: target.headers, signal, cache: "no-store" });
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        return { ids: [], error: "unauthorized" };
      }
      return { ids: [], error: `http ${res.status}` };
    }
    const json = await res.json();
    const ids = readIds(json).filter(looksChatModel);
    // Newest ids tend to sort last alphabetically by date suffix; keep the
    // provider's own order but drop duplicates.
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      unique.push(id);
    }
    return { ids: unique, error: null };
  } catch (err) {
    const name = (err as { name?: string })?.name;
    if (name === "AbortError") return { ids: [], error: null };
    // A blocked CORS preflight surfaces as TypeError with no detail. Say so
    // plainly rather than inventing a network failure.
    return { ids: [], error: "network" };
  }
}
