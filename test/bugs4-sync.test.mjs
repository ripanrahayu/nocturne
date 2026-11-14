/**
 * Deleting a chat has to reach the server.
 *
 * The reported bug: deleting removed the local copy, the token count dropped,
 * and then Supabase sync pulled the chat right back — a pinned chat reappeared
 * under PINNED. Nothing was said, so it looked like the app had ignored the
 * delete. These tests run the real flow against a stand-in Supabase.
 */
import { boot } from "./harness.mjs";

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

const SESSION = {
  access_token: "tok",
  refresh_token: "r",
  expires_at: Date.now() + 3_600_000,
  user: { id: "u1", email: "a@b.c" },
};

const conv = (id, title, pinned) => ({
  id,
  title,
  createdAt: 1,
  updatedAt: 1,
  pinned,
  messages: { m1: { id: "m1", role: "user", content: "hi", createdAt: 1, parentId: null } },
  headId: "m1",
  model: "m",
  systemPrompt: "",
  usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
});

/** A Supabase stand-in: one conversation on the server, deletes optional. */
async function scenario({ refuseDelete = false } = {}) {
  let serverRows = [
    { conversation_id: "c1", title: "Hi (2)", updated_at: 1, payload: conv("c1", "Hi (2)", true) },
  ];
  const calls = { deletes: [], pushes: [] };

  const t = await boot({
    session: SESSION,
    storage: {
      currentId: "c1",
      conversations: [conv("c1", "Hi (2)", true), conv("c2", "Keep", false)],
      presets: [],
      settings: {
        providerId: "anthropic",
        keys: { anthropic: "k" },
        customBaseUrl: "",
        customModel: "",
        systemPrompt: "",
        temperature: 1,
        maxTokens: 4000,
        historyLimit: 20,
        streaming: true,
      },
    },
    route: async (url, init) => {
      const u = String(url);
      if (!u.includes("/rest/v1/")) return null;
      const method = init?.method ?? "GET";

      if (u.includes("conversations")) {
        if (method === "DELETE") {
          calls.deletes.push(u);
          if (refuseDelete) {
            return new Response(JSON.stringify({ message: "permission denied" }), {
              status: 403,
              headers: { "content-type": "application/json" },
            });
          }
          serverRows = serverRows.filter((r) => !u.includes(r.conversation_id));
          return new Response("", { status: 204 });
        }
        if (method !== "GET") {
          calls.pushes.push(u);
          return new Response("[]", { status: 201 });
        }
        return new Response(JSON.stringify(serverRows), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });

  await t.wait(400);

  const doc = t.dom.window.document;
  const dashTab = [...doc.querySelectorAll(".tabbar-btn")].find((b) => /Dashboard/.test(b.textContent));
  t.click(dashTab);
  await t.wait(300);
  const row = [...doc.querySelectorAll(".dash-row")].find((el) =>
    /^Hi \(2\)$/.test((el.querySelector(".dash-row-title")?.textContent ?? "").trim()),
  );
  const del = [...(row?.querySelectorAll("button") ?? [])].find(
    (b) => b.getAttribute("title") === "Delete",
  );
  del.click();

  await t.wait(3500); // past the 2500 ms push debounce
  return { t, calls, doc, serverRows: () => serverRows };
}

const titlesOf = (doc) =>
  [...doc.querySelectorAll(".dash-row-title")].map((e) => e.textContent.trim());

/* ------------------------- the delete reaches the server ------------------ */

{
  const { calls, doc, serverRows } = await scenario();

  ok("a delete request is sent to Supabase", calls.deletes.length === 1, `${calls.deletes.length} sent`);
  ok(
    "it targets the right conversation",
    (calls.deletes[0] ?? "").includes("conversation_id=eq.c1"),
    calls.deletes[0],
  );

  const titles = titlesOf(doc);
  ok("the chat is gone from the list", !titles.includes("Hi (2)"), titles.join(" | "));
  ok("the pinned section does not bring it back", !titles.some((x) => x.startsWith("Hi")), titles.join(" | "));
  ok("the rest is untouched", titles.includes("Keep"), titles.join(" | "));
  ok(
    "the server no longer has it",
    !serverRows().some((r) => r.conversation_id === "c1"),
    JSON.stringify(serverRows().map((r) => r.conversation_id)),
  );
}

/* --------------------- a refused delete is not silent -------------------- */

{
  const { calls, doc } = await scenario({ refuseDelete: true });

  ok("the delete was still attempted", calls.deletes.length === 1);

  const titles = titlesOf(doc);
  // Staying hidden locally is deliberate: the user asked for it gone, and the
  // tombstone retries. What must not happen is silence.
  ok("the chat stays hidden locally", !titles.includes("Hi (2)"), titles.join(" | "));

  const toast = doc.querySelector(".toast");
  ok("the failure is reported", !!toast, "no toast shown");
  ok(
    "the message says what failed and why",
    /delete/i.test(toast?.textContent ?? "") && /permission denied/i.test(toast?.textContent ?? ""),
    toast?.textContent?.trim(),
  );
}

console.log(`\nbugs4-sync: ${pass}/${pass + failures.length} passed`);
if (failures.length) {
  console.log("failed:", failures.join(", "));
  process.exit(1);
}
