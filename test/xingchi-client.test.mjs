/**
 * The Xingchi provider must call exactly /api/xingchi, with the session
 * token as Authorization and the user's own Xingchi key in x-xingchi-key.
 *
 * The first version of a proxy provider appended /v1/chat/completions to the
 * base URL, producing /api/river/v1/chat/completions. Vercel's SPA rewrite
 * answered that with the index.html, and the browser reported a 405 on a
 * POST. None of the proxy tests caught it because the proxy itself was fine;
 * the client built the wrong URL. So these tests assert the URL — and the
 * two headers, which must never be swapped — that is actually requested.
 */
import { boot, streamReply, storeKeyOf } from "./harness.mjs";

const t = await boot({
  respond: streamReply(["ok"]),
  // The harness only fakes the big providers; /api/xingchi would otherwise reach
  // the real network. Answer it here so the URL and headers can be inspected.
  route: async (href) => {
    if (!href.includes("/api/xingchi")) return null;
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
setter.call(sel, "xingchi");
sel.dispatchEvent(new w.Event("change", { bubbles: true }));
await t.wait(1200);

const s = JSON.parse(w.localStorage.getItem(storeKeyOf(w)) || "{}");
ok("provider is xingchi", s.settings?.providerId === "xingchi");
// The first model in the list is the one a provider switch selects.
ok(
  "the default model is gpt-6.1-sol",
  s.conversations?.[0]?.model === "gpt-6.1-sol",
  s.conversations?.[0]?.model,
);

// The key field appears because the provider needs one. Type the test key
// into it the way a user would, so the store — not just the DOM — holds it.
const keyInput = w.document.querySelector('.modal input[type="password"]');
ok("key field exists", !!keyInput);
if (keyInput) {
  const inputSetter = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, "value").set;
  inputSetter.call(keyInput, "sk-xingchi-test");
  keyInput.dispatchEvent(new w.Event("input", { bubbles: true }));
  await t.wait(1200);
}
const s2 = JSON.parse(w.localStorage.getItem(storeKeyOf(w)) || "{}");
ok("key is stored per provider", s2.settings?.keys?.xingchi === "sk-xingchi-test");

// Close the modal, then send a message so streamChat runs.
t.click(w.document.querySelector('.modal [aria-label="Close"]'));
await t.wait(300);

t.calls.length = 0;
t.type("hello");
const send = w.document.querySelector(".composer .send-btn");
ok("send button exists", !!send);
if (send) t.click(send);
await t.wait(1500);

const urls = t.calls.map((c) => c.url);
const xingchiCall = urls.find((u) => u.includes("/api/xingchi"));

ok("a request was made to the proxy", !!xingchiCall, urls.join(" | ").slice(0, 200));
ok("the path is exactly /api/xingchi", /^[^?]*\/api\/xingchi$/.test(xingchiCall ?? ""), xingchiCall);
ok("it does not append /v1/chat/completions", !urls.some((u) => u.includes("/api/xingchi/v1")));
ok("it does not call api.xingchiapi.com directly", !urls.some((u) => u.includes("xingchiapi.com")));

const post = t.calls.find((c) => c.url.includes("/api/xingchi"));
ok("it is a POST", (post?.method ?? "GET").toUpperCase() === "POST", post?.method);
const headers = post?.headers ?? {};
const authHeader = headers.authorization ?? headers.Authorization;
// The session token is the harness's own TEST_SESSION; read it rather than
// hardcoding it, so the check survives a change to the fixture.
const sessionToken = JSON.parse(w.localStorage.getItem("nocturne.session.v1") || "{}").access_token;
ok("it carries the session token", authHeader === `Bearer ${sessionToken}`, JSON.stringify(headers));
const keyHeader = headers["x-xingchi-key"] ?? headers["X-Xingchi-Key"];
ok("it carries the Xingchi key in its own header", keyHeader === "sk-xingchi-test", JSON.stringify(headers));
ok(
  "the session token is not sent as the Xingchi key",
  keyHeader !== "test-access-token",
  JSON.stringify(headers),
);
ok("the model sent is gpt-6.1-sol", post?.body?.model === "gpt-6.1-sol", String(post?.body?.model));
ok("no react errors", t.errors.length === 0, t.errors[0]);

const pass = t.checks.filter((c) => c.pass).length;
for (const c of t.checks) console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}${!c.pass && c.extra ? `  (${c.extra})` : ""}`);
console.log(`\n${pass}/${t.checks.length} passed`);
process.exit(pass === t.checks.length ? 0 : 1);
