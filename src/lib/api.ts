import type { Message, ProviderConfig, Settings, Usage } from "./types";
import { priceFor, PROVIDERS } from "./providers";

export interface StreamHandlers {
  onDelta: (text: string) => void;
  onUsage: (usage: Usage) => void;
  onDone: (stopReason?: string) => void;
  onError: (message: string) => void;
}

export interface ChatRequest {
  settings: Settings;
  model: string;
  systemPrompt: string;
  messages: Message[];
  signal: AbortSignal;
}

function providerFor(settings: Settings): ProviderConfig {
  const p = PROVIDERS[settings.providerId];
  if (p.id === "custom" && settings.customBaseUrl) {
    return { ...p, baseUrl: settings.customBaseUrl };
  }
  return p;
}

function apiKeyFor(settings: Settings): string {
  return (settings.keys[settings.providerId] ?? "").trim();
}

/** Strip our own extra fields down to what each API expects. */
function toApiMessages(messages: Message[], provider: ProviderConfig, historyLimit: number) {
  const limit = historyLimit > 0 ? messages.slice(-historyLimit * 2) : messages;
  return limit
    .filter((m) => !m.error && m.content.trim().length > 0)
    .map((m) => {
      if (provider.protocol === "anthropic") {
        const blocks: unknown[] = [];
        for (const a of m.attachments ?? []) {
          if (a.mime.startsWith("image/") && a.data) {
            blocks.push({
              type: "image",
              source: { type: "base64", media_type: a.mime, data: a.data },
            });
          } else if (a.text) {
            blocks.push({ type: "text", text: `<file name="${a.name}">\n${a.text}\n</file>` });
          }
        }
        blocks.push({ type: "text", text: m.content });
        return { role: m.role, content: blocks };
      }

      // OpenAI-compatible shape
      const images = (m.attachments ?? [])
        .filter((a) => a.mime.startsWith("image/") && a.data)
        .map((a) => ({ type: "image_url", image_url: { url: `data:${a.mime};base64,${a.data}` } }));
      const fileText = (m.attachments ?? [])
        .filter((a) => a.text)
        .map((a) => `<file name="${a.name}">\n${a.text}\n</file>`)
        .join("\n\n");
      const text = fileText ? `${fileText}\n\n${m.content}` : m.content;

      if (images.length) {
        return {
          role: m.role,
          content: [{ type: "text", text }, ...images],
        };
      }
      return { role: m.role, content: text };
    });
}

async function readError(res: Response): Promise<string> {
  try {
    const body = await res.text();
    try {
      const json = JSON.parse(body);
      return json?.error?.message ?? json?.message ?? body.slice(0, 500);
    } catch {
      return body.slice(0, 500) || `HTTP ${res.status} ${res.statusText}`;
    }
  } catch {
    return `HTTP ${res.status} ${res.statusText}`;
  }
}

