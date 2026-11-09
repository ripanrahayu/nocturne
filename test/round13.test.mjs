import fs from "node:fs";
import { boot } from "./harness.mjs";
import { extractCodeBlocks } from "../.test-build/lib/markdown.js";

/**
 * Round 13, from the v13 review.
 *
 * The pattern in this round is worth naming: three of these were "it works but
 * only after a second message" — a fence waiting for its closing triple
 * backtick, a voice list read before it existed, an iframe reloaded by a tab
 * switch. Each was correct code with the wrong moment.
 */

let pass = 0;
const fail = [];
const ok = (n, c, d = "") => (c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d)));
const src = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

const SESSION = {
  access_token: "test-token",
  refresh_token: "refresh",
  expires_at: Date.now() + 3_600_000,
  user: { id: "u1", email: "ripanrahayu02@gmail.com" },
};
const STORE = {
  currentId: "c1",
  conversations: [
    {
      id: "c1",
      title: "T",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: {},
      headId: null,
      model: "deepseek-ai/DeepSeek-V4.1-Flash",
      systemPrompt: "",
      pinned: false,
      usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
    },
  ],
  presets: [],
  saved: [],
  settings: { providerId: "river", keys: {}, customBaseUrl: "", customModel: "", systemPrompt: "", temperature: 1, maxTokens: 4096, historyLimit: 20, streaming: true, fontScale: 1 },
};

/* ===================== artifacts appear mid-stream ====================== */

{
  /*
   * While a reply streams, its last fence has no closing backticks yet. Only
   * counting closed fences meant the button appeared when the whole answer was
   * finished — on a long reply, at the very end, which reads as "broken until
   * you send another message".
   */
  const partial = "Ini kodenya:\n\n```html\n<!DOCTYPE html>\n<html><body><h1>Kalk</h1>";
  const blocks = extractCodeBlocks(partial);
  ok("an open fence is offered at once", blocks.length === 1);
  ok("its code is what arrived so far", blocks[0]?.code.includes("DocTYPE") || blocks[0]?.code.includes("DOCTYPE"));
  ok("its language survives", blocks[0]?.lang === "html");

  /* A closing fence must not turn one block into two. */
  const closed = "```html\n<!DOCTYPE html><html><body>x</body></html>\n```";
  ok("closing the fence does not duplicate it", extractCodeBlocks(closed).length === 1);

  ok("two closed blocks stay two", extractCodeBlocks("```js\nconst a = 1;\n```\n\ntext\n\n```js\nconst b = 2;\n```").length === 2);
  /* Text with a stray triple backtick and nothing after it is not a block. */
  ok("an empty open fence is ignored", extractCodeBlocks("```js\n").length === 0);
}

/* ===================== preview survives a tab switch ==================== */

