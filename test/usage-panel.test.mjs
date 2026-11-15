/**
 * The Usage panel: does it open, and does it answer the owner's real question?
 *
 * The page exists to show whether anyone else is spending the shared balance,
 * so these tests feed it a ledger with a stranger's refused attempt and check
 * that the page says so, loudly, rather than burying it.
 */
import { boot } from "./harness.mjs";

const t = await boot();
const { ok } = t;
await t.wait(800);
const w = t.dom.window;

// Seed a session so the panel has a token to send.
w.localStorage.setItem(
  "nocturne.session.v1",
  JSON.stringify({
    access_token: "tok",
    refresh_token: "r",
    expires_at: Date.now() + 3_600_000,
    user: { id: "u1", email: "ripanrahayu02@gmail.com" },
  }),
);

function usageRow(over = {}) {
  return {
    id: Math.random(),
    email: "ripanrahayu02@gmail.com",
    model: "deepseek-ai/DeepSeek-V4.1-Flash",
    status: 200,
    input_tokens: 100,
    output_tokens: 50,
    cost_usd: 0.0002,
    duration_ms: 900,
    created_at: new Date().toISOString(),
    ...over,
  };
}

let served = [usageRow(), usageRow()];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url).includes("/rest/v1/river_usage")) {
    return new Response(JSON.stringify(served), { status: 200 });
  }
  return realFetch(url, init);
};
w.fetch = globalThis.fetch;

// Open it from the chat tab's shortcuts (stage 2.2 moved them there).
const chatTab = [...w.document.querySelectorAll(".tabbar-btn")].find((b) => /Chat|Obrolan/.test(b.textContent));
t.click(chatTab);
await t.wait(300);
const usageBtn = [...w.document.querySelectorAll(".home-nav-btn")].find((b) => b.textContent.trim() === "Usage");
ok("chat tab has a Usage button", !!usageBtn);
t.click(usageBtn);
await t.wait(900);

const modal = w.document.querySelector(".usage-modal");
ok("panel opens", !!modal);
ok("panel is titled Usage", /Usage/.test(modal?.textContent ?? ""));
ok("it shows money spent", /\$/.test(modal?.textContent ?? ""));

const quiet = modal?.querySelector(".usage-verdict")?.textContent ?? "";
ok("with only my own calls it says so", /Only you have used|only you/i.test(quiet), quiet.slice(0, 80));

// Now the case that matters: a stranger tried and was refused.
served = [usageRow({ status: 403, email: "stranger@example.com", input_tokens: 0, output_tokens: 0, cost_usd: 0 }), ...served];
const refresh = w.document.querySelector('[aria-label="Refresh usage"]');
ok("there is a refresh control", !!refresh);
t.click(refresh);
await t.wait(900);

const loud = w.document.querySelector(".usage-verdict")?.textContent ?? "";
ok("a refused attempt is called out", /refused/i.test(loud), loud.slice(0, 100));
ok("it says nothing was spent", /nothing was spent/i.test(loud));
ok("the verdict dot turns to a warning", !!w.document.querySelector(".usage-dot.warn"));
ok("refused rows are marked in the log", !!w.document.querySelector(".usage-log li.refused"));

// Grouping must survive more than one day.
served = [
  usageRow(),
  usageRow({ created_at: new Date(Date.now() - 86_400_000).toISOString() }),
  usageRow({ created_at: new Date(Date.now() - 2 * 86_400_000).toISOString() }),
];
t.click(refresh);
await t.wait(900);
const bars = w.document.querySelectorAll(".usage-bar-row");
ok("bars are grouped per day", bars.length === 3, String(bars.length));

// An empty ledger must read as calm, not as an error.
served = [];
t.click(refresh);
await t.wait(900);
const empty = w.document.querySelector(".usage-verdict")?.textContent ?? "";
ok("empty ledger explains itself", /No usage recorded yet/i.test(empty), empty.slice(0, 80));

// Closing works.
const close = w.document.querySelector('.usage-modal [aria-label="Close"]');
ok("panel has a close control", !!close);
t.click(close);
await t.wait(400);
ok("panel closes", !w.document.querySelector(".usage-modal"));

const pass = t.checks.filter((c) => c.pass).length;
for (const c of t.checks) console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}${!c.pass && c.extra ? `  (${c.extra})` : ""}`);
console.log(`\n${pass}/${t.checks.length} passed`);
process.exit(pass === t.checks.length ? 0 : 1);
