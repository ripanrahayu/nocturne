import fs from "node:fs";
import { boot, streamReply } from "./harness.mjs";

/**
 * Round 15, from the v23 review.
 *
 * The through-line here is "the control exists but does the wrong thing, or
 * nothing". A Continue button that could never appear because two spellings of
 * stop_reason did not match. A token cap of 4096 under a server that allowed
 * 16000. Hero cards that wrote to a state nobody read any more. Presets that
 * were merged away by their own sync. An artifact frame that reloaded when the
 * tab changed. None of these were missing features; all of them were wiring.
 *
 * The checks below are mostly static, because that is the shape of the failure:
 * these are one-line wirings that a screenshot cannot see and a user cannot
 * report more precisely than "it does not work".
 */

let pass = 0;
const fail = [];
const ok = (n, c, d = "") =>
  c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d));
const src = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

/* ============================ #1 the token cap ========================== */

{
  const store = src("src/lib/store.ts");
  const river = src("api/river.js");

  /*
   * The server allowed 16000 from the day it was written; the client asked for
   * 4096 and got truncated replies, and the only visible symptom was a cut-off
   * answer. The two numbers have to agree, so read both and compare them.
   */
  const clientMatch = store.match(/maxTokens:\s*(\d+)/);
  const serverMatch = river.match(/MAX_OUTPUT_TOKENS\s*=\s*(\d+)/);
  ok("the client default maxTokens is found", !!clientMatch);
  ok("the server cap is found", !!serverMatch);
  ok(
    "the client asks for the cap the server allows",
    !!clientMatch && !!serverMatch && clientMatch[1] === serverMatch[1],
    `client=${clientMatch?.[1]} server=${serverMatch?.[1]}`,
  );
  ok("and it is more than the old 4096", Number(clientMatch?.[1]) > 4096);
}

/* ========================= #2 the Continue button ======================= */

