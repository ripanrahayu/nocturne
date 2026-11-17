import type { Message, ProviderConfig, Settings, Usage } from "./types";
import { effortValue, priceFor, PROVIDERS } from "./providers";
import { ensureFresh, loadSession } from "./supabase";
import { looksGarbled, stripThinking } from "./utils";
import { slimMessagesForSend } from "./payload";

export interface StreamHandlers {
  /** The reply finished but reads as garbage; the caller should discard it. */
  onGarbled?: () => void;
  onDelta: (text: string) => void;
  onUsage: (usage: Usage) => void;
  onDone: (stopReason?: string) => void;
  onError: (message: string) => void;
  /**
   * How much of the hourly budget is left, when the provider reports it.
   *
   * Only the River proxy sends these, because only the River proxy has a budget
   * to report: a user's own provider key is limited by the provider, which says
   * so in its own way. Optional so every other path is unchanged.
   */
  onRateLimit?: (info: { remaining: number; limit: number; resetAt: number | null }) => void;
}

export interface ChatRequest {
  settings: Settings;
  model: string;
  systemPrompt: string;
  messages: Message[];
  signal: AbortSignal;
  /** Set by streamChat for providers that authenticate with a session token. */
  authorization?: string;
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
  // Slim the outgoing copy (never the stored chat): old image data and the
  // bodies of big attachments/code blocks become stubs, so a long, heavy
  // conversation stays under the host's request-size limit. See payload.ts.
  return slimMessagesForSend(limit)
    .filter(
      (m) =>
        !m.error &&
        (m.content.trim().length > 0 || (m.attachments?.length ?? 0) > 0),
    )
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

/**
 * What a status code means for the person reading it.
 *
 * A bare "HTTP 405" says nothing useful: it is not their fault, it does not say
 * what to do, and it looks like a bug in the app rather than an answer from the
 * server. Each entry states the likely cause and the next step.
 */
function explainStatus(status: number, statusText: string): string {
  const known: Record<number, string> = {
    400: "The provider rejected the request. Check the model name in Settings — a model that does not exist is the usual cause.",
    401: "That API key was not accepted. Open Settings and paste it again — keys are per provider, so make sure it matches the one selected.",
    402: "This account is out of credit with the provider. Top it up, or switch to another provider in Settings.",
    403: "The provider refused this request. The key may be missing a permission, or the model may not be enabled for it.",
    404: "The endpoint was not found. Check the base URL and the model name in Settings.",
    405: "The provider does not accept this kind of request at that address. If you are on a custom endpoint, check its base URL — it usually needs the full path (for example /v1/chat/completions).",
    413: "The conversation is too large for this model. Start a new chat, or lower the history limit in Settings.",
    422: "The provider could not use the request as sent. Try a different model, or send a shorter message.",
    429: "Too many requests, or the rate limit was hit. Wait a few seconds and try again.",
    500: "The provider had an internal error. This is on their side — try again in a moment.",
    502: "The provider's gateway failed. Try again in a moment.",
    503: "The provider is temporarily unavailable or overloaded. Try again shortly.",
    504: "The provider took too long to answer. Try again, or pick a faster model.",
  };
  if (known[status]) return known[status];
  if (status >= 500) return `The provider failed (${status} ${statusText}). Try again in a moment.`;
  return `The provider refused the request (${status} ${statusText}).`;
}

/**
 * Read the budget headers the proxy sends on every response.
 *
 * Absent headers are the normal case — a user's own key comes from a provider
 * that never sends them — so a missing value is "nothing to say", not zero. That
 * distinction matters: treating absent as 0 would show "0 of 60 left" to someone
 * on their own OpenAI key.
 */
function reportRateLimit(res: Response, h: StreamHandlers): void {
  if (!h.onRateLimit) return;
  const raw = res.headers.get("x-ratelimit-remaining");
  if (raw === null) return;
  const remaining = Number(raw);
  if (!Number.isFinite(remaining)) return;
  const limit = Number(res.headers.get("x-ratelimit-limit") ?? 0) || 0;
  const resetSeconds = Number(res.headers.get("x-ratelimit-reset") ?? 0);
  h.onRateLimit({
    remaining,
    limit,
    resetAt: Number.isFinite(resetSeconds) && resetSeconds > 0 ? resetSeconds * 1000 : null,
  });
}

async function readError(res: Response): Promise<string> {
  let body = "";
  try {
    body = await res.text();
  } catch {
    /* the body is optional; the status is the real information */
  }

  // A provider's own wording is usually the most specific thing available, so
  // it wins when there is any.
  let detail = "";
  let code = "";
  try {
    const json = JSON.parse(body);
    detail = String(json?.error?.message ?? json?.error ?? json?.message ?? "").trim();
    if (typeof json?.error === "object" && !json?.error?.message) detail = "";
    code = String(json?.code ?? "");
  } catch {
    detail = body.trim().slice(0, 300);
  }

  // The River proxy's own refusal already says what to do; a generic
  // "the key may be missing a permission" after it only confuses.
  if (code === "not_allowed" && detail) return detail;

  const explanation = explainStatus(res.status, res.statusText);
  // Some servers answer with the status and nothing else; do not print "405" as
  // if it were a message.
  if (!detail || /^d{3}(s|$)/.test(detail)) return explanation;
  return `${detail} — ${explanation}`;
}

/**
 * Split an SSE stream into event payloads.
 *
 * A consumer that stops early (the derailed-reply detector) needs the
 * connection actually closed, not just ignored: leaving it open lets the model
 * keep generating, and those tokens are billed whether or not anyone reads
 * them. The finally block cancels when the loop was left unfinished, and only
 * releases the lock when the stream ended on its own.
 */
async function* sseEvents(res: Response, signal: AbortSignal): AsyncGenerator<string> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finished = false;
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
    finished = true;
  } finally {
    if (finished) reader.releaseLock();
    else await reader.cancel().catch(() => {});
  }
}

