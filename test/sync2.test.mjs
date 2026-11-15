import { boot, streamReply } from "./harness.mjs";
import { createSupabaseMock } from "./supabase-mock.mjs";

const mock = createSupabaseMock();
const uid = mock.seedUser("kovak@test.dev", "rahasia123");

// A conversation written on another device, already on the server.
mock.seedConversation(uid, {
  id: "conv-from-laptop",
  title: "Ditulis di laptop",
  createdAt: 1000,
  updatedAt: Date.now(),
  messages: {
    m1: { id: "m1", role: "user", content: "pesan dari laptop", createdAt: 1000, parentId: null },
    m2: { id: "m2", role: "assistant", content: "jawaban", createdAt: 1100, parentId: "m1" },
  },
  headId: "m2",
  model: "claude-sonnet-4-5-20250929",
  systemPrompt: "",
  usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 },
});

// Pre-seed the session so the app boots already signed in.
mock.db.profiles.set(uid, { id: uid, email: "kovak@test.dev", plan: "free", plan_until: null });

const t = await boot({
  login: true,
  path: "/masuk",
  respond: streamReply(["ok"]),
  route: mock.route.bind(mock),
  storage: {
    conversations: [],
    presets: [],
    currentId: null,
    settings: {},
  },
});
const { ok, wait, text } = t;
await wait(300);

// No session yet — sign in through the front door.
await t.signIn("kovak@test.dev", "rahasia123", 900);

// The history list is the Obrolan (Chat) tab's root since stage 2.1.
const chatTab = [...document.querySelectorAll(".tabbar-btn")].find((b) => /Chat/.test(b.textContent));
t.click(chatTab);
await wait(300);

const titles = [...document.querySelectorAll(".dash-row-title")].map((e) => e.textContent);
ok("remote conversation arrived after sign in", titles.includes("Ditulis di laptop"), titles.join(" | "));

ok("no react errors", t.errors.length === 0, t.errors.slice(0, 2).join(" | "));
process.exit(t.report() ? 1 : 0);
