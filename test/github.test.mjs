// GitHub: connect, disconnect, expired token, and pushing an artifact as index.html.
import { JSDOM } from "jsdom";
import { boot, streamReply } from "./harness.mjs";

let pass = 0;
const fail = [];
const ok = (n, c, d = "") => (c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d)));

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const jwt = (sub) =>
  `x.${Buffer.from(JSON.stringify({ sub, email: `${sub}@test.dev`, exp: 9999999999 })).toString("base64url")}.sig`;
const SESSION = { access_token: "tok", refresh_token: "r", expires_at: Date.now() + 3_600_000, user: { id: "u1", email: "u1@test.dev" } };
const GH_KEY = "nocturne.github.v1.u.u1";
const HTML = "<!doctype html><html><head><title>Kalkulator Sederhana</title></head><body><h1>Halo ✓</h1></body></html>";

/* Written after boot, so announced the way another tab would. */
function setToken(t, value) {
  t.dom.window.localStorage.setItem(GH_KEY, value);
  t.dom.window.dispatchEvent(new t.dom.window.StorageEvent("storage", { key: GH_KEY }));
}

/* Keep the signed-in session's sync off the network. */
const quietSupabase = (route) => async (href, init, body) => {
  const out = await route(href, init, body);
  if (out) return out;
  if (href.includes("supabase.co/rest/v1/")) return json([]);
  return null;
};

/* ------------------------------- pure helpers ----------------------------- */
{
  const gh = await import("../.test-build/lib/github.js");
  ok("repo names come from the title", gh.repoNameFrom("Kalkulator Sederhana") === "kalkulator-sederhana");
  ok("accents and symbols are cleaned", gh.repoNameFrom("Daftar Belanja: Café & Co!") === "daftar-belanja-cafe-co");
  ok("an empty title still gives a name", gh.repoNameFrom("✓✓") === "nocturne-artifact");
  ok("base64 is UTF-8 safe", Buffer.from(gh.toBase64("Halo ✓ — é"), "base64").toString("utf8") === "Halo ✓ — é");
}

/* -------------------- the OAuth return keeps only a connect --------------- */
async function consume(intent, hash) {
  const dom = new JSDOM("<!doctype html><body></body>", { url: `http://localhost:5173/#${hash}` });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  if (intent) dom.window.sessionStorage.setItem("nocturne.oauth.intent.v1", intent);
  const sb = await import(`../.test-build/lib/supabase.js?${Math.random()}`);
  const out = sb.consumeOAuthRedirect();
  return { dom, out };
}
{
  const hash = `access_token=${jwt("u9")}&refresh_token=r&expires_in=3600&provider_token=gho_secret`;
  const a = await consume("github-connect", hash);
  const saved = JSON.parse(a.dom.window.localStorage.getItem("nocturne.github.v1.u.u9") || "null");
  ok("a GitHub connect stores the token for that user", saved?.token === "gho_secret");
  ok("the session is still the same user", a.out?.user?.id === "u9");
  ok("the token is gone from the address bar", !a.dom.window.location.hash.includes("gho_secret"));
  ok("the intent is used once", a.dom.window.sessionStorage.getItem("nocturne.oauth.intent.v1") === null);

  const b = await consume("google", hash);
  ok("a Google sign-in's provider token is not kept", b.dom.window.localStorage.getItem("nocturne.github.v1.u.u9") === null);
  const c = await consume("github-login", hash);
  ok("a GitHub sign-in (no repo scope) is not kept either", c.dom.window.localStorage.getItem("nocturne.github.v1.u.u9") === null);

  const d = await consume("github-connect", "error=access_denied&error_description=The+user+denied+access");
  ok("a refused connect is not reported as a sign-in error", d.out === null);
}

