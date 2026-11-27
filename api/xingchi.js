/**
 * Server-side proxy for Xingchi (api.xingchiapi.com).
 *
 * Why this exists: Xingchi does not send CORS headers — a preflight OPTIONS
 * request is answered 403 — so the browser cannot call it directly. This
 * function runs on Vercel, calls Xingchi from the server, and streams the
 * response back. Same reason api/river.js exists for River.
 *
 * KEY DIFFERENCE from River: Xingchi is BYOK. The key is the USER's own
 * Xingchi key from their Nocturne settings, sent with the request in the
 * `x-xingchi-key` header and forwarded to Xingchi as a Bearer token. There
 * is no server-side key here, nothing is stored, and the key is never logged
 * or written anywhere. The proxy refuses to forward a request without one.
 *
 * Because the proxy would otherwise be an open relay — anyone with curl
 * could route their own traffic through it — every request must also carry
 * the signed-in user's Supabase access token, verified here. That is the
 * same guard api/river.js uses. There is no email allowlist: unlike River's
 * shared test balance, nobody's money but the key owner's is spent here, so
 * any signed-in account may use its own key.
 *
 * Responses API, not Chat Completions: on 27 Nov 2026 the pool disabled
 * /v1/chat/completions outright ("本站已停用 /v1/chat/completions 接口，请改用
 * /v1/responses"). The browser still speaks the OpenAI chat format, so this
 * proxy translates in both directions — chat request → Responses request,
 * Responses SSE/JSON → chat-completion SSE/JSON — and the frontend does not
 * change.
 *
 * The request is deliberately MINIMAL — model, input, stream, nothing else.
 * The first Responses version also sent instructions, max_output_tokens,
 * temperature, reasoning.effort and store:false, and on 27 Nov 2026 the
 * pool answered 403 for two models at once (gpt-6.1-sol and gpt-6.1-terra),
 * which rules out the model itself. Minis answers the same key and models
 * through the Responses API, and coding clients (Codex CLI) send the same
 * bare shape — model, input, stream — so the extra fields are the suspects:
 * this pool is strict (it once 403'd chat with "pool allows coding clients
 * only"), and reasoning models commonly reject a non-default temperature.
 * The system prompt is folded into `input` as a system-role message instead
 * of a separate `instructions` field. What the pool does with the minimal
 * shape is only proven by a live call with a real key, which this proxy
 * never has — and when it refuses, the proxy now quotes the pool's own
 * reason instead of hiding it behind a generic line.
 *
 * Deliberately dependency-free: no SDK, just fetch, so there is no supply
 * chain to audit.
 */

const XINGCHI_URL = "https://api.xingchiapi.com/v1/responses";

/** Models this proxy will forward. Anything else is refused before spending. */
const ALLOWED_MODELS = new Set([
  "gpt-6.1-sol",
  "gpt-6-sol",
  "gpt-6-astra",
  "gpt-6-luna",
  "gpt-6.1-terra",
  "gpt-6.2-sol",
]);

const RATE_LIMIT = 60; // requests
const RATE_WINDOW_MS = 60 * 60 * 1000;

/**
 * Best-effort rate limit. Serverless instances do not share memory, so this
 * only bounds a single warm instance. It is a speed bump, not a wall; the
 * real protection is that each caller spends their own key.
 */
const hits = new Map();

function rateLimit(userId) {
  const now = Date.now();
  const entry = hits.get(userId);
  if (!entry || now - entry.start > RATE_WINDOW_MS) {
    hits.set(userId, { start: now, count: 1 });
    return { ok: true, remaining: RATE_LIMIT - 1, reset: now + RATE_WINDOW_MS };
  }
  if (entry.count >= RATE_LIMIT) {
    const reset = entry.start + RATE_WINDOW_MS;
    return {
      ok: false,
      retryAfter: Math.ceil((reset - now) / 1000),
      remaining: 0,
      reset,
    };
  }
  entry.count += 1;
  return { ok: true, remaining: RATE_LIMIT - entry.count, reset: entry.start + RATE_WINDOW_MS };
}

function setRateHeaders(res, limit) {
  res.setHeader("x-ratelimit-limit", String(RATE_LIMIT));
  res.setHeader("x-ratelimit-remaining", String(limit.remaining ?? 0));
  if (limit.reset) res.setHeader("x-ratelimit-reset", String(Math.floor(limit.reset / 1000)));
}

/** Ask Supabase who this token belongs to. Never trust a client-claimed id. */
async function verifyUser(accessToken, supabaseUrl, anonKey) {
  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: anonKey, authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;
    const user = await res.json();
    return user && user.id ? user : null;
  } catch {
    return null;
  }
}

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {};
  return JSON.parse(raw);
}

