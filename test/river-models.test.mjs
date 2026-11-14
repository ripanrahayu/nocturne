/**
 * Tests for the River model-list endpoint (api/river-models.js).
 *
 * The list itself is not secret — the same names ship in the client bundle.
 * What matters is the order of the checks: the allowlist guards must run
 * before the cache is read. The cache used to be checked first, so once an
 * allowed user had warmed it, a signed-out or unlisted caller was answered
 * from the cache with exactly the response the guards exist to withhold.
 *
 * fetch is stubbed; nothing here talks to River or Supabase for real.
 */
import handler from "../api/river-models.js";

const checks = [];
const ok = (name, cond, extra = "") => checks.push({ name, pass: !!cond, extra });

process.env.RIVER_API_KEY = "river_test_key";
process.env.VITE_SUPABASE_URL = "https://example.supabase.co";
process.env.VITE_SUPABASE_ANON_KEY = "anon_test";
process.env.RIVER_ALLOWED_EMAILS = "owner@test.dev";

/** Minimal stand-in for a Vercel request/response pair. */
function mockReq({ auth } = {}) {
  return { method: "GET", headers: auth ? { authorization: auth } : {} };
}

function mockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    chunks: [],
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v;
    },
    end(chunk) {
      if (chunk) this.chunks.push(Buffer.from(chunk));
      this.done = true;
    },
    get text() {
      return Buffer.concat(this.chunks).toString("utf8");
    },
    get json() {
      try {
        return JSON.parse(this.text);
      } catch {
        return null;
      }
    },
  };
  return res;
}

/** The token decides who Supabase says is asking; River returns two models. */
globalThis.fetch = async (url, init = {}) => {
  const href = String(url);
  if (href.includes("/auth/v1/user")) {
    const auth = String(init.headers?.authorization ?? init.headers?.Authorization ?? "");
    if (auth.includes("good-token")) {
      return new Response(JSON.stringify({ id: "u-owner", email: "owner@test.dev" }), { status: 200 });
    }
    if (auth.includes("bad-token")) {
      return new Response(JSON.stringify({ id: "u-stranger", email: "stranger@test.dev" }), { status: 200 });
    }
    return new Response("{}", { status: 401 });
  }
  if (href.includes("api.river.ai")) {
    return new Response(JSON.stringify({ data: [{ id: "m-one" }, { id: "m-two" }] }), { status: 200 });
  }
  return new Response("not found", { status: 404 });
};

/* --------------------------- refusals come first -------------------------- */

{
  const res = mockRes();
  await handler(mockReq(), res);
  ok("signed-out callers are refused", res.statusCode === 401, `got ${res.statusCode}`);
}
{
  const res = mockRes();
  await handler(mockReq({ auth: "Bearer bad-token" }), res);
  ok("unlisted accounts are refused", res.statusCode === 403, `got ${res.statusCode}`);
  ok("the refusal says not_allowed", res.json?.error === "not_allowed", res.text);
}

/* ------------------------------ happy path -------------------------------- */

{
  const res = mockRes();
  await handler(mockReq({ auth: "Bearer good-token" }), res);
  ok("the owner gets the list", res.statusCode === 200, `got ${res.statusCode}`);
  ok("the list carries the upstream ids", JSON.stringify(res.json?.models) === JSON.stringify(["m-one", "m-two"]), res.text);
}

/* ------------- the regression: a warm cache must not skip guards ---------- */

{
  const res = mockRes();
  await handler(mockReq({ auth: "Bearer bad-token" }), res);
  ok("a warm cache does not answer an unlisted account", res.statusCode === 403, `got ${res.statusCode}`);
}
{
  const res = mockRes();
  await handler(mockReq(), res);
  ok("a warm cache does not answer a signed-out caller", res.statusCode === 401, `got ${res.statusCode}`);
}
{
  const res = mockRes();
  await handler(mockReq({ auth: "Bearer good-token" }), res);
  ok("the cache still serves allowed users", res.statusCode === 200, `got ${res.statusCode}`);
}

/* ------- the allowlist is resolved like the chat proxy's, or nobody ----- */

{
  // The production shape: the list lives in VITE_OWNER_EMAILS, not in
  // RIVER_ALLOWED_EMAILS. This endpoint used to read only the latter, find
  // it empty, and let every signed-in account through — the picker then
  // offered River to accounts the chat proxy refused.
  delete process.env.RIVER_ALLOWED_EMAILS;
  process.env.VITE_OWNER_EMAILS = "owner@test.dev";
  const stranger = mockRes();
  await handler(mockReq({ auth: "Bearer bad-token" }), stranger);
  ok("the owner-list fallback still refuses strangers", stranger.statusCode === 403, `got ${stranger.statusCode}`);
  const owner = mockRes();
  await handler(mockReq({ auth: "Bearer good-token" }), owner);
  ok("and still serves the owner", owner.statusCode === 200, `got ${owner.statusCode}`);
}
{
  // No list configured anywhere: refuse everyone, like the chat proxy.
  delete process.env.VITE_OWNER_EMAILS;
  const res = mockRes();
  await handler(mockReq({ auth: "Bearer good-token" }), res);
  ok("with no list at all, even the owner is refused", res.statusCode === 403, `got ${res.statusCode}`);
}

let failed = 0;
for (const c of checks) {
  if (!c.pass) failed++;
  console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}${!c.pass && c.extra ? `  (${c.extra})` : ""}`);
}
console.log(`\nriver-models: ${checks.length - failed}/${checks.length} passed`);
process.exit(failed ? 1 : 0);
