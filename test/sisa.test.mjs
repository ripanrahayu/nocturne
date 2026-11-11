// Tests for the second audit round: hero cards, Continue, token limit,
// artifacts, top bar, reply pills, Usage and the composer row.
import fs from "node:fs";
import { boot } from "./harness.mjs";
import { collectArtifacts, conversationArtifacts, titleFor } from "../.test-build/lib/artifact.js";
import {
  continuationPrompt,
  hasOpenFence,
  mergeContinuation,
} from "../.test-build/lib/continuation.js";

let pass = 0;
const fail = [];
const ok = (n, c, d = "") => (c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d)));
const src = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

/* OpenAI-style SSE, with a chosen finish_reason. */
function sse(enc, chunks, finish = "stop") {
  const lines = [
    ...chunks.map((c) => `data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`),
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: finish }] })}\n\n`,
    `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 20 } })}\n\n`,
    "data: [DONE]\n\n",
  ].join("");
  return new Response(
    new ReadableStream({ start(c) { c.enqueue(enc.encode(lines)); c.close(); } }),
    { status: 200, headers: { "content-type": "text/event-stream" } },
  );
}

const seed = (maxTokens = 16000) => ({
  currentId: "c1",
  conversations: [
    {
      id: "c1",
      title: "T",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: {},
      headId: null,
      model: "gpt-4o",
      systemPrompt: "",
      pinned: false,
      usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
    },
  ],
  presets: [],
  settings: {
    providerId: "openai",
    keys: { openai: "sk-test" },
    customBaseUrl: "",
    customModel: "",
    systemPrompt: "",
    temperature: 1,
    maxTokens,
    historyLimit: 20,
    streaming: true,
  },
});

/* ------------------------------ 6/7 artifacts ---------------------------- */
{
  const doc = (title, body = "<p>x</p>") =>
    `<!doctype html><html><head>${title ? `<title>${title}</title>` : ""}</head><body>${body}</body></html>`;
  const arts = collectArtifacts("m1", [
    { lang: "html", code: doc("Kalkulator") },
    { lang: "python", code: "def fetch_rows():\n    return []" },
    { lang: "text", code: "- [ ] langkah satu\n- [ ] langkah dua" },
    { lang: "markdown", code: "# Panduan\nIkuti langkah ini." },
    { lang: "svg", code: '<svg width="50" height="50"><circle r="20"/></svg>' },
  ]);
  ok("only previewable blocks become artifacts", arts.length === 2, arts.map((a) => a.kind).join(","));
  ok("html and svg are kept", arts[0].kind === "html" && arts[1].kind === "svg");
  ok("the title comes from <title>", arts[0].title === "Kalkulator", arts[0].title);
  ok("an untitled page is named from its heading", titleFor("html", doc("", "<h2>Daftar Belanja</h2>")) === "Daftar Belanja");
  ok("…or from its first words", titleFor("html", doc("", "<p>Halo dunia yang indah</p>")) === "Halo dunia yang indah");
  ok("ids come from the content, not the message", collectArtifacts("other", [{ lang: "html", code: doc("Kalkulator") }])[0].id === arts[0].id);

  const all = conversationArtifacts([
    { lang: "html", code: doc("Kalkulator"), messageId: "a" },
    { lang: "html", code: doc("Kalkulator"), messageId: "b" },
    { lang: "html", code: doc("", "<script>1</script>"), messageId: "b" },
    { lang: "html", code: doc("", "<script>2</script>"), messageId: "b" },
    { lang: "html", code: doc("Kalkulator", "<p>v2</p>"), messageId: "c" },
  ]);
  ok("identical documents are listed once", all.length === 4, String(all.length));
  ok("no tab is called Snippet", all.every((a) => !/snippet/i.test(a.title)), all.map((a) => a.title).join("|"));
  ok("titles are distinct", new Set(all.map((a) => a.title)).size === all.length, all.map((a) => a.title).join("|"));
  const hidden = conversationArtifacts([{ lang: "html", code: doc("Kalkulator"), messageId: "a" }], new Set([arts[0].id]));
  ok("a deleted artifact is left out", hidden.length === 0);
}

/* ---------------------------- 2/3 continuation --------------------------- */
{
  ok("an open fence is detected", hasOpenFence("a\n```js\nconst x = 1;\n"));
  ok("a closed fence is not", !hasOpenFence("a\n```js\nx\n```\n"));
  ok(
    "a repeated tail is trimmed",
    mergeContinuation("Halo dunia yang indah sekali", "yang indah sekali hari ini") === "Halo dunia yang indah sekali hari ini",
  );
  ok(
    "a reopened fence is dropped inside code",
    mergeContinuation("```py\nprint(1)\n", "```python\nprint(2)\n```") === "```py\nprint(1)\nprint(2)\n```",
  );
  ok("the prompt carries the tail", continuationPrompt("x".repeat(500) + "AKHIR", "id").includes("AKHIR"));
  ok("inside code the prompt says so", /blok kode/.test(continuationPrompt("```js\nx", "id")));
}

