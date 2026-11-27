/**
 * Tests for the Xingchi Responses translation (api/xingchi.js).
 *
 * The pool disabled /v1/chat/completions on 27 Nov 2026, so the proxy now
 * speaks the Responses API upstream while the browser still speaks chat
 * completions. These tests pin the translation in both directions:
 *
 *   request:  chat body  -> Responses body (model, input, stream only —
 *               the minimal shape coding clients send; system stays an
 *               input item, nothing else is forwarded)
 *   stream:   Responses SSE -> chat-completion SSE (deltas, closing chunk
 *               with usage, [DONE]; lifecycle events dropped)
 *   no-stream: Responses JSON -> chat-completion JSON
 *   errors:   Responses error shape -> the same plain status mapping, with
 *               the pool's own reason quoted after the generic line
 *
 * fetch is stubbed; nothing here talks to Xingchi or Supabase for real.
 * Fixture key only: sk-xingchi-test.
 */
import handler from "../api/xingchi.js";

const checks = [];
const ok = (name, cond, extra = "") => checks.push({ name, pass: !!cond, extra });

process.env.VITE_SUPABASE_URL = "https://example.supabase.co";
process.env.VITE_SUPABASE_ANON_KEY = "anon_test";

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

/**
 * Route fetch calls: Supabase user lookup, then Xingchi. The upstream body
 * can be a string (one read) or an array of strings (one read each), so a
 * split SSE event can be tested the way it arrives on a real socket.
 */
