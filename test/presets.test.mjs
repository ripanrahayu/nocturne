import { boot, streamReply } from "./harness.mjs";

const t = await boot({ respond: streamReply(["ok"]) });
const { ok, wait, click, type, text } = t;
await wait(200);

/* open the library from the chat tab's shortcuts (stage 2.2 moved them there) */
const chatTab = [...t.dom.window.document.querySelectorAll(".tabbar-btn")].find((b) => /Chat|Obrolan/.test(b.textContent));
click(chatTab);
await wait(300);
const libBtn = t.byText(".home-nav-btn", "Prompt library");
ok("chat tab has prompt library entry", !!libBtn);
click(libBtn);
await wait(200);
ok("library modal opened", text().includes("Prompt library"));

/* create a preset with a variable */
click(t.byText(".btn", "New"));
await wait(150);
const nameInput = document.querySelector(".modal input.input");
t.setInput(nameInput, "Code review");
await wait(60);
const bodyArea = document.querySelector(".modal textarea");
t.setArea(bodyArea, "Review this {{language}} code for bugs:\n\n{{code}}");
await wait(100);
ok("variable detection hint", document.querySelector(".modal").textContent.includes("Detected"), document.querySelector(".modal").textContent.slice(0, 200));

click(t.byText(".modal .btn", "Create"));
await wait(250);
ok("preset listed", text().includes("Code review"));
/* The label is translated now, and Bahasa Indonesia has no plural s. */
ok("preset shows var count", (() => {
  const m = text().match(/(\d+)\s*(?:vars?|variabel)/);
  return !!m && m[1] === "2";
})());

/* use it — should prompt for variables */
const useBtn = t.byText(".modal .btn", "Use");
ok("use button present", !!useBtn);
click(useBtn);
await wait(200);
const inputs = Array.from(document.querySelectorAll(".modal textarea")).slice(-2);
ok("variable form shows two fields", inputs.length === 2, `got ${inputs.length}`);
t.setArea(inputs[0], "TypeScript");
t.setArea(inputs[1], "const x = 1;");
await wait(80);
const insBtn = t.byText(".modal .btn", "Insert into composer");
ok("insert button present", !!insBtn, "modal: " + JSON.stringify(document.querySelector(".modal")?.textContent?.slice(0,300)));
if (insBtn) click(insBtn);
await wait(250);

const composer = document.querySelector(".composer textarea");
ok("preset reached the composer at all", !!composer && composer.value.length > 0, JSON.stringify(composer?.value ?? null));
ok("composer filled from preset", composer.value.includes("Review this TypeScript code"), composer.value.slice(0, 80));
ok("composer interpolated second var", composer.value.includes("const x = 1;"));
ok(
  "library closed after insert",
  ![...document.querySelectorAll(".modal .modal-title")].some((e) => e.textContent === "Prompt library"),
);

/* send and confirm usage count bumped */
click(document.querySelector(".send-btn"));
await wait(900);
const saved = t.store();
ok("preset persisted", saved.presets.length === 1, JSON.stringify(saved.presets?.map((p) => p.name)));
ok("usage count incremented", saved.presets[0].usageCount === 1, String(saved.presets[0].usageCount));
ok("preset body kept template", saved.presets[0].body.includes("{{language}}"));

/* save-as-preset from a sent message */
console.log("   DIAG msgs=" + document.querySelectorAll(".msg").length +
  " user=" + document.querySelectorAll(".msg.user").length +
  " acts=" + JSON.stringify([...document.querySelectorAll(".act")].map((b) => b.textContent.trim())) +
  " composer=" + JSON.stringify(document.querySelector(".composer textarea")?.value ?? null));
const saveAct = t.byText(".act", "Save as preset");
ok("save as preset action on user message", !!saveAct,
   "acts: " + JSON.stringify([...document.querySelectorAll(".act")].map((b) => b.textContent?.trim())));
click(saveAct);
// The store persists on a debounce; 300ms raced it about one run in three.
await wait(1100);
const saved2 = t.store();
ok("second preset saved from message", saved2.presets.length === 2, String(saved2.presets.length));

ok("no react errors", t.errors.length === 0, t.errors.slice(0, 2).join(" | "));
process.exit(t.report() ? 1 : 0);
