/**
 * Server-side proxy for River (api.river.ai).
 *
 * Why this exists: River does not send CORS headers, so the browser cannot
 * call it directly. This function runs on Vercel, calls River from the server,
 * and streams the response back. The River key lives in an env var and never
 * reaches the bundle.
 *
 * Because the key is ours and the balance is real money, nothing here trusts
 * the client. Every request must carry a Supabase access token, is rate
 * limited per user, and is capped in size. Without those three, one person
 * with curl could spend the whole balance in minutes.
 *
 * Deliberately dependency-free: no SDK, just fetch, so there is no supply
 * chain to audit.
 */

const RIVER_URL = "https://api.river.ai/v1/chat/completions";

/** Models this proxy will forward. Anything else is refused before spending. */
const ALLOWED_MODELS = new Set([
  "deepseek-ai/DeepSeek-V4.1-Flash",
  "deepseek-ai/DeepSeek-V4.1-Flash-1017",
  "GLM-5.3",
  "moonshotai/Kimi-K3",
  "moonshotai/Kimi-K3.1-Pro",
  "nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4",
  "Qwen/Qwen3.8-27B-FP8",
  "zai-org/GLM-5.3-Flash",
]);

/*
 * Reasoning models spend this budget on hidden thinking before writing a single
 * visible word. At 4000 a long log left nothing for the answer: Qwen used all
 * 4,000 on reasoning, returned empty content and finish_reason "length", and
 * every model looked broken on the same prompt. Raised so thinking and the
 * answer can both fit; cost is still bounded per request.
 */
const MAX_OUTPUT_TOKENS = 16000;
const RATE_LIMIT = 60; // requests
const RATE_WINDOW_MS = 60 * 60 * 1000;

/**
 * Best-effort rate limit. Serverless instances do not share memory, so this
 * only bounds a single warm instance. It is a speed bump, not a wall; the
 * real protection is the token cap plus the Supabase-side quota if this ever
 * goes beyond testing.
 */
const hits = new Map();

/** Emails allowed to spend the shared balance; read per request so a changed list applies at once. */
export function allowedEmails() {
  const list = (v) =>
    String(v || "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
  const explicit = list(process.env.RIVER_ALLOWED_EMAILS);
  return explicit.length ? explicit : list(process.env.VITE_OWNER_EMAILS || process.env.OWNER_EMAILS);
}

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

/**
 * Publish the budget on every response, not just the refusal.
 *
 * The limit used to be invisible until you hit it, and the copy that greeted you
 * was wrong: the server said "Try again in 56 minutes" while the app said "wait
 * a few seconds". Both were describing the same event and one of them was
 * guessing. Sending the numbers lets the composer show the real remaining count
 * and the real wait, and it means the UI never has to invent either.
 *
 * `X-RateLimit-Reset` is epoch seconds — the convention every client library
 * already parses — while the human-facing `retry-after` on a 429 stays in
 * seconds, which is what that header means.
 */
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

/**
 * Prices per million tokens, so a row keeps its cost even if River changes
 * rates later. Unknown models record 0 rather than a guess.
 */
const PRICES = {
  "deepseek-ai/DeepSeek-V4.1-Flash": { input: 0.27, output: 1.1 },
  "deepseek-ai/DeepSeek-V4.1-Flash-1017": { input: 0.27, output: 1.1 },
};

function costOf(model, inputTokens, outputTokens) {
  const p = PRICES[model];
  if (!p) return 0;
  return (inputTokens / 1e6) * p.input + (outputTokens / 1e6) * p.output;
}

/**
 * Write one row per call so the owner can see who spent what.
 *
 * Uses the service role key because anon users must never be able to forge
 * usage. Failures here must never break the chat, so everything is swallowed:
 * logging is a convenience, not a dependency.
 */
const DIAG_COLUMNS = [
  "content_chars",
  "reasoning_chars",
  "foreign_chars",
  "request_chars",
  "reasoning_tokens",
  "request_shape",
  "prompt_head",
  "discarded",
];

/**
 * Did this reply derail? Same threshold the client applies, so a row marked
 * discarded here is a reply the app actually threw away.
 *
 * Short replies are exempt: a greeting is not enough text to judge, and a
 * single quoted phrase in another script is normal.
 */
function looksDerailed(contentChars, foreignChars) {
  if (contentChars < 320) return false;
  return foreignChars / contentChars > 0.12;
}

async function insertUsage(url, serviceKey, row) {
  const res = await fetch(`${url}/rest/v1/river_usage`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      authorization: `Bearer ${serviceKey}`,
      "content-type": "application/json",
      prefer: "return=minimal",
    },
    body: JSON.stringify(row),
  });
  if (res.ok) return true;
  const text = await res.text().catch(() => "");
  return { status: res.status, text: text.slice(0, 200) };
}