/* -------------------------- account panel: connect ------------------------ */
async function openAccount(t) {
  t.click(t.dom.window.document.querySelector(".account-btn"));
  await t.wait(250);
}
{
  const t = await boot({ session: SESSION, respond: streamReply(["ok"]), route: quietSupabase(async (href) => {
    if (href.includes("/auth/v1/user/identities/authorize")) return json({ msg: "Manual linking is disabled" }, 404);
    if (href.endsWith("/auth/v1/user")) return json({ id: "u1", identities: [{ provider: "email" }] });
    return null;
  }) });
  await openAccount(t);
  const d = t.dom.window.document;
  const btn = [...d.querySelectorAll(".gh-connect button")].find((b) => /Connect GitHub/.test(b.textContent));
  ok("a signed-in account offers Connect GitHub", !!btn);
  t.click(btn);
  await t.wait(300);
  const link = t.calls.find((c) => c.url.includes("/auth/v1/user/identities/authorize"));
  ok("connect links a GitHub identity to this account", !!link && /provider=github/.test(link.url));
  ok("it asks for repo access", /scopes=repo/.test(decodeURIComponent(link?.url ?? "")));
  ok("the request carries the user's session", /Bearer tok/.test(JSON.stringify(link?.headers ?? {})));
  ok("manual linking off is explained", /Allow manual linking/.test(d.querySelector(".gh-connect .gh-error")?.textContent ?? ""),
    d.querySelector(".gh-connect")?.textContent);
}
{
  // An account that signed up with GitHub signs in again with the repo scope instead.
  const t = await boot({ session: SESSION, respond: streamReply(["ok"]), route: quietSupabase(async (href) => {
    if (href.endsWith("/auth/v1/user")) return json({ id: "u1", identities: [{ provider: "github" }] });
    return null;
  }) });
  await openAccount(t);
  const d = t.dom.window.document;
  t.click([...d.querySelectorAll(".gh-connect button")].find((b) => /Connect GitHub/.test(b.textContent)));
  await t.wait(300);
  ok("a GitHub account does not try to link a second identity", !t.calls.some((c) => c.url.includes("/identities/authorize")));
  ok("the connect intent is remembered for the return", t.dom.window.sessionStorage.getItem("nocturne.oauth.intent.v1") === "github-connect");
  const sb = await import("../.test-build/lib/supabase.js");
  const { GITHUB_SCOPES } = await import("../.test-build/lib/github.js");
  const url = decodeURIComponent(sb.githubUrl("http://x/", GITHUB_SCOPES).replace(/\+/g, " "));
  ok("its re-authorize URL asks for the repo scope", /provider=github/.test(url) && /scopes=repo /.test(url), url);
  ok("plain GitHub sign-in asks for no repo access", !/repo/.test(decodeURIComponent(sb.githubUrl("http://x/"))));
}

/* ------------------- account panel: connected, disconnect, expired -------- */
{
  const t = await boot({ session: SESSION, respond: streamReply(["ok"]), route: quietSupabase(async (href, init) => {
    if (href === "https://api.github.com/user") return json({ login: "octo" });
    return null;
  }) });
  setToken(t, JSON.stringify({ token: "gho_live", login: null, connectedAt: 1 }));
  await openAccount(t);
  await t.wait(200);
  const d = t.dom.window.document;
  const panel = d.querySelector(".gh-connect")?.textContent ?? "";
  ok("the GitHub username is shown", panel.includes("@octo"), panel);
  ok("the token itself is never shown", !d.body.innerHTML.includes("gho_live"));
  const gh = t.calls.find((c) => c.url === "https://api.github.com/user");
  ok("the check sends the token to GitHub only", /Bearer gho_live/.test(JSON.stringify(gh?.headers ?? {})));
  t.click([...d.querySelectorAll(".gh-connect button")].find((b) => /Disconnect/.test(b.textContent)));
  await t.wait(60);
  ok("Disconnect forgets the token", t.dom.window.localStorage.getItem(GH_KEY) === null);
  ok("and offers Connect again", /Connect GitHub/.test(d.querySelector(".gh-connect")?.textContent ?? ""));
}
{
  const t = await boot({ session: SESSION, respond: streamReply(["ok"]), route: quietSupabase(async (href) => {
    if (href === "https://api.github.com/user") return json({ message: "Bad credentials" }, 401);
    return null;
  }) });
  setToken(t, JSON.stringify({ token: "gho_dead", login: "octo", connectedAt: 1 }));
  await openAccount(t);
  await t.wait(200);
  const txt = t.dom.window.document.querySelector(".gh-connect")?.textContent ?? "";
  ok("a rejected token says so", /expired or was revoked/.test(txt), txt);
  ok("and offers Reconnect", /Reconnect/.test(txt));
}

