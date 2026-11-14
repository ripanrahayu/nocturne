// River in the provider picker: visible to everyone, selectable only by
// accounts on the owner's allowlist — the server refuses the rest, so the
// option carries a lock and an "owner only" label instead of failing later.
// A brand-new account is also shown the provider choice unprompted, because
// its settings start empty and it has never picked one itself.
import { boot, streamReply } from "./harness.mjs";
import { createSupabaseMock } from "./supabase-mock.mjs";

let pass = 0;
const fail = [];
const ok = (n, c, d = "") => (c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d)));

const mock = createSupabaseMock();
mock.seedUser("owner@test.dev", "rahasia123");
mock.seedUser("tester@test.dev", "rahasia456");

/** The probe endpoint answers for the account; everything else is the mock's. */
const routeFor = (allowed) => async (href, init, parsed) => {
  if (href.includes("/api/river-models")) {
    return allowed
      ? new Response(JSON.stringify({ models: [] }), { status: 200, headers: { "content-type": "application/json" } })
      : new Response(JSON.stringify({ error: "not_allowed" }), { status: 403, headers: { "content-type": "application/json" } });
  }
  return mock.route(href, init, parsed);
};

function providerSelect(doc) {
  return [...doc.querySelectorAll(".modal select")].find((s) => s.querySelector('option[value="river"]')) ?? null;
}

async function openSettings(t) {
  const doc = t.dom.window.document;
  if (!providerSelect(doc)) {
    const tabBtn = [...doc.querySelectorAll(".tabbar-btn")].find((b) => /Settings|Pengaturan/.test(b.textContent));
    if (tabBtn) t.click(tabBtn);
    await t.wait(300);
    const row = [...doc.querySelectorAll(".settings-row")].find((b) => /Provider|Penyedia/.test(b.textContent));
    if (row) t.click(row);
    await t.wait(300);
  }
  await t.wait(900); // the allowlist probe resolves
  return providerSelect(doc);
}

/* 1. A fresh, unlisted account: prompted to choose, River locked. */
{
  const t = await boot({ login: true, path: "/masuk", respond: streamReply(["ok"]), route: routeFor(false) });
  const doc = t.dom.window.document;
  await t.signIn("tester@test.dev", "rahasia456", 1200);
  await t.wait(600);
  ok("a new account is shown the provider choice", !!providerSelect(doc));
  const select = await openSettings(t);
  const option = select?.querySelector('option[value="river"]') ?? null;
  ok("the River option is there", !!option);
  ok("and it is locked for an unlisted account", option?.disabled === true);
  ok("with an owner-only label", /owner only|khusus pemilik/i.test(option?.textContent ?? ""), option?.textContent ?? "");
  ok("the account itself starts on a keyless default, not River", select?.value === "anthropic", String(select?.value));
  ok("no react errors", t.errors.length === 0, t.errors.slice(0, 2).join(" | "));
}

/* 2. An allowlisted account with settings of its own: River selectable. */
{
  const t = await boot({
    respond: streamReply(["ok"]),
    route: routeFor(true),
    storage: { conversations: [], presets: [], currentId: null, settings: { providerId: "anthropic", keys: {} } },
  });
  const select = await openSettings(t);
  const option = select?.querySelector('option[value="river"]') ?? null;
  ok("the River option is unlocked for an allowlisted account", !!option && option.disabled === false);
  ok("without the owner-only label", !!option && !/owner only|khusus pemilik/i.test(option.textContent ?? ""), option?.textContent ?? "");
  ok("no react errors", t.errors.length === 0, t.errors.slice(0, 2).join(" | "));
}

console.log(`\nriver-lock: ${pass}/${pass + fail.length} passed`);
process.exit(fail.length ? 1 : 0);
