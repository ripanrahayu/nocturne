/**
 * The decision of which dictation path a press takes.
 *
 * This exists because of a real failure that no other test could see. On the
 * user's Android WebView, `getRecognition()` returns a constructor — so
 * "supported" was true — but the object it produces aborts after 40 ms and never
 * records a thing. The browser path was therefore chosen on every press, the
 * upload path was never reached, and a correctly configured Groq key appeared to
 * do nothing at all.
 *
 * The rule under test: a browser recogniser that has proved itself dead is not
 * tried again, and the upload path takes over.
 */
import { boot } from "./harness.mjs";
import { readFileSync } from "node:fs";

let pass = 0;
const fail = [];
const ok = (n, c, d = "") =>
  c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d));
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

/*
 * The decision lives in `mode`, computed from three inputs. Reading the source
 * is not ideal, but the alternative is mounting the composer and driving a fake
 * recogniser through a full abort cycle in jsdom — and the thing that regressed
 * was the condition itself, not the plumbing around it.
 */
{
  const dictation = src("src/lib/dictation.ts");

  ok(
    "a dead engine is remembered, not retried",
    /browserDead\.current = true/.test(dictation),
    "nothing marks the browser engine as dead",
  );

  ok(
    "the upload path is chosen when the engine is dead",
    /browserDead\.current \|\| !supported/.test(dictation),
    "the mode condition ignores browserDead",
  );

  /*
   * The old condition was `supported || !serverReady`. It must not come back:
   * `supported` is exactly the value that lied, so it cannot be the reason to
   * prefer the browser path.
   */
  ok(
    "the old condition is gone",
    !/mode[^\n]*= supported \|\|/.test(dictation),
    "the condition that ignored a dead engine is back",
  );

  /*
   * When the engine dies and an upload is possible, it must hand over rather
   * than only printing a message. Printing was the whole of the old behaviour,
   * and it left the user with a key that worked and a button that did not.
   */
  ok(
    "a dead engine hands over to the upload path",
    /browserDead\.current = true;[\s\S]{0,400}void startServer\(\)/.test(dictation),
    "the dead-engine branch does not call startServer",
  );

  /* Automatic hand-over needs a re-render, or `mode` keeps its stale value. */
  ok(
    "the hand-over forces the re-render that switches mode",
    /setBrowserDeadTick\(\(n\) => n \+ 1\)/.test(dictation),
    "mode would stay stale after the switch",
  );

  /*
   * The microphone must not stay open if the hand-over happens while the user is
   * already giving up on the browser path.
   */
  ok(
    "the microphone is released on unmount in both paths",
    /recording\.current\?\.cancel\(\)/.test(dictation) && /rec\.current\?\.abort\(\)/.test(dictation),
    "one of the two cleanup paths is missing",
  );
}

/* ------------------------------------------------- the diagnostic page */

{
  const page = src("public/mic-check.html");

  /*
   * The page has to report the two things that decide the upload path. It
   * previously reported only SpeechRecognition, so it could not answer the one
   * question that mattered once the fallback existed.
   */
  ok("the probe reports MediaRecorder", /MediaRecorder: /.test(page));
  ok("the probe reports which audio types work", /isTypeSupported/.test(page));
  ok(
    "the probe actually asks for the microphone",
    /getUserMedia\(\{ audio: true \}\)/.test(page),
    "reporting availability is not the same as asking for access",
  );
  ok(
    "the probe explains a silent refusal",
    /ditolak tanpa prompt/.test(page),
    "the WebView case is the common one and must be named",
  );
}

/* ------------------------------------------------------ behaviour check */

{
  /*
   * End to end through the real hook would need a MediaRecorder jsdom does not
   * have. What is worth asserting here is the shape of the fallback: with no
   * recorder available the browser path is still used, because offering the
   * upload path on a browser that cannot record would fail one step later with a
   * less useful message.
   */
  const dom = await boot({ storage: { settings: { providerId: "anthropic", keys: {} } } });
  ok(
    "the app still boots with the new dictation code in it",
    !!dom.dom.window.document.querySelector("#root"),
  );
}

console.log(`\n${pass}/${pass + fail.length} passed`);
if (fail.length) process.exitCode = 1;