function stubFetch({
  user = { id: "user-1", email: "kovak@example.com" },
  xingchiOk = true,
  xingchiStatus = 200,
  xingchiBody = "data: [DONE]\n\n",
  xingchiJson = null,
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
          JSON.stringify(
            xingchiJson ?? { error: { message: "upstream refused", type: "invalid_request_error" } },
          ),
          { status: xingchiStatus },
        );
      }
      if (xingchiJson !== null) {
        return new Response(JSON.stringify(xingchiJson), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      const parts = Array.isArray(xingchiBody) ? xingchiBody : [xingchiBody];
      const stream = new ReadableStream({
        start(controller) {
          for (const part of parts) controller.enqueue(new TextEncoder().encode(part));
          controller.close();
        },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    return new Response("not found", { status: 404 });
  };
  return calls;
}

const model = "gpt-6.1-sol";
const key = "sk-xingchi-test";
const auth = "Bearer <redacted>";

function chatChunks(text) {
  return text
    .split("data:")
    .map((s) => s.trim())
    .filter((s) => s && s !== "[DONE]")
    .map((s) => {
      try {
        return JSON.parse(s);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

/* ------------------------- request translation ---------------------------- */

{
  const calls = stubFetch();
  const res = mockRes();
  await handler(
    mockReq({
      auth,
      xingchiKey: key,
      body: {
        model,
        temperature: 0.8,
        max_tokens: 32000,
        stream: true,
        stream_options: { include_usage: true },
        messages: [
          { role: "system", content: "Be helpful." },
          { role: "user", content: "hello" },
          { role: "assistant", content: "hi there" },
          { role: "user", content: "and?" },
        ],
      },
    }),
    res,
  );
  const sent = JSON.parse(calls.find((c) => c.url.includes("xingchiapi")).init.body);
  ok(
    "system stays in input as a system item, first",
    JSON.stringify(sent.input?.[0]) === JSON.stringify({ role: "system", content: "Be helpful." }),
    JSON.stringify(sent.input?.[0]),
  );
  ok(
    "messages become input items in order",
    JSON.stringify(sent.input) ===
      JSON.stringify([
        { role: "system", content: "Be helpful." },
        { role: "user", content: "hello" },
        { role: "assistant", content: "hi there" },
        { role: "user", content: "and?" },
      ]),
    JSON.stringify(sent.input),
  );
  ok("only model, input and stream are sent", JSON.stringify(Object.keys(sent).sort()) === '["input","model","stream"]', JSON.stringify(sent));
  ok("no instructions field", sent.instructions === undefined);
  ok("no max_output_tokens", sent.max_output_tokens === undefined);
  ok("temperature is NOT forwarded", sent.temperature === undefined);
  ok("no store flag", sent.store === undefined);
  ok("no reasoning object", sent.reasoning === undefined);
  ok("chat-only fields are gone", sent.messages === undefined && sent.max_tokens === undefined && sent.stream_options === undefined);
}

{
  const calls = stubFetch();
  const res = mockRes();
  await handler(
    mockReq({
      auth,
      xingchiKey: key,
      body: {
        model,
        stream: true,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "what is this?" },
              { type: "image_url", image_url: { url: "data:image/png;base64,AAA" } },
              { type: "unknown_thing", text: "drop me" },
            ],
          },
          { role: "user", content: "   " },
        ],
      },
    }),
    res,
  );
  const sent = JSON.parse(calls.find((c) => c.url.includes("xingchiapi")).init.body);
  ok(
    "parts become typed input parts",
    JSON.stringify(sent.input) ===
      JSON.stringify([
        {
          role: "user",
          content: [
            { type: "input_text", text: "what is this?" },
            { type: "input_image", image_url: "data:image/png;base64,AAA" },
          ],
        },
      ]),
    JSON.stringify(sent.input),
  );
  ok("empty message is dropped", sent.input.length === 1);
}

{
  // A system message in the middle of the conversation keeps its place:
  // folding it into input must not reorder the turn.
  const calls = stubFetch();
  const res = mockRes();
  await handler(
    mockReq({
      auth,
      xingchiKey: key,
      body: {
        model,
        stream: true,
        messages: [
          { role: "user", content: "first" },
          { role: "system", content: "Behave." },
          { role: "user", content: "second" },
        ],
      },
    }),
    res,
  );
  const sent = JSON.parse(calls.find((c) => c.url.includes("xingchiapi")).init.body);
  ok(
    "system keeps its position in input",
    JSON.stringify(sent.input) ===
      JSON.stringify([
        { role: "user", content: "first" },
        { role: "system", content: "Behave." },
        { role: "user", content: "second" },
      ]),
    JSON.stringify(sent.input),
  );
  ok("still only model, input and stream", JSON.stringify(Object.keys(sent).sort()) === '["input","model","stream"]');
}

{
  const calls = stubFetch();
  const res = mockRes();
  await handler(
    mockReq({
      auth,
      xingchiKey: key,
      body: { model, stream: true, reasoning_effort: "high", messages: [{ role: "user", content: "hi" }] },
    }),
    res,
  );
  const sent = JSON.parse(calls.find((c) => c.url.includes("xingchiapi")).init.body);
  ok("reasoning_effort is dropped", sent.reasoning === undefined, JSON.stringify(sent.reasoning));
  ok("no max_output_tokens even without one asked", sent.max_output_tokens === undefined);
  ok("temperature omitted when not sent", sent.temperature === undefined);
}

/* ------------------------- streaming translation -------------------------- */

const lifecycleStream =
  'event: response.created\ndata: {"type":"response.created","response":{"id":"resp_9","created_at":1700000001}}\n\n' +
  'event: response.in_progress\ndata: {"type":"response.in_progress","response":{"id":"resp_9"}}\n\n' +
  'event: response.output_item.added\ndata: {"type":"response.output_item.added","item":{"type":"message"}}\n\n' +
  'event: response.content_part.added\ndata: {"type":"response.content_part.added","part":{"type":"output_text"}}\n\n' +
  'event: response.reasoning_summary_text.delta\ndata: {"type":"response.reasoning_summary_text.delta","delta":"thinking..."}\n\n' +
  'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"Hel"}\n\n' +
  'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"lo"}\n\n' +
  'event: response.output_text.done\ndata: {"type":"response.output_text.done","text":"Hello"}\n\n' +
  'event: response.content_part.done\ndata: {"type":"response.content_part.done"}\n\n' +
  'event: response.output_item.done\ndata: {"type":"response.output_item.done"}\n\n' +
  'event: response.completed\ndata: {"type":"response.completed","response":{"id":"resp_9","usage":{"input_tokens":12,"output_tokens":3,"total_tokens":15}}}\n\n';

{
  const calls = stubFetch({ xingchiBody: lifecycleStream });
  const res = mockRes();
  await handler(
    mockReq({ auth, xingchiKey: key, body: { model, stream: true, messages: [{ role: "user", content: "hi" }] } }),
    res,
  );
  const chunks = chatChunks(res.text);
  const deltas = chunks.map((c) => c.choices?.[0]?.delta?.content ?? "").join("");
  ok("deltas join into the answer", deltas === "Hello", deltas);
  ok("reasoning text never leaks into content", !res.text.includes("thinking..."));
  ok("lifecycle events are dropped", !res.text.includes("response.created") && !res.text.includes("output_item"));
  const last = chunks[chunks.length - 1];
  ok("closing chunk stops the turn", last?.choices?.[0]?.finish_reason === "stop", JSON.stringify(last));
  ok(
    "closing chunk carries usage",
    last?.usage?.prompt_tokens === 12 && last?.usage?.completion_tokens === 3 && last?.usage?.total_tokens === 15,
    JSON.stringify(last?.usage),
  );
  ok("chunk id comes from the response id", chunks[0]?.id === "chatcmpl-9", chunks[0]?.id);
  ok("stream ends with [DONE]", res.text.trimEnd().endsWith("data: [DONE]"));
}

{
  // Some gateways send bare data: lines with no event: line; the type inside
  // the JSON must be enough.
  const calls = stubFetch({
    xingchiBody:
      'data: {"type":"response.output_text.delta","delta":"bare"}\n\n' +
      'data: {"type":"response.completed","response":{"usage":{"input_tokens":5,"output_tokens":1,"total_tokens":6}}}\n\n',
  });
  const res = mockRes();
  await handler(
    mockReq({ auth, xingchiKey: key, body: { model, stream: true, messages: [{ role: "user", content: "hi" }] } }),
    res,
  );
  const chunks = chatChunks(res.text);
  ok("bare data lines translate", chunks.map((c) => c.choices?.[0]?.delta?.content ?? "").join("") === "bare");
  ok("bare completed closes with usage", chunks[chunks.length - 1]?.usage?.prompt_tokens === 5);
}

{
  // A failure after streaming started must surface as a chat error chunk,
  // not as a silent end or a Responses event the browser cannot read.
  const calls = stubFetch({
    xingchiBody:
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"par"}\n\n' +
      'event: response.failed\ndata: {"type":"response.failed","response":{"error":{"code":"server_error","message":"pool overloaded"}}}\n\n',
  });
  const res = mockRes();
  await handler(
    mockReq({ auth, xingchiKey: key, body: { model, stream: true, messages: [{ role: "user", content: "hi" }] } }),
    res,
  );
  const chunks = chatChunks(res.text);
  ok("partial delta still arrives", chunks.some((c) => c.choices?.[0]?.delta?.content === "par"));
  const errChunk = chunks.find((c) => c.error);
  ok("failure becomes an error chunk", !!errChunk, JSON.stringify(chunks));
  ok("error message is the upstream one", errChunk?.error?.message === "pool overloaded", errChunk?.error?.message);
  ok("stream still ends with [DONE]", res.text.trimEnd().endsWith("data: [DONE]"));
}

{
  // An event split across two TCP reads must still parse: the buffer holds
  // the partial line until the rest arrives.
  const calls = stubFetch({
    xingchiBody: [
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","del',
      'ta":"split"}\n\n' +
        'event: response.completed\ndata: {"type":"response.completed","response":{"usage":{"input_tokens":4,"output_tokens":1,"total_tokens":5}}}\n\n',
    ],
  });
  const res = mockRes();
  await handler(
    mockReq({ auth, xingchiKey: key, body: { model, stream: true, messages: [{ role: "user", content: "hi" }] } }),
    res,
  );
  const chunks = chatChunks(res.text);
  ok("split event reassembles", chunks.map((c) => c.choices?.[0]?.delta?.content ?? "").join("") === "split");
  ok("split stream still closes", chunks[chunks.length - 1]?.choices?.[0]?.finish_reason === "stop");
}

{
  // A gateway that ends with its own [DONE] must not produce a doubled one.
  const calls = stubFetch({
    xingchiBody:
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"x"}\n\n' +
      "data: [DONE]\n\n",
  });
  const res = mockRes();
  await handler(
    mockReq({ auth, xingchiKey: key, body: { model, stream: true, messages: [{ role: "user", content: "hi" }] } }),
    res,
  );
  const doneCount = (res.text.match(/data: \[DONE\]/g) ?? []).length;
  ok("upstream [DONE] ends the stream once", doneCount === 1, `count=${doneCount}`);
}