/* ------------------------------ push an artifact ------------------------- */
const convWithPage = () => ({
  currentId: "c1",
  presets: [],
  settings: { providerId: "anthropic", keys: { anthropic: "k" } },
  conversations: [{
    id: "c1", title: "T", createdAt: 1, updatedAt: 1, pinned: false, model: "m", systemPrompt: "",
    usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
    headId: "a1",
    messages: {
      q1: { id: "q1", role: "user", content: "buat kalkulator", createdAt: 1, parentId: null },
      a1: { id: "a1", role: "assistant", content: "```html\n" + HTML + "\n```", createdAt: 2, parentId: "q1" },
    },
  }],
});
async function openPush(route) {
  const t = await boot({ session: SESSION, storage: convWithPage(), respond: streamReply(["ok"]), route: quietSupabase(route) });
  setToken(t, JSON.stringify({ token: "gho_live", login: "octo", connectedAt: 1 }));
  const d = t.dom.window.document;
  t.click(d.querySelector(".artifact-btn"));
  await t.wait(80);
  t.click(d.querySelector(".gh-push-btn"));
  await t.wait(150);
  return { t, d };
}
const decodePut = (calls) => {
  const put = calls.find((c) => c.method === "PUT" && c.url.includes("/contents/index.html"));
  return { put, html: put ? Buffer.from(put.body.content, "base64").toString("utf8") : null };
};
{
  const { t, d } = await openPush(async (href, init) => {
    if (href === "https://api.github.com/user") return json({ login: "octo" });
    if (href === "https://api.github.com/user/repos" && init?.method === "POST")
      return json({ full_name: "octo/kalkulator-sederhana", name: "kalkulator-sederhana", html_url: "https://github.com/octo/kalkulator-sederhana", private: false, default_branch: "main" }, 201);
    if (href.includes("/contents/index.html") && (init?.method ?? "GET") === "GET") return json({ message: "Not Found" }, 404);
    if (href.includes("/contents/index.html") && init?.method === "PUT")
      return json({ content: { html_url: "https://github.com/octo/kalkulator-sederhana/blob/main/index.html" }, commit: {} }, 201);
    return null;
  });
  ok("the artifact has a Push to GitHub button", !!d.querySelector(".gh-push"));
  ok("the repo name comes from the artifact title", d.querySelector("#gh-name")?.value === "kalkulator-sederhana", d.querySelector("#gh-name")?.value);
  t.click([...d.querySelectorAll(".gh-push .btn.primary")].find((b) => b.textContent === "Push"));
  await t.wait(300);
  const create = t.calls.find((c) => c.method === "POST" && c.url === "https://api.github.com/user/repos");
  ok("a new repository is created", create?.body?.name === "kalkulator-sederhana" && create?.body?.private === false);
  const { put, html } = decodePut(t.calls);
  ok("index.html is committed to it", !!put && put.url.includes("/repos/octo/kalkulator-sederhana/contents/index.html"));
  ok("the committed file is the artifact", html?.includes("<title>Kalkulator Sederhana</title>") && html.includes("Halo ✓"), html?.slice(0, 80));
  ok("a new file sends no sha", put && !("sha" in put.body));
  const okBox = d.querySelector(".gh-success")?.textContent ?? "";
  ok("success is shown with the repo link", /Repository created/.test(okBox) &&
    d.querySelector(".gh-repo-link")?.getAttribute("href") === "https://github.com/octo/kalkulator-sederhana", okBox);
}
{
  const { t, d } = await openPush(async (href, init) => {
    if (href === "https://api.github.com/user") return json({ login: "octo" });
    if (href.startsWith("https://api.github.com/user/repos?"))
      return json([{ full_name: "octo/site", name: "site", html_url: "https://github.com/octo/site", private: true, default_branch: "main", permissions: { push: true } }]);
    if (href.endsWith("/repos/octo/site/branches?per_page=100")) return json([{ name: "main" }, { name: "dev" }]);
    if (href.includes("/contents/index.html") && (init?.method ?? "GET") === "GET") return json({ sha: "abc123" });
    if (href.includes("/contents/index.html") && init?.method === "PUT") return json({ content: {}, commit: {} });
    return null;
  });
  const radio = [...d.querySelectorAll(".gh-target")].find((l) => /Existing/.test(l.textContent)).querySelector("input");
  t.click(radio);
  await t.wait(200);
  ok("existing repositories are listed", d.querySelector("#gh-repo option")?.value === "octo/site");
  t.click([...d.querySelectorAll(".gh-push .btn.primary")].find((b) => b.textContent === "Push"));
  await t.wait(300);
  const { put } = decodePut(t.calls);
  ok("an existing index.html is updated with its sha", put?.body?.sha === "abc123" && put.url.includes("/repos/octo/site/"));
  ok("no repository is created", !t.calls.some((c) => c.method === "POST" && c.url.endsWith("/user/repos")));
  ok("success is shown", /index\.html committed/.test(d.querySelector(".gh-success")?.textContent ?? ""));
}
{
  const { t, d } = await openPush(async (href, init) => {
    if (href === "https://api.github.com/user") return json({ login: "octo" });
    if (href === "https://api.github.com/user/repos" && init?.method === "POST")
      return json({ message: "Repository creation failed.", errors: [{ message: "name already exists on this account" }] }, 422);
    return null;
  });
  t.click([...d.querySelectorAll(".gh-push .btn.primary")].find((b) => b.textContent === "Push"));
  await t.wait(250);
  ok("a taken name is explained", /already exists on your account/.test(d.querySelector(".gh-push .gh-error")?.textContent ?? ""));
}
{
  const { t, d } = await openPush(async (href, init) => {
    if (href === "https://api.github.com/user") return json({ login: "octo" });
    if (href === "https://api.github.com/user/repos" && init?.method === "POST") return json({ message: "Bad credentials" }, 401);
    return null;
  });
  t.click([...d.querySelectorAll(".gh-push .btn.primary")].find((b) => b.textContent === "Push"));
  await t.wait(250);
  const txt = d.querySelector(".gh-push")?.textContent ?? "";
  ok("a token rejected mid-push asks to reconnect", /expired or was revoked/.test(txt) && /Reconnect/.test(txt), txt);
}

console.log(`\ngithub: ${pass}/${pass + fail.length} passed`);
process.exit(fail.length ? 1 : 0);
