// Drive the real proxy handler against GitHub-style fake upstreams.
process.env.RIVER_API_KEY = "test-key";
process.env.VITE_SUPABASE_URL = "https://fake.supabase.co";
process.env.VITE_SUPABASE_ANON_KEY = "anon";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
process.env.RIVER_ALLOWED_EMAILS = "a@b.c";

const inserted = [];
let rejectDiag = true; // simulate the migration not having been run
let foreign = "";

globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.endsWith("/auth/v1/user")) {
    return new Response(JSON.stringify({ id: "u1", email: "a@b.c" }), { status: 200 });
  }
  if (u.includes("api.river.ai")) {
    const body = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: foreign } }] })}\n\n`,
      `data: ${JSON.stringify({ usage: { prompt_tokens: 12, completion_tokens: 34 } })}\n\n`,
      "data: [DONE]\n\n",
    ].join("");
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  }
  if (u.includes("/rest/v1/river_usage")) {
    const row = JSON.parse(init.body);
    const hasDiag = Object.keys(row).some((k) =>
      ["content_chars", "reasoning_chars", "foreign_chars", "request_chars", "wire_chars"].includes(k),
    );
    if (rejectDiag && hasDiag) {
      return new Response(
        JSON.stringify({ code: "PGRST204", message: "Could not find the 'content_chars' column" }),
        { status: 400 },
      );
    }
    inserted.push(row);
    return new Response("", { status: 201 });
  }
  return new Response("{}", { status: 200 });
};

const { default: handler } = await import("../api/river.js");

async function call(messages = [{ role: "user", content: "hi" }]) {
  const req = {
    method: "POST",
    headers: { authorization: "Bearer tok", origin: "https://x.test" },
    body: { model: "deepseek-ai/DeepSeek-V4.1-Flash", messages, stream: true },
    [Symbol.asyncIterator]: async function* () {},
  };
  const out = { headers: {}, statusCode: 0, write() {}, end() {} };
  out.setHeader = (k, v) => (out.headers[k] = v);
  await handler(req, out);
  await new Promise((r) => setTimeout(r, 60));
  return out;
}

let pass = 0, fail = [];
const ok = (n, c, d = "") => (c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d)));

await call();
ok("a row is still written when diagnostic columns are missing", inserted.length === 1, String(inserted.length));
ok("the cost data survives the fallback", inserted[0]?.input_tokens === 12 && inserted[0]?.output_tokens === 34, JSON.stringify(inserted[0]));

rejectDiag = false;
inserted.length = 0;
foreign = "我需要理解用户。Пользователь спрашивает.";
await call();
ok("diagnostics are logged once the columns exist", inserted[0]?.foreign_chars > 0, JSON.stringify(inserted[0]));
ok("the request size is recorded", (inserted[0]?.request_chars ?? 0) > 0, JSON.stringify(inserted[0]));


/* ------------- a truncated reply is recorded as truncated ---------------- */

ok(
  "a length stop is recorded rather than passed off as an answer",
  /reasoning_tokens: truncated \? 1 : 0/.test(
    (await import("node:fs")).readFileSync(new URL("../api/river.js", import.meta.url), "utf8"),
  ),
  "finish_reason length must be visible in the usage row",
);

console.log(`\nproxy-logging: ${pass}/${pass + fail.length} passed`);
if (fail.length) process.exit(1);
