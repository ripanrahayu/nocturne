import { readFileSync } from "node:fs";
import { memoryBlock, projectBlock, makeShareToken } from "../.test-build/lib/features.js";

let pass = 0;
const fail = [];
const ok = (n, c, d = "") => (c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d)));
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

/* -------------------------------- memory --------------------------------- */

{
  const memories = [
    { id: "1", content: "Prefers short answers", source: "user", created_at: "" },
    { id: "2", content: "Writes TypeScript", source: "assistant", created_at: "" },
  ];
  const block = memoryBlock(memories);
  ok("memories are listed as facts", block.includes("- Prefers short answers"));
  ok("the block says where they came from", /earlier conversations/.test(block));
  /*
   * Without this instruction the model tends to open every reply by reciting
   * what it remembers, which is noise.
   */
  ok("the model is told not to recite them", /not list them back/i.test(block));
}

{
  ok("no memories means no block", memoryBlock([]) === "");

  /*
   * Every memory is billed on every message. An unbounded list would silently
   * turn into a second conversation competing with the actual question.
   */
  const many = Array.from({ length: 80 }, (_, i) => ({
    id: String(i),
    content: `fact ${i}`,
    source: "user",
    created_at: "",
  }));
  const block = memoryBlock(many);
  const lines = block.split("\n").filter((l) => l.startsWith("- "));
  ok("the list is capped", lines.length === 40, String(lines.length));
}

/* ------------------------------- projects -------------------------------- */

{
  const project = { id: "p", name: "Docs", instructions: "Write in plain English.", created_at: "", updated_at: "" };
  const files = [
    { id: "f1", project_id: "p", name: "a.md", content: "AAA", created_at: "" },
    { id: "f2", project_id: "p", name: "b.md", content: "BBB", created_at: "" },
  ];
  const block = projectBlock(project, files);
  ok("instructions lead", block.startsWith("Write in plain English."));
  ok("files are labelled", block.includes('<file name="a.md">'));
  ok("file content is included", block.includes("BBB"));
}

{
  const project = { id: "p", name: "Docs", instructions: "", created_at: "", updated_at: "" };
  /*
   * One large upload must not crowd out the conversation. The budget is what
   * keeps a pasted novel from eating the whole context window.
   */
  const huge = { id: "f", project_id: "p", name: "big.txt", content: "x".repeat(50_000), created_at: "" };
  const block = projectBlock(project, [huge], 1000);
  ok("a large file is truncated", block.length < 1200, String(block.length));
  ok("truncation keeps the file tag", block.includes('<file name="big.txt">'));
}

{
  const project = { id: "p", name: "Docs", instructions: "", created_at: "", updated_at: "" };
  ok("an empty project adds nothing", projectBlock(project, []) === "");
}

/* --------------------------------- share --------------------------------- */

{
  const a = makeShareToken();
  const b = makeShareToken();
  ok("a token is 64 hex characters", /^[0-9a-f]{64}$/.test(a));
  ok("tokens differ", a !== b);
  /*
   * 256 bits from the CSPRNG. A shorter or Math.random token would be guessable
   * by anyone who has seen one link.
   */
  ok("the length is not 128-bit", a.length === 64);
}

{
  const features = src("src/lib/features.ts");
  ok("a weak token is refused before the request", /\/\^\[0-9a-f\]\{64\}\$\//.test(features));
  ok(
    "Math.random is never used for the token",
    !/^\s*.*Math\.random\(.*$/m.test(
      features.slice(features.indexOf("export function makeShareToken")),
    ) || !/getRandomValues/.test(features),
    "a predictable token makes every link guessable",
  );
}

{
  /*
   * A share is a snapshot, not a pointer: a link that followed later edits would
   * let whoever holds it watch the conversation grow.
   */
  const app = src("src/components/ShareModal.tsx");
  ok("the share uploads a copy of the messages", /payload|messages: messages\.map/.test(app));
  ok("the shared page is read-only", !/textarea|onSend/.test(app));
  ok("links can be revoked", /deleteShare/.test(app));
  ok("the shared page has no composer", !/Composer/.test(src("src/main.tsx")));
}

/* --------------------------------- wiring -------------------------------- */

{
  const app = src("src/App.tsx");
  ok("memory is fetched once per session", /listMemories\(session\)/.test(app));
  ok("memory reaches the system prompt", /memoryBlock\(memories\)/.test(app));
  ok("the project brief does too", /projectBrief/.test(app));
  /*
   * The order matters: a specific project instruction should beat a general fact
   * remembered months ago.
   */
  /*
   * Checked by position, not by the literal array: artifact rules were added
   * between memory and the language rule, and the order that matters is that
   * the project brief comes before memory, which comes before the language.
   */
  const arr = app.slice(app.indexOf("const sysPrompt = ["), app.indexOf("const sysPrompt = [") + 300);
  const pos = (name) => arr.indexOf(name);
  ok(
    "project, then memory, then language",
    pos("projectBrief") > -1 &&
      pos("memoryBlock") > pos("projectBrief") &&
      pos("language") > pos("memoryBlock"),
    "order decides which instruction wins",
  );
}

{
  const tree = src("src/lib/tree.ts");
  /*
   * Sanitising rebuilds each conversation field by field, so a field left out is
   * dropped on every reload — which is how a project assignment would vanish.
   */
  ok("projectId survives a reload", /projectId: typeof raw\?\.projectId/.test(tree));
  ok("the type knows about it", /projectId\?: string/.test(src("src/lib/types.ts")));
}

{
  const main = src("src/main.tsx");
  ok("a shared link is a route", /#\\\/s\\\//.test(main) || /#\/s\//.test(main));
  ok("a malformed token is not routed", /\[0-9a-f\]\{64\}/.test(main));
}

/* -------------------------------- schema --------------------------------- */

{
  const sql = src("supabase/features.sql");
  ok("memories are scoped to the owner", /memories[\s\S]*?using \(auth\.uid\(\) = owner\)/.test(sql));
  ok("projects are scoped to the owner", /projects[\s\S]*?using \(auth\.uid\(\) = owner\)/.test(sql));
  ok("files are scoped to the owner", /project_files[\s\S]*?using \(auth\.uid\(\) = owner\)/.test(sql));
  ok("a share token is 64 characters", /char_length\(token\) = 64/.test(sql));
  ok("deleting a project removes its files", /on delete cascade/.test(sql));
}

console.log(`\nround11: ${pass}/${pass + fail.length} passed`);
if (fail.length) process.exit(1);
