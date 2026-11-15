import fs from "node:fs";
import { boot, streamReply } from "./harness.mjs";
import { toMarkdown, markdownFilename } from "../.test-build/lib/exportmd.js";
import { followUps } from "../.test-build/lib/followups.js";

/**
 * Round 12: the second pass on memory, mic and artifacts, plus the batch of
 * small features that came with it.
 *
 * Two of these bugs had already been "fixed" once and came back, so the tests
 * here check rendered output wherever they can. A source-grep test says the code
 * is written; only a render says the user can see it.
 */

let pass = 0;
const fail = [];
const ok = (n, c, d = "") => (c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d)));
const src = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

/*
 * A session needs the token fields, not only the user. Without them the app
 * renders the "sign in to use the shared balance" path, the reply never arrives,
 * and every assertion about rendered output passes vacuously against a message
 * that is not the one under test.
 */
const SESSION = {
  access_token: "test-token",
  refresh_token: "refresh",
  expires_at: Date.now() + 3_600_000,
  user: { id: "869c4e81-226b-46be-82b1-b5d06949cba1", email: "ripanrahayu02@gmail.com" },
};
const STORE = {
  currentId: "c1",
  conversations: [
    {
      id: "c1",
      title: "Test",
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
  settings: { providerId: "river", keys: {}, customBaseUrl: "", customModel: "", systemPrompt: "", temperature: 1, maxTokens: 4096, historyLimit: 20, streaming: true, fontScale: 1 },
};

/* ============================== memory save ============================== */

{
  const f = src("src/lib/features.ts");
  /*
   * The real cause was not a missing RLS policy: the owner column was NOT NULL
   * with no default, so a POST that did not name it was rejected before RLS was
   * consulted. The error message blames RLS, which is why it was misdiagnosed.
   */
  ok("feature calls refresh the token first", /await ensureFresh\(session\)/.test(f));
  ok("an expired token is not reused", !/Bearer \$\{session\.access_token\}/.test(f));
  ok("the owner is sent explicitly", /owner: session\.user\.id/.test(f));

  const sql = src("supabase/owner-default.sql");
  ok("the database fills owner itself", /alter column owner set default auth\.uid\(\)/.test(sql));
  ok("all four tables are covered", (sql.match(/alter table/g) || []).length === 4);
  /* PostgREST caches the schema; without this the change is invisible. */
  ok("the schema cache is reloaded", /notify pgrst, 'reload schema'/.test(sql));
}

{
  const app = src("src/App.tsx");
  ok("a failed save says why", /Memory not saved: \$\{detail\}|app\.memSaveFail/.test(app));
}

/* ================================ mic ==================================== */

{
  const d = src("src/lib/dictation.ts");
  ok("recognition is not continuous", /r\.continuous = false;/.test(d));
  /*
   * The third fault, and the one that survived two attempts: the recogniser was
   * built once and cached. Calling start() on a spent one does nothing and throws
   * nothing, so every session after the first was silently dead.
   */
  ok("a fresh recogniser per session", /const next = build\(\);/.test(d));
  ok("the built one is stored", /rec\.current = next;/.test(d));
  ok("a spent one is torn down", /const teardown = \(\) => \{/.test(d));
  ok("silence gives up with a message", /SILENCE_MS/.test(d) && /Tidak ada suara terdeteksi/.test(d));
  ok("the engine reports what it is doing", /setStatus\(/.test(d));
  ok("a restart loop is bounded", /restartCount\.current > 40/.test(d));
  ok("permission refusal is explained", /Izin mikrofon ditolak/.test(d));
  ok("no result yet is not an error", /Belum ada suara/.test(d));
}

{
  const c = src("src/components/Composer.tsx");
  ok("a stop button exists", /className="dictation-stop"/.test(c));
  ok("the strip shows the live status", /dictation\.status/.test(c));
}

/*
 * The app talks to /api/river, not to a vendor endpoint, so the harness fake
 * does not see it. A test that forgets this route renders a network error and
 * then asserts cheerfully about nothing.
 */
const riverReply = (text) => async (href) => {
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

/* ============================== artifacts ================================ */

{
  const m = src("src/lib/markdown.tsx");
  ok("an unlabelled fence is captured", /```\[ \\t\]\*\(\[\\w\+#\.-\]\*\)\[ \\t\]\*\\r\?\\n/.test(m));
}

{
  /*
   * The button rendered for a whole round with no CSS. The count was an
   * unstyled inline span, which pushed the icon out of the flex row — present in
   * the DOM, invisible on screen. Rendering is the only test that catches that.
   */
  const reply = "Ini kodenya:\n\n```html\n<!DOCTYPE html>\n<html><body><h1>Halo</h1></body></html>\n```\n\nSimpan.";
  const t = await boot({
    respond: streamReply([reply]),
    route: riverReply(reply),
    storage: STORE,
    session: SESSION,
    narrow: true,
  });
  await t.wait(400);
  const doc = t.dom.window.document;

  /* The reply only exists once something is sent; asserting before this would
     test the empty state and pass for the wrong reason. */
  const ta = doc.querySelector(".composer textarea");
  const setValue = Object.getOwnPropertyDescriptor(
    t.dom.window.HTMLTextAreaElement.prototype,
    "value",
  ).set;
  setValue.call(ta, "buat html");
  ta.dispatchEvent(new t.dom.window.Event("input", { bubbles: true }));
  await t.wait(80);
  doc.querySelector(".send-btn")?.click();
  await t.wait(1200);
  const btn = doc.querySelector(".artifact-btn");
  ok("the artifact button renders", !!btn);
  ok("the count moved to the Artifact tab badge", doc.querySelector(".tabbar-badge")?.textContent === "1");

  const css = src("src/refresh.css");
  /* Invisible is the same as absent, so the badge must be positioned, not inline. */
  ok("the count badge is positioned", /\.tabbar-badge \{[\s\S]*?position: absolute/.test(css));
  ok("the button is styled at all", /\.artifact-btn \{/.test(css));
}

/* ============================== settings tabs ============================ */

{
  const css = src("src/refresh.css");
  ok("the tab strip scrolls", /\.tabs \{[\s\S]*?overflow-x: auto/.test(css));
  ok("touch scrolling is enabled", /-webkit-overflow-scrolling: touch/.test(css));
  ok("tabs keep their width", /\.tab \{[\s\S]*?flex: 0 0 auto/.test(css));
}

/* ============================== usage panel ============================== */

{
  const css = src("src/styles.css");
  /*
   * The sticky header faded to transparent, so cards showed through it while
   * scrolling and the layout looked like it was collapsing.
   */
  ok("the sticky header is opaque", /\.usage-head \{[\s\S]*?background: var\(--ink-850\)/.test(css));
  ok("it no longer fades out", !/\.usage-head \{[\s\S]{0,400}?linear-gradient\(var\(--ink-850\) 70%, transparent\)/.test(css));
}

/* ================================ topbar ================================= */

{
  const app = src("src/App.tsx");
  const topbar = app.slice(app.indexOf('className="topbar"'), app.indexOf('className="scroller"'));
  /*
   * Eight controls in a phone-width bar is a bar that wraps or overlaps. What
   * stays is navigation and the one thing you reach for while reading.
   */
  /*
   * Three controls now: the drawer, artifacts, and the overflow. The new-chat
   * button was removed — the sidebar already opens with "Chat baru" as its
   * first row, and on a phone the top bar is the scarcest space there is.
   */
  ok("the bar keeps three controls", (topbar.match(/className=\{?[`"]icon-btn/g) || []).length === 3);
  ok("and no new-chat button", !/newChat/.test(topbar));
  ok("the overflow menu exists", /className="chat-menu"/.test(topbar));
  ok("copy chat moved into it", /reply\.copyAll/.test(topbar));
  ok("share moved into it", /share\.title/.test(topbar));
  ok("the menu closes on an outside click", /className="chat-menu-away"/.test(topbar));
  ok("the sync pill left the bar", !/className=\{?`sync-pill/.test(topbar));
}

/* =============================== continue ================================ */

{
  const m = src("src/components/MessageView.tsx");
  ok("a truncated reply offers Continue", /truncated && !isStreaming && isLast/.test(m));
  ok("only the last reply can continue", /isLast/.test(m));
  const app = src("src/App.tsx");
  /*
   * Both spellings: Anthropic says "max_tokens", the OpenAI-compatible
   * endpoints say "length", and nothing normalises them. Testing for only
   * "length" is why a truncated Anthropic reply had no Continue button.
   */
  ok(
    "truncation accepts either spelling",
    /m\.stopReason === "max_tokens" \|\| m\.stopReason === "length"/.test(app),
  );
  /*
   * The nudge moved to src/lib/continuation.ts and is now a hidden user turn:
   * a trailing assistant message (prefill) only works on Anthropic, and the
   * OpenAI-style models answered it with nothing, which made Continue look
   * dead. It still never becomes a bubble.
   */
  ok(
    "continuing tells the model not to repeat",
    /Jangan mengulang teks yang sudah ada|Do not repeat text that is already there/.test(
      src("src/lib/continuation.ts"),
    ),
  );
  ok("the nudge is not a user turn", !/send\(t\("reply\.continuePrompt"/.test(app));
}

/* ============================== timestamps =============================== */

{
  const m = src("src/components/MessageView.tsx");
  /* It used to show only on the newest message, which is exactly when you don't
     need it — you need it when you have scrolled back. */
  ok("every message shows its clock time", /className="msg-clock"/.test(m));
  ok("it is absolute, not relative", /clockTime\(message\.createdAt\)/.test(m));
  /* Asking for a label above their own bubble; a right-aligned bubble is
     already unambiguous, and Claude and Rynex both drop it. */
  ok("a user message carries no name", !/t\("app\.you"\)/.test(m));
  ok("the user bubble has its time underneath", /className="user-when"/.test(m));
  ok("assistant metadata is one line", /className="meta-one"/.test(m));
}

/* ============================ speech settings ============================ */

{
  const v = src("src/lib/voice.ts");
  ok("three reading speeds", /slow: 0\.8/.test(v) && /normal: 1/.test(v) && /fast: 1\.3/.test(v));
  ok("the choice survives a reload", /localStorage\.setItem\(RATE_KEY/.test(v));
  /* A stored voiceURI is not portable between devices, so it must fall through. */
  ok("an unknown voice falls back", /getVoiceURI\(\)/.test(src("src/lib/speech.ts")));
  ok("voices are filtered by language", /startsWith\(prefix\)/.test(v));

  const s = src("src/lib/speech.ts");
  ok("speech reads the speed at speak time", /u\.rate = RATE_VALUE\[getSpeechRate\(\)\]/.test(s));
  ok("a chosen voice wins when installed", /preferred \?\? exact \?\? loose/.test(s));

  const st = src("src/components/SettingsModal.tsx");
  ok("Appearance offers the speed", /set\.speechRate/.test(st));
  ok("Appearance offers the voice", /set\.speechVoice/.test(st));
  ok("there is a sample to hear", /previewVoice/.test(st));
  /* getVoices() is empty at first, so a listener is required or the list is blank. */
  ok("the voice list loads late", /voiceschanged/.test(st));
}

/* =============================== saved replies =========================== */

{
  const tree = src("src/lib/tree.ts");
  /*
   * Saved text is copied, not referenced: a pin that dies with the conversation
   * was never saved. `pinned` was already taken by pinned conversations.
   */
  ok("saved replies live at the top level", /saved\?: SavedMessage\[\]/.test(tree));
  ok("it does not collide with pinned chats", !/pinned\?:/.test(tree));

  const store = src("src/lib/store.ts");
  ok("saving copies the text", /content: m\.content/.test(store));
  ok("saving twice is a no-op", /const already =/.test(store));
  ok("the list is capped", /\.slice\(0, 200\)/.test(store));

  const modal = src("src/components/SavedModal.tsx");
  ok("there is a saved list", /export function SavedModal/.test(modal));
  ok("it can be emptied item by item", /onDelete\(item\.id\)/.test(modal));
}

/* ================================ markdown =============================== */

{
  const msgs = [
    { id: "1", role: "user", content: "Halo", createdAt: 1731000000000, parentId: null },
    { id: "2", role: "assistant", content: "Hai!", createdAt: 1731000001000, parentId: "1" },
  ];
  const md = toMarkdown(msgs, { title: "Uji Ekspor", youLabel: "Kamu", model: "Test" });
  ok("the export has a title", md.startsWith("# Uji Ekspor"));
  ok("it names the model", /\*\*Model:\*\* Test/.test(md));
  ok("it labels who spoke", /## Kamu/.test(md) && /## Nocturne/.test(md));
  ok("it keeps the content", /Halo/.test(md) && /Hai!/.test(md));
  ok("it does not end on a bare rule", !/---\s*$/.test(md.trim()));

  /* An answer about Markdown must not break out of its own fence. */
  const nested = toMarkdown(
    [{ id: "1", role: "assistant", content: "Pakai ini:\n\n```js\nconst a = 1;\n```", createdAt: 1, parentId: null }],
    { title: "x", youLabel: "Kamu" },
  );
  ok("nested fences are escaped", /````markdown/.test(nested));

  ok("filenames drop unsafe characters", !/[\\/:*?"<>|]/.test(markdownFilename('a/b:c*d?"e<f>g')));
  ok("a filename never starts with a dash", !markdownFilename("--- x").startsWith("-"));
}

/* ============================== translations ============================= */

{
  const i18n = src("src/lib/i18n.ts");
  const en = i18n.slice(i18n.indexOf("const en"), i18n.indexOf("const id"));
  const id = i18n.slice(i18n.indexOf("const id"));
  for (const key of ["saved.title", "reply.continue", "set.speech", "model.groupModel", "model.groupMode", "app.artifacts", "about.title", "art.preview", "acct.email"]) {
    ok(`the key ${key} exists in both languages`, en.includes(`"${key}"`) && id.includes(`"${key}"`));
  }
  /* "MODEL DAN USAHA" shipped because the heading was built by splitting another
     string; a heading needs its own key. */
  ok("the sheet heading is its own key", /model\.groupModel/.test(src("src/components/ModelSheet.tsx")));
  ok("effort is never called usaha", !/"usaha"/i.test(i18n));
  /* Notes live in providers.ts, which is data and cannot call t(). */
  ok("model notes are translated", /mnote\./.test(i18n) && /ehint\./.test(i18n));

  const about = src("src/components/AboutModal.tsx");
  ok("About is translated", /t\("about\.whereData"\)/.test(about));
}

/* =============================== follow-ups ============================== */

{
  ok("a short reply gets no chips", followUps("ok").questions.length === 0);
  const prose = followUps("A perfectly ordinary paragraph about nothing in particular, long enough to qualify.", "en");
  ok("prose gets questions", prose.questions.length > 0);
  ok("never more than three", followUps("x".repeat(200), "en").questions.length <= 3);
}

console.log(`\nround12: ${pass}/${pass + fail.length} passed`);
if (fail.length) process.exit(1);
