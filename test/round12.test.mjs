import { readFileSync } from "node:fs";
import { followUps } from "../.test-build/lib/followups.js";

let pass = 0;
const fail = [];
const ok = (n, c, d = "") => (c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d)));
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

/* ------------------------------ memory save ------------------------------ */

{
  const f = src("src/lib/features.ts");
  /*
   * The bug: an hour-old access token was sent to PostgREST, which answered 401,
   * and the row was refused. Sync refreshed first; these calls did not.
   */
  ok("feature calls refresh the token first", /await ensureFresh\(session\)/.test(f));
  ok("the refreshed token is what is sent", /Bearer \$\{fresh\.access_token\}/.test(f));
  ok("the stale token is not used", !/Bearer \$\{session\.access_token\}/.test(f));
}

{
  const app = src("src/App.tsx");
  /*
   * "Could not save that memory" with no reason cost a whole round of guessing
   * between a missing table, an expired session and a network drop.
   */
  ok("a failed save says why", /Memory not saved: \$\{detail\}/.test(app));
  ok("a failed delete says why", /Memory not removed: \$\{detail\}/.test(app));
}

/* -------------------------------- dictation ------------------------------ */

{
  const d = src("src/lib/dictation.ts");
  /*
   * Continuous mode is what hung the mic: Chrome on Android keeps the session
   * open and never marks a result final while it waits for more speech.
   */
  ok("recognition is not continuous", /r\.continuous = false;/.test(d));
  ok("interim results still stream", /r\.interimResults = true;/.test(d));
  ok("a stalled session gives up", /armStall\(\)/.test(d));
  ok("the stall message is shown", /Tidak ada suara terdeteksi/.test(d));
  ok("every result resets the guard", /heardAnything\.current = true;\s*\n\s*armStall\(\)/.test(d));
}

{
  const c = src("src/components/Composer.tsx");
  ok("there is a visible stop button", /className="dictation-stop"/.test(c));
  ok("stop ends the session", /onClick=\{dictation\.stop\}/.test(c));
}

/* -------------------------------- artifacts ------------------------------ */

