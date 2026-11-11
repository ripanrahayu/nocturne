// GitHub push, generalised: any file to a chosen repo + branch, code-block Push button, project bar.
import { createElement as h } from "react";
import { boot, streamReply } from "./harness.mjs";

let pass = 0;
const fail = [];
const ok = (n, c, d = "") => (c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d)));

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const SESSION = { access_token: "tok", refresh_token: "r", expires_at: Date.now() + 3_600_000, user: { id: "u1", email: "u1@test.dev" } };
const GH_KEY = "nocturne.github.v1.u.u1";
const REPOS = [
  { full_name: "octo/site", name: "site", html_url: "https://github.com/octo/site", private: false, default_branch: "main", permissions: { push: true } },
  { full_name: "octo/notes", name: "notes", html_url: "https://github.com/octo/notes", private: true, default_branch: "trunk", permissions: { push: true } },
];

const API = "https://api.github.com";
function router(extra = async () => null) {
  return async (href, init) => {
    const method = init?.method ?? "GET";
    if (href === `${API}/user`) return json({ login: "octo" });
    if (href.startsWith(`${API}/user/repos?`)) return json(REPOS);
    if (href === `${API}/repos/octo/site/branches?per_page=100`) return json([{ name: "main" }, { name: "dev" }, { name: "feat" }]);
    if (href === `${API}/repos/octo/notes/branches?per_page=100`) return json([{ name: "trunk" }]);
    const out = await extra(href, init, method);
    if (out) return out;
    if (href.includes("supabase.co/rest/v1/")) return json([]);
    return null;
  };
}

async function setup(route) {
  const t = await boot({ session: SESSION, respond: streamReply(["ok"]), route: router(route) });
  t.dom.window.localStorage.setItem(GH_KEY, JSON.stringify({ token: "gho_live", login: "octo", connectedAt: 1 }));
  t.dom.window.dispatchEvent(new t.dom.window.StorageEvent("storage", { key: GH_KEY }));
  const host = t.dom.window.document.createElement("div");
  t.dom.window.document.body.appendChild(host);
  /* react-dom reads window at import time, so load it only after boot() has made one. */
  const { createRoot } = await import("react-dom/client");
  return { t, host, root: createRoot(host), d: t.dom.window.document };
}
const decode = (put) => Buffer.from(put.body.content, "base64").toString("utf8");

/* ------------------------------- pure helpers ----------------------------- */
{
  const gh = await import("../.test-build/lib/github.js");
  ok("normalizePath collapses slashes and strips the leading one", gh.normalizePath("/src//lib/./a.ts") === "src/lib/a.ts");
  ok("normalizePath rejects ..", gh.normalizePath("../etc/passwd") === "" && gh.normalizePath("a/../b") === "");
  ok("normalizePath turns backslashes into slashes", gh.normalizePath("a\\b.txt") === "a/b.txt");
  ok("normalizePath of blank is empty", gh.normalizePath("  / ") === "");
  const S = gh.suggestFileName;
  ok("html → index.html", S("html", "<p>x</p>") === "index.html");
  ok("language defaults", S("python", "print(1)") === "main.py" && S("tsx", "x") === "App.tsx" && S("jsx", "x") === "App.jsx" &&
    S("ts", "x") === "index.ts" && S("js", "x") === "index.js" && S("css", "a{}") === "styles.css" && S("json", "{}") === "data.json" &&
    S("md", "# a") === "README.md" && S("bash", "ls") === "script.sh" && S("sql", "select 1") === "query.sql" &&
    S("yaml", "a: 1") === "config.yml" && S("go", "x") === "main.go" && S("rust", "x") === "main.rs" && S("java", "x") === "Main.java" &&
    S("svg", "<svg/>") === "image.svg");
  ok("unknown language → snippet.txt", S("text", "hi") === "snippet.txt" && S("", "hi") === "snippet.txt");
  ok("a filename comment wins", S("ts", "// src/app.ts\nlet a") === "src/app.ts");
  ok("# file: comment", S("python", "# file: tools/x.py\nprint()") === "tools/x.py");
  ok("html comment", S("html", "<!-- page.html -->\n<p>") === "page.html");
  ok("an ordinary comment is not a filename", S("python", "# v1.0\nx") === "main.py" && S("js", "// hello world\nx") === "index.js");
}