/**
 * Translate one chat message into a Responses input item.
 *
 * A plain string stays a plain string — the Responses API accepts it as the
 * whole content of the item. A parts array (text + images, which is what the
 * frontend sends when an attachment is present) becomes typed parts:
 * text → input_text, image_url → input_image with the same URL. Anything
 * else in a part is dropped rather than forwarded as a shape the pool may
 * reject; a part with no usable content is dropped with it.
 */
function toInputItem(message) {
  const role = message?.role;
  if (role !== "user" && role !== "assistant" && role !== "system" && role !== "developer") {
    return null;
  }
  const content = message?.content;
  if (typeof content === "string") {
    if (!content.trim()) return null;
    return { role, content };
  }
  if (Array.isArray(content)) {
    const parts = [];
    for (const part of content) {
      if (!part || typeof part !== "object") continue;
      if (part.type === "text" && typeof part.text === "string" && part.text) {
        parts.push({ type: "input_text", text: part.text });
      } else if (
        part.type === "image_url" &&
        part.image_url &&
        typeof part.image_url.url === "string" &&
        part.image_url.url
      ) {
        parts.push({ type: "input_image", image_url: part.image_url.url });
      }
    }
    if (!parts.length) return null;
    return { role, content: parts };
  }
  return null;
}

/**
 * Translate the chat request the browser sends into a Responses request.
 *
 * Minimal on purpose: model, input, stream — the shape coding clients
 * (Codex CLI) and Minis send, and the shape this pool accepts. System
 * messages stay in the conversation as system-role input items, in order,
 * instead of a separate `instructions` field; everything else becomes an
 * input item the same way. Nothing else is forwarded: no temperature (the
 * pool 403'd the fuller shape, and reasoning models commonly reject a
 * non-default temperature), no max_output_tokens (the model decides its own
 * ceiling), no reasoning.effort, no store flag, no stream_options.
 *
 * Chat-only fields (messages, max_tokens, stream_options) are never
 * forwarded; the upstream body is built from scratch, so a stray field the
 * client adds later cannot leak through.
 */
function toResponsesRequest(body, model) {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const input = [];
  for (const message of messages) {
    const item = toInputItem(message);
    if (item) input.push(item);
  }

  return {
    model,
    input,
    stream: body.stream === true,
  };
}

/** Pull the answer text out of a Responses `output` array. */
function responseText(output) {
  const chunks = [];
  for (const item of Array.isArray(output) ? output : []) {
    if (!item || item.type !== "message") continue;
    for (const part of Array.isArray(item.content) ? item.content : []) {
      if (part?.type === "output_text" && typeof part.text === "string") {
        chunks.push(part.text);
      }
    }
  }
  return chunks.join("");
}

/**
 * A chat-completion chunk in the shape the browser already parses: usage
 * rides on the final chunk, finish_reason "stop" closes the turn, and the
 * stream ends with [DONE]. The frontend reads usage.prompt_tokens /
 * completion_tokens, choices[0].delta.content and finish_reason from these.
 */
function chatChunk({ id, created, model, content, finishReason, usage }) {
  const chunk = {
    id,
    object: "chat.completion.chunk",
    created,
    model,
    choices: [{ index: 0, delta: content ? { content } : {}, finish_reason: finishReason ?? null }],
  };
  if (usage) {
    chunk.usage = {
      prompt_tokens: usage.input_tokens ?? 0,
      completion_tokens: usage.output_tokens ?? 0,
      total_tokens: usage.total_tokens ?? (usage.input_tokens ?? 0) + (usage.output_tokens ?? 0),
    };
  }
  return `data: ${JSON.stringify(chunk)}\n\n`;
}

/**
 * Translate a Responses SSE stream into chat-completion SSE, writing chunks
 * to `res` as they arrive.
 *
 * Upstream events arrive as `event: <type>` + `data: <json>` pairs, or as
 * bare `data:` lines whose JSON carries its own `type`. Both are accepted,
 * because gateways differ. Only two events produce output: a text delta
 * becomes a content chunk, and response.completed becomes the closing chunk
 * (finish_reason "stop" + usage). Everything else — created, in_progress,
 * item/part bookkeeping, reasoning summaries, output_text.done — is
 * bookkeeping the browser does not need and is dropped. A response.failed
 * event becomes a chat error chunk, which the browser surfaces with onError.
 * A bare `data: [DONE]` ends the stream early, as some gateways send one.
 */
