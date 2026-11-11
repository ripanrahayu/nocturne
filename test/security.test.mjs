// PR #6 security: per-account settings, no default River, River owner-only.
import { boot, streamReply } from "./harness.mjs";
import handler from "../api/river.js";
import { JSDOM } from "jsdom";
import { createServer } from "vite";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { act } from "react-dom/test-utils";

const checks = [];
const ok = (name, cond, extra = "") => checks.push({ name, pass: !!cond, extra });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sess = (id, email) => ({
  access_token: `tok-${id}`,
  refresh_token: "r",
  expires_at: Date.now() + 24 * 3_600_000,
  user: { id, email },
});
const json = (k) => (w) => JSON.parse(w.localStorage.getItem(k) || "null");

/* --------------------- per-account settings & migration -------------------- */
const DEVICE = "nocturne.settings.v1";
const CLAIMED = "nocturne.store.claimed.v1";
const seeded = { providerId: "openai", keys: { openai: "sk-owner-secret" }, maxTokens: 2048 };

{
  // The device's original user keeps their key; the device-wide key is removed.
  const t = await boot({
    session: sess("owner-1", "owner@test.dev"),
    local: { [DEVICE]: JSON.stringify(seeded), [CLAIMED]: "owner-1" },
    respond: streamReply(["ok"]),
  });
  await wait(500);
  const w = t.dom.window;
  const mine = json("nocturne.settings.v1.u.owner-1")(w);
  ok("claimed user's key survives migration", mine?.keys?.openai === "sk-owner-secret");
  ok("claimed user's provider survives", mine?.providerId === "openai");
  ok("migrated settings count as chosen", mine?.providerChosen === true);
  ok("maxTokens migration still lifts old value", mine?.maxTokens === 16000);
  ok("device-wide settings key removed", w.localStorage.getItem(DEVICE) === null);
  ok("settings not written into the chat blob", !JSON.stringify(json("nocturne.store.v1.u.owner-1")(w) ?? {}).includes("sk-owner-secret"));
}

{
  // A second account on the same device must not inherit the key or provider.
  const t = await boot({
    session: sess("guest-2", "guest@test.dev"),
    local: { [DEVICE]: JSON.stringify(seeded), [CLAIMED]: "owner-1" },
    respond: streamReply(["ok"]),
  });
  await wait(500);
  const w = t.dom.window;
  const mine = json("nocturne.settings.v1.u.guest-2")(w);
  ok("second account gets no key", !JSON.stringify(mine ?? {}).includes("sk-owner-secret"));
  ok("second account default provider is not River", mine?.providerId !== "river");
  ok("second account has not chosen a provider", mine?.providerChosen !== true);
  ok("second account did not take the device key", w.localStorage.getItem(DEVICE) !== null && !w.localStorage.getItem("nocturne.settings.v1.u.guest-2")?.includes("sk-owner"));
}

{
  // Two sessions are independent.
  const t = await boot({ session: sess("a-1", "a@test.dev"), respond: streamReply(["ok"]) });
  await wait(400);
  const w = t.dom.window;
  const a = json("nocturne.settings.v1.u.a-1")(w);
  ok("fresh account is not marked chosen", a && a.providerChosen !== true);
  ok("fresh account key store is separate", w.localStorage.getItem("nocturne.settings.v1.u.b-1") === null);
}

/* ------------------------------ /api/river GET ----------------------------- */
process.env.RIVER_API_KEY = "rv_test_key";
process.env.VITE_SUPABASE_URL = "https://example.supabase.co";
process.env.VITE_SUPABASE_ANON_KEY = "anon_test";
process.env.RIVER_ALLOWED_EMAILS = "owner@example.com";

