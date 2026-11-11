/**
 * The River provider must call exactly /api/river.
 *
 * The first version appended /v1/chat/completions to the base URL, producing
 * /api/river/v1/chat/completions. Vercel's SPA rewrite answered that with the
 * index.html, and the browser reported a 405 on a POST. None of the proxy tests
 * caught it because the proxy itself was fine; the client built the wrong URL.
 *
 * So these tests assert the URL that is actually requested.
 */
import { boot, streamReply, storeKeyOf } from "./harness.mjs";

const t = await boot({
  respond: streamReply(["ok"]),
  // The harness only fakes the big providers; /api/river would otherwise reach
  // the real network. Answer it here so the URL can be inspected.
  route: async (href) => {
    if (!href.includes("/api/river")) return null;
    return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n', {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  },
});
const { ok } = t;
await t.wait(1000);
const w = t.dom.window;

t.click([...w.document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Settings"));
await t.wait(400);
const sel = w.document.querySelector(".modal select");
const setter = Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, "value").set;
setter.call(sel, "river");
sel.dispatchEvent(new w.Event("change", { bubbles: true }));
await t.wait(1200);

const s = JSON.parse(w.localStorage.getItem(storeKeyOf(w)) || "{}");
ok("provider is river", s.settings?.providerId === "river");
// The first model in the list is the one a provider switch selects. It moved
// from DeepSeek to Nemotron after DeepSeek produced garbage answers here.
ok(
  "the default model is one the proxy allows",
  ["nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4", "deepseek-ai/DeepSeek-V4.1-Flash"].includes(
    s.conversations?.[0]?.model,
  ),
  s.conversations?.[0]?.model,
);
ok(
  "Nemotron leads, since DeepSeek misbehaved",
  s.conversations?.[0]?.model === "nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4",
  s.conversations?.[0]?.model,
);

// Close the modal, then send a message so streamChat runs.
t.click(w.document.querySelector('.modal [aria-label="Close"]'));
await t.wait(300);

// Give the app a session so it does not bail out asking the user to sign in.
w.localStorage.setItem(
  "nocturne.session.v1",
  JSON.stringify({
    access_token: "test-token",
    refresh_token: "refresh",
    expires_at: Date.now() + 3_600_000,
    user: { id: "u1", email: "ripanrahayu02@gmail.com" },
  }),
);

t.calls.length = 0;
t.type("hello");
const send = w.document.querySelector(".composer .send-btn");
ok("send button exists", !!send);
if (send) t.click(send);
await t.wait(1500);

const urls = t.calls.map((c) => c.url);
const riverCall = urls.find((u) => u.includes("/api/river"));

ok("a request was made to the proxy", !!riverCall, urls.join(" | ").slice(0, 200));
ok("the path is exactly /api/river", /^[^?]*\/api\/river$/.test(riverCall ?? ""), riverCall);
ok("it does not append /v1/chat/completions", !urls.some((u) => u.includes("/api/river/v1")));
ok("it does not call api.river.ai directly", !urls.some((u) => u.includes("api.river.ai")));

const post = t.calls.find((c) => c.url.includes("/api/river"));
ok("it is a POST", (post?.method ?? "GET").toUpperCase() === "POST", post?.method);
const authHeader = post?.headers?.authorization ?? post?.headers?.Authorization;
ok("it carries the session token", authHeader === "Bearer test-token", JSON.stringify(post?.headers ?? {}));
ok("no react errors", t.errors.length === 0, t.errors[0]);

const pass = t.checks.filter((c) => c.pass).length;
for (const c of t.checks) console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}${!c.pass && c.extra ? `  (${c.extra})` : ""}`);
console.log(`\n${pass}/${t.checks.length} passed`);
process.exit(pass === t.checks.length ? 0 : 1);