/* ------------------------- non-streaming translation ---------------------- */

{
  const calls = stubFetch({
    xingchiJson: {
      id: "resp_77",
      object: "response",
      created_at: 1700000002,
      status: "completed",
      model: "gpt-6.1-sol",
      output: [
        {
          type: "reasoning",
          summary: [{ type: "summary_text", text: "thoughts" }],
        },
        {
          type: "message",
          role: "assistant",
          content: [
            { type: "output_text", text: "Hello " },
            { type: "output_text", text: "world" },
          ],
        },
      ],
      usage: { input_tokens: 20, output_tokens: 4, total_tokens: 24 },
    },
  });
  const res = mockRes();
  await handler(
    mockReq({ auth, xingchiKey: key, body: { model, stream: false, messages: [{ role: "user", content: "hi" }] } }),
    res,
  );
  const sent = JSON.parse(calls.find((c) => c.url.includes("xingchiapi")).init.body);
  ok("non-streaming asks without stream", sent.stream === false);
  ok("non-streaming returns 200 JSON", res.statusCode === 200 && res.headers["content-type"]?.includes("application/json"));
  ok("answer text is joined", res.json?.choices?.[0]?.message?.content === "Hello world", res.json?.choices?.[0]?.message?.content);
  ok("reasoning item is not answer text", !JSON.stringify(res.json).includes("thoughts"));
  ok("finish_reason is stop", res.json?.choices?.[0]?.finish_reason === "stop");
  ok(
    "usage is mapped to chat names",
    res.json?.usage?.prompt_tokens === 20 && res.json?.usage?.completion_tokens === 4 && res.json?.usage?.total_tokens === 24,
    JSON.stringify(res.json?.usage),
  );
}

