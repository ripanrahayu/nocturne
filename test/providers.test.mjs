/**
 * Changing provider must also move the conversation onto a model that provider
 * serves. Before this, picking DeepSeek left the model picker offering Claude,
 * so the first message went to an endpoint that had never heard of the model.
 */
import { boot, streamReply, storeKeyOf } from "./harness.mjs";

const t = await boot({ respond: streamReply(["ok"]) });
const { ok } = t;
await t.wait(1000); // the store persists on a debounce
const w = t.dom.window;
const store = () => JSON.parse(w.localStorage.getItem(storeKeyOf(w)) || "{}");

ok("starts on anthropic", store().settings?.providerId === "anthropic");
ok("starts on a claude model", /^claude-/.test(store().conversations?.[0]?.model ?? ""));

t.click([...w.document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Settings"));
await t.wait(400);

const sel = w.document.querySelector(".modal select, .sheet select, dialog select");
ok("settings offers deepseek", [...(sel?.options ?? [])].some((o) => o.value === "deepseek"));

const setter = Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, "value").set;
setter.call(sel, "deepseek");
sel.dispatchEvent(new w.Event("change", { bubbles: true }));
await t.wait(1200);

const s = store();
ok("provider switched to deepseek", s.settings?.providerId === "deepseek");
ok("conversation model followed the provider", s.conversations?.[0]?.model === "deepseek-chat", s.conversations?.[0]?.model);

// Switch back and the model must follow again, not stay on DeepSeek.
setter.call(sel, "openai");
sel.dispatchEvent(new w.Event("change", { bubbles: true }));
await t.wait(1200);
const s2 = store();
ok("switching back resets the model", s2.conversations?.[0]?.model === "gpt-4o", s2.conversations?.[0]?.model);
ok("no react errors", t.errors.length === 0, t.errors[0]);

const pass = t.checks.filter((c) => c.pass).length;
for (const c of t.checks) console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}${!c.pass && c.extra ? `  (${c.extra})` : ""}`);
console.log(`\n${pass}/${t.checks.length} passed`);
process.exit(pass === t.checks.length ? 0 : 1);
