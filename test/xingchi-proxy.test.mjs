/**
 * Tests for the Xingchi proxy (api/xingchi.js).
 *
 * The proxy forwards the user's OWN key, so the interesting cases are the
 * refusals: anonymous calls, a missing key, unknown models, oversized
 * output, a key that Xingchi rejects, and rate limiting — plus the one
 * thing that must never happen: the Supabase session token reaching Xingchi,
 * or the Xingchi key reaching anywhere but Xingchi. Those are tested before
 * the happy path, because a bug there spends the user's money or leaks a
 * credential rather than showing a wrong pixel.
 *
 * The translation itself — chat request to Responses request, Responses SSE
 * to chat SSE — is tested in test/xingchi-responses.test.mjs; this file pins
 * the guards and the happy-path shape around it.
 *
 * fetch is stubbed; nothing here talks to Xingchi or Supabase for real.
 */
import handler from "../api/xingchi.js";

const checks = [];
const ok = (name, cond, extra = "") => checks.push({ name, pass: !!cond, extra });

process.env.VITE_SUPABASE_URL = "https://example.supabase.co";
process.env.VITE_SUPABASE_ANON_KEY = "anon_test";

/** Minimal stand-in for a Vercel request/response pair. */
function mockReq({ method = "POST", auth, xingchiKey, body }) {
  const json = body === undefined ? "" : JSON.stringify(body);
  const buf = Buffer.from(json);
  const headers = {};
  if (auth) headers.authorization = auth;
  if (xingchiKey) headers["x-xingchi-key"] = xingchiKey;
  return {
    method,
    headers,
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

/** Route fetch calls: Supabase user lookup, then Xingchi. */
function stubFetch({
  user = { id: "user-1", email: "kovak@example.com" },
  xingchiOk = true,
  xingchiStatus = 200,
  xingchiBody = "data: [DONE]\n\n",
} = {}) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).includes("/auth/v1/user")) {
      if (!user) return new Response("{}", { status: 401 });
      return new Response(JSON.stringify(user), { status: 200 });
    }
    if (String(url).includes("xingchiapi")) {
      if (!xingchiOk) {
        return new Response(
          JSON.stringify({ error: { message: "upstream refused" } }),
          { status: xingchiStatus },
        );
      }
      return new Response(xingchiBody, { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    return new Response("not found", { status: 404 });
  };
  return calls;
}

const model = "gpt-6.1-sol";
const key = "sk-xingchi-test";
const goodBody = { model, messages: [{ role: "user", content: "hi" }], stream: true };

/* --------------------------- refusals come first -------------------------- */

{
  const calls = stubFetch();
  const res = mockRes();
  await handler(mockReq({ method: "GET" }), res);
  ok("GET is rejected", res.statusCode === 405);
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
  ok("preflight allows POST", res.headers["access-control-allow-methods"] === "POST, OPTIONS");
  ok("preflight allows authorization", /authorization/i.test(res.headers["access-control-allow-headers"]));
  ok("preflight allows the key header", /x-xingchi-key/i.test(res.headers["access-control-allow-headers"]));
  ok("preflight echoes the origin", res.headers["access-control-allow-origin"] === "https://nocturne-liard.vercel.app");
  ok("preflight spends nothing", calls.length === 0);
}

{
  const calls = stubFetch();
  const res = mockRes();
  await handler(mockReq({ xingchiKey: key, body: goodBody }), res);
  ok("anonymous request is refused", res.statusCode === 401);
  ok("real responses carry CORS too", res.headers["access-control-allow-methods"] === "POST, OPTIONS");
  ok("refusal tells the user to sign in", /sign in/i.test(res.json?.error ?? ""));
  ok("anonymous request spends nothing", calls.length === 0);
}

{
  const calls = stubFetch({ user: null });
  const res = mockRes();
  await handler(mockReq({ auth: "Bearer <redacted>", xingchiKey: key, body: goodBody }), res);
  ok("forged token is refused", res.statusCode === 401);
  ok("forged token never reaches Xingchi", !calls.some((c) => c.url.includes("xingchiapi")));
}

{
  // A signed-in user without a key cannot spend anything: refuse before
  // calling Xingchi, and say exactly what is missing.
  const calls = stubFetch();
  const res = mockRes();
  await handler(mockReq({ auth: "Bearer <redacted>", body: goodBody }), res);
  ok("missing Xingchi key is refused", res.statusCode === 401, String(res.statusCode));
  ok("refusal names the setting", /Settings → Xingchi/.test(res.json?.error ?? ""));
  ok("missing key spends nothing", !calls.some((c) => c.url.includes("xingchiapi")));
}

{
  const calls = stubFetch();
  const res = mockRes();
  await handler(
    mockReq({ auth: "Bearer <redacted>", xingchiKey: key, body: { ...goodBody, model: "claude-opus-4" } }),
    res,
  );
  ok("models outside the allowlist are refused", res.statusCode === 400, String(res.statusCode));
  ok("refusal names the model", /claude-opus-4/.test(res.json?.error ?? ""));
  ok("disallowed model spends nothing", !calls.some((c) => c.url.includes("xingchiapi")));
}

{
  // The request is minimal — model, input, stream — so an oversized
  // max_tokens must simply never be forwarded, in any spelling.
  const calls = stubFetch();
  const res = mockRes();
  await handler(
    mockReq({ auth: "Bearer <redacted>", xingchiKey: key, body: { ...goodBody, max_tokens: 999_999 } }),
    res,
  );
  const xingchiCall = calls.find((c) => c.url.includes("xingchiapi"));
  const sent = xingchiCall ? JSON.parse(xingchiCall.init.body) : {};
  ok("forwards to Xingchi", !!xingchiCall);
  ok("calls /v1/responses, not chat/completions", xingchiCall?.url.endsWith("/v1/responses"));
  ok("does not send max_output_tokens", sent.max_output_tokens === undefined);
  ok("does not forward chat-only max_tokens", sent.max_tokens === undefined);
  ok("does not forward chat-only messages", sent.messages === undefined);
  ok("does not forward stream_options", sent.stream_options === undefined);
  ok("does not send a store flag", sent.store === undefined);
  ok("does not send temperature", sent.temperature === undefined);
  ok("does not send reasoning", sent.reasoning === undefined);
  ok("sends only model, input and stream", JSON.stringify(Object.keys(sent).sort()) === '["input","model","stream"]', JSON.stringify(sent));
  ok("sends the conversation as input", Array.isArray(sent.input) && sent.input.length === 1);
  ok("uses the user's own key", xingchiCall?.init.headers.authorization === "Bearer sk-xingchi-test");
  ok("does not leak the session token to Xingchi", !JSON.stringify(sent).includes("good"));
  ok("does not leak the key into the body", !JSON.stringify(sent).includes("sk-xingchi-test"));
}

{
  const calls = stubFetch({ xingchiOk: false, xingchiStatus: 401 });
  const res = mockRes();
  await handler(mockReq({ auth: "Bearer <redacted>", xingchiKey: key, body: goodBody }), res);
  ok("a rejected key comes back 401", res.statusCode === 401, String(res.statusCode));
  ok("refusal says the key is the problem", /did not accept this API key/.test(res.json?.error ?? ""));
  ok("upstream reason is quoted", /upstream refused/.test(res.json?.error ?? ""), res.json?.error ?? "");
}

{
  // A pool that refuses the Responses call must say so plainly. The old
  // message named Chat Completions; that endpoint is gone now, so the
  // refusal names the Responses API instead — and quotes the pool's own
  // reason after the generic line.
  const calls = stubFetch({ xingchiOk: false, xingchiStatus: 403 });
  const res = mockRes();
  await handler(mockReq({ auth: "Bearer <redacted>", xingchiKey: key, body: goodBody }), res);
  ok("a refused pool comes back 403", res.statusCode === 403, String(res.statusCode));
  ok("refusal names the Responses API", /Responses API/.test(res.json?.error ?? ""), res.json?.error ?? "");
  ok("upstream reason is quoted", /upstream refused/.test(res.json?.error ?? ""), res.json?.error ?? "");
}

{
  const calls = stubFetch({ xingchiOk: false, xingchiStatus: 404 });
  const res = mockRes();
  await handler(mockReq({ auth: "Bearer <redacted>", xingchiKey: key, body: goodBody }), res);
  ok("an unknown model comes back 404", res.statusCode === 404, String(res.statusCode));
  ok("refusal names the model", new RegExp(model).test(res.json?.error ?? ""));
  ok("upstream reason is quoted", /upstream refused/.test(res.json?.error ?? ""), res.json?.error ?? "");
}

{
  const calls = stubFetch({ xingchiOk: false, xingchiStatus: 402 });
  const res = mockRes();
  await handler(mockReq({ auth: "Bearer <redacted>", xingchiKey: key, body: goodBody }), res);
  ok("other upstream failures are passed on", res.statusCode === 402, String(res.statusCode));
  ok("upstream message is surfaced", /upstream refused/.test(res.json?.error ?? ""));
}

/* -------------------------------- happy path ------------------------------ */

{
  // The upstream stream is Responses SSE now; the browser must still receive
  // chat-completion SSE, translated on the fly.
  const calls = stubFetch({
    xingchiBody:
      'event: response.created\ndata: {"type":"response.created","response":{"id":"resp_1","created_at":1700000000}}\n\n' +
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"hi"}\n\n' +
      'event: response.completed\ndata: {"type":"response.completed","response":{"id":"resp_1","usage":{"input_tokens":10,"output_tokens":2,"total_tokens":12}}}\n\n',
  });
  const res = mockRes();
  await handler(mockReq({ auth: "Bearer <redacted>", xingchiKey: key, body: goodBody }), res);
  ok("streams a 200", res.statusCode === 200);
  ok("delta arrives as a chat chunk", res.text.includes('"content":"hi"'));
  ok("closing chunk carries finish_reason stop", res.text.includes('"finish_reason":"stop"'));
  ok("closing chunk carries usage", res.text.includes('"prompt_tokens":10') && res.text.includes('"completion_tokens":2'));
  ok("stream ends with [DONE]", res.text.includes("[DONE]"));
  ok("no Responses event leaks through", !res.text.includes("response.output_text.delta"));
  ok("response is not cached", res.headers["cache-control"] === "no-store");
  ok("reports remaining quota", typeof res.headers["x-ratelimit-remaining"] === "string");
  const xingchiCall = calls.find((c) => c.url.includes("xingchiapi"));
  ok("asks for a Responses stream", JSON.parse(xingchiCall.init.body).stream === true);
}

{
  // Missing configuration must fail loudly, not call Xingchi with no way to
  // verify the caller.
  const saved = process.env.VITE_SUPABASE_URL;
  delete process.env.VITE_SUPABASE_URL;
  const calls = stubFetch();
  const res = mockRes();
  await handler(mockReq({ auth: "Bearer <redacted>", xingchiKey: key, body: goodBody }), res);
  ok("unconfigured server refuses", res.statusCode === 503);
  ok("unconfigured server calls nothing", calls.length === 0);
  process.env.VITE_SUPABASE_URL = saved;
}

/* -------------------------------- rate limit ------------------------------ */

{
  stubFetch();
  let limited = false;
  let lastStatus = 0;
  for (let i = 0; i < 70; i++) {
    const res = mockRes();
    await handler(mockReq({ auth: "Bearer <redacted>", xingchiKey: key, body: goodBody }), res);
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
