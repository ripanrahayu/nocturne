// agentToken priority: the broker token is the Agent key. With a custom
// endpoint (e.g. Yeta) active, apiKeyFor returns that endpoint's own API
// key, which the broker rejects (401) — so the Agent key must be tried
// first and the provider key is only a fallback for an empty Agent key.
// See src/lib/api.ts (agentToken) and src/lib/providers.ts (apiKeyForProvider).
import fs from "node:fs";

const api = fs.readFileSync(new URL("../src/lib/api.ts", import.meta.url), "utf8");
const providers = fs.readFileSync(new URL("../src/lib/providers.ts", import.meta.url), "utf8");

const checks = [];
const ok = (name, cond, extra = "") => checks.push({ name, pass: !!cond, extra });

// The agentToken return expression, taken from the real source, so the
// checks below test the shipped priority order, not a copy of it.
const fn = api.match(/export function agentToken\(settings: Settings\): string \{\n\s*return (.*?);\n\}/s);
ok("agentToken is defined with a single return expression", !!fn, "no match in src/lib/api.ts");
const expr = fn ? fn[1] : "";

// Evaluate that expression the way the runtime would: substitute each
// operand with the value it would have for a given settings shape, then
// evaluate the || chain.
function runAgentToken({ agentKey, providerKey, customKey }) {
  const filled = expr
    .replaceAll('(settings.keys["agent"] ?? "").trim()', JSON.stringify((agentKey ?? "").trim()))
    .replaceAll("apiKeyFor(settings)", JSON.stringify(providerKey ?? ""))
    .replaceAll('(settings.keys["custom"] ?? "").trim()', JSON.stringify((customKey ?? "").trim()));
  return Function(`"use strict"; return (${filled});`)();
}

// 1. The reported bug: custom endpoint Yeta active AND the Agent key set —
// the broker token (Agent key) must win over the Yeta API key.
ok(
  "custom endpoint active + Agent key set returns the Agent key",
  runAgentToken({ agentKey: "broker-token", providerKey: "yeta-api-key", customKey: "" }) === "broker-token",
  `got ${runAgentToken({ agentKey: "broker-token", providerKey: "yeta-api-key", customKey: "" })}`
);

// 2. Fallback: an empty Agent key falls back to the provider key (e.g. a
// Sol endpoint whose key is the broker token).
ok(
  "empty Agent key falls back to the provider key",
  runAgentToken({ agentKey: "", providerKey: "sol-provider-key", customKey: "" }) === "sol-provider-key"
);

// 3. A whitespace-only Agent key is empty after trim, so the provider key wins.
ok(
  "whitespace-only Agent key falls back to the provider key",
  runAgentToken({ agentKey: "   ", providerKey: "sol-provider-key", customKey: "" }) === "sol-provider-key"
);

// 4. With no Agent or provider key, the Custom key is the last fallback.
ok(
  "empty Agent and provider keys fall back to the Custom key",
  runAgentToken({ agentKey: "", providerKey: "", customKey: "custom-key" }) === "custom-key"
);

// 5. Nothing set: an empty string, not a crash.
ok(
  "no keys at all returns an empty string",
  runAgentToken({ agentKey: "", providerKey: "", customKey: "" }) === ""
);

// 6. Shape: the Agent key really is tried before the provider key in source.
ok(
  "Agent key precedes apiKeyFor in the agentToken chain",
  expr.indexOf('settings.keys["agent"]') !== -1 &&
    expr.indexOf('settings.keys["agent"]') < expr.indexOf("apiKeyFor(settings)") &&
    expr.indexOf("apiKeyFor(settings)") < expr.indexOf('settings.keys["custom"]')
);

// 7. Why the order matters: a custom endpoint's API key is what apiKeyFor
// returns when one is active.
ok(
  "apiKeyForProvider returns the active custom endpoint apiKey",
  /if \(ep\) return ep\.apiKey\.trim\(\);/.test(providers)
);

const pass = checks.filter((c) => c.pass).length;
for (const c of checks) {
  console.log(`${c.pass ? "PASS" : "FAIL"} ${c.name}${!c.pass && c.extra ? ` (${c.extra})` : ""}`);
}
console.log(`\n${pass}/${checks.length} passed`);
process.exit(pass === checks.length ? 0 : 1);