{
  const m = src("src/lib/markdown.tsx");
  /*
   * A fence with no language is three backticks then a newline. Requiring a
   * word there skipped every unlabelled block, so a reply full of plain HTML
   * produced no artifacts at all, and the button never appeared.
   */
  ok(
    "an unlabelled fence is captured",
    /\`\`\`\[ \\t\]\*\(\[\\w\+#\.-\]\*\)\[ \\t\]\*\\r\?\\n/.test(m),
  );
  ok("CRLF fences are captured", /\\r\?\\n/.test(m));
}

{
  const app = src("src/App.tsx");
  ok("small blocks still count", /length >= 12/.test(app));
  ok("the button shows a count", /artifact-count/.test(app));
}

/* --------------------------------- tabs ---------------------------------- */

{
  const css = src("src/refresh.css");
  /*
   * Five tabs with flex:1 on a 360px phone left "Data" clipped by the modal
   * edge with no overflow and no way to reach it.
   */
  ok("the tab strip scrolls", /\.tabs \{[\s\S]*?overflow-x: auto/.test(css));
  ok("touch scrolling is enabled", /-webkit-overflow-scrolling: touch/.test(css));
  ok("tabs keep their width", /\.tab \{[\s\S]*?flex: 0 0 auto/.test(css));
}

/* ------------------------------ translations ----------------------------- */

{
  const i18n = src("src/lib/i18n.ts");
  const en = i18n.slice(i18n.indexOf("const en"), i18n.indexOf("const id"));
  const id = i18n.slice(i18n.indexOf("const id"));
  for (const key of ["acct.signedInAs", "acct.syncNow", "share.title", "tab.data", "reply.speak", "mode.thorough"]) {
    ok(`the key ${key} exists in both languages`, en.includes(`"${key}"`) && id.includes(`"${key}"`));
  }
}

{
  const modals = ["AccountModal", "PromptLibrary", "ShareModal", "ProjectsModal", "SettingsModal"];
  for (const m of modals) {
    const f = src(`src/components/${m}.tsx`);
    ok(`${m} uses the translator`, /from "\.\.\/lib\/i18n"/.test(f) && /t\("/.test(f));
  }
}

/* --------------------------------- speech -------------------------------- */

{
  const s = src("src/lib/speech.ts");
  ok("reading is chunked", /function chunk\(/.test(s));
  /*
   * Chrome on Android silently drops an utterance past ~15 seconds of speech,
   * so a long answer read in one piece just stops halfway.
   */
  ok("chunks stay short", /size = 220/.test(s));
  ok("markdown is stripped before speaking", /function spokenText/.test(s));
  ok("the voice is re-picked when it loads", /voiceschanged/.test(s));
  ok("only the last chunk clears the state", /i === pieces\.length - 1/.test(s));
  ok("starting a new reading cancels the old", /window\.speechSynthesis\.cancel\(\)/.test(s));
}

{
  const app = src("src/App.tsx");
  ok("one speech session for the app", /const speech = useSpeech/.test(app));
  ok("the speak button knows the active message", /speaking=\{speech\.speakingId === m\.id\}/.test(app));
}

/* -------------------------------- follow-ups ----------------------------- */

{
  ok("a short reply gets no chips", followUps("ok").questions.length === 0);
  const code = followUps("Here is a function:\n\n```js\n" + "x".repeat(200) + "\n```\n\nIt does a thing.", "en");
  ok("a code reply gets code questions", /hardest part/i.test(code.questions[0]));
  const prose = followUps("A perfectly ordinary paragraph about nothing in particular, long enough to qualify.", "en");
  ok("prose gets prose questions", prose.questions.length > 0 && !/hardest part/i.test(prose.questions[0]));
  const indo = followUps("Ini jawaban biasa yang cukup panjang supaya chip muncul di bawah balasan ini.", "id");
  ok("Indonesian chips are Indonesian", /contoh konkret|lawan dari/.test(indo.questions.join(" ")));
  ok("never more than three", followUps("x".repeat(200), "en").questions.length <= 3);
}

/* ------------------------------- font size ------------------------------- */

{
  const f = src("src/lib/fontsize.ts");
  ok("three sizes", /small.*medium.*large/s.test(f) && /FONT_PX/.test(f));
  ok("it sets one variable", /--read-size/.test(f));
  ok("it is applied before render", /initFontSize\(\)/.test(src("src/main.tsx")));
  const css = src("src/refresh.css");
  ok("the transcript follows the variable", /\.assistant-body \{[\s\S]*?var\(--read-size/.test(css));
}

/* -------------------------------- copy all ------------------------------- */

{
  const app = src("src/App.tsx");
  ok("one button copies the thread", /reply\.copyAll/.test(app));
  ok("roles are labelled", /m\.role === "user" \? t\("app\.you"\)/.test(app));
}

/* ------------------------- model sheet in composer ------------------------ */

{
  const app = src("src/App.tsx");
  /*
   * The top bar was carrying model, effort, project, share, artifacts and
   * account. Moving the model down to the composer frees it and puts the
   * control at thumb height.
   */
  ok("the model pill left the top bar", !/className="model-pill"/.test(app));
  ok("the effort pill left the top bar", !/className="effort-pill"/.test(app));
  ok("the sheet is wired", /<ModelSheet/.test(app));
}

{
  const c = src("src/components/Composer.tsx");
  ok("the trigger is in the composer", /className="model-trigger"/.test(c));
  ok("it shows model and effort", /model-trigger-name/.test(c) && /model-trigger-effort/.test(c));
}

{
  const s = src("src/components/ModelSheet.tsx");
  /* A radio circle reads as a form. A tick reads as "this is what you are using". */
  ok("the active model is ticked", /<IconCheck/.test(s));
  ok("the active model is not a radio", !/type="radio"/.test(s));
  ok("each model has a one-line note", /info\.note/.test(s));
  ok("effort sits under the model list", s.indexOf("effort-choices") > s.indexOf("models.map"));
}

{
  const p = src("src/lib/providers.ts");
  ok("every River model has a note", (p.match(/note:/g) || []).length >= 15);
  ok("effort hints exist", /effortHint/.test(p));
}

console.log(`\nround12: ${pass}/${pass + fail.length} passed`);
if (fail.length) process.exit(1);
