// Home dashboard, the top bar's chat name and live AI status.
import { boot, streamReply, readStore } from "./harness.mjs";
import { createSupabaseMock } from "./supabase-mock.mjs";

let pass = 0;
const fail = [];
const ok = (n, c, d = "") => (c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d)));

const conv = (id, title) => ({
  id, title, createdAt: 1, updatedAt: 1, pinned: false, model: "claude-sonnet-4-5-20250929", systemPrompt: "",
  usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
  headId: "a1",
  messages: {
    q1: { id: "q1", role: "user", content: "halo", createdAt: 1, parentId: null },
    a1: { id: "a1", role: "assistant", content: "jawaban", createdAt: 2, parentId: "q1" },
  },
});
const SEED = {
  currentId: "c1",
  presets: [],
  settings: { providerId: "anthropic", keys: { anthropic: "sk-test" } },
  conversations: [conv("c1", "Rencana liburan")],
};

/* ------------------------- dashboard after sign-in ------------------------ */
{
  const mock = createSupabaseMock();
  mock.seedUser("ripan@test.dev", "rahasia123");
  const t = await boot({ login: true, path: "/masuk", home: true, respond: streamReply(["ok"]), route: mock.route.bind(mock), lang: "id" });
  await t.signIn("ripan@test.dev", "rahasia123", 300);
  const d = t.dom.window.document;
  ok("signing in opens the home dashboard", !!d.querySelector(".home"));
  ok("the chat view is hidden behind it", d.querySelector(".workspace")?.hidden === true);
  ok("the logo animates while loading", !!d.querySelector(".dash-mark.loading"));
  ok("and says it is loading", /Memuat/.test(d.querySelector(".home-sub")?.textContent ?? ""));
  await t.wait(1300);
  ok("the animation stops once loaded", !d.querySelector(".dash-mark.loading"));
  ok("it greets the account by the time of day", /(Selamat (pagi|siang|sore|malam)), ripan/.test(d.querySelector(".home-sub")?.textContent ?? ""), d.querySelector(".home-sub")?.textContent);
  ok("no new-chat button on the dashboard anymore", !d.querySelector(".home-new"));
  ok("the status card is there", !!d.querySelector(".dash-card"));
  ok("the card names the account", /ripan/.test(d.querySelector(".dash-card-name")?.textContent ?? ""));
  ok("the counts strip has three stats", d.querySelectorAll(".dash-stat").length === 3);
  ok("no chat name or status on the dashboard", !d.querySelector(".topbar-chat") && !d.querySelector(".topbar-status"));
}

