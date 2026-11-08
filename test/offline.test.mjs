import { boot, streamReply } from "./harness.mjs";

/* No Supabase at all + a network that fails: the app must still work. */
const t = await boot({
  respond: streamReply(["masih jalan"]),
  route: async (url) => {
    if (String(url).includes("supabase")) throw new TypeError("Failed to fetch");
    return null;
  },
  storage: { conversations: [], presets: [], currentId: null, settings: {} },
});
const { ok, wait, click, type } = t;
await wait(250);

type("offline test");
await wait(60);
click(document.querySelector(".send-btn"));
await wait(600);

ok("chat works with no network to sync", t.text().includes("masih jalan"), t.text().slice(0, 90));
ok("chat saved locally", (t.store()?.conversations ?? []).length > 0);
ok("sync pill present", !!document.querySelector(".sync-pill"));
ok("no react errors", t.errors.length === 0, t.errors.slice(0, 2).join(" | "));
process.exit(t.report() ? 1 : 0);
