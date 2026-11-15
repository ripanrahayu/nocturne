import fs from "node:fs";
import { boot, streamReply, storeKeyOf } from "./harness.mjs";

/**
 * Bugs reported from real use:
 *   1. A new chat never reaches the sidebar
 *   2. Delete appears to work but the chat stays
 *   3. A bare "HTTP 405" is shown instead of an explanation
 *   4. Old duplicate titles keep their duplicates
 */

const seedConv = (id, title, ageMs, content = "") => ({
  id,
  title,
  createdAt: Date.now() - ageMs,
  updatedAt: Date.now() - ageMs,
  messages: content
    ? {
        m1: {
          id: "m1",
          role: "user",
          content,
          createdAt: Date.now() - ageMs,
          parentId: null,
        },
      }
    : {},
  headId: content ? "m1" : null,
  model: "deepseek-ai/DeepSeek-V4.1-Flash",
  systemPrompt: "",
  pinned: false,
  usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
});

const SEED = {
  currentId: "c1",
  conversations: [
    seedConv("c1", "Here's a stack trace and what I've tried", 780_000),
    seedConv("c2", "Explain the architecture", 900_000),
    seedConv("c3", "Explain the architecture", 950_000),
    seedConv("c4", "Hi", 1_000_000, "hello there"),
    seedConv("c5", "Hi", 1_100_000, "hello again"),
  ],
  presets: [],
  settings: {
    providerId: "river",
    keys: {},
    customBaseUrl: "",
    customModel: "",
    systemPrompt: "",
    temperature: 1,
    maxTokens: 4000,
    historyLimit: 20,
    streaming: true,
  },
};

const t = await boot({ respond: streamReply(["ok", "ok"]), storage: SEED });
const { ok, wait, click } = t;
await wait(400);
const w = t.dom.window;
const doc = w.document;

const titles = () => [...doc.querySelectorAll(".dash-row-title")].map((e) => e.textContent);
const goTab = async (re) => {
  click([...doc.querySelectorAll(".tabbar-btn")].find((b) => re.test(b.textContent)));
  await wait(300);
};
const goDashboard = () => goTab(/Dashboard/);
// The history list is the Obrolan (Chat) tab's root since stage 2.1.
const goList = () => goTab(/Chat/);

/* ------------------- 1. a new chat must appear -------------------------- */

await goList();
ok("the seed conversations are listed", titles().length === 5, String(titles().length));

// Stage 2.2: Chat baru sits on the list itself, above the history.
click(doc.querySelector(".home-new"));
await wait(400);
await goList();

const afterNew = titles();
ok("a new chat appears in the chat list", afterNew.length === 6, `${afterNew.length}: ${afterNew.join(" | ")}`);
ok("it is listed first", /New chat/.test(afterNew[0] ?? ""), afterNew[0]);

// Open it again and send in it, which is what the reporter did.
click(doc.querySelector(".dash-row-main"));
await wait(300);
const composedTa = doc.querySelector(".composer textarea");
t.type("Hiii");
click(doc.querySelector(".composer .send-btn"));
await wait(1800);
await goList();

const afterSend = titles();
ok(
  "it keeps its place after sending",
  afterSend.length === 6 && afterSend.some((x) => /Hiii/.test(x)),
  afterSend.join(" | "),
);

/* ---------------------- 2. delete must delete --------------------------- */

// jsdom's confirm returns false by default; the reporter accepted the dialog.
w.confirm = () => true;

const before = titles().length;
const isHi = (el) => /^Hi( \(\d+\))?$/.test((el.querySelector(".dash-row-title")?.textContent ?? "").trim());
const row = [...doc.querySelectorAll(".dash-row")].find(isHi);
const delBtn = [...(row?.querySelectorAll("button") ?? [])].find(
  (b) => b.getAttribute("title") === "Delete",
);
ok("the delete control exists on a row", !!delBtn);

const confirms = [];
let n = 0;
// The app reads confirm() from the global scope, not window.
globalThis.confirm = (msg) => {
  n++;
  confirms.push(msg);
  return true;
};

delBtn.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
await wait(500);

ok("the chat is gone from the list", titles().length === before - 1, `${before} → ${titles().length}`);
ok("one click asks once", n === 1, `${n} prompts: ${confirms.join(" / ")}`);

// Both duplicates in the seed carried the same title, so delete the other one
// too and confirm nothing comes back.
const secondHi = [...doc.querySelectorAll(".dash-row")].find(isHi);
if (secondHi) {
  const btn2 = [...secondHi.querySelectorAll("button")].find((b) => b.getAttribute("title") === "Delete");
  btn2?.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  await wait(500);
}

ok(
  "no deleted chat survives the reload",
  !titles().some((x) => /^Hi( \(\d+\))?$/.test(x)),
  titles().join(" | "),
);

const saved = JSON.parse(w.localStorage.getItem(storeKeyOf(w)) || "{}");
ok(
  "and storage agrees",
  !saved.conversations.some((c) => /^Hi( \(\d+\))?$/.test(c.title)),
  saved.conversations.map((c) => c.title).join(" | "),
);

/* ---------------- 4. old duplicates must be distinguished --------------- */

// The seed is exactly the reporter's situation: two "Hi" and two "Explain the
// architecture” written before uniqueness existed. Loading must repair them.
const nowTitles = titles();
ok(
  "old duplicate titles are repaired on load",
  new Set(nowTitles).size === nowTitles.length,
  nowTitles.join(" | "),
);
ok(
  "the repair is visible, not silent",
  nowTitles.some((x) => /\(2\)/.test(x)),
  nowTitles.join(" | "),
);

/* ------------------ 3. an HTTP error must be readable ------------------- */

const apiSrc = fs.readFileSync(new URL("../src/lib/api.ts", import.meta.url), "utf8");
ok(
  "the API maps status codes to sentences",
  /405/.test(apiSrc),
  "no 405 handling found",
);
ok(
  "a raw status is not shown on its own",
  !/`HTTP \$\{res\.status\}`/.test(apiSrc),
);

/* --------------------------- sign-in pointer --------------------------- */

const syncSrc = fs.readFileSync(new URL("../src/lib/sync.ts", import.meta.url), "utf8");
ok(
  "the sign-in message names a control that exists",
  !/Sign in at the bottom of the sidebar/.test(apiSrc),
);

/* ------------------------------- report -------------------------------- */

for (const c of t.checks) {
  console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}${!c.pass && c.extra ? `  (${c.extra})` : ""}`);
}
const passed = t.checks.filter((c) => c.pass).length;
console.log(`\nbugs3: ${passed}/${t.checks.length} passed`);
process.exit(passed === t.checks.length ? 0 : 1);
