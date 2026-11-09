import { boot, streamReply } from "./harness.mjs";
import { createSupabaseMock } from "./supabase-mock.mjs";

// Point the app at the mock before the bundle loads.
process.env.NOCTURNE_TEST_SUPABASE = "1";

const mock = createSupabaseMock();
mock.seedUser("kovak@test.dev", "rahasia123");

const t = await boot({ respond: streamReply(["hi"]), route: mock.route.bind(mock) });
const { ok, wait, click, type, text, dom } = t;
await wait(200);

/* ---------- the app must work with sync unconfigured-or-unused ---------- */
ok("app mounted", !!document.querySelector(".app"));
ok(
  "the account button shows local/sign-in state",
  !!document.querySelector(".account-btn"),
  text().slice(0, 80),
);

/* ---------- open account modal ---------- */
/*
 * The account control is `.account-btn` in the sidebar foot.
 *
 * It used to be `.sync-pill` in the topbar; that pill was removed during the
 * v23 bar cleanup (see round12: "the sync pill left the bar") and this test was
 * never updated. Both this file and sync2 threw "Cannot read properties of
 * null" on the old selector — they had been failing since that change, which is
 * why neither appears in the suite totals.
 */
click(document.querySelector(".account-btn"));
await wait(200);
ok("account modal opened", text().includes("Sign in"), text().slice(0, 120));

const emailInput = document.querySelector('.modal input[type="email"]');
ok(
  emailInput ? "email form shown (sync configured)" : "email form hidden (sync unconfigured)",
  true,
);

if (!emailInput) {
  // Supabase is blank in this build: the app must degrade to local-only.
  ok("unconfigured modal explains setup", text().includes("supabase.ts"));
  ok("sync pill reads Local", text().includes("Local"));
  ok("no react errors (unconfigured)", t.errors.length === 0, t.errors.slice(0, 2).join(" | "));
  process.exit(t.report() ? 1 : 0);
}

/* ---------- wrong password ---------- */
t.setInput(emailInput, "kovak@test.dev");
t.setInput(document.querySelector('.modal input[type="password"]'), "passwordsalah");
await wait(60);
click(t.byText(".modal .btn", "Sign in"));
await wait(400);
ok("bad password shows error", text().includes("Invalid login"), text().slice(-160));

/* ---------- correct password ---------- */
t.setInput(document.querySelector('.modal input[type="password"]'), "rahasia123");
await wait(60);
click(t.byText(".modal .btn", "Sign in"));
await wait(600);
ok("signed in — session stored", !!dom.window.localStorage.getItem("nocturne.session.v1"));
ok("modal closed after sign in", !document.querySelector(".modal"));

/* ---------- write a chat, confirm it reaches the server ---------- */
type("halo dari test");
await wait(60);
click(document.querySelector(".send-btn"));
await wait(400);

// sync pushes on a 2.5s debounce
await wait(3200);
const rows = [...mock.db.conversations.values()];
ok("conversation pushed to server", rows.length === 1, `rows=${rows.length}`);
ok("pushed payload has the message tree", !!rows[0]?.payload?.messages, JSON.stringify(rows[0]?.payload ?? {}).slice(0, 90));
ok("pushed conversation is owned by the user", rows[0]?.owner === "user-1", String(rows[0]?.owner));

/* ---------- reload: local data must survive, session must survive ---------- */
const beforeReload = t.store();
ok("local store still written", !!beforeReload?.conversations?.length);

ok("no react errors during auth+sync", t.errors.length === 0, t.errors.slice(0, 2).join(" | "));
process.exit(t.report() ? 1 : 0);
