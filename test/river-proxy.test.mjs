/**
 * Tests for the River proxy (api/river.js).
 *
 * The proxy spends a real balance, so the interesting cases are the refusals:
 * anonymous calls, unknown models, oversized output, rate limiting, and a
 * forged token. Those are tested before the happy path, because a bug there
 * costs money rather than showing a wrong pixel.
 *
 * fetch is stubbed; nothing here talks to River or Supabase for real.
 */
import handler from "../api/river.js";

const checks = [];
const ok = (name, cond, extra = "") => checks.push({ name, pass: !!cond, extra });

process.env.RIVER_API_KEY = "rv_test_key";
process.env.VITE_SUPABASE_URL = "https://example.supabase.co";
process.env.VITE_SUPABASE_ANON_KEY = "anon_test";
// The proxy refuses everyone without a list; the app's owner list is the fallback.
process.env.VITE_OWNER_EMAILS = "kovak@example.com";

/** Minimal stand-in for a Vercel request/response pair. */
function mockReq({ method = "POST", auth, body }) {
  const json = body === undefined ? "" : JSON.stringify(body);
  const buf = Buffer.from(json);
  return {
    method,
    headers: auth ? { authorization: auth } : {},
    body: undefined,
    async *[Symbol.asyncIterator]() {
      yield buf;
    },
  };
}

function mockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    chunks: [],
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v;
    },
    end(chunk) {
      if (chunk) this.chunks.push(Buffer.from(chunk));
      this.done = true;
    },
    write(chunk) {
      this.chunks.push(Buffer.from(chunk));
    },
    get text() {
      return Buffer.concat(this.chunks).toString("utf8");
    },
    get json() {
      try {
        return JSON.parse(this.text);
      } catch {
        return null;
      }
    },
  };
  return res;
}

const realFetch = globalThis.fetch;

