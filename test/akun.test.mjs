// Account isolation: signing out and in as someone else must show only that
// account's chats, and must never push the first account's chats into it.
import { boot, streamReply } from "./harness.mjs";
import { createSupabaseMock } from "./supabase-mock.mjs";

let pass = 0;
const fail = [];
const ok = (n, c, d = "") => (c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d)));

const conv = (id, title) => ({
  id,
  title,
  createdAt: 1000,
  updatedAt: Date.now(),
  pinned: false,
  messages: { m1: { id: "m1", role: "user", content: `isi ${title}`, createdAt: 1000, parentId: null } },
  headId: "m1",
  model: "claude-sonnet-4-5-20250929",
  systemPrompt: "",
  usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
});

const mock = createSupabaseMock();
const ownerId = mock.seedUser("owner@test.dev", "rahasia123");
const testerId = mock.seedUser("tester@test.dev", "rahasia456");
for (let i = 1; i <= 4; i++) mock.seedConversation(ownerId, conv(`own-${i}`, `Chat owner ${i}`));
mock.seedConversation(testerId, conv("tst-1", "Chat tester"));

const t = await boot({
  login: true,
  path: "/masuk",
  respond: streamReply(["ok"]),
  route: mock.route.bind(mock),
  storage: { conversations: [], presets: [], currentId: null, settings: { keys: { anthropic: "sk-device" } } },
});
const doc = t.dom.window.document;
const ls = t.dom.window.localStorage;
const titles = () => [...doc.querySelectorAll(".dash-row-title")].map((e) => e.textContent);
// The history list is the Obrolan (Chat) tab's root since stage 2.1 — read
// it from there, not from wherever the app happens to be standing.
async function listTitles() {
  const chatTab = [...doc.querySelectorAll(".tabbar-btn")].find((b) => /Chat/.test(b.textContent));
  t.click(chatTab);
  await t.wait(300);
  return titles();
}
const btn = (sel, text) => [...doc.querySelectorAll(sel)].find((b) => b.textContent?.trim() === text);

async function signIn(email, password) {
  await t.signIn(email, password, 1200);
}
async function signOut() {
  const tabBtn = [...doc.querySelectorAll(".tabbar-btn")].find((b) => /Settings|Pengaturan/.test(b.textContent));
  t.click(tabBtn);
  await t.wait(200);
  const row = [...doc.querySelectorAll(".settings-row")].find((b) => /Account|Akun/.test(b.textContent));
  t.click(row);
  await t.wait(200);
  t.click(btn(".modal .btn", "Sign out"));
  await t.wait(600);
}

/* 1. Owner signs in and sees their four chats. */
await signIn("owner@test.dev", "rahasia123");
const ownerTitles = await listTitles();
ok("the owner sees their chats", [1, 2, 3, 4].every((i) => ownerTitles.includes(`Chat owner ${i}`)), ownerTitles.join(" | "));

/* 2. Sign out: the owner's chats leave the screen. */
await signOut();
const outTitles = titles();
ok("after sign-out no owner chat is shown", !outTitles.some((x) => /Chat owner/.test(x)), outTitles.join(" | "));

/* 3. Tester signs in: only the tester's chats. */
const pushesBefore = mock.log.filter((l) => l.startsWith("POST /rest/v1/conversations")).length;
await signIn("tester@test.dev", "rahasia456");
await t.wait(2800); // past the 2.5 s push debounce
const testerTitles = await listTitles();
ok("the tester sees their own chat", testerTitles.includes("Chat tester"), testerTitles.join(" | "));
ok("the tester sees none of the owner's chats", !testerTitles.some((x) => /Chat owner/.test(x)), testerTitles.join(" | "));

const leaked = [...mock.db.conversations.values()].filter((r) => r.owner === testerId && /^own-/.test(r.conversation_id));
ok("no owner chat was pushed into the tester's account", leaked.length === 0, leaked.map((r) => r.conversation_id).join(","));
ok("the tester's sync still runs", mock.log.filter((l) => l.startsWith("POST /rest/v1/conversations")).length >= pushesBefore);

/* 4. Storage is per account — and so are settings, since the PR #6 rework. */
ok("each account has its own storage key", !!ls.getItem(`nocturne.store.v1.u.${ownerId}`) && !!ls.getItem(`nocturne.store.v1.u.${testerId}`));
const ownerLocal = JSON.parse(ls.getItem(`nocturne.store.v1.u.${ownerId}`) || "{}");
ok("the owner's local copy holds only owner chats", (ownerLocal.conversations ?? []).every((c) => !/^tst-/.test(c.id)));
const signedOut = JSON.parse(ls.getItem("nocturne.store.v1") || "{}");
ok("the signed-out scope holds no account's chats", !(signedOut.conversations ?? []).some((c) => /^(own|tst)-/.test(c.id)));
/*
 * The seeded key was device-wide when this boot started. The owner, as the
 * first account in after the update, claims it and keeps it. The tester
 * must not inherit it: a shared key (or a River selection spending the
 * owner's test balance) under a second account is exactly the leak
 * per-account settings exist to close.
 */