/* ----------------- the dashboard card, the list's buttons ---------------- */
async function homeBoot() {
  const t = await boot({ home: true, storage: SEED, respond: streamReply(["ok"]), lang: "id" });
  await t.wait(200);
  return { t, d: t.dom.window.document };
}
/* Stage 2.2: the doorway (Chat baru + shortcuts) lives on the Obrolan tab. */
async function goChat(t, d) {
  t.click([...d.querySelectorAll(".tabbar-btn")].find((b) => /Obrolan/.test(b.textContent)));
  await t.wait(200);
}
{
  const { t, d } = await homeBoot();
  ok("a fresh tab opens on the dashboard", !!d.querySelector(".home"));
  ok("the card names the provider", /Anthropic/.test(d.querySelector(".dash-chip")?.textContent ?? ""), d.querySelector(".dash-chip")?.textContent);
  ok("and reads ready", /Siap digunakan/.test(d.querySelector(".dash-ready")?.textContent ?? ""), d.querySelector(".dash-ready")?.textContent);
  const stats = [...d.querySelectorAll(".dash-stat b")].map((e) => e.textContent);
  ok("the strip counts chats, artifacts, prompts", stats.join("|") === "1|0|0", stats.join("|"));

  await goChat(t, d);
  ok("the chat tab opens on the list", !!d.querySelector(".chatlist-home"));
  const big = d.querySelector(".home-new");
  ok("the slim button is Chat baru", /Chat baru/.test(big?.textContent ?? ""));
  const nav = [...d.querySelectorAll(".chatlist-home .home-nav-btn")].map((b) => b.textContent.trim());
  ok("three shortcuts above the history", nav.join("|") === "Pustaka prompt|Billing|Pemakaian", nav.join("|"));
  const before = readStore(t.dom.window).conversations.length;
  t.click(big);
  await t.wait(400);
  const s = readStore(t.dom.window);
  ok("Chat baru creates a new conversation", s.conversations.length === before + 1, `${before} -> ${s.conversations.length}`);
  const cur = s.conversations.find((c) => c.id === s.currentId);
  ok("the new conversation is open and empty", cur && Object.keys(cur.messages).length === 0 && cur.id !== "c1");
  ok("the list closes into the chat", !d.querySelector(".chatlist-home") && d.querySelector(".workspace")?.hidden === false);
  ok("it is remembered for this tab", t.dom.window.sessionStorage.getItem("nocturne.home.seen.v1") === "1");

  t.click(d.querySelector(".topbar-wordmark"));
  await t.wait(100);
  ok("tapping the logo goes back to the chat list", !!d.querySelector(".chatlist-home"));
  const dashRow = [...d.querySelectorAll(".dash-row-title")].find((e) => e.textContent === "Rencana liburan");
  t.click(dashRow?.closest("button, [role=button], .dash-row") ?? dashRow);
  await t.wait(150);
  ok("picking a chat in the list opens it", !d.querySelector(".chatlist-home"));
}
{
  const { t, d } = await homeBoot();
  await goChat(t, d);
  t.click([...d.querySelectorAll(".home-nav-btn")][0]);
  await t.wait(150);
  ok("Pustaka prompt opens the library", /Pustaka prompt/.test(d.querySelector(".modal")?.textContent ?? ""));
}
{
  const { t, d } = await homeBoot();
  await goChat(t, d);
  t.click([...d.querySelectorAll(".home-nav-btn")][1]);
  await t.wait(150);
  ok("Billing is a placeholder for now", (d.querySelector(".toast")?.textContent ?? "").includes("Billing belum dibuka"));
}
{
  const { t, d } = await homeBoot();
  const tabBtn = [...d.querySelectorAll(".tabbar-btn")].find((b) => /Pengaturan/.test(b.textContent));
  t.click(tabBtn);
  await t.wait(150);
  const row = [...d.querySelectorAll(".settings-row")].find((b) => /Penyedia/.test(b.textContent));
  t.click(row);
  await t.wait(150);
  ok("Pengaturan opens settings", !!d.querySelector(".modal .tabs"));
}
{
  const { t, d } = await homeBoot();
  await goChat(t, d);
  t.click([...d.querySelectorAll(".home-nav-btn")][2]);
  await t.wait(150);
  ok("Pemakaian opens usage", !!d.querySelector(".usage-modal"));
  ok("and the tab bar is still there under it", !!d.querySelector(".tabbar"));
}