{
  const app = src("src/App.tsx");
  const api = src("src/lib/api.ts");

  /*
   * The API layer normalises the provider's stop reason to "max_tokens"; the
   * button tested for "length". Both are real spellings across providers, so
   * the fix is to accept both rather than to pick a side.
   */
  ok(
    "truncation accepts both spellings",
    /stopReason === "length"\s*\|\|\s*m\.stopReason === "max_tokens"|m\.stopReason === "max_tokens"\s*\|\|\s*m\.stopReason === "length"/.test(
      app,
    ),
  );

  /*
   * There is no normaliser: the proxy passes stop_reason through exactly as the
   * provider sent it, Anthropic saying "max_tokens" and OpenAI-compatible
   * endpoints saying "length". That is why both are accepted above.
   */
  ok("the api layer passes the reason through", /onDone\(.*stop_reason|onDone\(stopReason/.test(api));

  /*
   * Continuing is not a new turn. It streams more of the same message, so it
   * must not call send() with a user-visible prompt, and it must append to the
   * truncated message instead of creating a second one.
   */
  const fn = app.slice(app.indexOf("const continueReply"), app.indexOf("const continueReply") + 2600);
  ok("continueReply exists", fn.length > 100);
  ok("it does not create a user turn", !/send\(\s*t\(/.test(fn));
  ok("it appends to the same message", /\.content\s*\+|content:[\s\S]{0,120}\+/.test(fn) || /append/i.test(fn));
  ok("it reuses the conversation system prompt", /systemPrompt/.test(fn));
}

/* ========================== #6 the hero cards =========================== */

{
  const app = src("src/App.tsx");
  /*
   * The draft moved into Composer, so writing settings.draft from here set a
   * value that nothing rendered. The cards must use the append path, which is
   * the only one Composer still listens to.
   */
  const at = app.indexOf('className="starters"');
  const block = app.slice(at, at + 1600);
  ok("the starters are rendered", at > -1 && block.length > 200 && /STARTERS\.map/.test(block));
  /*
   * A card now replaces the box and focuses it (fillTick + draft), instead of
   * appending: two taps used to stack two prompts.
   */
  ok("hero cards fill the composer", /setFillText\(body\)/.test(block) && /setFillTick\(/.test(block));
  ok("hero cards do not write the draft directly", !/setDraft\(/.test(block));
  ok("the composer receives the fill text", /draft=\{fillText\}/.test(app));
}

/* =========================== #7 the presets ============================= */

{
  const store = src("src/lib/store.ts");
  /*
   * The sync used to take the server's list whenever it was non-empty, which
   * deleted anything created since the last push — the "it appears, then it is
   * gone" report. Local and remote now merge by id.
   */
  ok("remote presets are merged, not replaced", /mergePresets|byId|new Map/.test(store));
  ok(
    "the old replace-line is gone",
    !/presets:\s*presets\s*&&\s*presets\.length\s*\?\s*presets\s*:\s*s\.presets/.test(store),
  );
}

/* ==================== #3/#4/#5 the artifact panel ======================= */

{
  const panel = src("src/components/ArtifactPanel.tsx");
  const art = src("src/lib/artifact.ts");

  /*
   * A single iframe whose srcDoc changed reloaded the document, so a running
   * demo lost its state on every tab switch. One frame per artifact, all
   * mounted, only the active one visible.
   */
  ok("each artifact gets its own frame", /artifacts\.map\(/.test(panel));
  ok("inactive frames are hidden, not removed", /display:\s*"none"/.test(panel));
  ok("srcDoc is per artifact", /srcDoc=\{/.test(panel));

  /* Titles came out as "Snippet 1" four times. */
  ok("titles look at a doc title", /<title>|titleFor/.test(art));
  ok("the snippet fallback is still there as a last resort", /Snippet/.test(art));
}

/* ===================== #8-#14 the bar and composer ====================== */

{
  const app = src("src/App.tsx");
  const css = src("src/refresh.css");
  const composer = src("src/components/Composer.tsx");

  /* The new-chat button left the top bar; the sidebar still has it. */
  ok("no new-chat button in the top bar", !/topbar[\s\S]{0,400}IconPlus/.test(app));
  /*
   * Order in the bar is the wordmark, then the artifacts button, then the
   * overflow menu, which margin-left: auto pushes to the right edge.
   */
  const barAt = app.indexOf('className="topbar"');
  const bar = app.slice(barAt, barAt + 4000);
  const atArt = bar.indexOf("artifact-btn");
  const atMenu = bar.indexOf("chat-menu");
  ok("the artifacts button is in the top bar", atArt > -1);
  ok("artifacts sits left of the overflow menu", atArt > -1 && atMenu > -1 && atArt < atMenu);
  ok("the overflow menu is pushed right", /\.chat-menu\s*\{[^}]*margin-left:\s*auto/.test(css));

  /* The mic moved next to send, and the counter is gone. */
  const micAt = composer.indexOf("mic-btn");
  const hintAt = composer.indexOf("composer-hint");
  ok("the mic is in the composer", micAt > -1);
  ok("the mic is not inside a comment", /`icon-btn mic-btn/.test(composer));
  ok("the mic comes before send", micAt < composer.indexOf("send-btn", micAt));
  ok("no token counter is rendered", !/~\s*\{?tokenEst\}?\s*tok/.test(composer));
  /* Strip comments first: the removed hint is explained in one. */
  const composerCode = composer.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  ok("no Enter-to-send hint is rendered", !/Enter to send/.test(composerCode));
  ok("the long-input warning survives", /composer\.longInput/.test(composer));

  /* Stop is the send button in ember, not a grey box. */
  ok("stop is ember", /\.send-btn\.stop\s*\{[^}]*var\(--ember\)/.test(css));

  /* Each metadata fact is its own pill now, as requested. */
  ok("the metadata facts are pills", /\.meta-pill\s*\{[^}]*border-radius:\s*999px/.test(css));
}

/* ====================== #15-#21 the translations ======================== */

{
  const i18n = src("src/lib/i18n.ts");
  const settings = src("src/components/SettingsModal.tsx");
  const library = src("src/components/PromptLibrary.tsx");
  const app = src("src/App.tsx");

  /* Every new key must exist twice: once per language. */
  const keys = [
    "set.hintLang",
    "set.hintTheme",
    "set.hintFont",
    "set.sysPlaceholder",
    "set.hintSys",
    "set.lastN",
    "set.hintFewer",
    "set.streamOn",
    "set.streamOff",
    "set.hintExport",
    "set.exportJson",
    "set.hintImport",
    "set.chooseFile",
    "set.hintWipe",
    "set.eraseAll",
    "lib.new",
    "lib.search",
    "lib.emptyHint",
    "lib.used",
    "lib.copy",
    "lib.edit",
    "lib.use",
    "lib.exportPresets",
    "lib.varHint",
    "lib.varCount",
    "lib.detected",
    "composer.noVoice",
    "composer.noDictation",
  ];
  const missing = keys.filter((k) => (i18n.match(new RegExp(`"${k.replace(".", "\\.")}"`, "g")) || []).length < 2);
  ok("every new key exists in both languages", missing.length === 0, missing.join(", "));

  /* The hardcoded English that was in the settings sheet. */
  ok("settings no longer hardcodes last-N", !/>Last \d+ messages</.test(settings));
  ok("settings no longer hardcodes the stream labels", !/Enabled \(server-sent events\)/.test(settings));
  ok("settings no longer hardcodes Choose file", !/>\s*Choose file/.test(settings));

  /* The library. */
  ok("the library is translated", /t\("lib\.new"\)/.test(library) && /t\("lib\.use"\)/.test(library));
  ok("the variable hint is translated", /t\("lib\.varHint"\)/.test(library));

  /* The duplicate export row is gone. */
  ok("the menu exports once", !app.includes("app.exportMarkdown"));
  ok("but still exports", app.includes("app.exportChat"));
}

/* ==================== #11/#22 the sheet spacing ========================= */

{
  const css = src("src/refresh.css");
  /*
   * The wordmark sits exactly where the top of the Usage sheet lands, so it
   * showed through. Space plus a stacking context, not one or the other.
   */
  ok("the usage sheet clears the bar", /\.usage-modal\s*\{[^}]*margin-top/.test(css));
  ok("and stacks above it", /\.usage-modal\s*\{[^}]*z-index/.test(css));
  ok("the about body is not flush at the top", /\.about-body\s*\{[^}]*padding:\s*(1[0-9]|[2-9][0-9])px/.test(css));
}

/* ====================== #23/#24 speech and dictation ==================== */

{
  const speech = src("src/lib/speech.ts");
  const dictation = src("src/lib/dictation.ts");
  const app = src("src/App.tsx");

  /*
   * A silent engine used to reset the button with no explanation, which reads
   * as a crash. Now the hook reports it and the app says so.
   */
  ok("speech reports a device with no voice", /onNoVoice/.test(speech));
  ok("it knows whether anything actually started", /spokeAnything|onstart/.test(speech));
  ok("the app shows the message", /composer\.noVoice/.test(app));

  /* The dictation error named one browser and offered no way out. */
  ok("dictation no longer says Chrome", !/izin mikrofon untuk Chrome/.test(dictation));
  ok("it says browser", /untuk browser di Pengaturan HP/.test(dictation));
  ok("it offers the keyboard mic", /mic keyboard/.test(dictation));
}

/* ============ editing a message still forks a new branch ================ */

{
  /*
   * Exercised for real rather than by reading source. The harness fills a
   * textarea through React's own value tracker, so this is the one place in
   * the suite that proves a typed edit reaches component state and out again.
   */
  const t = await boot({ respond: streamReply(["ok"]) });
  await t.wait(200);
  t.type("asli");
  await t.wait(60);
  t.click(t.dom.window.document.querySelector(".send-btn"));
  await t.wait(500);

  t.click(t.byText(".act", "Edit"));
  await t.wait(150);
  const area = t.dom.window.document.querySelector(".textarea");
  ok("the edit box is filled with the message", area?.value === "asli");
  t.setArea(area, "asli diubah");
  await t.wait(80);
  t.click(t.byText(".btn", "Send"));
  await t.wait(600);

  const st = t.store();
  const conv = st.conversations.find((c) => c.id === st.currentId);
  console.log("DEBUG currentId=",st.currentId,"convs=",JSON.stringify(st.conversations.map(c=>({id:c.id,n:Object.keys(c.messages).length}))));
  console.log("DEBUG msgs=",JSON.stringify(Object.values(conv.messages).map(m=>[m.role,m.content])));
  const users = Object.values(conv.messages).filter((m) => m.role === "user");
  ok("editing makes a second user message", users.length === 2, "users=" + users.length);
  ok("the edited text is the one stored", users.some((u) => u.content === "asli diubah"));
  ok("the original is kept", users.some((u) => u.content === "asli"));
  ok("no react errors", t.errors.length === 0, t.errors.slice(0, 2).join(" | "));
}

console.log(`\nround15: ${pass}/${pass + fail.length} passed`);
if (fail.length) {
  console.log("failing:", fail.join(", "));
  process.exit(1);
}