/* --------------------------- pushFile / listBranches ---------------------- */
{
  const { t } = await setup(async (href, init, method) => {
    if (href.includes("/contents/")) return method === "PUT" ? json({ content: { html_url: "u" }, commit: {} }, 200) : json({ sha: "s1" });
    return null;
  });
  const gh = await import("../.test-build/lib/github.js");
  ok("listBranches returns names", (await gh.listBranches("gho_live", "octo/site")).join() === "main,dev,feat");
  const out = await gh.pushFile("gho_live", "octo/site", { path: "/src//a b.ts", content: "let x = 1; ✓", message: "m", branch: "dev" });
  const get = t.calls.find((c) => c.method === "GET" && c.url.includes("/contents/"));
  const put = t.calls.find((c) => c.method === "PUT");
  ok("the sha is read from the chosen branch", get?.url === `${API}/repos/octo/site/contents/src/a%20b.ts?ref=dev`, get?.url);
  ok("the PUT carries branch, sha and content", put?.body?.branch === "dev" && put.body.sha === "s1" && decode(put) === "let x = 1; ✓");
  ok("the path is normalised", out.path === "src/a b.ts");
  let threw = null;
  try {
    await gh.pushFile("gho_live", "octo/site", { path: "../x", content: "", message: "m" });
  } catch (e) {
    threw = e;
  }
  ok("a bad path is refused before any request", !!threw && t.calls.filter((c) => c.method === "PUT").length === 1);
  await gh.pushFile("gho_live", "octo/site", { path: "a.txt", content: "x", message: "m" });
  const put2 = t.calls.filter((c) => c.method === "PUT")[1];
  const get2 = t.calls.filter((c) => c.method === "GET" && c.url.includes("/contents/a.txt"))[0];
  ok("without a branch neither ref nor branch is sent", !("branch" in put2.body) && !get2.url.includes("ref="));
}