/* -------------------------- 3: default token limit ----------------------- */
{
  const store = src("src/lib/store.ts");
  ok("the default output limit matches the proxy", /maxTokens: 16000/.test(store));
  const app = await boot({ storage: seed(4096), lang: "id", respond: (enc) => sse(enc, ["ok"]) });
  app.type("halo");
  app.root.querySelector(".composer textarea").dispatchEvent(
    new app.dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
  );
  await app.wait(500);
  const sent = app.calls.find((c) => c.url.includes("openai.com"))?.body?.max_tokens;
  ok("a saved 4096 is lifted once", sent === 16000, String(sent));
  ok("the migration is remembered", app.dom.window.localStorage.getItem("nocturne.maxtokens.migrated.v1") === "1");
}

/* ------------------------------ 1: hero cards ---------------------------- */
{
  const app = await boot({ storage: seed(), lang: "id", respond: () => null });
  const cards = app.root.querySelectorAll(".starter");
  ok("the hero shows suggestion cards", cards.length === 4, String(cards.length));
  app.click(cards[0]);
  await app.wait(60);
  const ta = app.root.querySelector(".composer textarea");
  const first = ta.value;
  ok("a card fills the composer", first.length > 10, JSON.stringify(first));
  ok("the composer takes focus", app.dom.window.document.activeElement === ta);
  app.click(cards[1]);
  await app.wait(60);
  ok("a second card replaces, not stacks", ta.value.length > 10 && !ta.value.includes(first), JSON.stringify(ta.value));
}

/* ---------------------- 2: Continue sends a request ---------------------- */
{
  const replies = [
    { chunks: ["Paragraf yang terpotong di tengah kal"], finish: "length" },
    { chunks: ["imat ini. Selesai."], finish: "stop" },
  ];
  const app = await boot({
    storage: seed(),
    lang: "id",
    respond: (enc) => {
      const r = replies.shift() ?? { chunks: ["ok"] };
      return sse(enc, r.chunks, r.finish);
    },
  });
  app.type("tulis");
  app.root.querySelector(".composer textarea").dispatchEvent(
    new app.dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
  );
  await app.wait(700);
  const note = app.root.querySelector(".truncated-note");
  ok("a truncated reply explains itself", !!note && /batas token keluaran/.test(note.textContent), note?.textContent);
  const btn = app.root.querySelector(".continue-btn");
  ok("Continue is offered", !!btn);
  const before = app.calls.filter((c) => c.url.includes("openai.com")).length;
  app.click(btn);
  await app.wait(700);
  const modelCalls = app.calls.filter((c) => c.url.includes("openai.com"));
  ok("Continue sends a request", modelCalls.length === before + 1, `${before} -> ${modelCalls.length}`);
  const last = modelCalls.at(-1)?.body?.messages ?? [];
  ok("the request ends on a hidden user turn", last.at(-1)?.role === "user" && last.at(-2)?.role === "assistant");
  const text = app.root.querySelectorAll(".msg.assistant .assistant-body");
  ok(
    "the rest is appended to the same reply",
    /terpotong di tengah kalimat ini\. Selesai\./.test(text[text.length - 1]?.textContent ?? ""),
    text[text.length - 1]?.textContent,
  );
  ok("no extra user bubble appears", app.root.querySelectorAll(".user-bubble").length === 1);
  ok("the button goes away once finished", !app.root.querySelector(".continue-btn"));
}

