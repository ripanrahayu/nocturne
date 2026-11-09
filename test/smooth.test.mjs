import { readFileSync } from "node:fs";
import { createDrip } from "../.test-build/lib/smooth.js";

let pass = 0;
const fail = [];
const ok = (n, c, d = "") => (c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d)));
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

/* ---------- the drip is a pure structure, so test it directly ---------- */

{
  const d = createDrip(3, 120);
  ok("nothing is shown before any text arrives", d.tick(0) === 0);

  const first = d.tick(50);
  ok("a small arrival is let out gradually", first > 0 && first < 50, `showed ${first} of 50`);

  let guard = 0;
  while (d.shown() < 50 && guard++ < 100) d.tick(50);
  ok("it catches up with what has arrived", d.shown() === 50);
  ok("it never shows more than exists", d.tick(50) === 50);
}

{
  const d = createDrip(3, 120);
  const burst = 3000;
  const started = d.tick(burst);
  ok("a large burst is not revealed all at once", started < burst, `showed ${started} of ${burst}`);

  let ticks = 1;
  while (d.shown() < burst && ticks < 1000) {
    d.tick(burst);
    ticks++;
  }
  ok(
    "a 3000-character burst finishes in bounded time",
    ticks < 200,
    `took ${ticks} ticks, which at 30ms is over 6s of dripping`,
  );
}

{
  const d = createDrip(3, 120);
  d.tick(10);
  d.flush();
  ok("flush releases everything at once", d.tick(9999) === 9999);
  ok(
    "a finished turn can never be left partly hidden",
    d.shown() === 9999,
    "smoothing must not swallow the end of an answer",
  );
}

/* ---------- the wiring ---------- */

const comp = src("src/components/ProgressiveText.tsx");
const view = src("src/components/MessageView.tsx");
const clock = src("src/components/ReplyClock.tsx");
const css = src("src/refresh.css");

ok("the assistant body renders through the drip", /ProgressiveText/.test(view));
ok("the drip flushes when the turn ends", /drip\.current\.flush\(\)/.test(comp));
ok(
  "a non-streaming message is shown in full immediately",
  /if \(!streaming\) \{[\s\S]*?setVisible\(text\.length\)/.test(comp),
  "history and finished replies must never drip",
);
ok("only this subtree re-renders on a tick", !/ProgressiveText/.test(src("src/App.tsx")));

ok(
  "the clock says Thinking before any text",
  /composing \? t\("reply\.thinking"\) : t\("reply\.answering"\)/.test(clock),
);
ok("it shows breathing dots while composing", /reply-clock-dots/.test(clock) && /reply-clock-dots/.test(css));
ok("the dots respect reduced motion", /prefers-reduced-motion/.test(css));

console.log(`\nsmooth: ${pass}/${pass + fail.length} passed`);
if (fail.length) process.exit(1);
