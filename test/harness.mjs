// Shared jsdom harness for the Nocturne UI tests.
import { JSDOM } from "jsdom";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

let bootCount = 0;
const BUILD_DIR = fileURLToPath(new URL("../.test-build", import.meta.url));

/** The account workspace tests run as; its data lives under its own store key. */
export const TEST_SESSION = {
  access_token: "test-token",
  refresh_token: "test-refresh",
  expires_at: Date.now() + 24 * 3_600_000,
  user: { id: "test-user", email: "tester@test.dev" },
};

/** The store the signed-in account (or the signed-out scope) reads and writes. */
export function storeKeyOf(w) {
  try {
    const id = JSON.parse(w.localStorage.getItem("nocturne.session.v1") || "null")?.user?.id;
    return id ? `nocturne.store.v1.u.${id}` : "nocturne.store.v1";
  } catch {
    return "nocturne.store.v1";
  }
}
export const readStore = (w) => JSON.parse(w.localStorage.getItem(storeKeyOf(w)) || "{}");

export async function boot({ respond, storage, route, hash, login, session, narrow, lang, home, local, path: startPath = "/" } = {}) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: "http://localhost:5173" + startPath + (hash ? "#" + hash : ""),
    pretendToBeVisual: true,
  });

  if (narrow) {
    dom.window.matchMedia = (q) => ({
      matches: /max-width/.test(q),
      media: q,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    });
  }

  // confirm() is read off the global scope by the app, and jsdom's version
  // always answers false. Default to "yes" so tests exercise the real path;
  // a test that cares can replace it.
  dom.window.confirm = () => true;
  globalThis.confirm = dom.window.confirm;

  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator, configurable: true });
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Element = dom.window.Element;
  globalThis.Node = dom.window.Node;
  globalThis.Event = dom.window.Event;
  globalThis.KeyboardEvent = dom.window.KeyboardEvent;
  globalThis.MouseEvent = dom.window.MouseEvent;
  globalThis.getComputedStyle = dom.window.getComputedStyle;
  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.FileReader = dom.window.FileReader;
  globalThis.Blob = dom.window.Blob;
  globalThis.ReadableStream = globalThis.ReadableStream ?? dom.window.ReadableStream;
  globalThis.URL.createObjectURL = () => "blob:fake";
  globalThis.URL.revokeObjectURL = () => {};

  if (storage) dom.window.localStorage.setItem("nocturne.store.v1", JSON.stringify(storage));
  /*
   * The interface language must be set before the app first renders.
   *
   * i18n holds the current language in module state and reads it once at
   * startup. Vite inlines the module into main.js but emits a separate copy in
   * lib/i18n.js, so calling setLang() on the imported copy from a test changed
   * a different variable than the one the app reads — the tests that did this
   * were passing by accident and broke the moment anything depended on them.
   * Seeding localStorage is the one route both copies agree on.
   */
  if (lang) dom.window.localStorage.setItem("nocturne.lang.v1", lang);
  // Any other keys a test needs on the device before the app starts.
  for (const [k, v] of Object.entries(local ?? {})) dom.window.localStorage.setItem(k, v);

  /*
   * There is no way into the app without an account, so tests that exercise
   * the workspace (chat, branching, presets) start signed in as TEST_SESSION.
   * Tests that DO care about the front door pass { login: true }; a test that
   * needs a particular account passes its own `session`.
   */
  const activeSession = session ?? (login ? null : TEST_SESSION);
  if (activeSession) dom.window.localStorage.setItem("nocturne.session.v1", JSON.stringify(activeSession));
  /*
   * The home dashboard opens once per tab after sign-in. Workspace tests want
   * the chat straight away; a test about the dashboard passes { home: true }.
   */
  if (!home) dom.window.sessionStorage.setItem("nocturne.home.seen.v1", "1");

  // Use the jsdom realm's Response so .text()/.json() behave inside it.
  globalThis.Response = dom.window.Response ?? globalThis.Response;
  globalThis.Headers = dom.window.Headers ?? globalThis.Headers;
  globalThis.Request = dom.window.Request ?? globalThis.Request;

  const enc = new TextEncoder();
  const calls = [];
  // Keep the real fetch: tests that talk to a live server must not be
  // swallowed by the fake SSE responder.
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const href = String(url);
    let parsed = null;
    try {
      parsed = init?.body ? JSON.parse(init.body) : null;
    } catch {
      parsed = null;
    }
    calls.push({ url: href, body: parsed, method: init?.method ?? "GET", headers: init?.headers });

    // A test-supplied router wins over everything.
    if (route) {
      const handled = await route(href, init, parsed);
      if (handled) return handled;
    }
    /*
     * Answer the auth settings probe locally.
     *
     * The app reads `/auth/v1/settings` once at startup to learn whether Google
     * sign-in and sign-up are available. Letting it reach the real Supabase
     * project made every boot depend on a live network round trip: tests got
     * slower, and ones with a fixed `wait(500)` started failing because the
     * settings response landed after the assertion. A test suite that needs
     * internet to pass is a test suite that fails in a tunnel.
     *
     * The body is the real shape, and a test that cares can override it through
     * `route` above, which runs first.
     */
    if (href.includes("/auth/v1/settings")) {
      return new Response(
        JSON.stringify({
          external: { email: true, google: false },
          disable_signup: false,
          mailer_autoconfirm: true,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    // Anything not aimed at the fake model endpoint goes to the real network.
    if (!href.includes("anthropic.com") && !href.includes("openai.com") && !href.includes("localhost:11434")) {
      /*
       * Every test now runs signed in, so sync talks to the (mock) Supabase
       * project. Answer it with an empty account instead of a DNS failure.
       */
      if (/^https:\/\/mock\.supabase\.co\//.test(href)) {
        const u = new URL(href);
        if (u.pathname.startsWith("/rest/v1/")) return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
        if (u.pathname === "/auth/v1/user") {
          return new Response(JSON.stringify({ id: "test-user", identities: [{ provider: "email" }] }), { status: 200 });
        }
        return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
      }
      return realFetch(url, init);
    }
    return respond(enc, init, calls.length);
  };
  dom.window.fetch = globalThis.fetch;

  const errors = [];
  console.error = (...a) => {
    const m = a.join(" ");
    if (m.includes("not wrapped in act") || m.includes("ReactDOMTestUtils")) return;
    errors.push(m);
  };
  console.warn = () => {};

  // Cache-bust so a test may boot several times in one process. The build
  // keeps one file per module, and Node caches each by resolved path, so a
  // query on main.js alone would skip dependency side effects (e.g. the
  // OAuth-redirect consumer). Import every boot from its own copy instead,
  // kept inside the repo so bare imports still resolve against node_modules.
  const bootDir = path.join(BUILD_DIR, "..", ".test-boots", `${process.pid}-${++bootCount}`);
  fs.cpSync(BUILD_DIR, bootDir, { recursive: true });
  await import(pathToFileURL(path.join(bootDir, "main.js")).href);
  await new Promise((r) => setTimeout(r, 400));

  const root = document.getElementById("root");
  const checks = [];
  const ok = (name, cond, extra = "") => checks.push({ name, pass: !!cond, extra });

  const api = {
    dom, root, errors, calls, checks, ok,
    text: () => root.textContent ?? "",
    wait: (ms) => new Promise((r) => setTimeout(r, ms)),
    type(text) {
      const ta = document.querySelector(".composer textarea");
      const set = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value").set;
      set.call(ta, text);
      ta.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    },
    setInput(el, value) {
      const set = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set;
      set.call(el, value);
      el.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    },
    /** <select> needs the prototype setter and a change event, or React never sees it. */
    select(el, value) {
      const set = Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, "value").set;
      set.call(el, value);
      el.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    },
    /**
     * Fill a textarea the way a person does.
     *
     * React keeps its own copy of every controlled field value in
     * `_valueTracker`. Writing through the prototype setter leaves that copy
     * stale, and React then decides the input event changed nothing and drops
     * it — the field looks filled in the DOM while the component state still
     * holds the old text. Clearing the tracker first is what makes the event
     * real. Without this, editing a message appeared to do nothing.
     */
    setArea(el, value) {
      const tracker = el._valueTracker;
      if (tracker) tracker.setValue("");
      const set = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value").set;
      set.call(el, value);
      el.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    },
    click(el) {
      el.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true }));
    },
    /** Move the signed-out screens to a route, the way the browser's history would. */
    async goTo(path) {
      dom.window.history.pushState(null, "", path);
      dom.window.dispatchEvent(new dom.window.PopStateEvent("popstate"));
      await new Promise((r) => setTimeout(r, 60));
    },
    /** Sign in through the real /masuk form. */
    async signIn(email, password, waitMs = 1200) {
      if (!dom.window.document.querySelector(".login-form")) await this.goTo("/masuk");
      const d = dom.window.document;
      this.setInput(d.querySelector('.login-field input[type="email"]'), email);
      this.setInput(d.querySelector(".login-field .secret-input input"), password);
      await new Promise((r) => setTimeout(r, 40));
      this.click(d.querySelector(".login-submit"));
      await new Promise((r) => setTimeout(r, waitMs));
    },
    byText(selector, text) {
      return Array.from(document.querySelectorAll(selector)).find((e) => e.textContent?.includes(text));
    },
    store() {
      const raw = dom.window.localStorage.getItem(storeKeyOf(dom.window));
      if (!raw) return null;
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    },
    report() {
      let failed = 0;
      for (const c of checks) {
        if (!c.pass) failed++;
        console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}${!c.pass && c.extra ? `  (${c.extra})` : ""}`);
      }
      console.log(`\n${checks.length - failed}/${checks.length} passed`);
      return failed;
    },
  };
  return api;
}

export function streamReply(chunks, inputTokens = 10, outputTokens = 6) {
  return (enc) => {
    const lines = [
      `data: {"type":"message_start","message":{"usage":{"input_tokens":${inputTokens}}}}`,
      "",
      ...chunks.flatMap((t) => [
        `data: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: t } })}`,
        "",
      ]),
      `data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":${outputTokens}}}`,
      "",
    ].join("\n");
    return new Response(
      new ReadableStream({ start(c) { c.enqueue(enc.encode(lines)); c.close(); } }),
      { status: 200, headers: { "content-type": "text/event-stream" } },
    );
  };
}