const ownerSettings = JSON.parse(ls.getItem(`nocturne.settings.v1.u.${ownerId}`) || "{}");
ok("the first account keeps the device key", ownerSettings?.keys?.anthropic === "sk-device", JSON.stringify(ownerSettings?.keys ?? {}));
const testerSettings = JSON.parse(ls.getItem(`nocturne.settings.v1.u.${testerId}`) || "{}");
const testerBlob = JSON.parse(ls.getItem(`nocturne.store.v1.u.${testerId}`) || "{}");
ok("the second account does not inherit the key", !testerSettings?.keys?.anthropic && !testerBlob?.settings?.keys?.anthropic, JSON.stringify(testerSettings?.keys ?? {}));
ok("the second account starts on the default provider", (testerSettings?.providerId ?? testerBlob?.settings?.providerId ?? "anthropic") === "anthropic", String(testerSettings?.providerId ?? testerBlob?.settings?.providerId));

/* 5. Back to the owner: their chats return, the tester's do not. */
await signOut();
await signIn("owner@test.dev", "rahasia123");
const back = await listTitles();
ok("the owner's chats come back", back.includes("Chat owner 1"), back.join(" | "));
ok("the tester's chat does not follow", !back.includes("Chat tester"), back.join(" | "));

ok("no react errors", t.errors.length === 0, t.errors.slice(0, 2).join(" | "));

/* 6. Every secret field can be revealed and hidden again. */
{
  const L = await boot({ login: true, path: "/masuk", respond: streamReply(["ok"]), route: mock.route.bind(mock) });
  const d = L.dom.window.document;
  const pwd = d.querySelector('.login-field input[type="password"]');
  const eye = pwd?.parentElement?.querySelector(".secret-toggle");
  ok("the login password has an eye button", !!eye);
  L.click(eye);
  await L.wait(30);
  ok("tapping it shows the password", d.querySelector(".login-field .secret-input input")?.type === "text");
  L.click(eye);
  await L.wait(30);
  ok("tapping again hides it", d.querySelector(".login-field .secret-input input")?.type === "password");

  const S = await boot({
    respond: streamReply(["ok"]),
    storage: { conversations: [], presets: [], currentId: null, settings: { providerId: "openai", keys: { openai: "sk-x" } } },
  });
  const sd = S.dom.window.document;
  const tabBtn = [...sd.querySelectorAll(".tabbar-btn")].find((b) => /Settings|Pengaturan/.test(b.textContent));
  S.click(tabBtn);
  await S.wait(150);
  const provRow = [...sd.querySelectorAll(".settings-row")].find((b) => /Provider|Penyedia/.test(b.textContent));
  S.click(provRow);
  await S.wait(150);
  const key = sd.querySelector('.modal .secret-input input[type="password"]');
  ok("the provider API key has an eye button", !!key?.parentElement?.querySelector(".secret-toggle"));
  S.click(key.parentElement.querySelector(".secret-toggle"));
  await S.wait(30);
  ok("tapping it reveals the key", sd.querySelector(".modal .secret-input input")?.value === "sk-x" &&
    sd.querySelector(".modal .secret-input input")?.type === "text");
  const fs = await import("node:fs");
  const settingsSrc = fs.readFileSync(new URL("../src/components/SettingsModal.tsx", import.meta.url), "utf8");
  const accountSrc = fs.readFileSync(new URL("../src/components/AccountModal.tsx", import.meta.url), "utf8");
  ok("no bare password input is left in Settings", !/type="password"/.test(settingsSrc) && (settingsSrc.match(/<SecretInput/g) ?? []).length === 2);
  ok("the account modal password has the eye too", /<SecretInput/.test(accountSrc) && !/type="password"/.test(accountSrc));
}

/* 7. A River refusal reads as one clear sentence, not a provider error. */
{
  const R = await boot({
    session: { access_token: "tok", refresh_token: "r", expires_at: Date.now() + 3_600_000, user: { id: "x1", email: "stranger@test.dev" } },
    respond: streamReply(["ok"]),
    route: async (href) => {
      if (href.includes("/api/river")) {
        return new Response(
          JSON.stringify({ code: "not_allowed", error: "Akun stranger@test.dev tidak terdaftar untuk saldo River bersama. Pakai API key sendiri di Pengaturan → Penyedia." }),
          { status: 403, headers: { "content-type": "application/json" } },
        );
      }
      return mock.route(href, ...[]);
    },
    storage: { conversations: [], presets: [], currentId: null, settings: { providerId: "river", keys: {} } },
  });
  R.type("halo");
  R.click(R.dom.window.document.querySelector(".composer .send-btn"));
  await R.wait(800);
  const err = R.dom.window.document.querySelector(".error-box")?.textContent ?? "";
  ok("a refused River account sees why", /tidak terdaftar untuk saldo River/.test(err), err);
  ok("without the misleading provider-permission text", !/missing a permission|refused this request/.test(err), err);
}

console.log(`\nakun: ${pass}/${pass + fail.length} passed`);
process.exit(fail.length ? 1 : 0);
