/**
 * Bugs found 2026-11-09 00:34.
 *
 *  1. Deleting only removed the local copy. The next sync pulled the chat back
 *     from Supabase — a pinned chat reappeared under PINNED — and no error was
 *     shown, so the delete looked like it had simply been ignored.
 *  2. Models that inline their reasoning (DeepSeek) had the whole  thinking block
 *     rendered as the answer: mixed-language text ending in a stray "</think>"
 *     before the real reply.
 */
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const src = (p) => readFileSync(join(ROOT, p), "utf8");

const { splitThinking } = await import("../.test-build/lib/markdown.js");

let pass = 0;
const failures = [];
function ok(name, cond, detail = "") {
  if (cond) {
    pass++;
    console.log(`PASS  ${name}`);
  } else {
    failures.push(name);
    console.log(`FAIL  ${name}${detail ? `  (${detail})` : ""}`);
  }
}

/* ------------------------- 2. reasoning is separated ---------------------- */

const REASONING =
  "我们需要理解用户。用户说 hi。思考一下是否要用中文回答。" +
  "Пользователь просто поздоровался. Vou responder em português? Não." +
  "I should keep it simple.";

// Exactly what the reporter saw: reasoning, the closing tag, then the answer.
const RAW = `<think>${REASONING}</think>Hello! How can I help you today?`;

const split = splitThinking(RAW);
ok(
  "the answer survives on its own",
  split.answer.trim() === "Hello! How can I help you today?",
  JSON.stringify(split.answer),
);
ok(
  "the reasoning is captured separately, not mixed in",
  split.thinking.length === 1 && split.thinking[0].includes("Пользователь"),
);
ok(
  "no tags are left in the answer",
  !/<\/?think/i.test(split.answer),
  split.answer,
);
ok(
  "mixed-language reasoning is not in the answer",
  !/我们需要理解|Пользователь/.test(split.answer),
);

// Streaming: the reply starts with the opening tag and the close has not
// arrived yet. Showing raw reasoning mid-answer is worse than a closed block.
const partial = splitThinking("<think>still deciding...");
ok(
  "an unterminated block is treated as reasoning",
  partial.answer === "" && partial.thinking[0] === "still deciding...",
  JSON.stringify(partial),
);

// A stream truncated after the reasoning ends, leaving a dangling close tag.
const dangling = splitThinking(`some reasoning</think>The answer.`);
ok(
  "a dangling closing tag is dropped",
  dangling.answer.trim() === "The answer." && !/think/i.test(dangling.answer),
  dangling.answer,
);

// Plenty of replies have no reasoning at all; nothing may change for them.
const plain = splitThinking("Just a normal answer.\n\nWith **markdown**.");
ok(
  "ordinary replies pass through untouched",
  plain.answer === "Just a normal answer.\n\nWith **markdown**." &&
    plain.thinking.length === 0,
  JSON.stringify(plain),
);

// Two blocks, and the real answer between them.
// A model that forgets the opening tag: both fragments before a closing tag
// are still reasoning, and only what follows is the answer.
const two = splitThinking("A</think>one</think>B");
ok(
  "text before a stray close tag is reasoning",
  two.thinking.join("|") === "A|one" && two.answer === "B",
  JSON.stringify(two),
);

ok(
  "the renderer strips reasoning instead of showing it",
  /splitThinking\(source\)/.test(src("src/lib/markdown.tsx")) &&
    !/<Thinking/.test(src("src/lib/markdown.tsx")),
  "reasoning is still rendered",
);

ok(
  "copy takes the answer, not the reasoning",
  /splitThinking\(message\.content\)/.test(src("src/components/MessageView.tsx")),
);

/* ---------------------------- 1. delete sticks --------------------------- */

const syncSrc = src("src/lib/sync.ts");
const storeSrc = src("src/lib/store.ts");
const supaSrc = src("src/lib/supabase.ts");

ok(
  "deleting calls the server, not just local state",
  /sb\.deleteRemote\(/.test(syncSrc),
  "sync never calls deleteRemote",
);

ok(
  "the server delete is sent before pulling",
  syncSrc.indexOf("deleteRemote(") < syncSrc.indexOf('runSync("both")'),
  "a pull can still restore a deleted chat",
);

ok(
  "a failed server delete is reported",
  /Could not delete on the server/.test(syncSrc),
);

ok(
  "a failed delete does not drop the tombstone",
  /done\.push\(id\)/.test(syncSrc) && /forgetDeletedRef\.current\(done\)/.test(syncSrc),
);

ok(
  "a pulled chat cannot resurrect a deleted one",
  /loadDeleted\(s\.owner\)/.test(storeSrc) && /!gone\.has\(c\.id\)/.test(storeSrc),
);

ok(
  "deletions are remembered across reloads",
  /nocturne\.deleted\.v1/.test(storeSrc),
);

ok(
  "the delete endpoint targets one owner and one id",
  /owner=eq\./.test(supaSrc) && /conversation_id=eq\./.test(supaSrc),
);


/* ------------------ an attachment alone is still a message --------------- */

/*
 * toApiMessages dropped any message with empty text. A picture, or a file sent
 * without a caption, has empty text — so the attachment vanished and the model
 * answered as if nothing had been attached. The filter now keeps anything with
 * something to send.
 */
const apiSrc = src("src/lib/api.ts");
ok(
  "a message with only an attachment is not dropped",
  /m\.attachments\?\.length \?\? 0\) > 0/.test(apiSrc),
  "attachments are still filtered out with the text",
);

console.log(`\nbugs4: ${pass}/${pass + failures.length} passed`);
if (failures.length) {
  console.log("failed:", failures.join(", "));
  process.exit(1);
}