/* ------------------------- top bar: name and status ----------------------- */
{
  // A stream the test drives by hand: nothing, then reasoning, then answer text.
  let ctl = null;
  const enc = new TextEncoder();
  const ev = (o) => ctl.enqueue(enc.encode(`data: ${JSON.stringify(o)}\n\n`));
  const t = await boot({
    storage: SEED,
    lang: "id",
    respond: () =>
      new Response(new ReadableStream({ start(c) { ctl = c; } }), { status: 200, headers: { "content-type": "text/event-stream" } }),
  });
  await t.wait(200);
  const d = t.dom.window.document;
  const status = () => d.querySelector(".topbar-status")?.textContent ?? "";
  const cls = () => d.querySelector(".topbar-status")?.className ?? "";

  ok("the top bar shows the open chat's name", d.querySelector(".topbar-chat")?.textContent === "Rencana liburan");
  ok("a finished chat reads Selesai", /Selesai/.test(status()) && /s-done/.test(cls()), status());
  ok("the chat logo is compact (owner asked smaller)", /\.topbar-center \.topbar-mark \{\s*width: 22px/.test((await import("node:fs")).readFileSync(new URL("../src/refresh.css", import.meta.url), "utf8")));

  t.type("rencanakan perjalanan");
  t.click(d.querySelector(".composer .send-btn"));
  await t.wait(150);
  ok("while nothing has arrived it says Berpikir…", /Berpikir/.test(status()) && /s-thinking/.test(cls()), status());
  ev({ type: "message_start", message: { usage: { input_tokens: 5 } } });
  ev({ type: "content_block_delta", delta: { type: "text_delta", text: "<think>menimbang pilihan" } });
  await t.wait(1250);
  ok("reasoning still reads Berpikir…", /Berpikir/.test(status()), status());
  ok("with a running timer", /\b1s\b/.test(status()), status());
  ev({ type: "content_block_delta", delta: { type: "text_delta", text: "</think>Ini rencananya: hari pertama" } });
  await t.wait(200);
  ok("answer text switches it to Running", /Running/.test(status()) && /s-running/.test(cls()), status());
  ok("the timer keeps counting", /\d+s/.test(status()), status());
  ok("the badge beside the back button counts the agent's messages (seed reply + this one)", d.querySelector(".back-badge")?.textContent === "2", d.querySelector(".back-badge")?.textContent);
  ok("and no tab badge in a chat without artifacts", !d.querySelector(".tabbar-badge"));
  ev({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 9 } });
  ctl.close();
  await t.wait(500);
  ok("when it finishes it says Selesai", /Selesai/.test(status()) && !/\d+s/.test(status()), status());
  ok("and the badge stays after it finishes", d.querySelector(".back-badge")?.textContent === "2", d.querySelector(".back-badge")?.textContent);
  ok("no react errors", t.errors.length === 0, t.errors.slice(0, 2).join(" | "));
}

/* ------------------- the back badge counts THIS chat only ------------------ */
{
  const conv3 = {
    id: "c2", title: "Chat panjang", createdAt: 1, updatedAt: 2, pinned: false, model: "m", systemPrompt: "",
    usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
    headId: "a3",
    messages: {
      q1: { id: "q1", role: "user", content: "satu", createdAt: 1, parentId: null },
      a1: { id: "a1", role: "assistant", content: "satu", createdAt: 2, parentId: "q1" },
      q2: { id: "q2", role: "user", content: "dua", createdAt: 3, parentId: "a1" },
      a2: { id: "a2", role: "assistant", content: "dua", createdAt: 4, parentId: "q2" },
      q3: { id: "q3", role: "user", content: "tiga", createdAt: 5, parentId: "a2" },
      a3: { id: "a3", role: "assistant", content: "tiga", createdAt: 6, parentId: "q3" },
    },
  };
  const seed2 = {
    currentId: "c2",
    presets: [],
    settings: { providerId: "anthropic", keys: { anthropic: "sk-test" } },
    conversations: [conv("c1", "Rencana liburan"), conv3],
  };
  const t = await boot({ storage: seed2, lang: "id", respond: streamReply(["ok"]) });
  await t.wait(300);
  const d = t.dom.window.document;
  ok("the badge counts this chat's agent messages only (3, not the all-chat total of 4)",
    d.querySelector(".back-badge")?.textContent === "3", d.querySelector(".back-badge")?.textContent);
}

/* ------------------------- splash: the animated mark ----------------------- */
{
  const mock = createSupabaseMock();
  mock.seedUser("ripan@test.dev", "rahasia123");
  const t = await boot({ login: true, path: "/masuk", home: true, respond: streamReply(["ok"]), route: mock.route.bind(mock), lang: "id" });
  const d = t.dom.window.document;
  await t.signIn("ripan@test.dev", "rahasia123", 300);
  ok("the splash covers the sign-in hop with the animated mark", !!d.querySelector(".splash .splash-mark"));
  const css = (await import("node:fs")).readFileSync(new URL("../src/refresh.css", import.meta.url), "utf8");
  ok("the mark drops in from above", /@keyframes splash-drop/.test(css) && /translateY\(-38px\)/.test(css));
  await t.wait(2200);
  ok("and the splash lifts once the dashboard has settled", !d.querySelector(".splash"));
  ok("no react errors", t.errors.length === 0, t.errors.slice(0, 2).join(" | "));
}

console.log(`\nhome: ${pass}/${pass + fail.length} passed`);
process.exit(fail.length ? 1 : 0);
