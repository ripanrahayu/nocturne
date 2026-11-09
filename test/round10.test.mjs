import { readFileSync } from "node:fs";
import {
  artifactKind,
  collectArtifacts,
  looksLikeDocument,
  previewDocument,
} from "../.test-build/lib/artifact.js";
import { tokenize } from "../.test-build/lib/highlight.js";

let pass = 0;
const fail = [];
const ok = (n, c, d = "") => (c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d)));
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

/* --------------------------------- kinds --------------------------------- */

{
  const doc = "<!doctype html><html><body><h1>Hi</h1></body></html>";
  ok("a full html document is previewable", artifactKind("html", doc) === "html");
  ok("doctype alone is enough", looksLikeDocument(doc));

  /*
   * A fragment loses the stylesheet it was written against, so previewing it
   * would look broken and teach the user not to trust the panel.
   */
  ok("an html fragment is not previewed", artifactKind("html", "<div>hi</div>") === "code");
  ok("a fragment is not mistaken for a document", !looksLikeDocument("<div>hi</div>"));
}

{
  const doc = "<html><body>hi</body></html>";
  ok("an unlabelled page is still recognised", artifactKind("", doc) === "html");
  ok("a mislabelled xml page is recognised", artifactKind("xml", doc) === "html");
  ok("svg is its own kind", artifactKind("svg", "<svg></svg>") === "svg");
  ok("markdown is its own kind", artifactKind("md", "# Title") === "markdown");
  ok("typescript stays code", artifactKind("tsx", "export const A = () => null") === "code");
}

/* -------------------------------- grouping ------------------------------- */

{
  const blocks = [
    { lang: "html", code: "<!doctype html><html><head><title>Chart</title></head></html>" },
    { lang: "python", code: "def fetch_rows():\n    return []" },
    // a shell one-liner is not a file
    // a shell one-liner is not a file
    { lang: "bash", code: "npm run dev" },
    { lang: "", code: "x" },
  ];
  const arts = collectArtifacts("m1", blocks);
  ok("one-liners are dropped", arts.length === 2, String(arts.length));
  ok("the title comes from the page", arts[0].title === "Chart", arts[0].title);
  ok("the title comes from the function", arts[1].title === "fetch_rows", arts[1].title);
  ok("ids are unique within a message", new Set(arts.map((a) => a.id)).size === arts.length);
}

{
  const arts = collectArtifacts("m2", [
    { lang: "js", code: "const a = 123456789012345678901234;" },
  ]);
  ok("an unnamed block still gets a title", arts[0].title.trim().length > 0);
  ok("an unnamed block says what it is", /JS|SNIPPET/i.test(arts[0].title), arts[0].title);
}

{
  /*
   * Two unnamed blocks must not both read "Snippet 1" — identical tabs are
   * impossible to tell apart once there are more than one.
   */
  const arts = collectArtifacts("m3", [
    { lang: "css", code: "body { margin: 0; padding: 0; box-sizing: border-box; }" },
    { lang: "css", code: "h1 { font-size: 2rem; line-height: 1.2; letter-spacing: -0.02em; }" },
  ]);
  ok("unnamed blocks are numbered apart", arts[0].title !== arts[1].title);
}

/* -------------------------------- preview -------------------------------- */

