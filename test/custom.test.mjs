/**
 * A custom OpenAI-compatible endpoint is how people point this app at anything
 * that is not the four built-ins. Three things used to be wrong: no API-key
 * field (so gateways that need a bearer token could not work), no way to list
 * the models a server offers, and the conversation kept claiming the previous
 * provider's model.
 */
import { boot, streamReply, storeKeyOf } from "./harness.mjs";

const t = await boot({ respond: streamReply(["ok"]) });
const { ok } = t;
await t.wait(1000);
const w = t.dom.window;
const store = () => JSON.parse(w.localStorage.getItem(storeKeyOf(w)) || "{}");

t.click([...w.document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Settings"));
await t.wait(400);
const sel = w.document.querySelector(".modal select");
const setter = Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, "value").set;
setter.call(sel, "custom");
sel.dispatchEvent(new w.Event("change", { bubbles: true }));
await t.wait(600);

ok("provider switched to custom", store().settings?.providerId === "custom");

const text = t.text();
ok("asks for an API key", !!w.document.querySelector('.modal input[type="password"]'));
ok("offers a connection test", text.includes("Test connection"));
ok("asks for a model id", text.includes("Model ID"));
ok("warns about CORS", text.includes("access-control-allow-origin"));
ok("says the app appends the path", text.includes("/v1/chat/completions"));

const inputs = [...w.document.querySelectorAll(".modal input")];
const urlInput = inputs.find((i) => i.placeholder?.includes("openrouter"));
const modelInput = inputs.find((i) => i.placeholder?.includes("DeepSeek"));
ok("base url placeholder is a gateway, not ollama", !!urlInput);
ok("model placeholder shows a real id", !!modelInput);

t.setInput(urlInput, "https://openrouter.ai/api");
t.setInput(modelInput, "deepseek/deepseek-chat");
await t.wait(1500);

const s = store();
ok("base url saved", s.settings?.customBaseUrl === "https://openrouter.ai/api", s.settings?.customBaseUrl);
ok("model saved", s.settings?.customModel === "deepseek/deepseek-chat", s.settings?.customModel);
ok(
  "conversation follows the custom model, not the old provider's",
  s.conversations?.[0]?.model === "deepseek/deepseek-chat",
  s.conversations?.[0]?.model,
);
ok("no react errors", t.errors.length === 0, t.errors[0]);

const pass = t.checks.filter((c) => c.pass).length;
for (const c of t.checks) console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}${!c.pass && c.extra ? `  (${c.extra})` : ""}`);
console.log(`\n${pass}/${t.checks.length} passed`);
process.exit(pass === t.checks.length ? 0 : 1);
