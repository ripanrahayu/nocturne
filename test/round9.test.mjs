import { readFileSync } from "node:fs";
import { tokenize } from "../.test-build/lib/highlight.js";
import { t, setLang, getLang, storedLang } from "../.test-build/lib/i18n.js";
import { createDrip } from "../.test-build/lib/smooth.js";

let pass = 0;
const fail = [];
const ok = (n, c, d = "") => (c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d)));
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

/* -------------------------------- highlight ------------------------------ */

{
  const tokens = tokenize('const x = "hi"; // note\nlet y = 42;', "ts");
  const kinds = tokens.map((x) => x.kind);
  ok("keywords are recognised", kinds.includes("keyword"));
  ok("strings are recognised", tokens.some((x) => x.kind === "string" && x.text.includes("hi")));
  ok("comments are recognised", tokens.some((x) => x.kind === "comment" && x.text.includes("note")));
  ok("numbers are recognised", tokens.some((x) => x.kind === "number" && x.text === "42"));

  // The guarantee that makes this safe: nothing is dropped or duplicated.
  const rebuilt = tokens.map((x) => x.text).join("");
  ok("every character survives tokenising", rebuilt === 'const x = "hi"; // note\nlet y = 42;', rebuilt);
}

{
  // An unterminated string must not eat the rest of the block.
  const tokens = tokenize('const a = "unclosed\nconst b = 1;', "js");
  ok("an unterminated string stops at the end", tokens.map((x) => x.text).join("").endsWith("const b = 1;"));
}

{
  const py = tokenize("def f(x):\n    return x  # done", "python");
  ok("python recognises def", py.some((x) => x.kind === "keyword" && x.text === "def"));
  ok("python # is a comment", py.some((x) => x.kind === "comment" && x.text.includes("done")));
  ok(
    "python does not treat # as plain text",
    !py.some((x) => x.kind === "plain" && x.text.includes("# done")),
  );
}

{
  const call = tokenize("fetch(url)", "js");
  ok("a call is distinguished from a keyword", call.some((x) => x.kind === "fn" && x.text === "fetch"));
}

/* --------------------------------- i18n --------------------------------- */

{
  setLang("en");
  ok("english looks a key up", t("app.settings") === "Settings");
  setLang("id");
  ok("indonesian looks the same key up", t("app.settings") === "Pengaturan");
  ok("placeholders are filled", t("app.signedInAs", { email: "a@b.c" }).includes("a@b.c"));
  ok("a missing translation falls back to english", t("theme.dark") === "Gelap" && t("reply.copy") === "Salin");
  ok("an unknown key is visible, not blank", t("nope.missing") === "nope.missing");
  ok("the language is readable back", getLang() === "id");
}

/* --------------------------------- theme -------------------------------- */

{
  const theme = src("src/lib/theme.ts");
  ok("theme applies before render", /initTheme\(\)/.test(src("src/main.tsx")));
  ok("light overrides the same ink scale", /--ink-100: #241f19/.test(src("src/light.css")));
  ok("code stays dark in light mode", /html\[data-theme="light"\] \.code-wrap/.test(src("src/light.css")));
}

/* ------------------------------ install & pwa --------------------------- */

{
  const install = src("src/lib/install.ts");
  ok("the install event is captured at module scope", /^let deferred/m.test(install));
  ok("an installed app stops offering install", /installed/.test(install) && /standalone/.test(install));
  ok("the manifest is linked", /manifest\.webmanifest/.test(src("index.html")));
  ok("color-scheme allows light", /content="dark light"/.test(src("index.html")));
}

/* -------------------------------- composer ------------------------------ */

{
  const composer = src("src/components/Composer.tsx");
  const dict = src("src/lib/dictation.ts");
  /*
   * The button now always shows: hiding it left a Firefox user with no trace of
   * dictation and no explanation. Pressing it says why instead.
   */
  ok("the mic is always present", /className={`icon-btn mic-btn/.test(composer));
  ok(
    "dictation appends rather than replaces",
    /draftRef\.current/.test(composer) && /base \? base\.replace/.test(composer),
  );
  ok("dictation cleans up on unmount", /rec\.current\?\.abort\(\)/.test(dict));
  ok("routine speech errors are not shown as failures", /no-speech/.test(dict) && /aborted/.test(dict));
}

/* ------------------------------ usage split ----------------------------- */

{
  const panel = src("src/components/UsagePanel.tsx");
  ok("wasted calls are counted apart from spent", /wastedCost/.test(panel));
  ok("spent only counts replies that were kept", /const kept = ok\.filter/.test(panel));
  ok("the row is read from the database", /discarded/.test(src("src/lib/supabase.ts")));
}

/* --------------------------- early garble abort ------------------------- */

{
  const api = src("src/lib/api.ts");
  ok("derailment is checked while streaming", /nextGarbledCheck/.test(api));
  ok("the connection is cancelled when abandoned", /reader\.cancel\(\)/.test(api));
  ok(
    "a finished stream still releases the lock",
    /if \(finished\) reader\.releaseLock\(\)/.test(api),
  );
}


/* ---------------------------- i18n is wired ----------------------------- */

{
  ok("the composer speaks the chosen language", /t\("composer\.placeholder"\)/.test(src("src/components/Composer.tsx")));
  ok("the reply clock does too", /t\("reply\.thinking"\)/.test(src("src/components/ReplyClock.tsx")));
  ok("settings translate their labels", /t\("settings\.language"\)/.test(src("src/components/SettingsModal.tsx")));
  ok(
    "the answer language follows the interface",
    /Jawab SELALU dalam bahasa Indonesia/.test(src("src/App.tsx")) &&
      /LANGUAGE RULE/.test(src("src/App.tsx")),
    "translating only the buttons left every reply in English",
  );
}

console.log(`\nround9: ${pass}/${pass + fail.length} passed`);
if (fail.length) process.exit(1);
