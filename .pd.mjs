import { boot, streamReply } from "./test/harness.mjs";
const t = await boot({ respond: streamReply(["ok","ok"]) });
await t.wait(600);
const d = t.dom.window.document;
// open library
t.click([...d.querySelectorAll("button")].find(b => /Prompt/i.test(b.textContent) && b.closest(".foot") || /Prompts/.test(b.getAttribute("title")||"")));
await t.wait(400);
console.log("library open:", !!d.querySelector(".modal"));
console.log("modal text:", d.querySelector(".modal")?.textContent?.slice(0,60));
process.exit(0);