{
  const calls = stubFetch({
    xingchiJson: { id: "resp_78", status: "failed", error: { message: "model exploded", type: "server_error" } },
  });
  const res = mockRes();
  await handler(
    mockReq({ auth, xingchiKey: key, body: { model, stream: false, messages: [{ role: "user", content: "hi" }] } }),
    res,
  );
  ok("failed non-streaming is a 502", res.statusCode === 502, String(res.statusCode));
  ok("upstream message is surfaced", /model exploded/.test(res.json?.error ?? ""));
}

/* ------------------------------ error mapping ----------------------------- */

{
  const calls = stubFetch({
    xingchiOk: false,
    xingchiStatus: 400,
    xingchiJson: { error: { message: "temperature must be 1 for this model", type: "invalid_request_error" } },
  });
  const res = mockRes();
  await handler(
    mockReq({ auth, xingchiKey: key, body: { model, stream: true, messages: [{ role: "user", content: "hi" }] } }),
    res,
  );
  ok("a 400 is passed through", res.statusCode === 400, String(res.statusCode));
  ok("the upstream reason is surfaced", /temperature must be 1/.test(res.json?.error ?? ""), res.json?.error ?? "");
}

{
  // The pool's own reason is quoted after the generic line, so a refusal
  // names its cause instead of hiding it. The generic prefix still leads:
  // the proxy's own words never blame chat/completions, but the quoted
  // upstream words may mention anything — that is the point of quoting.
  const calls = stubFetch({
    xingchiOk: false,
    xingchiStatus: 403,
    xingchiJson: {
      error: { message: "本站已停用 /v1/chat/completions 接口，请改用 /v1/responses", type: "forbidden" },
    },
  });
  const res = mockRes();
  await handler(
    mockReq({ auth, xingchiKey: key, body: { model, stream: true, messages: [{ role: "user", content: "hi" }] } }),
    res,
  );
  ok("a refused pool comes back 403", res.statusCode === 403, String(res.statusCode));
  ok("refusal names the Responses API", /Responses API/.test(res.json?.error ?? ""), res.json?.error ?? "");
  ok(
    "generic prefix leads the message",
    (res.json?.error ?? "").startsWith("Xingchi refused this request over the Responses API"),
    res.json?.error ?? "",
  );
  ok("upstream reason is quoted", /chat\/completions/.test(res.json?.error ?? ""), res.json?.error ?? "");
}

