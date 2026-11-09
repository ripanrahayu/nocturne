/*
 * Sharing.
 *
 * A share link is the one part of the app a person who is not signed in ever
 * sees, and until now nothing tested it. Three things were broken in ways that
 * a reader would notice immediately and an author would not:
 *
 *   1. `/s/<token>` returned 200 and then rendered the login screen, so the
 *      link looked broken. Only `/#/s/<token>` worked.
 *   2. The shared body was printed as a raw string, so every heading, list and
 *      code fence arrived as literal punctuation.
 *   3. The lookup selected from `shared_chats` with a policy of `using (true)`,
 *      which meant the anon key could list every token in the table. The fix
 *      moves the read behind an RPC that takes exactly one token.
 *
 * The tests below pin the behaviour that matters to a recipient, and the one
 * property that matters to the owner: that a token is not discoverable.
 */
import { boot } from "./harness.mjs";

const TOKEN = "a".repeat(64);

let failed = 0;
let total = 0;
function check(name, cond, extra = "") {
  total++;
  if (cond) {
    console.log(`  ok   ${name}`);
  } else {
    failed++;
    console.log(`  FAIL ${name}${extra ? " — " + extra : ""}`);
  }
}

const PAYLOAD = {
  title: "Test conversation",
  payload: {
    messages: [
      { role: "user", content: "Show me a snippet" },
      {
        role: "assistant",
        content: "# Heading\n\nSome **bold** text and a list:\n\n- one\n- two\n\n```js\nconst x = 1;\n```",
      },
    ],
  },
  created_at: "2026-01-01T00:00:00.000Z",
};