/* ------------------- 3: auto-continue inside a code block ---------------- */
{
  const replies = [
    { chunks: ["Kode:\n\n```js\nconst a = 1;\n"], finish: "length" },
    { chunks: ["const b = 2;\n```\nSudah."], finish: "stop" },
  ];
  const app = await boot({
    storage: seed(),
    lang: "id",
    respond: (enc) => {
      const r = replies.shift() ?? { chunks: ["ok"] };
      return sse(enc, r.chunks, r.finish);
    },
  });
  app.type("kode");
  app.root.querySelector(".composer textarea").dispatchEvent(
    new app.dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
  );
  await app.wait(1500);
  const calls = app.calls.filter((c) => c.url.includes("openai.com")).length;
  ok("a reply cut inside code continues by itself", calls === 2, String(calls));
  const s = app.store();
  const content = Object.values(s.conversations[0].messages).find((m) => m.role === "assistant")?.content ?? "";
  ok("the code block ends up closed", !hasOpenFence(content) && /const b = 2;/.test(content), JSON.stringify(content));
}

/* ----------------------- 7/8/13: artifacts in the UI --------------------- */
{
  const page = "```html\n<!doctype html><html><head><title>Kalkulator</title></head><body><h1>K</h1></body></html>\n```";
  const app = await boot({
    storage: seed(),
    lang: "id",
    respond: (enc) =>
      sse(enc, [page, "\n\n```python\nprint('hello world')\n```\n\n```\n- [ ] satu\n- [ ] dua\n```\n", page]),
  });
  app.type("halaman");
  app.root.querySelector(".composer textarea").dispatchEvent(
    new app.dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
  );
  await app.wait(700);
  ok("the badge counts previewable artifacts only", app.root.querySelector(".artifact-count")?.textContent === "1",
    app.root.querySelector(".artifact-count")?.textContent);
  const bar = [...app.root.querySelector(".topbar").children].map((e) => e.className);
  const ai = bar.findIndex((c) => /artifact-btn/.test(c));
  ok("Artifacts sits directly left of ⋯", ai >= 0 && /chat-menu/.test(bar[ai + 1] ?? ""), bar.join(" | "));
  app.click(app.root.querySelector(".artifact-btn"));
  await app.wait(50);
  ok("the tab is named from the page", app.root.querySelector(".artifacts-tab-name")?.textContent === "Kalkulator");
  app.click(app.root.querySelector(".artifacts-tab-del"));
  await app.wait(50);
  ok("an artifact can be deleted", !app.root.querySelector(".artifact-btn"));
}

/* ------------------------- CSS and markup checks ------------------------- */
{
  const css = src("src/refresh.css");
  const composer = src("src/components/Composer.tsx");
  const app = src("src/App.tsx");
  ok("Artifacts takes the auto margin", /\.topbar > \.artifact-btn \{\s*margin-left: auto/.test(css));
  ok("each metadata fact is a pill", /\.meta-pill \{[\s\S]*?border-radius: 999px/.test(css));
  ok("the top bar hides under Usage", /\.topbar\[data-under-sheet\] \{\s*visibility: hidden/.test(css) && /data-under-sheet=\{usageOpen/.test(app));
  ok("no token counter beside Send", !/Enter to send|composer\.enterToSend/.test(composer.replace(/\/\*[\s\S]*?\*\//g, "")));
  ok("no new-chat button in the top bar", !/topbar[\s\S]{0,400}IconPlus/.test(app));
  ok("the mic sits right before Send", composer.indexOf("mic-btn") < composer.indexOf("send-btn") &&
    composer.indexOf("IconSlash") < composer.indexOf("mic-btn"));
}

console.log(`\nsisa: ${pass}/${pass + fail.length} passed`);
process.exit(fail.length ? 1 : 0);
