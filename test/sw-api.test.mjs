/**
 * The service worker must never answer this app's own API calls.
 *
 * /api/river-models is a per-account answer — it doubles as the provider
 * lock — but the worker's asset branch was cache-first keyed by URL alone,
 * headers ignored. A 200 one account earned was replayed to every later
 * account on the browser, and a later refusal (not ok) never replaced it,
 * so the picker offered River to accounts the server refused, forever,
 * until the cache generation changed. v31 shipped that way; the device
 * caught it (PR #6/#7 retest) after the server-side suites all passed —
 * they cannot see the worker at all, which is why this suite reads it.
 */

import { readFileSync } from "node:fs";

let total = 0;
let failed = 0;
function ok(name, cond, extra = "") {
  total++;
  if (cond) console.log("PASS ", name);
  else {
    failed++;
    console.log("FAIL ", name, extra);
  }
}

const sw = readFileSync("public/sw.js", "utf8");

const guardAt = sw.indexOf('url.pathname.startsWith("/api/")');
const assetsAt = sw.indexOf("Assets: cache first");
ok("the worker refuses to handle /api/ requests", guardAt !== -1);
ok("the /api/ refusal comes before the cache-first branch", guardAt !== -1 && assetsAt !== -1 && guardAt < assetsAt, `guard ${guardAt}, assets ${assetsAt}`);

const cacheName = /const CACHE = "([^"]+)"/.exec(sw)?.[1];
ok("the poisoned v31 cache generation is retired", !!cacheName && cacheName !== "nocturne-v31", `CACHE=${cacheName}`);

const probe = readFileSync("src/lib/riverAccess.ts", "utf8");
ok("the picker probe fetches with no-store", probe.includes('cache: "no-store"'));
const models = readFileSync("src/lib/models.ts", "utf8");
ok("the model-list fetch uses no-store", models.includes('cache: "no-store"'));

console.log(`\nsw-api: ${total - failed}/${total} passed`);
process.exit(failed ? 1 : 0);