{
  // A 403 with a specific upstream reason must show it, not only the
  // generic "try another model" line.
  const calls = stubFetch({
    xingchiOk: false,
    xingchiStatus: 403,
    xingchiJson: { error: { message: "model gpt-6.1-sol is not enabled for responses", type: "forbidden" } },
  });
  const res = mockRes();
  await handler(
    mockReq({ auth, xingchiKey: key, body: { model, stream: true, messages: [{ role: "user", content: "hi" }] } }),
    res,
  );
  ok("403 with detail comes back 403", res.statusCode === 403, String(res.statusCode));
  ok("generic prefix is kept", /Xingchi refused this request/.test(res.json?.error ?? ""), res.json?.error ?? "");
  ok(
    "upstream detail is appended",
    /model gpt-6.1-sol is not enabled for responses/.test(res.json?.error ?? ""),
    res.json?.error ?? "",
  );
}

{
  // A gateway error page can be long; the quote is clipped, not dumped.
  const longMessage = "x".repeat(350) + "TAILMARKER";
  const calls = stubFetch({
    xingchiOk: false,
    xingchiStatus: 403,
    xingchiJson: { error: { message: longMessage, type: "forbidden" } },
  });
  const res = mockRes();
  await handler(
    mockReq({ auth, xingchiKey: key, body: { model, stream: true, messages: [{ role: "user", content: "hi" }] } }),
    res,
  );
  ok("long detail is clipped with an ellipsis", /…/.test(res.json?.error ?? ""), res.json?.error ?? "");
  ok("clipped detail drops the tail", !/TAILMARKER/.test(res.json?.error ?? ""), res.json?.error ?? "");
}

{
  // The same quoting applies to a rejected key: the generic line says the
  // key is the problem, the quote says why.
  const calls = stubFetch({
    xingchiOk: false,
    xingchiStatus: 401,
    xingchiJson: { error: { message: "invalid api key format", type: "invalid_request_error" } },
  });
  const res = mockRes();
  await handler(
    mockReq({ auth, xingchiKey: key, body: { model, stream: true, messages: [{ role: "user", content: "hi" }] } }),
    res,
  );
  ok("401 with detail comes back 401", res.statusCode === 401, String(res.statusCode));
  ok("generic key line is kept", /did not accept this API key/.test(res.json?.error ?? ""), res.json?.error ?? "");
  ok("upstream detail is appended", /invalid api key format/.test(res.json?.error ?? ""), res.json?.error ?? "");
}

globalThis.fetch = realFetch;

const pass = checks.filter((c) => c.pass).length;
for (const c of checks) console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}${!c.pass && c.extra ? `  (${c.extra})` : ""}`);
console.log(`\n${pass}/${checks.length} passed`);
process.exit(pass === checks.length ? 0 : 1);