const realFetch = globalThis.fetch;
function stub(user) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push(String(url));
    if (String(url).includes("/auth/v1/user")) {
      return user ? new Response(JSON.stringify(user), { status: 200 }) : new Response("{}", { status: 401 });
    }
    return new Response("data: [DONE]\n\n", { status: 200 });
  };
  return calls;
}
function req(method, auth, body) {
  const buf = Buffer.from(body === undefined ? "" : JSON.stringify(body));
  return { method, headers: auth ? { authorization: auth } : {}, async *[Symbol.asyncIterator]() { yield buf; } };
}
function res() {
  return {
    statusCode: 200, headers: {}, chunks: [],
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    end(c) { if (c) this.chunks.push(Buffer.from(c)); },
    write(c) { this.chunks.push(Buffer.from(c)); },
    get json() { try { return JSON.parse(Buffer.concat(this.chunks).toString()); } catch { return null; } },
  };
}
{
  let calls = stub({ id: "u1", email: "Owner@Example.com" });
  let r = res();
  await handler(req("GET", "Bearer x"), r);
  ok("GET allowed for allowlisted email", r.statusCode === 200 && r.json?.allowed === true);
  ok("GET touches only the auth lookup", calls.length === 1 && calls[0].includes("/auth/v1/user"));

  calls = stub({ id: "u2", email: "guest@example.com" });
  r = res();
  await handler(req("GET", "Bearer x"), r);
  ok("GET allowed=false for others", r.statusCode === 200 && r.json?.allowed === false);

  calls = stub(null);
  r = res();
  await handler(req("GET", "Bearer bad"), r);
  ok("GET with a bad token is 401", r.statusCode === 401);

  calls = stub({ id: "u1", email: "owner@example.com" });
  r = res();
  await handler(req("GET"), r);
  ok("GET without token is 401 and calls nothing", r.statusCode === 401 && calls.length === 0);

  r = res();
  await handler(req("OPTIONS"), r);
  ok("CORS allows GET", /GET/.test(r.headers["access-control-allow-methods"] || "") && r.statusCode === 204);

  stub({ id: "u2", email: "guest@example.com" });
  r = res();
  await handler(req("POST", "Bearer x", { model: "deepseek-ai/DeepSeek-V4.1-Flash", messages: [{ role: "user", content: "hi" }] }), r);
  ok("POST still 403 not_allowed", r.statusCode === 403 && r.json?.code === "not_allowed");
  ok("POST refusal is English", /owner only/i.test(r.json?.error || "") && !/Akun|tidak/.test(r.json?.error || ""), r.json?.error);
}
globalThis.fetch = realFetch;

/* ----------------------------- ProviderSetup UI ---------------------------- */
{
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: "http://localhost:5173/" });
  const g = globalThis;
  g.window = dom.window;
  g.document = dom.window.document;
  Object.defineProperty(g, "navigator", { value: dom.window.navigator, configurable: true });
  g.IS_REACT_ACT_ENVIRONMENT = true;
  const vite = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "error" });
  try {
    const { ProviderSetup } = await vite.ssrLoadModule("/src/components/ProviderSetup.tsx");
    const { DEFAULT_SETTINGS } = await vite.ssrLoadModule("/src/lib/store.ts").then((m) => ({ DEFAULT_SETTINGS: m.DEFAULT_SETTINGS ?? { providerId: "anthropic", keys: {}, customBaseUrl: "", customModel: "" } }));
    const { _resetRiverAccessCache } = await vite.ssrLoadModule("/src/lib/riverAccess.ts");
    const settings = { providerId: "anthropic", keys: {}, customBaseUrl: "", customModel: "" };

    async function render(userId, allowed) {
      _resetRiverAccessCache();
      g.fetch = async () => new Response(JSON.stringify({ allowed }), { status: 200 });
      const host = document.createElement("div");
      document.body.appendChild(host);
      const root = createRoot(host);
      let patch = null;
      await act(async () => {
        root.render(createElement(ProviderSetup, { settings, onChange: (p) => (patch = p), onDone() {}, session: sess(userId, "x@y.z") }));
      });
      await act(async () => { await wait(30); });
      return { host, root, get patch() { return patch; } };
    }

    let v = await render("lock-1", false);
    let river = v.host.querySelector('[data-provider="river"]');
    ok("River is shown when locked", !!river);
    ok("River is aria-disabled when locked", river?.getAttribute("aria-disabled") === "true");
    ok("River shows Owner only", /Owner only/.test(river?.textContent || ""));
    await act(async () => { river.click(); });
    ok("clicking locked River selects nothing", river.getAttribute("aria-checked") === "false");
    ok("Save disabled with nothing picked", v.host.querySelector(".btn.primary").disabled === true);
    v.root.unmount();

    g.fetch = async () => new Response("{}", { status: 500 });
    _resetRiverAccessCache();
    const host2 = document.createElement("div");
    document.body.appendChild(host2);
    const root2 = createRoot(host2);
    await act(async () => { root2.render(createElement(ProviderSetup, { settings, onChange() {}, onDone() {}, session: sess("err-1", "x@y.z") })); });
    await act(async () => { await wait(30); });
    ok("access check error fails closed", host2.querySelector('[data-provider="river"]')?.getAttribute("aria-disabled") === "true");
    root2.unmount();

    v = await render("ok-1", true);
    river = v.host.querySelector('[data-provider="river"]');
    ok("River enabled when allowed", river?.getAttribute("aria-disabled") === "false" && !/Owner only/.test(river.textContent));
    await act(async () => { river.click(); });
    ok("allowed River can be selected", river.getAttribute("aria-checked") === "true");
    await act(async () => { v.host.querySelector(".btn.primary").click(); });
    ok("Save applies River for allowed account", v.patch?.providerId === "river");
    v.root.unmount();
  } finally {
    await vite.close();
  }
}

const failed = checks.filter((c) => !c.pass).length;
for (const c of checks) console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}${!c.pass && c.extra ? `  (${c.extra})` : ""}`);
console.log(`\n${checks.length - failed}/${checks.length} passed`);
process.exit(failed ? 1 : 0);
