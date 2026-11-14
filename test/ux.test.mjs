import fs from "node:fs";
import { boot, streamReply } from "./harness.mjs";

/**
 * The five fixes from the audit:
 *   1. About is a dialog, not alert()
 *   2. Usage stops repeating the same model name four times
 *   3. The last message carries a timestamp; a reply shows how long it took
 *   4. Regenerate is available on every reply, not just the newest
 *   5. Effort level appears only on models that accept it
 */

const SEED = {
  currentId: "c1",
  conversations: [
    {
      id: "c1",
      title: "Test River Deepseek",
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

const SESSION = {
  access_token: "test-token",
  refresh_token: "refresh",
  expires_at: Date.now() + 3_600_000,
  user: { id: "u1", email: "ripanrahayu02@gmail.com" },
};
/*
 * Signed in, the store lives under the user's own key: every account on a
 * device keeps a separate history. Without Supabase configured there is no
 * session, and the plain key is used.
 */
const storeKey = (w) => (w.localStorage.getItem("nocturne.session.v1") && w.localStorage.getItem("nocturne.store.v1.u.u1") ? "nocturne.store.v1.u.u1" : "nocturne.store.v1");

const okReply = async (href) => {
  if (!href.includes("/api/river")) return null;
  return new Response(
    'data: {"choices":[{"delta":{"content":"Hello from the fake stream."}}]}\n\n' +
      'data: {"choices":[{"delta":{},"usage":{"prompt_tokens":11,"completion_tokens":7}}]}\n\n' +
      "data: [DONE]\n\n",
    { status: 200, headers: { "content-type": "text/event-stream" } },
  );
};

const t = await boot({
  respond: streamReply(["ok"]),
  route: okReply,
  storage: SEED,
  session: SESSION,
});
const { ok } = t;
await t.wait(600);
const w = t.dom.window;
const doc = w.document;

/* ---------------------------- 1. About modal ---------------------------- */

let alerted = false;
w.alert = () => {
  alerted = true;
};

const settingsTabBtn = [...doc.querySelectorAll(".tabbar-btn")].find((b) =>
  /Settings|Pengaturan/.test(b.textContent ?? ""),
);
t.click(settingsTabBtn);
await t.wait(300);
const aboutBtn = [...doc.querySelectorAll(".settings-row")].find((b) =>
  /About|Tentang/i.test(b.textContent ?? ""),
);
ok("About is in the settings tab", !!aboutBtn);

t.click(aboutBtn);
await t.wait(400);

ok("About does not use alert()", !alerted);
const about = doc.querySelector(".about");
ok("About opens a real dialog", !!about);
ok("the dialog is labelled", about?.getAttribute("aria-label") === "About Nocturne");
ok("it shows the product name", /Nocturne/.test(about?.textContent ?? ""));
ok("it shows a version", /Version 0\.1\.0/.test(about?.textContent ?? ""));

const aboutText = about?.textContent ?? "";
// The alert() text claimed there were no servers or accounts. That stopped
// being true when sync shipped, so the dialog must not repeat it.
ok("it no longer claims there are no accounts", !/No servers, no accounts/i.test(aboutText));
/*
 * The wording changed in v21: the dialog explains itself in the words a person
 * uses rather than in browser jargon ("localStorage", "row level security"),
 * and the sync line is built from whichever of three states applies.
 */
ok("it explains what stays local", /saved in your phone|tersimpan di browser/i.test(aboutText), aboutText.slice(0,120));
ok("it explains what is synced", /dicadangkan|cadangan|backed up|synced/i.test(aboutText));
ok("it states the current provider", /Provider/.test(aboutText));

t.click(doc.querySelector('.about [aria-label="Close"]'));
await t.wait(300);
ok("the dialog closes", !doc.querySelector(".about"));

/* -------------------- 4. Regenerate on every reply --------------------- */

t.type("hello there");
t.click(doc.querySelector(".composer .send-btn"));
await t.wait(2500);

const messages = [...doc.querySelectorAll(".msg")];
ok("a conversation exists", messages.length >= 2);

const acts = [...doc.querySelectorAll(".msg.assistant .msg-actions .act")].map((b) =>
  (b.textContent ?? "").trim(),
);
ok("the reply has actions", acts.length > 0, acts.join(" / "));
ok("Regenerate is offered on the reply", acts.includes("Regenerate"), acts.join(" / "));

/* ----------------------- 3. Timing on the last turn -------------------- */

const when = doc.querySelector(".msg-clock");
ok("the last message carries a timestamp", !!when, when?.textContent);
ok("the timestamp has an absolute title for hover", !!when?.getAttribute("title"));

const clockEl = doc.querySelector(".reply-clock");
const store = JSON.parse(w.localStorage.getItem(storeKey(w)) || "{}");
const allMsgs = Object.values(store.conversations?.[0]?.messages ?? {});
const withElapsed = allMsgs.filter((m) => m.elapsedMs != null);
ok(
  "the clock shows the elapsed time",
  !!clockEl,
  `clock=${clockEl?.textContent ?? "none"} | elapsedMs msgs=${withElapsed.length}`,
);

/* ------------------- 5. Effort only where supported -------------------- */

/*
 * The model picker moved from a top-bar select into a composer sheet. What it
 * offers is unchanged; where it lives is not.
 */
const trigger = doc.querySelector(".model-trigger");
ok("the model picker is in the composer", !!trigger);

const riverModel = "deepseek-ai/DeepSeek-V4.1-Flash";
const { effortOptions } = await import("../.test-build/lib/providers.js");
const levels = (effortOptions(riverModel) ?? []).map((o) => o.label);
{
  ok("supported models get an effort picker", levels.length === 3);
  ok(
    "it offers three named levels",
    levels.length === 3 && /Quick/.test(levels[0]) && /Thorough/.test(levels[2]),
    levels.join(" / "),
  );

  // The level has to survive into settings, keyed by model. Opening the sheet
  // and tapping a level is the new path; a stored value is what matters.
  const buttons = [...doc.querySelectorAll(".model-trigger")];
  if (buttons[0]) buttons[0].click();
  await t.wait(120);
  const levelBtn = [...doc.querySelectorAll(".effort-choice")].find((b) => /Thorough/.test(b.textContent));
  if (levelBtn) levelBtn.click();
  await t.wait(2600);
  const after = JSON.parse(w.localStorage.getItem(storeKey(w)) || "{}");
  ok(
    "the chosen level is stored per model",
    after.settings?.effort?.["deepseek-ai/DeepSeek-V4.1-Flash"] === "high",
    JSON.stringify(after.settings?.effort),
  );
}

/* A model with no declared support must not offer the control. */
ok(
  "unsupported models hide the picker",
  (effortOptions("claude-sonnet-4-5-20250929") ?? []).length === 0,
);

/* ---------------- 2. Usage must not repeat the raw id ------------------- */

const panel = fs.readFileSync(new URL("../src/components/UsagePanel.tsx", import.meta.url), "utf8");
ok("Usage shortens vendor prefixes", /prettyModel\(model\)/.test(panel));
ok("the log row uses the short name too", /prettyModel\(r\.model\)/.test(panel));
ok("the log hides its model column when only one model ran", /\{!singleModel &&/.test(panel));

/* ------------- 3b. a failed turn must not claim a duration --------------- */

// An error arrives in milliseconds. Showing "0s" next to a failure would read
// as a performance figure for an answer that never happened.
{
  const t2 = await boot({
    respond: streamReply(["ok"]),
    route: async (href) => {
      if (!href.includes("/api/river")) return null;
      return new Response(JSON.stringify({ error: "upstream exploded" }), {
        status: 500,
        headers: { "content-type": "application/json" },
      });
    },
    storage: SEED,
    session: SESSION,
  });
  await t2.wait(600);
  const w2 = t2.dom.window;
  t2.type("break please");
  t2.click(w2.document.querySelector(".composer .send-btn"));
  await t2.wait(2000);

  const st = JSON.parse(w2.localStorage.getItem(storeKey(w2)) || "{}");
  const list = Object.values(st.conversations?.[0]?.messages ?? {});
  const failed = list.find((m) => m.role === "assistant");
  ok("a failed turn is recorded with an error", !!failed?.error, failed?.error);
  ok("a failed turn has no duration", failed?.elapsedMs == null, String(failed?.elapsedMs));
  ok(
    "and no clock is drawn for it",
    !w2.document.querySelector(".reply-clock"),
    w2.document.querySelector(".reply-clock")?.textContent,
  );
}

/* ------------------------------- report -------------------------------- */

for (const c of t.checks) {
  console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}${!c.pass && c.extra ? `  (${c.extra})` : ""}`);
}
const passed = t.checks.filter((c) => c.pass).length;
console.log(`\nux: ${passed}/${t.checks.length} passed`);
process.exit(passed === t.checks.length ? 0 : 1);