{
  const p = src("src/components/ArtifactPanel.tsx");
  /*
   * srcDoc reloads the document whenever the iframe remounts, so switching to
   * Code and back reset a running demo — 20 and 15 came back as 0 and 0.
   */
  /*
   * One frame per artifact now, so the check is that every frame stays mounted
   * and the inactive ones are hidden. A single frame whose srcDoc was swapped
   * lost the running state on every tab change.
   */
  ok("the preview is hidden, not unmounted", /style=\{shown && a\.id === active\.id \? undefined : \{ display: "none" \}\}/.test(p));
  ok("every artifact keeps its own frame", /artifacts\.map\(\(a\) => \(/.test(p));
  ok("the code view is hidden the same way", /artifacts-code-wrap/.test(p));
  ok("the iframe is still sandboxed", /sandbox="allow-scripts allow-modals allow-popups"/.test(p));
  /* The comment explains the omission, so only the attribute counts. */
  ok("and still lacks same-origin", !/sandbox="[^"]*allow-same-origin/.test(p));
}

/* ============================== speech ================================== */

{
  const s = src("src/lib/speech.ts");
  /* getVoices() is empty until the engine has loaded its packs, and on Android
     voiceschanged can fire before the listener exists — or never. */
  ok("the voice list is re-read after mount", /setTimeout\(pick, 120\)/.test(s));
  ok("and once more later", /setTimeout\(pick, 900\)/.test(s));
  ok("a late check runs at speak time", /synth\.getVoices\(\)/.test(s));
  /* Chrome leaves the queue paused after cancel; the next read was silent. */
  ok("a paused queue is resumed", /synth\.resume\(\)/.test(s));
  /* A voice rejected for its language leaves the strip running forever. */
  ok("the voice decides the language", /u\.lang = voiced\.lang/.test(s));
  ok(
    "a dropped queue clears the strip",
    /if \(synth\.speaking \|\| synth\.pending \|\| synth\.paused\) return;/.test(s),
  );
  /* And it must tell the user, not reset in silence. */
  ok("a device with no voice says so", /onNoVoice\?\.\(\)/.test(s));

  const c = src("src/components/Composer.tsx");
  /* Speaking while the mic is live transcribes the reply into the draft. */
  ok("reading aloud stops the mic", /if \(muteDictation > 0\) dictation\.stop\(\)/.test(c));
  ok("the composer accepts the signal", /muteDictation\?: number/.test(c));
  ok("App raises it when speaking", /setSpeakTick\(\(n\) => n \+ 1\)/.test(src("src/App.tsx")));
}

/* ================================ mic =================================== */

{
  const d = src("src/lib/dictation.ts");
  /*
   * Chrome Android often ends a session having only ever marked results
   * interim. A handler that waits for isFinal therefore delivers nothing, and
   * the draft stays empty however long the user talks.
   */
  ok("the session keeps everything heard", /heardWhole\.current = whole\.trim\(\)/.test(d));
  ok("an unfinalised phrase is still delivered", /const loose = heardWhole\.current;/.test(d));
  ok("each session tracks delivery once", /delivered\.current = true/.test(d));
  /*
   * The delivery flag resets per session; the restart counter does not, and
   * must not — it is what stops a dead engine looping forever.
   */
  ok("a restart clears the delivery flag", /delivered\.current = false;/.test(d));
  /* A new run starts the counter clean; onend must not touch it. */
  ok("but the counter only resets on a new run", /restartCount\.current = 0;/.test(d));
  ok("onend does not reset it", !/delivered\.current = false;[^]{0,40}?restartCount\.current = 0;/.test(d));
  ok("a fresh recogniser per session", /const next = build\(\);/.test(d));
}

/* ============================== message layout ========================== */

{
  const m = src("src/components/MessageView.tsx");
  ok("no name above a user bubble", /message\.role !== "user" && \(/.test(m));
  ok("the time sits under the bubble", /className="user-when"/.test(m));
  ok("assistant metadata is a single row", /className="meta-one"/.test(m));
  ok("tokens are in that row, not the header", !/className="msg-meta"[\s\S]{0,400}?UsageBadge/.test(m));

  const app = src("src/App.tsx");
  ok("a date divider exists", /className="day-sep"/.test(app));
  /* One divider per day, not one per message. */
  ok("the divider only appears on a new day", /newDay/.test(app));
  ok("the divider is labelled by date", /dayLabel\(m\.createdAt\)/.test(app));
}

/* ================================ usage ================================= */

{
  const css = src("src/refresh.css");
  ok("the usage sheet clears the bar", /\.usage-modal \{\n\s+margin-top: 54px/.test(css));
}

/* ============================ translations ============================== */

{
  const i18n = src("src/lib/i18n.ts");
  const en = i18n.slice(i18n.indexOf("const en"), i18n.indexOf("const id"));
  const id = i18n.slice(i18n.indexOf("const id"));
  for (const key of ["usage.onlyYou", "usage.spent", "usage.lastTwoWeeks", "usage.byModel", "usage.recent", "about.intro", "about.stays", "about.footer", "sysp.title", "sysp.applies", "sysp.done", "share.explain", "foot.local"]) {
    ok(`${key} exists in both languages`, en.includes(`"${key}"`) && id.includes(`"${key}"`));
  }
  /* The heading read "MODEL DAN USAHA" because the Indonesian value said so. */
  ok("the model sheet heading is Model dan Mode", /"model\.sheetTitle": "Model dan mode"/.test(i18n));
  ok("the string usaha is gone", !/"usaha"/i.test(i18n));

  /*
   * Every model in the River picker needs a note, or an Indonesian user reads
   * English there. The native DeepSeek and OpenAI entries are source-level
   * fallbacks that never reach that list.
   */
  const prov = src("src/lib/providers.ts");
  const ids = [...prov.matchAll(/^\s{2}"([^"]+)":\s*\{/gm)]
    .map((m) => m[1])
    .filter((id) => id.includes("/") || /^(GLM-|gpt-|claude-)/.test(id));
  const idDict = id.slice(0, id.indexOf("SPEECH_TAG") === -1 ? undefined : id.length);
  const missing = ids.filter((m) => !idDict.includes(`"mnote.${m}"`));
  ok("every model has a translated note", missing.length === 0, missing.join(", "));
}

{
  /* The About dialog must explain in words a person uses, not in browser jargon. */
  /*
   * Source-grep tests match comments too. The rule is about what a reader sees,
   * so look only at the JSX text, not the file.
   */
  const aboutText = src("src/components/AboutModal.tsx")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  ok("About avoids localStorage jargon", !/localStorage/.test(aboutText));
  ok("About avoids row-level security jargon", !/row-level security/i.test(aboutText));
}

{
  const usage = src("src/components/UsagePanel.tsx");
  ok("Usage translates its banner", /t\("usage\.onlyYou"\)/.test(usage));
  ok("Usage translates its headings", /t\("usage\.lastTwoWeeks"\)/.test(usage));
  ok("relative times follow the language", /baru saja/.test(usage) && /getLang\(\) === "id"/.test(usage));
}

/* ============================== rendering ============================== */

{
  const reply = "Ini kodenya:\n\n```html\n<!DOCTYPE html>\n<html><body><h1>Halo</h1></body></html>\n```\n\nSimpan.";
  const river = (text) => async (href) => {
    if (!href.includes("/api/river")) return null;
    const enc = new TextEncoder();
    const body = new ReadableStream({
      start(c) {
        c.enqueue(enc.encode(`data: {"choices":[{"delta":{"content":${JSON.stringify(text)}}}]}\n\n`));
        c.enqueue(enc.encode("data: [DONE]\n\n"));
        c.close();
      },
    });
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  };

  const t = await boot({ respond: river(reply), route: river(reply), storage: STORE, session: SESSION, narrow: true });
  await t.wait(400);
  const doc = t.dom.window.document;
  const ta = doc.querySelector(".composer textarea");
  const setValue = Object.getOwnPropertyDescriptor(t.dom.window.HTMLTextAreaElement.prototype, "value").set;
  setValue.call(ta, "buat html");
  ta.dispatchEvent(new t.dom.window.Event("input", { bubbles: true }));
  await t.wait(80);
  doc.querySelector(".send-btn")?.click();
  await t.wait(1200);

  ok("the artifact button renders", !!doc.querySelector(".artifact-btn"));
  ok("a date divider heads the first message", !!doc.querySelector(".day-sep"));
  ok("the user bubble shows no name", !doc.querySelector(".msg.user .who"));
  ok("the user bubble has a time below it", !!doc.querySelector(".user-when .msg-clock"));
  ok("the assistant reply has one metadata row", !!doc.querySelector(".meta-one"));
  /*
   * Tokens only appear when the reply reported usage, which this fake stream
   * does not. What must hold regardless is that the row exists and carries the
   * clock — the rest is additive.
   */
  ok("the metadata row carries the clock", !!doc.querySelector(".meta-one .msg-clock"));
}

console.log(`\nround13: ${pass}/${pass + fail.length} passed`);
if (fail.length) process.exit(1);
