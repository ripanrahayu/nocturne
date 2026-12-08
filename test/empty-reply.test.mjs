// Empty-model-reply guard: an agent-loop step that gets nothing back from
// the model must never end as an empty bubble. See src/lib/api.ts
// (runBrowserAgent, streamChat) and src/App.tsx (onDone).
import fs from "node:fs";

const api = fs.readFileSync(new URL("../src/lib/api.ts", import.meta.url), "utf8");
const app = fs.readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
const i18n = fs.readFileSync(new URL("../src/lib/i18n.ts", import.meta.url), "utf8");

const checks = [];
const ok = (name, cond, extra = "") => checks.push({ name, pass: !!cond, extra });

// 3. parseLoopReply: plain text is the thought, not "".
ok("parseLoopReply returns plain text as thought", /return \{ thought: trimmed, tool: null \};/.test(api));

// 1. No-tool branch: an empty reply is retried once, then reported as an
// error; it is never emitted as a final answer.
const noTool = api.indexOf("if (!tool) {");
const noToolSlice = noTool === -1 ? "" : api.slice(noTool, noTool + 1400);
ok("no-tool branch guards empty replies", /!reply\.trim\(\)/.test(noToolSlice));
ok("empty check runs before any onDelta in the no-tool branch", noToolSlice.indexOf("!reply.trim()") !== -1 && noToolSlice.indexOf("!reply.trim()") < noToolSlice.indexOf("h.onDelta(reply);"));
ok("empty reply is retried once", /emptyRetries < 1/.test(api) && /emptyRetries \+= 1;/.test(api));
ok("empty reply is reported as an error", /h\.onError\("Model mengembalikan balasan kosong/.test(noToolSlice) && /h\.onDone\("error"\)/.test(noToolSlice));
ok("empty reply is logged", /console\.warn\("\[agent loop\] empty reply from model"/.test(api));

// 2. Non-streaming path: reasoning_content / tool_calls / array content
// are read, and an empty answer is an error.
ok("non-streaming reads reasoning_content", /message\.reasoning_content/.test(api));
ok("non-streaming reads native tool_calls", /message\.tool_calls/.test(api));
ok("non-streaming reads array content parts", /Array\.isArray\(content\)/.test(api));
ok("non-streaming empty answer is an error", /console\.warn\("\[nocturne\] empty non-streaming reply from model"/.test(api));

// 5. agentToken falls back to the Agent (Sol) key.
ok("agentToken falls back to settings.keys[\"agent\"]", /settings\.keys\["agent"\]/.test(api));

// 4. App onDone: an empty turn is an error whatever stopped it.
ok("App marks empty turns as errors", /emptyTurnError\(stopReason, turnText, turnFailed\)/.test(app));
ok("emptyReply message exists in both locales", /"error\.emptyReply": "The model returned an empty reply/.test(i18n) && /"error\.emptyReply": "Model mengembalikan balasan kosong/.test(i18n));

const pass = checks.filter((c) => c.pass).length;
for (const c of checks) {
  console.log(`${c.pass ? "PASS" : "FAIL"} ${c.name}${!c.pass && c.extra ? ` (${c.extra})` : ""}`);
}
console.log(`\n${pass}/${checks.length} passed`);
process.exit(pass === checks.length ? 0 : 1);