async function translateStream(upstream, res, model) {
  const decoder = new TextDecoder();
  let buffer = "";
  let id = `chatcmpl-xingchi-${Date.now()}`;
  let created = Math.floor(Date.now() / 1000);
  let done = false;

  const write = (text) => {
    if (!done) res.write(text);
  };

  const finish = () => {
    if (done) return;
    done = true;
    // Write directly: the guarded write() above refuses once done is set,
    // and setting it first would swallow the very line that ends the stream.
    res.write("data: [DONE]\n\n");
  };

  try {
    for await (const raw of upstream.body) {
      buffer += typeof raw === "string" ? raw : decoder.decode(raw, { stream: true });
      let idx;
      while ((idx = buffer.indexOf("\n\n")) !== -1) {
        const block = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        let eventType = "";
        let data = "";
        for (const line of block.split("\n")) {
          const trimmed = line.trim();
          if (trimmed.startsWith("event:")) eventType = trimmed.slice(6).trim();
          else if (trimmed.startsWith("data:")) data = trimmed.slice(5).trim();
          // ": ping" comment lines and anything else are ignored.
        }
        if (!data || data === "[DONE]") {
          if (data === "[DONE]") finish();
          continue;
        }
        let evt;
        try {
          evt = JSON.parse(data);
        } catch {
          continue; // a split line is reassembled by the buffer; anything else is noise
        }
        const type = eventType || evt.type || "";
        if (type === "response.created" && evt.response?.id) {
          id = `chatcmpl-${String(evt.response.id).replace(/^resp_/, "")}`;
          if (typeof evt.response.created_at === "number") created = evt.response.created_at;
        }
        if (type === "response.output_text.delta" && typeof evt.delta === "string" && evt.delta) {
          write(chatChunk({ id, created, model, content: evt.delta }));
        }
        if (type === "response.completed") {
          const usage = evt.response?.usage ?? evt.usage ?? null;
          write(chatChunk({ id, created, model, finishReason: "stop", usage }));
          finish();
        }
        if (type === "response.failed" || type === "response.incomplete") {
          const message =
            evt.response?.error?.message || evt.error?.message || "The provider failed this request.";
          write(`data: ${JSON.stringify({ error: { message: String(message) } })}\n\n`);
          finish();
        }
        // Every other event is lifecycle bookkeeping; drop it.
      }
    }
  } catch {
    /* client hung up; the tokens were still spent, so nothing more to send */
  } finally {
    finish();
    res.end();
  }
}

/**
 * Translate a non-streaming Responses JSON body into the chat-completion
 * JSON the browser's non-streaming branch reads (choices[0].message.content
 * and usage.prompt_tokens / completion_tokens).
 */
function toChatCompletion(response, model) {
  const usage = response?.usage ?? {};
  return {
    id: response?.id ? `chatcmpl-${String(response.id).replace(/^resp_/, "")}` : `chatcmpl-xingchi-${Date.now()}`,
    object: "chat.completion",
    created: typeof response?.created_at === "number" ? response.created_at : Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: responseText(response?.output) },
        finish_reason: response?.status === "completed" ? "stop" : response?.status ?? "stop",
      },
    ],
    usage: {
      prompt_tokens: usage.input_tokens ?? 0,
      completion_tokens: usage.output_tokens ?? 0,
      total_tokens: usage.total_tokens ?? (usage.input_tokens ?? 0) + (usage.output_tokens ?? 0),
    },
  };
}

/**
 * Quote the pool's own reason after the proxy's plain explanation, so the
 * user sees WHY a request was refused ("unsupported parameter: store",
 * "model not found") instead of only a generic line. Clipped to ~300
 * characters: a gateway error page can be long, and the detail is a hint,
 * not a dump. An empty detail leaves the generic line alone.
 */
function withUpstreamDetail(generic, detail) {
  const text = typeof detail === "string" ? detail.trim() : "";
  if (!text) return generic;
  const clipped = text.length > 300 ? text.slice(0, 300).trimEnd() + "…" : text;
  return `${generic} Xingchi's reason: ${clipped}`;
}