export async function streamChat(req: ChatRequest, h: StreamHandlers): Promise<void> {
  const provider = providerFor(req.settings);
  const key = apiKeyFor(req.settings);
  const messages = toApiMessages(req.messages, provider, req.settings.historyLimit);

  let url: string;
  let headers: Record<string, string>;
  let body: unknown;

  // The River proxy spends a real balance, so it refuses anonymous calls.
  // Send the signed-in user's token; if there is none, say so plainly instead
  // of letting the request look like a network failure.
  if (provider.id === "river") {
    const stored = loadSession();
    const session = stored ? await ensureFresh(stored) : null;
    if (!session || !session.access_token) {
      h.onError(
        "River runs on a shared test balance, so it needs an account. Use “Sign in” at the bottom of the sidebar, then send again.",
      );
      h.onDone("error");
      return;
    }
    req.authorization = "Bearer " + session.access_token;
  }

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
    const base = provider.baseUrl.replace(/\/$/, "");
    url = provider.exactPath ? base : `${base}/v1/chat/completions`;
    headers = { "content-type": "application/json" };
    if (key) headers.authorization = `Bearer ${key}`;
    if (req.authorization) headers.authorization = req.authorization;
    body = {
      model: provider.id === "custom" ? req.settings.customModel || req.model : req.model,
      temperature: req.settings.temperature,
      max_tokens: req.settings.maxTokens,
      stream: req.settings.streaming,
      stream_options: req.settings.streaming ? { include_usage: true } : undefined,
      /*
       * Only sent when the model declares support. An unsupported
       * reasoning_effort can make some providers reject the whole request, so
       * silence is safer than optimism.
       */
      reasoning_effort: req.settings.effort?.[req.model]
        ? effortValue(req.model, req.settings.effort[req.model]!)
        : undefined,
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
    /*
     * A 429 from the proxy carries the real wait in `retry-after`. The generic
     * copy used to say "wait a few seconds" while the server was saying "56
     * minutes", and the person reading it had no way to know which was true.
     * Report the server's number and keep the budget visible while doing it.
     */
    reportRateLimit(res, h);
    if (res.status === 429) {
      const seconds = Number(res.headers.get("retry-after") || 0);
      const wait =
        seconds > 0
          ? seconds < 90
            ? `Try again in ${seconds} seconds.`
            : `Try again in about ${Math.ceil(seconds / 60)} minutes.`
          : "Try again later.";
      /*
       * The body's own wording is more specific when it exists (the proxy names
       * the hourly limit), so prefer it and use the header only to fill the gap.
       */
      const detail = await readError(res);
      h.onError(detail || wait);
      return;
    }
    h.onError(await readError(res));
    return;
  }

  /* Success carries the budget too, so the counter can tick down as you chat. */
  reportRateLimit(res, h);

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
      const whole = String(json.choices?.[0]?.message?.content ?? "");
      h.onDone(json.choices?.[0]?.finish_reason);
      if (h.onGarbled && looksGarbled(stripThinking(whole))) h.onGarbled();
    }
    return;
  }

  // Streaming — the whole SSE read is guarded so an abort mid-stream
  // (or a body error) never escapes as an unhandled rejection.
  let inputTokens = 0;
  let outputTokens = 0;
  let stopReason: string | undefined;
  // Kept only so the finished reply can be sanity-checked. A model can answer
  // cleanly for a paragraph and then derail into mixed-script noise; the user
  // should be told rather than handed the noise as if it were an answer.
  let seen = "";
  /*
   * A derailed reply can be spotted long before the model runs out of room.
   * Waiting for the turn to end means paying for every remaining token of
   * noise — the derailed calls on this account burned 4,096 output tokens
   * each. Checking as the text arrives lets the request be cut short, which is
   * the difference between a few wasted cents and a wasted balance.
   *
   * The check is throttled: it walks the whole buffer, so running it on every
   * delta would cost more than the tokens it saves.
   */
  let nextGarbledCheck = 400;
  let derailed = false;

  const finish = (reason?: string) => {
    h.onUsage({ inputTokens, outputTokens, costUsd: priceFor(req.model, inputTokens, outputTokens) });
    h.onDone(reason);
    if (reason !== "aborted" && h.onGarbled && (derailed || looksGarbled(stripThinking(seen)))) h.onGarbled();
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
        if (choice?.delta?.content) seen += choice.delta.content;

        /*
         * Cut the request off the moment the reply is clearly derailed. The
         * server is still generating; aborting stops the billing for tokens
         * nobody will ever read.
         *
         * The check judges the answer only (stripThinking): a reasoning
         * model's <think> block may mix scripts freely — DeepSeek thinks in
         * Chinese half the time — and counting that here discarded clean
         * answers whole.
         */
        if (!derailed && seen.length >= nextGarbledCheck) {
          nextGarbledCheck = seen.length + 400;
          if (looksGarbled(stripThinking(seen))) {
            derailed = true;
            h.onGarbled?.();
            h.onUsage({
              inputTokens,
              outputTokens,
              costUsd: priceFor(req.model, inputTokens, outputTokens),
            });
            /*
             * Cancelling the reader closes the connection, which is what tells
             * the server to stop generating. Merely leaving the loop would
             * leave it producing tokens nobody will read, and they are billed.
             */
            return;
          }
        }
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
  if (!res.ok) throw new Error(explainStatus(res.status, res.statusText));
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
  if (!res.ok) throw new Error(explainStatus(res.status, res.statusText));
  const json = await res.json();
  const ids = (json.data ?? json.models ?? []) as { id?: string; name?: string }[];
  return ids.map((m) => m.id ?? m.name ?? "").filter(Boolean);
}