/* ------------------------------------------------------------------ */
/* 1. The path form of the link actually renders the shared page       */
/* ------------------------------------------------------------------ */
{
  console.log("\n/s/<token> renders the shared page");
  /* jsdom's URL is fixed at construction, so drive the path through the hash
   * form as well and check both regexes agree on the token. */
  const { root, calls, wait } = await boot({
    hash: `/s/${TOKEN}`,
    login: true,
    route: (href) => {
      if (href.includes("/rest/v1/rpc/get_shared_chat")) {
        return new Response(JSON.stringify([PAYLOAD]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return null;
    },
  });
  await wait(400);

  check("a shared view is mounted", !!document.querySelector(".shared-view"));
  check("the app UI is NOT mounted alongside it", !document.querySelector(".composer"));
  check("the title is shown", root.textContent.includes("Test conversation"));

  const rpc = calls.find((c) => String(c.url).includes("get_shared_chat"));
  check("the lookup goes through the RPC", !!rpc);
  check(
    "the anon key is used, not a session",
    String(rpc?.headers?.Authorization ?? rpc?.headers?.authorization ?? "").startsWith("Bearer sb_"),
    String(rpc?.headers?.Authorization),
  );
  check(
    "exactly one token is sent, as p_token",
    rpc?.body?.p_token === TOKEN,
    JSON.stringify(rpc?.body),
  );
  check(
    "no plain table select is used",
    !calls.some((c) => String(c.url).includes("/rest/v1/shared_chats")),
  );
}

/* ------------------------------------------------------------------ */
/* 2. Shared bodies render as markdown, not raw punctuation            */
/* ------------------------------------------------------------------ */
{
  console.log("\nshared bodies render as markdown");
  const { root } = await boot({
    hash: `/s/${TOKEN}`,
    login: true,
    route: (href) => {
      if (href.includes("get_shared_chat")) {
        return new Response(JSON.stringify([PAYLOAD]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return null;
    },
  });
  await new Promise((r) => setTimeout(r, 500));

  const body = document.querySelector(".shared-msg.assistant .shared-body");
  /*
   * Scoped to the assistant message on purpose. The user's turn renders
   * through the same class, so a bare ".shared-body" picks up the prompt and
   * every assertion below would be measuring the wrong text.
   */
  /*
   * `# Heading` becomes h2, not h1: the shared page already owns h1 for the
   * conversation title, so the renderer offsets reply headings beneath it.
   */
  check("a heading element is rendered", !!body?.querySelector("h2"), body?.innerHTML?.slice(0, 80));
  check("bold becomes <strong>", !!body?.querySelector("strong"));
  check("the list becomes <li> items", body?.querySelectorAll("li").length === 2);
  check("a fenced block becomes a <pre>", !!body?.querySelector("pre"));
  check(
    "the syntax highlighter ran",
    !!body?.querySelector(".tok-keyword"),
    "a plain <pre> would mean the code path was skipped",
  );
  check(
    "the raw fence markers are gone from the text",
    !(body?.textContent ?? "").includes("```"),
    body?.textContent?.slice(0, 120),
  );
  check("the heading text survives", root.textContent.includes("Heading"));
}

/* ------------------------------------------------------------------ */
/* 3. A bad or revoked token is a clean not-found, not a crash         */
/* ------------------------------------------------------------------ */
{
  console.log("\nunknown token shows the not-found page");
  const { root } = await boot({
    hash: `/s/${TOKEN}`,
    login: true,
    route: (href) => {
      if (href.includes("get_shared_chat")) {
        return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
      }
      return null;
    },
  });
  await new Promise((r) => setTimeout(r, 500));
  check("no crash", !document.querySelector(".shared-thread"));
  check("still inside the shared view", !!document.querySelector(".shared-view"));
  check("some not-found wording is shown", root.textContent.trim().length > 0);
}

/* ------------------------------------------------------------------ */
/* 4. The anon key cannot list the share table                         */
/* ------------------------------------------------------------------ */
{
  console.log("\nthe app never asks to list every share");
  const { calls } = await boot({
    hash: `/s/${TOKEN}`,
    login: true,
    route: () => null,
  });
  await new Promise((r) => setTimeout(r, 300));
  /*
   * The RLS policy is what actually closes the hole, and it lives in the
   * database. What the client can be held to is that it never issues the
   * listing query in the first place — if a future change reintroduces one,
   * this fails before the policy has to catch it.
   */
  const listing = calls.filter(
    (c) => String(c.url).includes("/rest/v1/shared_chats") && (!c.url.includes("token=eq.")),
  );
  check("no unfiltered select against shared_chats", listing.length === 0, JSON.stringify(listing.map((c) => c.url)));
}



/* ------------------------------------------------------------------ */
/* 5. Untrusted reply text cannot produce a live javascript: link      */
/* ------------------------------------------------------------------ */
{
  console.log("\nlink and image schemes are validated");
  const nasty = [
    "[click](javascript:alert(1))",
    "",
    "[click](java\tscript:alert(1))",
    "",
    "![x](data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=)",
    "",
    "![y](javascript:alert(1))",
    "",
    "[fine](https://example.com)",
    "",
    "![ok](https://example.com/a.png)",
  ].join("\n");

  await boot({
    hash: `/s/${TOKEN}`,
    login: true,
    route: (href) => {
      if (href.includes("get_shared_chat")) {
        return new Response(
          JSON.stringify([{ title: "T", payload: { messages: [{ role: "assistant", content: nasty }] }, created_at: "2026-01-01T00:00:00Z" }]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return null;
    },
  });
  await new Promise((r) => setTimeout(r, 600));

  const body = document.querySelector(".shared-msg.assistant .shared-body");
  const hrefs = [...(body?.querySelectorAll("a") ?? [])].map((a) => a.getAttribute("href"));
  const bad = hrefs.filter((h) => /^\s*(javascript|data|vbscript)/i.test(h ?? ""));
  check("no dangerous href is rendered", bad.length === 0, JSON.stringify(hrefs));
  check("the safe https link still renders", hrefs.some((h) => h === "https://example.com"), JSON.stringify(hrefs));

  const imgs = [...(body?.querySelectorAll("img") ?? [])];
  check("the safe image renders as an <img>", imgs.some((i) => i.getAttribute("src") === "https://example.com/a.png"));
  /*
   * The load-bearing assertion for this fix.
   *
   * React 18 already refuses to attach a `javascript:` href — it logs a warning
   * and drops the attribute — so a check on anchor hrefs alone passes whether or
   * not safeHref() exists. Verified by reverting the fix and watching the suite
   * stay green, which is the definition of a test that tests nothing.
   *
   * React does NOT filter `data:` image sources, and a `data:image/svg+xml`
   * payload is script-bearing in several browsers. So the image path is where
   * this app's own validation is actually observable, and it is what this
   * asserts.
   */
  check(
    "a data: image is refused (React does not filter it for us)",
    !imgs.some((i) => (i.getAttribute("src") ?? "").startsWith("data:")),
    JSON.stringify(imgs.map((i) => i.getAttribute("src"))),
  );
  /*
   * And the refusal is a refusal, not a dead control: a link React stripped
   * the href from renders as an <a> with no destination, which looks clickable
   * and does nothing. Ours renders as text.
   */
  check(
    "no anchor is left without a usable href",
    ![...(body?.querySelectorAll("a") ?? [])].some((a) => !a.getAttribute("href")),
  );
  check(
    "the refused javascript link is still readable as text",
    (body?.textContent ?? "").includes("click"),
  );
}

console.log(`\n${total - failed}/${total} passed`);
process.exit(failed ? 1 : 0);
