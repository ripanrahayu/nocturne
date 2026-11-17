import { boot, streamReply } from "./harness.mjs";
import { createSupabaseMock } from "./supabase-mock.mjs";

/*
 * A pull must never delete local messages. The server copy of this
 * conversation is NEWER by the clock but holds only the first message —
 * a stale session pushed it. The local copy is older by the clock and
 * holds a second message that exists nowhere else. Before the guard,
 * the merge replaced the whole conversation on the timestamp alone and
 * the local-only message vanished.
 */

const mock = createSupabaseMock();
const uid = mock.seedUser("penjaga@test.dev", "rahasia123");
mock.db.profiles.set(uid, { id: uid, email: "penjaga@test.dev", plan: "free", plan_until: null });

const m1 = { id: "m1", role: "user", content: "pesan pertama", createdAt: 1000, parentId: null };
const m2 = { id: "m2", role: "assistant", content: "jawaban lokal yang cuma ada di sini", createdAt: 1100, parentId: "m1" };
const base = {
  id: "conv-guard",
  createdAt: 900,
  model: "claude-sonnet-4-5-20250929",
  systemPrompt: "",
  usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 },
};

// Server: newer timestamp, older content (m2 missing).
mock.seedConversation(uid, {
  ...base,
  title: "Salinan server basi",
  updatedAt: Date.now() + 100_000,
  messages: { m1 },
  headId: "m1",
});

const t = await boot({
  login: true,
  path: "/masuk",
  respond: streamReply(["ok"]),
  route: mock.route.bind(mock),
  storage: {
    conversations: [
      {
        ...base,
        title: "Penjaga lokal",
        updatedAt: 1000,
        messages: { m1, m2 },
        headId: "m2",
      },
    ],
    presets: [],
    currentId: "conv-guard",
    settings: {},
  },
});
const { ok, wait, text } = t;
await wait(300);
await t.signIn("penjaga@test.dev", "rahasia123", 1200);

const chatTab = [...document.querySelectorAll(".tabbar-btn")].find((b) => /Chat/.test(b.textContent));
t.click(chatTab);
await wait(400);

const titles = [...document.querySelectorAll(".dash-row-title")].map((e) => e.textContent);
ok("local copy kept, not replaced by the stale server one", titles.includes("Penjaga lokal"), titles.join(" | "));

const row = [...document.querySelectorAll(".dash-row-title")].find((e) => e.textContent === "Penjaga lokal");
t.click(row?.closest("button, [role=button], .dash-row") ?? row);
await wait(400);
ok(
  "the local-only message survived the pull",
  text().includes("jawaban lokal yang cuma ada di sini"),
);

ok("no react errors", t.errors.length === 0, t.errors.slice(0, 2).join(" | "));
process.exit(t.report() ? 1 : 0);
