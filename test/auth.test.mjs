import { boot, streamReply } from "./harness.mjs";
import { createSupabaseMock } from "./supabase-mock.mjs";

/*
 * Sign-in against a mock Supabase, then a chat that reaches the server.
 * There is no local mode: the app opens on the front door and the workspace
 * only exists after a successful sign-in.
 */
const mock = createSupabaseMock();
mock.seedUser("kovak@test.dev", "rahasia123");

const t = await boot({ login: true, path: "/masuk", respond: streamReply(["hi"]), route: mock.route.bind(mock) });
const { ok, wait, click, type, text, dom } = t;
await wait(200);

ok("signed out, the app shows the sign-in form", !!document.querySelector(".login-form"));
ok("and no workspace", !document.querySelector(".composer"));

/* ---------- wrong password ---------- */
await t.signIn("kovak@test.dev", "passwordsalah", 400);
ok("bad password shows error", /Invalid login/.test(document.querySelector(".login-error")?.textContent ?? ""), text().slice(-160));
ok("still no session", !dom.window.localStorage.getItem("nocturne.session.v1"));

/* ---------- correct password ---------- */
await t.signIn("kovak@test.dev", "rahasia123", 600);
ok("signed in — session stored", !!dom.window.localStorage.getItem("nocturne.session.v1"));
ok("sign-in lands on the home dashboard", !!document.querySelector(".home"));
ok("the address bar is back at /", dom.window.location.pathname === "/", dom.window.location.pathname);
// Stage 2.2: Chat baru lives on the Obrolan tab now, above the history.
click([...document.querySelectorAll(".tabbar-btn")].find((b) => /Obrolan|Chat/.test(b.textContent)));
await wait(200);
click(document.querySelector(".home-new"));
await wait(200);
ok("Chat baru opens the workspace", !document.querySelector(".home") && !document.querySelector(".workspace")?.hidden);

/* ---------- write a chat, confirm it reaches the server ---------- */
type("halo dari test");
await wait(60);
click(document.querySelector(".send-btn"));
await wait(400);

// sync pushes on a 2.5s debounce
await wait(3200);
// Chat baru made a fresh conversation (like the sidebar button), so the one
// with the message is the one that matters.
const rows = [...mock.db.conversations.values()].filter((r) => Object.keys(r.payload?.messages ?? {}).length > 0);
ok("conversation pushed to server", rows.length === 1, `rows=${rows.length}`);
ok("pushed payload has the message tree", Object.values(rows[0]?.payload?.messages ?? {}).some((m) => m.content === "halo dari test"), JSON.stringify(rows[0]?.payload ?? {}).slice(0, 90));
ok("pushed conversation is owned by the user", rows[0]?.owner === "user-1", String(rows[0]?.owner));

/* ---------- local data is written for this account ---------- */
const beforeReload = t.store();
ok("local store still written", !!beforeReload?.conversations?.length);

ok("no react errors during auth+sync", t.errors.length === 0, t.errors.slice(0, 2).join(" | "));
process.exit(t.report() ? 1 : 0);
