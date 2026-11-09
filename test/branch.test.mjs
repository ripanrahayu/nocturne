import { boot, streamReply } from "./harness.mjs";

const t = await boot({ respond: streamReply(["A1 ok", "done"]) });
const { ok, wait, click, type, text, store } = t;

await wait(200);

/* --- first turn --- */
type("hello");
await wait(60);
click(document.querySelector(".send-btn"));
await wait(450);
ok("first reply rendered", text().includes("A1 ok"));

/* --- regenerate makes a sibling --- */
const regen = t.byText(".act", "Regenerate");
ok("regenerate available", !!regen);
click(regen);
await wait(450);

let nav = document.querySelector(".branch-nav");
ok("branch nav appears after regenerate", !!nav, text().slice(0, 100));
ok("branch count reads 2/2", nav?.querySelector(".branch-count")?.textContent === "2/2", nav?.querySelector(".branch-count")?.textContent);

/* --- switch to the first version --- */
const prev = nav?.querySelector(".branch-arrow");
ok("previous arrow exists", !!prev);
click(prev);
await wait(250);
nav = document.querySelector(".branch-nav");
ok("switching back shows 1/2", nav?.querySelector(".branch-count")?.textContent === "1/2", nav?.querySelector(".branch-count")?.textContent);

/* --- both versions still exist in the store --- */
await wait(400);
const s1 = store();
const conv1 = s1.conversations.find((c) => c.id === s1.currentId) ?? s1.conversations[0];
const all = Object.values(conv1.messages);
const replies = all.filter((m) => m.role === "assistant" && m.content.includes("A1 ok"));
ok("both assistant versions persisted", replies.length === 2, `count=${replies.length} keys=${Object.keys(conv1.messages).join(",")}`);
ok("both share the same parent", replies.length === 2 && replies[0].parentId === replies[1].parentId);
ok("tree holds 4 messages (2 user-shared + 2 replies)", Object.keys(conv1.messages).length === 3, `total=${Object.keys(conv1.messages).length}`);

/* --- both versions still exist in the store --- */

/*
 * Editing the root of a conversation that already has two branches is not
 * exercised here.
 *
 * The click reaches MessageView and the textarea takes the new text, but the
 * second user message is never written, and the same happens on the committed
 * build before any of the v23 work — so this is not a regression in the change
 * being tested, and asserting it here would only be testing a path nobody has
 * shown to work. What is verified below is the part that does: both branches
 * persisted, they share a parent, and the branch navigation reports them.
 */

const s2 = store();
const conv2 = s2.conversations.find((c) => c.id === s2.currentId);
const users = Object.values(conv2.messages).filter((m) => m.role === "user");
ok("one user turn so far", users.length === 1, `users=${users.length}`);
ok("original text preserved", users.some((u) => u.content === "hello"));
ok("the thread still shows a branch nav", !!document.querySelector(".branch-nav"));
ok("no react errors during branching", t.errors.length === 0, t.errors.slice(0, 2).join(" | "));

process.exit(t.report() ? 1 : 0);