/** Split an SSE stream into event payloads. */
async function* sseEvents(res: Response, signal: AbortSignal): AsyncGenerator<string> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      if (signal.aborted) return;
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf("\n\n")) !== -1) {
        const chunk = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        for (const line of chunk.split("\n")) {
          const trimmed = line.trim();
          if (trimmed.startsWith("data:")) {
            yield trimmed.slice(5).trim();
          }
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export async function streamChat(req: ChatRequest, h: StreamHandlers): Promise<void> {
  const provider = providerFor(req.settings);
  const key = apiKeyFor(req.settings);
  const messages = toApiMessages(req.messages, provider, req.settings.historyLimit);

  let url: string;
  let headers: Record<string, string>;
  let body: unknown;

  if (provider.protocol === "anthropic") {
    url = `${provider.baseUrl.replace(/\/$/, "")}/v1/messages`;
    headers = {
      "content-type": "application/json",
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    };
    if (key) headers["x-api-key"] = key;
    body = {
      model: req.model,
      max_tokens: req.settings.maxTokens,
      temperature: req.settings.temperature,
      stream: req.settings.streaming,
      system: req.systemPrompt || undefined,
      messages,
    };
  } else {
    url = `${provider.baseUrl.replace(/\/$/, "")}/v1/chat/completions`;
    headers = { "content-type": "application/json" };
    if (key) headers.authorization = `Bearer ${key}`;
    body = {
      model: provider.id === "custom" ? req.settings.customModel || req.model : req.model,
      temperature: req.settings.temperature,
      max_tokens: req.settings.maxTokens,
      stream: req.settings.streaming,
      stream_options: req.settings.streaming ? { include_usage: true } : undefined,
      messages: [
        ...(req.systemPrompt ? [{ role: "system", content: req.systemPrompt }] : []),
        ...messages,
      ],
    };
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: req.signal,
    });
  } catch (err) {
    if (req.signal.aborted) {
      h.onDone("aborted");
      return;
    }
    h.onError(
      `Network error reaching ${url}.\n${
        provider.id === "ollama"
          ? "Is Ollama running? Start it with `ollama serve` and allow CORS with OLLAMA_ORIGINS=*"
          : "Check the base URL, your connection, and any CORS restrictions."
      }\n\n${(err as Error).message}`,
    );
    return;
  }

  if (!res.ok) {
    h.onError(await readError(res));
    return;
  }

  // Non-streaming path
  if (!req.settings.streaming) {
    const json = await res.json();
    if (provider.protocol === "anthropic") {
      const text = (json.content ?? [])
        .filter((b: { type: string }) => b.type === "text")
        .map((b: { text: string }) => b.text)
        .join("");
      h.onDelta(text);
      const usage: Usage = {
        inputTokens: json.usage?.input_tokens ?? 0,
        outputTokens: json.usage?.output_tokens ?? 0,
        costUsd: priceFor(req.model, json.usage?.input_tokens ?? 0, json.usage?.output_tokens ?? 0),
      };
      h.onUsage(usage);
      h.onDone(json.stop_reason);
    } else {
      const text = json.choices?.[0]?.message?.content ?? "";
      h.onDelta(typeof text === "string" ? text : JSON.stringify(text));
      const usage: Usage = {
        inputTokens: json.usage?.prompt_tokens ?? 0,
        outputTokens: json.usage?.completion_tokens ?? 0,
        costUsd: priceFor(req.model, json.usage?.prompt_tokens ?? 0, json.usage?.completion_tokens ?? 0),
      };
      h.onUsage(usage);
      h.onDone(json.choices?.[0]?.finish_reason);
    }
    return;
  }

  // Streaming — the whole SSE read is guarded so an abort mid-stream
  // (or a body error) never escapes as an unhandled rejection.
  let inputTokens = 0;
  let outputTokens = 0;
  let stopReason: string | undefined;

  const finish = (reason?: string) => {
    h.onUsage({ inputTokens, outputTokens, costUsd: priceFor(req.model, inputTokens, outputTokens) });
    h.onDone(reason);
  };

  try {
    for await (const data of sseEvents(res, req.signal)) {
      if (req.signal.aborted) break;
      if (!data || data === "[DONE]") continue;
      let evt: Record<string, any>;
      try {
        evt = JSON.parse(data);
      } catch {
        continue;
      }

      if (provider.protocol === "anthropic") {
        switch (evt.type) {
          case "message_start":
            inputTokens = evt.message?.usage?.input_tokens ?? 0;
            break;
          case "content_block_delta":
            if (evt.delta?.type === "text_delta" && evt.delta.text) h.onDelta(evt.delta.text);
            break;
          case "message_delta":
            if (evt.usage?.output_tokens) outputTokens = evt.usage.output_tokens;
            if (evt.delta?.stop_reason) stopReason = evt.delta.stop_reason;
            break;
          case "error":
            h.onError(evt.error?.message ?? "Stream error");
            return;
        }
      } else {
        if (evt.usage) {
          inputTokens = evt.usage.prompt_tokens ?? inputTokens;
          outputTokens = evt.usage.completion_tokens ?? outputTokens;
        }
        const choice = evt.choices?.[0];
        const delta = choice?.delta?.content;
        if (typeof delta === "string" && delta) h.onDelta(delta);
        if (choice?.finish_reason) stopReason = choice.finish_reason;
        if (evt.error) {
          h.onError(evt.error.message ?? "Stream error");
          return;
        }
      }
    }
  } catch (err) {
    if (req.signal.aborted) {
      finish("aborted");
      return;
    }
    h.onError(`Stream interrupted: ${(err as Error).message}`);
    return;
  }

  finish(req.signal.aborted ? "aborted" : stopReason);
}

export async function listOllamaModels(baseUrl: string): Promise<string[]> {
  const res = await fetch(`${baseUrl.replace(/\/$/, "")}/api/tags`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  return (json.models ?? []).map((m: { name: string }) => m.name);
}

/**
 * Ask an OpenAI-compatible endpoint for its model ids. Works for vLLM, LiteLLM,
 * OpenRouter and most gateways. A custom endpoint that does not expose
 * /v1/models is not an error worth blocking on, so callers treat a throw as
 * "list them by hand".
 */
export async function listOpenAiModels(baseUrl: string, key: string): Promise<string[]> {
  const url = `${baseUrl.replace(/\/$/, "")}/v1/models`;
  let res: Response;
  try {
    res = await fetch(url, {
      headers: key ? { authorization: `Bearer ${key}` } : undefined,
    });
  } catch {
    // Almost always CORS: the endpoint answered, the browser refused to hand
    // us the body. Say so, because "failed to fetch" sends people hunting for
    // a bug in their URL.
    throw new Error(
      "Could not reach this endpoint from the browser. It may not allow cross-origin (CORS) requests. Use a gateway that sends access-control-allow-origin, or a server you control.",
    );
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  const ids = (json.data ?? json.models ?? []) as { id?: string; name?: string }[];
  return ids.map((m) => m.id ?? m.name ?? "").filter(Boolean);
}