{
  const svg = collectArtifacts("m4", [
    { lang: "svg", code: '<svg width="50" height="50"><circle r="20" cx="25" cy="25"/></svg>' },
  ])[0];
  const doc = previewDocument(svg);
  /*
   * A bare SVG on a dark background is black-on-black. The wrapper centres it and
   * sets a background instead of leaving the document to guess.
   */
  ok("an svg preview is centred", /place-items:center/.test(doc));
  ok("an svg preview has a background", /background:#0b0b0e/.test(doc));
  ok("the svg survives intact", doc.includes('<circle r="20"'));
}

{
  const html = collectArtifacts("m5", [
    { lang: "html", code: "<!doctype html><html><body>hi</body></html>" },
  ])[0];
  // An HTML document is handed over untouched: no injected stylesheet to fight.
  ok("an html preview is passed through", previewDocument(html) === html.code);
}

/* ------------------------------- the panel ------------------------------- */

{
  const panel = src("src/components/ArtifactPanel.tsx");
  /*
   * The frame holds model-written JavaScript. Without an opaque origin it could
   * read this app's localStorage, its Supabase session and the API keys in it.
   */
  ok("the frame runs scripts", /allow-scripts/.test(panel));
  ok(
    "the frame has no same-origin access",
    /sandbox="[^"]*allow-scripts[^"]*"/.test(panel) &&
      !/sandbox="[^"]*allow-same-origin[^"]*"/.test(panel),
    "same-origin would hand model-written code the app's keys",
  );
  ok("preview is available only for documents", /active\.kind !== "code"/.test(panel));
  ok("the panel can copy", /copyText\(active\.code\)/.test(panel));
  ok("the panel can download with an extension", /extFor\(active\.lang\)/.test(panel));
}

{
  const app = src("src/App.tsx");
  ok("artifacts are collected from the whole thread", /flatMap\(\(m\) =>/.test(app));
  ok(
    "the panel sits beside the chat, inside the app row",
    app.indexOf('<div className="app">') < app.indexOf("<ArtifactPanel"),
  );
  ok("the topbar button counts them", /artifact-count/.test(app));
}

/* ------------------------------ translation ------------------------------ */

{
  const i18n = src("src/lib/i18n.ts");
  ok("hero is translated", /"app\.emptyWhere": "Mulai dari mana\?"/.test(i18n));
  ok("starters are translated", /"app\.starter1": "Benahi bug/.test(i18n));
  ok("the sidebar footer is translated", /"app\.sessionTokens": "Token sesi"/.test(i18n));
  ok("the reply actions are translated", /"app\.regenerate": "Ulangi"/.test(i18n));
  ok("message groups are translated", /"group\.today": "Hari ini"/.test(i18n));
}

{
  const sidebar = src("src/components/Sidebar.tsx");
  ok("the sidebar reads the language", /t\("app\.newChat"\)/.test(sidebar));
  ok("group labels follow it too", /t\("group\.today"\)/.test(sidebar));
}

/* -------------------------------- effort --------------------------------- */

{
  const providers = src("src/lib/providers.ts");
  /*
   * Only four models had an effort map, so picking any other River model emptied
   * the pill out of the topbar and took the setting away with it.
   */
  ok("every river model declares effort levels", /"moonshotai\/Kimi-K3"/.test(providers));
  ok("nemotron declares them too", /Nemotron-3\.5-Super[^"]*": \{/.test(providers));
  ok("a dotted id is quoted", /"GLM-5\.3": \{/.test(providers));
}

{
  const css = src("src/refresh.css");
  ok(
    "the effort pill is not hidden on a phone",
    !/\.topbar \.effort-pill \{\s*display: none/.test(css),
    "this is the device the app is used on",
  );
}

/* --------------------------------- mic ----------------------------------- */

{
  const composer = src("src/components/Composer.tsx");
  const dict = src("src/lib/dictation.ts");
  /*
   * setDraft takes a string. Passing it a function left the box unchanged and
   * swallowed the error, so the button looked alive and did nothing.
   */
  ok("dictation does not pass a function to setDraft", !/setDraft\(\(draft \?/.test(composer));
  ok("dictation reads the live draft", /draftRef\.current/.test(composer));
  ok("listening is shown", /Mendengarkan/.test(composer));

  ok("a failed start says why", /InvalidStateError/.test(dict));
  ok("an unsupported browser says so", /tidak punya pengenal suara/.test(dict));
  ok("https is required and stated", /isSecureContext/.test(dict));
}

console.log(`\nround10: ${pass}/${pass + fail.length} passed`);
if (fail.length) process.exit(1);