async function logUsage(entry) {
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    console.error("usage: not logged, Supabase env missing");
    return;
  }

  try {
    const first = await insertUsage(url, serviceKey, entry);
    if (first === true) return;

    /*
     * The diagnostic columns are newer than the table. If the migration has
     * not been run the whole insert is rejected with PGRST204, and because a
     * failed log must never break a chat, the row used to vanish in silence —
     * which is exactly what happened: every call after the columns were added
     * stopped being recorded.
     *
     * Dropping them keeps the cost data, which is the part that matters, and
     * says loudly that the migration is outstanding.
     */
    if (first.status === 400 && /content_chars|reasoning_chars|foreign_chars|PGRST204/.test(first.text)) {
      const bare = { ...entry };
      for (const c of DIAG_COLUMNS) delete bare[c];
      const second = await insertUsage(url, serviceKey, bare);
      if (second === true) {
        console.error(
          "usage: diagnostic columns missing — run supabase/usage.sql. Row written without them.",
        );
        return;
      }
      console.error("usage: insert failed", second.status, second.text);
      return;
    }
    console.error("usage: insert failed", first.status, first.text);
  } catch (err) {
    /* never fail a chat because logging failed, but never hide it either */
    console.error("usage: insert threw", err?.message ?? err);
  }
}

/**
 * Pull token counts out of an SSE stream as it passes by.
 *
 * River sends a final chunk with a usage object when asked for
 * stream_options.include_usage. We cannot buffer the stream (that would stop
 * it being a stream), so we keep the tail of the last line instead.
 */
