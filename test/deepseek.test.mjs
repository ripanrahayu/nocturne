/**
 * DeepSeek goes through the OpenAI-compatible path. These tests pin the wire
 * format so a refactor cannot silently send the wrong model or endpoint.
 */
import fs from "node:fs";

const src = fs.readFileSync(new URL("../src/lib/providers.ts", import.meta.url), "utf8");
const api = fs.readFileSync(new URL("../src/lib/api.ts", import.meta.url), "utf8");
const types = fs.readFileSync(new URL("../src/lib/types.ts", import.meta.url), "utf8");

const checks = [];
const ok = (name, cond, extra = "") => checks.push({ name, pass: !!cond, extra });

ok("deepseek is a known provider id", /ProviderId\s*=[^;]*"deepseek"/.test(types));

ok("provider block exists", /deepseek:\s*\{/.test(src));
ok("base url is api.deepseek.com", /baseUrl:\s*"https:\/\/api\.deepseek\.com"/.test(src));
ok("uses the openai wire protocol", /deepseek:\s*\{[\s\S]*?protocol:\s*"openai"/.test(src));
ok("requires an api key", /deepseek:\s*\{[\s\S]*?needsKey:\s*true/.test(src));
ok("offers deepseek-chat", /"deepseek-chat"/.test(src));
ok("offers deepseek-reasoner", /"deepseek-reasoner"/.test(src));

ok("pricing known for deepseek-chat", /"deepseek-chat":\s*\{[\s\S]*?inputPrice/.test(src));
ok("pricing known for deepseek-reasoner", /"deepseek-reasoner":\s*\{[\s\S]*?inputPrice/.test(src));

// Ordinary OpenAI-compatible providers get /v1/chat/completions appended, but
// a provider marked exactPath (the River proxy) must be called verbatim.
ok("openai path still appends /v1/chat/completions by default", api.includes("/v1/chat/completions`"));
ok("the append is now conditional on exactPath", /provider\.exactPath\s*\?/.test(api));
ok("openai path sends a bearer token", /headers\.authorization\s*=\s*`Bearer \$\{key\}`/.test(api));

// Settings must not hardcode a provider list that misses deepseek.
const settings = fs.readFileSync(new URL("../src/components/SettingsModal.tsx", import.meta.url), "utf8");
ok("settings lists providers from PROVIDERS", /Object\.values\(PROVIDERS\)/.test(settings));

const pass = checks.filter((c) => c.pass).length;
for (const c of checks) {
  console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}${!c.pass && c.extra ? `  (${c.extra})` : ""}`);
}
console.log(`\n${pass}/${checks.length} passed`);
process.exit(pass === checks.length ? 0 : 1);
