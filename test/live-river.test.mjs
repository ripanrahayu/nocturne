#!/usr/bin/env node
/**
 * A real request through the live proxy, using a prompt that is not a greeting.
 *
 * Greetings hide this bug: "Hu" gets three words and returns long before the
 * model starts composing. A real question makes it generate for seconds, which
 * is where the mixed Cina/Rusia/Inggris text appeared.
 *
 * Usage:
 *   RIVER_TOKEN="<supabase access token>" node test/live-river.test.mjs
 *
 * Find the token in the browser: DevTools → Application → Local Storage →
 * nocturne.session.v1 → access_token.
 */
const U = process.env.RIVER_URL || "https://nocturne-liard.vercel.app/api/river";
const TOKEN = process.env.RIVER_TOKEN;
const MODEL = process.env.RIVER_MODEL || "deepseek-ai/DeepSeek-V4.1-Flash";

if (!TOKEN) {
  console.error("Set RIVER_TOKEN to a Supabase access token first.");
  process.exit(2);
}

const PROMPTS = [
  [
    "the preset that broke",
    "Explain the architecture of this app: a local-first chat client with branching conversations, a prompt library, and optional cloud sync.",
  ],
  ["short, not a greeting", "Buggg ya ay"],
  ["the control that worked", "Hu"],
];

async function ask(label, content) {
  const t0 = Date.now();
  const res = await fetch(U, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${TOKEN}`,
    },
    body: JSON.stringify({
      model: MODEL,
      messages: [{ role: "user", content }],
      max_tokens: 4000,
      stream: true,
    }),
  });

  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  const raw = await res.text();

  if (!res.ok) {
    console.error(`${label}: HTTP ${res.status} — ${raw.slice(0, 200)}`);
    return null;
  }

  let out = "";
  for (const line of raw.split("\n")) {
    const s = line.trim();
    if (!s.startsWith("data:")) continue;
    const p = s.slice(5).trim();
    if (!p || p === "[DONE]") continue;
    try {
      out += JSON.parse(p).choices?.[0]?.delta?.content ?? "";
    } catch {
      /* keep-alive or partial line */
    }
  }

  const words = out.split(/\s+/).filter(Boolean).length;
  const cjk = (out.match(/[\u4e00-\u9fff]/g) || []).length;
  const cyr = (out.match(/[\u0400-\u04ff]/g) || []).length;
  const tag = /<\/?think/i.test(out);

  console.log(`\n=== ${label} ===`);
  console.log(
    `${secs}s · ${words} words · cjk=${cjk} cyrillic=${cyr} · raw think tag=${tag}`,
  );
  console.log(out.slice(0, 300).replace(/\n/g, " / "));
  return { words, cjk, cyr, tag };
}

let bad = 0;
for (const [label, content] of PROMPTS) {
  const r = await ask(label, content);
  if (!r) continue;
  // A few stray characters can be a quoted example; a wall of them is the bug.
  if (r.cjk + r.cyr > 0 && r.words > 20) {
    console.log("  ^ FAIL: this is the garbage-text bug");
    bad++;
  } else {
    console.log("  ^ ok");
  }
}

console.log(bad ? `\n${bad} prompt(s) produced garbage.` : "\nNo garbage.");
process.exit(bad ? 1 : 0);
