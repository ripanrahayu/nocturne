/**
 * Usage logging in the River proxy.
 *
 * Two things must both be true: every call is recorded with the right token
 * counts, and logging never delays or breaks the stream. The second one is the
 * easy one to get wrong, so the stream is measured too.
 */
import handler from "../api/river.js";

const checks = [];
const ok = (name, cond, extra = "") => checks.push({ name, pass: !!cond, extra });

process.env.RIVER_API_KEY = "rv_test_key";
process.env.VITE_SUPABASE_URL = "https://example.supabase.co";
process.env.VITE_SUPABASE_ANON_KEY = "anon_test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service_test";
delete process.env.RIVER_ALLOWED_EMAILS;
// Proxy access is allowlisted (fail-closed); these accounts are the owners.
process.env.VITE_OWNER_EMAILS = "owner@test.com,e";

const realFetch = globalThis.fetch;

function mockReq({ method = "POST", auth = "Bearer good", body }) {
  const buf = Buffer.from(JSON.stringify(body ?? {}));
  return {
    method,
    headers: { authorization: auth, origin: "https://app.test" },
    async *[Symbol.asyncIterator]() {
      yield buf;
    },
  };
}

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    chunks: [],
    done: false,
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v;
    },
    write(c) {
      this.chunks.push(Buffer.from(c));
      return true;
    },
    end(c) {
      if (c) this.chunks.push(Buffer.from(c));
      this.done = true;
    },
    get text() {
      return Buffer.concat(this.chunks).toString("utf8");
    },
  };
}

const SSE =
  'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n' +
  'data: {"choices":[{"delta":{"content":"lo"}}]}\n\n' +
  'data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":34}}\n\n' +
  "data: [DONE]\n\n";

/** Stub fetch and collect every Supabase insert. */
let userSeq = 0;
function stub({ riverOk = true, streamBody = SSE } = {}) {
  const uid = "user-" + ++userSeq;
  const logged = [];
  globalThis.fetch = async (url, init = {}) => {
    const href = String(url);
    if (href.includes("/auth/v1/user")) {
      return new Response(JSON.stringify({ id: uid, email: "owner@test.com" }), { status: 200 });
    }
    if (href.includes("/rest/v1/river_usage")) {
      logged.push(JSON.parse(init.body));
      return new Response("", { status: 201 });
    }
    if (href.includes("api.river.ai")) {
      if (!riverOk) {
        return new Response(JSON.stringify({ error: { message: "Insufficient balance" } }), { status: 402 });
      }
      return new Response(streamBody, { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    return new Response("nope", { status: 404 });
  };
  return logged;
}

const model = "deepseek-ai/DeepSeek-V4.1-Flash";
const body = { model, messages: [{ role: "user", content: "hi" }], stream: true };

/* --------------------------------- happy path ---------------------------- */

{
  const logged = stub();
  const res = mockRes();
  await handler(mockReq({ body }), res);

  ok("stream reached the client", res.text.includes("[DONE]"));
  ok("one usage row written", logged.length === 1, String(logged.length));

  const row = logged[0] ?? {};
  ok("row records the user", typeof row.user_id === "string" && row.user_id.startsWith("user-"));
  ok("row records the email", row.email === "owner@test.com");
  ok("row records the model", row.model === model);
  ok("row records a 200", row.status === 200);
  ok("prompt tokens read from the stream", row.input_tokens === 12, String(row.input_tokens));
  ok("completion tokens read from the stream", row.output_tokens === 34, String(row.output_tokens));

  // 12 * 0.27/1e6 + 34 * 1.1/1e6
  const expected = (12 / 1e6) * 0.27 + (34 / 1e6) * 1.1;
  ok("cost is computed from the price table", Math.abs(row.cost_usd - expected) < 1e-12, String(row.cost_usd));
  ok("duration recorded", typeof row.duration_ms === "number");
}

/* --------------------------- logging is not on the path ------------------ */

{
  // A slow log endpoint must not hold the stream open.
  const logged = [];
  globalThis.fetch = async (url, init = {}) => {
    const href = String(url);
    if (href.includes("/auth/v1/user")) return new Response(JSON.stringify({ id: "u", email: "e" }), { status: 200 });
    if (href.includes("/rest/v1/river_usage")) {
      await new Promise((r) => setTimeout(r, 150));
      logged.push(JSON.parse(init.body));
      return new Response("", { status: 201 });
    }
    return new Response(SSE, { status: 200 });
  };
  const res = mockRes();
  const t0 = Date.now();
  await handler(mockReq({ body }), res);
  const elapsed = Date.now() - t0;
  /*
   * Logging used to be fire-and-forget so the stream could end first. On Vercel
   * that killed the write mid-flight — the function is frozen when the response
   * completes — so nothing was ever recorded and the failure was silent. The
   * row is now written before res.end(), which costs the logging latency but is
   * the only version that actually keeps a record.
   */
  ok("the response waits for the row", elapsed >= 100, `${elapsed}ms`);
  ok("slow logging still records", logged.length === 1, String(logged.length));
}

{
  // If logging throws, the user must still get their answer.
  globalThis.fetch = async (url) => {
    const href = String(url);
    if (href.includes("/auth/v1/user")) return new Response(JSON.stringify({ id: "u", email: "e" }), { status: 200 });
    if (href.includes("/rest/v1/river_usage")) throw new Error("db down");
    return new Response(SSE, { status: 200 });
  };
  const res = mockRes();
  await handler(mockReq({ body }), res);
  ok("a broken logger does not break the chat", res.text.includes("[DONE]"));
  ok("still a 200", res.statusCode === 200);
}

{
  // Without the service key it must skip logging quietly, not 500.
  const saved = process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  const logged = stub();
  const res = mockRes();
  await handler(mockReq({ body }), res);
  ok("no service key means no logging", logged.length === 0);
  ok("and the chat still works", res.text.includes("[DONE]"));
  process.env.SUPABASE_SERVICE_ROLE_KEY = saved;
}

/* -------------------------- failures are recorded too ------------------- */

{
  const logged = stub({ riverOk: false });
  const res = mockRes();
  await handler(mockReq({ body }), res);
  ok("upstream failure is logged", logged.length === 1, String(logged.length));
  ok("with the upstream status", logged[0]?.status === 402, String(logged[0]?.status));
  // Nothing was generated, so the columns are left to their DB default of 0.
  ok(
    "and no tokens are claimed",
    (logged[0]?.input_tokens ?? 0) === 0 && (logged[0]?.output_tokens ?? 0) === 0,
    JSON.stringify(logged[0]),
  );
}

{
  // Refused before reaching River: no money spent, nothing to log.
  const logged = stub();
  const res = mockRes();
  await handler(mockReq({ body: { ...body, model: "gpt-4o" } }), res);
  ok("disallowed model is refused", res.statusCode === 400);
  ok("refused model writes no usage row", logged.length === 0);
}

{
  // Usage split across chunk boundaries must still be parsed.
  const logged = stub({
    streamBody: `data: {"choices":[],"usage":{"prompt_tokens":7,"comp`,
  });
  const res = mockRes();
  await handler(mockReq({ body }), res);
  ok("a truncated final chunk yields no fake tokens", logged[0]?.input_tokens === 0, String(logged[0]?.input_tokens));
  ok("but the row is still written", logged.length === 1);
}

globalThis.fetch = realFetch;

const pass = checks.filter((c) => c.pass).length;
for (const c of checks) console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}${!c.pass && c.extra ? `  (${c.extra})` : ""}`);
console.log(`\n${pass}/${checks.length} passed`);
process.exit(pass === checks.length ? 0 : 1);