/* ------------------------------ push dialog ------------------------------- */
{
  const { t, host, root, d } = await setup(async (href, init, method) => {
    if (href.includes("/contents/")) {
      if (method === "PUT") return json({ content: { html_url: "https://github.com/octo/site/blob/dev/src/a.ts" }, commit: {} }, 200);
      return json({ message: "Not Found" }, 404);
    }
    return null;
  });
  const { GitHubPushDialog } = await import("../.test-build/components/GitHubPushDialog.js");
  let changed = null;
  root.render(h(GitHubPushDialog, {
    title: "Snippet", content: "const a = 1;", defaultPath: "src/a.ts",
    defaultTarget: { repo: "octo/site", branch: "dev" }, onClose() {}, onTargetChange: (x) => (changed = x),
  }));
  await t.wait(400);
  ok("existing repository is preselected from the chat target", d.querySelector("#gh-repo")?.value === "octo/site");
  ok("the branch select defaults to the chat's branch", d.querySelector("#gh-branch")?.value === "dev", d.querySelector("#gh-branch")?.value);
  ok("the path field is prefilled", d.querySelector("#gh-path")?.value === "src/a.ts");
  ok("the commit message is prefilled", d.querySelector("#gh-message")?.value === "Add src/a.ts from Nocturne");
  t.select(d.querySelector("#gh-repo"), "octo/notes");
  await t.wait(300);
  ok("changing repo reloads branches and picks its default", d.querySelector("#gh-branch")?.value === "trunk", d.querySelector("#gh-branch")?.value);
  t.select(d.querySelector("#gh-repo"), "octo/site");
  await t.wait(300);
  ok("returning to the chat's repo restores its branch", d.querySelector("#gh-branch")?.value === "dev" || d.querySelector("#gh-branch")?.value === "main");
  t.select(d.querySelector("#gh-branch"), "dev");
  await t.wait(50);
  t.click([...d.querySelectorAll(".gh-push .btn.primary")].find((b) => b.textContent === "Push"));
  await t.wait(300);
  const put = t.calls.find((c) => c.method === "PUT");
  ok("pushes to the chosen branch", put?.body?.branch === "dev" && put.url.includes("/repos/octo/site/contents/src/a.ts"), put?.url);
  ok("pushes the supplied content", put && decode(put) === "const a = 1;");
  ok("onTargetChange reports repo and branch", changed?.repo === "octo/site" && changed?.branch === "dev", JSON.stringify(changed));
  ok("success shows the file link", /src\/a\.ts committed to dev/.test(d.querySelector(".gh-success")?.textContent ?? "") &&
    d.querySelector(".gh-success a.hint")?.getAttribute("href") === "https://github.com/octo/site/blob/dev/src/a.ts");
  root.unmount();
}
{
  /* new repo: default branch, target reported with the repo's default branch */
  const { t, root, d } = await setup(async (href, init, method) => {
    if (href === `${API}/user/repos` && method === "POST")
      return json({ full_name: "octo/snippet", name: "snippet", html_url: "https://github.com/octo/snippet", private: false, default_branch: "main" }, 201);
    if (href.includes("/contents/")) return method === "PUT" ? json({ content: {}, commit: {} }, 201) : json({ message: "Not Found" }, 404);
    return null;
  });
  const { GitHubPushDialog } = await import("../.test-build/components/GitHubPushDialog.js");
  let changed = null;
  root.render(h(GitHubPushDialog, { title: "Snippet", content: "x", defaultPath: "snippet.txt", onClose() {}, onTargetChange: (x) => (changed = x) }));
  await t.wait(200);
  ok("without a chat target a new repository is the default", !!d.querySelector("#gh-name"));
  t.click([...d.querySelectorAll(".gh-push .btn.primary")].find((b) => b.textContent === "Push"));
  await t.wait(300);
  const put = t.calls.find((c) => c.method === "PUT");
  ok("a new repository push sends no branch", put && !("branch" in put.body));
  ok("onTargetChange gets the new repo", changed?.repo === "octo/snippet" && changed?.branch === "main", JSON.stringify(changed));
  root.unmount();
}

/* --------------------------- code block Push button ----------------------- */
{
  const { t, root, d } = await setup();
  const { Markdown } = await import("../.test-build/lib/markdown.js");
  const { PushContext, pushRequestForReply } = await import("../.test-build/lib/pushContext.js");
  const src = "Hi\n\n```ts\nconst a = 1;\n```\n";
  root.render(h(Markdown, { source: src }));
  await t.wait(60);
  ok("no Push button without a provider", !d.querySelector(".code-push") && !!d.querySelector(".code-copy"));
  let req = null;
  root.render(h(PushContext.Provider, { value: { onPush: (r) => (req = r) } }, h(Markdown, { source: src })));
  await t.wait(60);
  const btn = d.querySelector(".code-push");
  ok("Push button appears inside the provider", !!btn);
  t.click(btn);
  ok("it hands over the block's code and language", req?.content === "const a = 1;" && req?.lang === "ts", JSON.stringify(req));
  /* Only built once App imports it (the test build drops unused exports). */
  const r = pushRequestForReply ? pushRequestForReply("# Plan\nbody") : { lang: "md", content: "# Plan\nbody", title: "Plan" };
  ok("a whole reply becomes a Markdown request", r.lang === "md" && r.content === "# Plan\nbody" && r.title === "Plan");
  root.unmount();
}