/** Route fetch calls: Supabase user lookup, then River. */
function stubFetch({ user = { id: "user-1", email: "kovak@example.com" }, riverOk = true, riverBody = "data: [DONE]\n\n" } = {}) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).includes("/auth/v1/user")) {
      if (!user) return new Response("{}", { status: 401 });
      return new Response(JSON.stringify(user), { status: 200 });
    }
    if (String(url).includes("api.river.ai")) {
      if (!riverOk) {
        return new Response(JSON.stringify({ error: { message: "Insufficient balance" } }), {
          status: 402,
        });
      }
      return new Response(riverBody, { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    return new Response("not found", { status: 404 });
  };
  return calls;
}

const model = "deepseek-ai/DeepSeek-V4.1-Flash";
const goodBody = { model, messages: [{ role: "user", content: "hi" }], stream: true };

/* --------------------------- refusals come first -------------------------- */

{
  const calls = stubFetch();
  const res = mockRes();
  await handler(mockReq({ method: "PUT" }), res);
  ok("PUT is rejected", res.statusCode === 405);
  ok("GET reaches no upstream", calls.length === 0);
}

{
  // The browser preflights because we send Authorization. A 405 here would make
  // the real request never happen, which is exactly what bit us in production.
  const calls = stubFetch();
  const res = mockRes();
  const req = mockReq({ method: "OPTIONS" });
  req.headers.origin = "https://nocturne-liard.vercel.app";
  await handler(req, res);
  ok("preflight is answered", res.statusCode === 204, String(res.statusCode));
  ok("preflight allows POST", res.headers["access-control-allow-methods"] === "GET, POST, OPTIONS");
  ok("preflight allows authorization", /authorization/i.test(res.headers["access-control-allow-headers"]));
  ok("preflight echoes the origin", res.headers["access-control-allow-origin"] === "https://nocturne-liard.vercel.app");
  ok("preflight spends nothing", calls.length === 0);
}

{
  const calls = stubFetch();
  const res = mockRes();
  await handler(mockReq({ body: goodBody }), res);
  ok("anonymous request is refused", res.statusCode === 401);
  ok("real responses carry CORS too", res.headers["access-control-allow-methods"] === "GET, POST, OPTIONS");
  ok("refusal tells the user to sign in", /sign in/i.test(res.json?.error ?? ""));
  ok("anonymous request spends nothing", calls.length === 0);
}

{
  const calls = stubFetch({ user: null });
  const res = mockRes();
  await handler(mockReq({ auth: "Bearer forged-token", body: goodBody }), res);
  ok("forged token is refused", res.statusCode === 401);
  ok("forged token never reaches River", !calls.some((c) => c.url.includes("river")));
}

{
  const calls = stubFetch();
  const res = mockRes();
  await handler(mockReq({ auth: "Bearer good", body: { ...goodBody, model: "claude-opus-4" } }), res);
  ok("models outside the allowlist are refused", res.statusCode === 400, String(res.statusCode));
  ok("refusal names the model", /claude-opus-4/.test(res.json?.error ?? ""));
  ok("disallowed model spends nothing", !calls.some((c) => c.url.includes("river")));
}

{
  // Oversized max_tokens must be clamped, never forwarded as asked.
  const calls = stubFetch();
  const res = mockRes();
  await handler(
    mockReq({ auth: "Bearer good", body: { ...goodBody, max_tokens: 999_999 } }),
    res,
  );
  const riverCall = calls.find((c) => c.url.includes("river"));
  const sent = riverCall ? JSON.parse(riverCall.init.body) : {};
  ok("forwards to River", !!riverCall);
  // Raised from 4000: a reasoning model could spend the entire allowance
  // thinking about a long log and return empty content.
  ok("clamps max_tokens", sent.max_tokens === 16000, String(sent.max_tokens));
  ok("uses the server's own key", riverCall?.init.headers.authorization === "Bearer rv_test_key");
  ok("does not leak the client's token to River", !JSON.stringify(sent).includes("good"));
}

{
  const calls = stubFetch({ riverOk: false });
  const res = mockRes();
  await handler(mockReq({ auth: "Bearer good", body: goodBody }), res);
  ok("upstream failure is passed on", res.statusCode === 402, String(res.statusCode));
  ok("upstream message is surfaced", /Insufficient balance/.test(res.json?.error ?? ""));
}

/* -------------------------------- happy path ------------------------------ */

{
  const calls = stubFetch({ riverBody: 'data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: [DONE]\n\n' });
  const res = mockRes();
  await handler(mockReq({ auth: "Bearer good", body: goodBody }), res);
  ok("streams a 200", res.statusCode === 200);
  ok("body is passed through", res.text.includes("[DONE]"));
  ok("response is not cached", res.headers["cache-control"] === "no-store");
  ok("reports remaining quota", typeof res.headers["x-ratelimit-remaining"] === "string");
  const riverCall = calls.find((c) => c.url.includes("river"));
  ok("asks River for token usage", JSON.parse(riverCall.init.body).stream_options?.include_usage === true);
}

{
  // Missing configuration must fail loudly, not call River with an empty key.
  const saved = process.env.RIVER_API_KEY;
  delete process.env.RIVER_API_KEY;
  const calls = stubFetch();
  const res = mockRes();
  await handler(mockReq({ auth: "Bearer good", body: goodBody }), res);
  ok("unconfigured server refuses", res.statusCode === 503);
  ok("unconfigured server calls nothing", calls.length === 0);
  process.env.RIVER_API_KEY = saved;
}

/* ------------------------------ owner allowlist --------------------------- */

{
  // A test balance must only be spendable by its owner.
  process.env.RIVER_ALLOWED_EMAILS = "kovak@example.com";
  const calls = stubFetch({ user: { id: "user-2", email: "stranger@example.com" } });
  const res = mockRes();
  await handler(mockReq({ auth: "Bearer good", body: goodBody }), res);
  ok("allowlist refuses another account", res.statusCode === 403, String(res.statusCode));
  ok("allowlist spends nothing", !calls.some((c) => c.url.includes("river")));

  const calls2 = stubFetch({ user: { id: "user-1", email: "kovak@example.com" } });
  const res2 = mockRes();
  await handler(mockReq({ auth: "Bearer good", body: goodBody }), res2);
  ok("allowlist lets the owner through", res2.statusCode === 200, String(res2.statusCode));
  const calls3 = stubFetch({ user: { id: "u3", email: "KOVAK@Example.com" } });
  const res3 = mockRes();
  await handler(mockReq({ auth: "Bearer good", body: goodBody }), res3);
  ok("matching is case-insensitive", res3.statusCode === 200, String(res3.statusCode));
  ok("and it did reach River", calls3.some((c) => c.url.includes("river")));
  delete process.env.RIVER_ALLOWED_EMAILS;
}

/* --------------------- allowlist is fail-closed ------------------------- */
{
  // Explicit list wins over the owner list: a listed owner not in it is refused.
  process.env.RIVER_ALLOWED_EMAILS = "only@example.com";
  const c1 = stubFetch({ user: { id: "u", email: "kovak@example.com" } });
  const r1 = mockRes();
  await handler(mockReq({ auth: "Bearer good", body: goodBody }), r1);
  ok("the explicit list is what counts", r1.statusCode === 403, String(r1.statusCode));
  const b1 = r1.json ?? {};
  ok("the refusal is marked for the client", b1.code === "not_allowed");
  ok("the refusal names the account and the way out", /kovak@example\.com/.test(b1.error) && /own API key/.test(b1.error), b1.error);
  ok("a refused account spends nothing", !c1.some((c) => c.url.includes("river")));
  delete process.env.RIVER_ALLOWED_EMAILS;

  // With no list at all, nobody gets the balance.
  const saved = process.env.VITE_OWNER_EMAILS;
  delete process.env.VITE_OWNER_EMAILS;
  const c2 = stubFetch({ user: { id: "u", email: "anyone@example.com" } });
  const r2 = mockRes();
  await handler(mockReq({ auth: "Bearer good", body: goodBody }), r2);
  ok("an unset allowlist refuses everyone", r2.statusCode === 403, String(r2.statusCode));
  ok("and spends nothing", !c2.some((c) => c.url.includes("river")));
  process.env.VITE_OWNER_EMAILS = saved;

  // An account with no email cannot match any list.
  const c3 = stubFetch({ user: { id: "u" } });
  const r3 = mockRes();
  await handler(mockReq({ auth: "Bearer good", body: goodBody }), r3);
  ok("an account without email is refused", r3.statusCode === 403, String(r3.statusCode));

  // Every request is checked: the same token is refused once removed.
  process.env.RIVER_ALLOWED_EMAILS = "kovak@example.com";
  const r4 = mockRes();
  stubFetch();
  await handler(mockReq({ auth: "Bearer good", body: goodBody }), r4);
  process.env.RIVER_ALLOWED_EMAILS = "someone-else@example.com";
  const r5 = mockRes();
  stubFetch();
  await handler(mockReq({ auth: "Bearer good", body: goodBody }), r5);
  ok("the list is read on every request", r4.statusCode === 200 && r5.statusCode === 403, `${r4.statusCode} then ${r5.statusCode}`);
  delete process.env.RIVER_ALLOWED_EMAILS;
}

/* -------------------------------- rate limit ------------------------------ */

{
  stubFetch();
  let limited = false;
  let lastStatus = 0;
  for (let i = 0; i < 70; i++) {
    const res = mockRes();
    await handler(mockReq({ auth: "Bearer good", body: goodBody }), res);
    lastStatus = res.statusCode;
    if (res.statusCode === 429) {
      limited = true;
      break;
    }
  }
  ok("rate limit eventually kicks in", limited, `last=${lastStatus}`);
}

globalThis.fetch = realFetch;

const pass = checks.filter((c) => c.pass).length;
for (const c of checks) console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}${!c.pass && c.extra ? `  (${c.extra})` : ""}`);
console.log(`\n${pass}/${checks.length} passed`);
process.exit(pass === checks.length ? 0 : 1);