export default async function handler(req, res) {
  /*
   * The browser sends an OPTIONS preflight first because the request carries
   * an Authorization header. Answering it is not optional: without these
   * headers the browser refuses to send the real POST and the user sees a bare
   * 405 that looks like the endpoint does not exist.
   */
  const origin = req.headers.origin || "";
  if (origin) {
    res.setHeader("access-control-allow-origin", origin);
    res.setHeader("vary", "origin");
  }
  res.setHeader("access-control-allow-methods", "POST, OPTIONS");
  res.setHeader("access-control-allow-headers", "authorization, content-type, x-xingchi-key");
  res.setHeader("access-control-max-age", "86400");

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== "POST") {
    res.setHeader("allow", "POST, OPTIONS");
    return json(res, 405, { error: "Use POST" });
  }

  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) {
    return json(res, 503, { error: "This server is missing its Supabase configuration." });
  }

  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) {
    return json(res, 401, {
      error: "Sign in first. The Xingchi proxy is only available to signed-in accounts.",
    });
  }

  const user = await verifyUser(token, supabaseUrl, anonKey);
  if (!user) return json(res, 401, { error: "Your session expired. Sign in again." });

  /*
   * The user's own Xingchi key. It arrives in its own header because
   * Authorization already carries the Supabase session token, and the two
   * must never be confused: one proves who you are, the other pays Xingchi.
   * The key is forwarded once, below, and never logged or stored.
   */
  const xingchiKey = String(req.headers["x-xingchi-key"] || "").trim();
  if (!xingchiKey) {
    return json(res, 401, {
      error: "Add your Xingchi API key in Settings → Xingchi first.",
    });
  }

  let body;
  try {
    body = await readBody(req);
  } catch {
    return json(res, 400, { error: "Invalid JSON body." });
  }

  const limit = rateLimit(user.id);
  /*
   * Set before the branch, so a refusal carries the budget too. A 429 that
   * omits `x-ratelimit-remaining` leaves the client to guess whether it is at 0
   * of 60 or 59 of 60.
   */
  setRateHeaders(res, limit);
  if (!limit.ok) {
    res.setHeader("retry-after", String(limit.retryAfter));
    return json(res, 429, {
      error: `Rate limit reached: ${RATE_LIMIT} requests per hour. Try again in ${Math.ceil(limit.retryAfter / 60)} minute${limit.retryAfter > 60 ? "s" : ""}.`,
    });
  }

  const model = body.model;
  if (!ALLOWED_MODELS.has(model)) {
    return json(res, 400, {
      error: `Model "${model}" is not allowed here. This proxy forwards only the GPT-6 family Xingchi serves.`,
    });
  }

  let upstream;
  try {
    upstream = await fetch(XINGCHI_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${xingchiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(toResponsesRequest(body, model)),
    });
  } catch (err) {
    return json(res, 502, { error: `Could not reach Xingchi: ${err.message}` });
  }

  res.setHeader("x-ratelimit-remaining", String(limit.remaining));

  if (!upstream.ok) {
    const text = await upstream.text();
    let message = text;
    try {
      // Responses errors carry the same {error:{message}} shape as chat.
      message = JSON.parse(text).error?.message || text;
    } catch {
      /* Xingchi sent plain text; use it as-is */
    }
    res.setHeader("cache-control", "no-store");
    /*
     * Translate the upstream status into the next step, because a bare 403
     * from a pool reads as a broken app. The pool's own reason is quoted
     * after the generic line: when the minimal request still fails, that
     * quote is what names the cause.
     */
    if (upstream.status === 401) {
      return json(res, 401, {
        error: withUpstreamDetail(
          "Xingchi did not accept this API key. Check it in Settings → Xingchi — keys are per provider, so make sure it is the Xingchi one.",
          message,
        ),
      });
    }
    if (upstream.status === 403) {
      return json(res, 403, {
        error: withUpstreamDetail(
          "Xingchi refused this request over the Responses API. The pool may not serve this model that way, or the key may lack access to it. Try another model in Settings → Xingchi.",
          message,
        ),
      });
    }
    if (upstream.status === 404) {
      return json(res, 404, {
        error: withUpstreamDetail(
          `Xingchi does not know the model "${model}". Pick another model in Settings → Xingchi.`,
          message,
        ),
      });
    }
    return json(res, upstream.status, { error: message || `Xingchi returned ${upstream.status}` });
  }

  // Streaming: translate Responses SSE into chat-completion SSE on the fly,
  // so the browser gets tokens as Xingchi produces them.
  if (body.stream === true) {
    res.setHeader("content-type", "text/event-stream");
    res.setHeader("cache-control", "no-store");
    res.setHeader("connection", "keep-alive");
    if (!upstream.body) {
      res.end();
      return;
    }
    await translateStream(upstream, res, model);
    return;
  }

  // Non-streaming: translate the Responses JSON into a chat-completion JSON.
  const responseJson = await upstream.json().catch(() => null);
  if (!responseJson) {
    return json(res, 502, { error: "Xingchi returned a response the proxy could not read." });
  }
  if (responseJson.status === "failed" || responseJson.status === "incomplete") {
    const message = responseJson.error?.message || "The provider failed this request.";
    return json(res, 502, { error: String(message) });
  }
  res.setHeader("cache-control", "no-store");
  res.statusCode = 200;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.end(JSON.stringify(toChatCompletion(responseJson, model)));
}