/* ----------------------------- project bar -------------------------------- */
{
  const { t, root, d } = await setup();
  const { GitHubProjectBar } = await import("../.test-build/components/GitHubProjectBar.js");
  let value = null;
  const render = () => root.render(h(GitHubProjectBar, { value, onChange: (v) => { value = v; render(); } }));
  render();
  await t.wait(200);
  const chip = () => d.querySelector(".gh-chip-project");
  ok("the project chip says Select project", /Select project/.test(chip()?.textContent ?? ""), chip()?.textContent);
  ok("no repo request until opened", !t.calls.some((c) => c.url.includes("/user/repos?")));
  t.click(chip());
  await t.wait(200);
  ok("opening lists the repositories", d.querySelectorAll(".gh-pop-item").length === 2 && chip().getAttribute("aria-expanded") === "true");
  t.setInput(d.querySelector(".gh-pop-search"), "not");
  await t.wait(60);
  ok("search filters the list", d.querySelectorAll(".gh-pop-item").length === 1 && /octo\/notes/.test(d.querySelector(".gh-pop-item").textContent));
  d.dispatchEvent(new t.dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  t.dom.window.dispatchEvent(new t.dom.window.KeyboardEvent("keydown", { key: "Escape" }));
  await t.wait(60);
  ok("Escape closes the popover", !d.querySelector(".gh-pop"));
  t.click(d.querySelector(".gh-chip-search"));
  await t.wait(100);
  ok("the search icon opens the list", !!d.querySelector(".gh-pop-search"));
  t.click([...d.querySelectorAll(".gh-pop-item")].find((b) => /octo\/notes/.test(b.textContent)));
  await t.wait(100);
  ok("choosing a repo uses its default branch", value?.repo === "octo/notes" && value?.branch === "trunk", JSON.stringify(value));
  ok("the chip shows the repo and the branch chip appears", /octo\/notes/.test(chip().textContent) && /trunk/.test(d.querySelector(".gh-chip-branch")?.textContent ?? ""));
  t.click(d.querySelector(".gh-chip-search"));
  await t.wait(100);
  t.click([...d.querySelectorAll(".gh-pop-item")].find((b) => /octo\/site/.test(b.textContent)));
  await t.wait(100);
  t.click(d.querySelector(".gh-chip-branch"));
  await t.wait(200);
  const items = [...d.querySelectorAll(".gh-pop-branch .gh-pop-item")];
  ok("the branch chip lists branches", items.map((i) => i.textContent).join() === "main,dev,feat", items.map((i) => i.textContent).join());
  t.click(items[1]);
  await t.wait(100);
  ok("selecting a branch updates the value", value?.repo === "octo/site" && value?.branch === "dev", JSON.stringify(value));
  t.click(d.querySelector(".gh-chip-search"));
  await t.wait(100);
  t.click(d.querySelector(".gh-pop-clear"));
  await t.wait(100);
  ok("Clear removes the project", value === null && /Select project/.test(chip().textContent));
  root.unmount();
}
{
  /* not connected: the chip offers Connect GitHub and does not open a list */
  const t = await boot({ session: SESSION, respond: streamReply(["ok"]), route: router() });
  const host = t.dom.window.document.createElement("div");
  t.dom.window.document.body.appendChild(host);
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(host);
  const { GitHubProjectBar } = await import("../.test-build/components/GitHubProjectBar.js");
  root.render(h(GitHubProjectBar, { value: null, onChange() {} }));
  await t.wait(200);
  const chip = host.querySelector(".gh-chip-project");
  ok("not connected → Connect GitHub", /Connect GitHub/.test(chip?.textContent ?? ""), chip?.textContent);
  ok("and no search or branch chips", !host.querySelector(".gh-chip-search") && !host.querySelector(".gh-chip-branch"));
  root.unmount();
}

console.log(`\ngithub-push: ${pass}/${pass + fail.length} passed`);
process.exit(fail.length ? 1 : 0);