function makeUsageSniffer() {
  let tail = "";
  let input = 0;
  let output = 0;
  return {
    feed(text) {
      const combined = tail + text;
      const lines = combined.split("\n");
      tail = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          const parsed = JSON.parse(payload);
          if (parsed.usage) {
            input = parsed.usage.prompt_tokens ?? input;
            output = parsed.usage.completion_tokens ?? output;
          }
        } catch {
          /* partial or non-JSON line, ignore */
        }
      }
    },
    totals() {
      return { input, output };
    },
  };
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
  res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
  res.setHeader("access-control-allow-headers", "authorization, content-type");
  res.setHeader("access-control-max-age", "86400");

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  /*
   * Access probe for the UI: same auth and allowlist as POST, answers
   * { allowed } and never reaches River, the rate limiter or usage logging.
   */
  if (req.method === "GET") {
    const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
    const anon = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
    if (!url || !anon) return json(res, 503, { error: "This server is missing its Supabase configuration." });
    const header = req.headers.authorization || "";
    const bearer = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!bearer) return json(res, 401, { error: "Sign in first." });
    const who = await verifyUser(bearer, url, anon);
    if (!who) return json(res, 401, { error: "Your session expired. Sign in again." });
    const mail = String(who.email || "").trim().toLowerCase();
    return json(res, 200, { allowed: !!mail && allowedEmails().includes(mail) });
  }

  if (req.method !== "POST") {
    res.setHeader("allow", "GET, POST, OPTIONS");
    return json(res, 405, { error: "Use GET or POST" });
  }

  const riverKey = process.env.RIVER_API_KEY;
  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;

  if (!riverKey) return json(res, 503, { error: "This server has no River key configured." });
  if (!supabaseUrl || !anonKey) {
    return json(res, 503, { error: "This server is missing its Supabase configuration." });
  }

  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) {
    return json(res, 401, {
      error: "Sign in first. The shared River balance is only available to signed-in accounts.",
    });
  }

  const user = await verifyUser(token, supabaseUrl, anonKey);
  if (!user) return json(res, 401, { error: "Your session expired. Sign in again." });

  /*
   * Only listed accounts may spend the shared balance, checked on every
   * request. RIVER_ALLOWED_EMAILS is the list; if it is unset the owner list
   * the app itself uses (VITE_OWNER_EMAILS) applies. With neither, the proxy
   * refuses everyone: an unset variable used to leave it open to any account
   * that could sign up, and the balance is real money.
   */
  const allowList = allowedEmails();
  const email = String(user.email || "").trim().toLowerCase();
  if (!email || !allowList.includes(email)) {
    return json(res, 403, {
      code: "not_allowed",
      error: allowList.length
        ? `The shared River balance is owner only. Your account (${user.email || "unknown"}) is not on the list — add your own API key in Settings → Provider.`
        : "The shared River balance is not open to any account on this server. Add your own API key in Settings → Provider.",
    });
  }

  const startedAt = Date.now();
  const actor = { user_id: user.id, email: user.email ?? null };

  /*
   * The body is read before the rate check so a refusal can record which model
   * was asked for. Reading it is cheap and it cannot itself be refused — an
   * unparseable body is a 400 either way.
   */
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
    /*
     * A refused request is still an event worth recording: it is the evidence
     * that someone (or something) is hammering the instance, and it used to
     * leave no trace at all. Tokens are 0 because nothing was sent upstream.
     */
    await logUsage({
      ...actor,
      model: typeof body?.model === "string" ? body.model : null,
      status: 429,
      duration_ms: Date.now() - startedAt,
    });
    return json(res, 429, {
      error: `Rate limit reached: ${RATE_LIMIT} requests per hour. Try again in ${Math.ceil(limit.retryAfter / 60)} minute${limit.retryAfter > 60 ? "s" : ""}.`,
    });
  }

  // Cap what a single request can cost, whatever the client asked for.
  const maxTokens = Math.min(Number(body.max_tokens) || MAX_OUTPUT_TOKENS, MAX_OUTPUT_TOKENS);

  // What the client asked for. An attachment that never reached the wire shows
  // up here as a large request with a tiny input token count.
  const requestedChars = JSON.stringify(body.messages ?? "").length;
  /*
   * Five rounds of guessing went nowhere because the failing request was never
   * visible — only its token counts. Keep a fingerprint and the opening of the
   * prompt so the difference between a clean call and a garbled one can be
   * read instead of hypothesised.
   */
  const requestShape = `t${body.temperature ?? "-"}/m${maxTokens}/${
    (body.messages ?? []).length
  }msg/${requestedChars}c${body.system ? "/sys" : ""}`;
  const promptHead = String(
    (body.messages ?? []).map((m) => m.content).join(" "),
  )
    .replace(/\s+/g, " ")
    .slice(0, 180);

  const model = body.model;
  if (!ALLOWED_MODELS.has(model)) {
    return json(res, 400, {
      error: `Model "${model}" is not allowed here. This proxy is limited to DeepSeek for testing.`,
    });
  }

  let truncated = false;

  let upstream;
  try {
    upstream = await fetch(RIVER_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${riverKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        ...body,
        model,
        max_tokens: maxTokens,
        // Let River report token usage so the cost of each call is visible.
        stream_options: body.stream ? { include_usage: true } : undefined,
      }),
    });
  } catch (err) {
    return json(res, 502, { error: `Could not reach River: ${err.message}` });
  }

  res.setHeader("x-ratelimit-remaining", String(limit.remaining));

  if (!upstream.ok) {
    const text = await upstream.text();
    let message = text;
    try {
      message = JSON.parse(text).error?.message || text;
    } catch {
      /* River sent plain text; use it as-is */
    }
    res.setHeader("cache-control", "no-store");
    await logUsage({
      ...actor,
      model,
      status: upstream.status,
      duration_ms: Date.now() - startedAt,
    });
    return json(res, upstream.status, { error: message || `River returned ${upstream.status}` });
  }

  // Count what actually came back, split by field. A model that derails into
  // mixed-script noise is invisible in a token count, so watch the text.
  let garbled = null;
  const watch = { content: 0, reasoning: 0, cjk: 0 };

  // Stream straight through: the browser gets tokens as River produces them.
  res.setHeader("content-type", upstream.headers.get("content-type") || "text/event-stream");
  res.setHeader("cache-control", "no-store");
  res.setHeader("connection", "keep-alive");

  if (!upstream.body) {
    res.end();
    return;
  }
  const sniffer = makeUsageSniffer();
  const decoder = new TextDecoder();
  let status = 200;
  try {
    for await (const chunk of upstream.body) {
      // Sniff before writing: the client must not wait on bookkeeping.
      const text = typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
      sniffer.feed(text);
      for (const line of text.split("\n")) {
        const t = line.trim();
        if (!t.startsWith("data:")) continue;
        const p = t.slice(5).trim();
        if (!p || p === "[DONE]") continue;
        try {
          const delta = JSON.parse(p).choices?.[0]?.delta;
          if (!delta) continue;
          if (delta.content) {
            watch.content += delta.content.length;
            watch.cjk += (delta.content.match(/[\u4e00-\u9fff\u0400-\u04ff]/g) ?? []).length;
          }
          if (delta.reasoning_content) watch.reasoning += delta.reasoning_content.length;
        } catch {
          /* partial line */
        }
      }
      res.write(chunk);
    }
  } catch {
    /* client hung up; the tokens were still spent, so still record them */
    status = 499;
  } finally {
    const { input, output } = sniffer.totals();
    /*
     * Write the row BEFORE ending the response.
     *
     * The obvious version — res.end() then `void logUsage(...)` — never
     * recorded anything: Vercel freezes the function once the response
     * completes, so the write was killed in flight, and being killed rather
     * than rejected it never ran its catch. The result was silence: no row, no
     * error, and a week of calls with no evidence.
     *
     * Awaiting is safe. The browser has every token already; this adds one
     * round trip to Supabase (~100ms) after the stream has finished, which is
     * invisible next to a reply that took seconds to generate. A lost row is
     * not worth a chat that cannot be audited.
     */
    await logUsage({
      ...actor,
      model,
      status,
      input_tokens: input,
      output_tokens: output,
      cost_usd: costOf(model, input, output),
      duration_ms: Date.now() - startedAt,
      // Not a column yet; see supabase/usage.sql. Kept in the log so the next
      // bad answer can be diagnosed from Vercel's function logs.
      content_chars: watch.content,
      reasoning_tokens: truncated ? 1 : 0,
      reasoning_chars: watch.reasoning,
      foreign_chars: watch.cjk,
      request_chars: requestedChars,
      request_shape: requestShape,
      prompt_head: promptHead,
      /*
       * Same rule the client uses to reject a reply: a heavy share of CJK or
       * Cyrillic in an otherwise Latin answer means the model derailed. Kept
       * in one place conceptually even though the code differs slightly
       * (this runs while forwarding bytes, the client after the turn ends).
       */
      discarded: looksDerailed(watch.content, watch.cjk),
    });
    res.end();
  }
}
