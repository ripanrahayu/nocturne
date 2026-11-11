/**
 * Google sign-in returns to the app with tokens in the URL fragment. These
 * tests cover consuming that redirect without a browser ever leaving the page.
 */
import { boot, streamReply } from "./harness.mjs";

/** Build a JWT-shaped token whose payload carries sub/email. */
function fakeJwt(payload) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "none" })}.${b64(payload)}.sig`;
}

const sub = "11111111-2222-3333-4444-555555555555";
const access = fakeJwt({ sub, email: "g@example.org", exp: 9999999999 });

/* ---------- a successful redirect ---------- */

const t2 = await boot({
  login: true,
  respond: streamReply(["halo"]),
  hash: `access_token=${access}&refresh_token=rt_123&expires_in=3600&token_type=bearer`,
});
const { ok } = t2;
await t2.wait(600);

const saved = t2.dom.window.localStorage.getItem("nocturne.session.v1");
ok("redirect fragment becomes a session", !!saved, String(saved).slice(0, 80));
if (saved) {
  const s = JSON.parse(saved);
  ok("session carries the user id", s.user?.id === sub, s.user?.id);
  ok("session carries the email", s.user?.email === "g@example.org", s.user?.email);
  ok("session stores the refresh token", s.refresh_token === "rt_123", s.refresh_token);
  ok("expiry is in the future", s.expires_at > Date.now(), String(s.expires_at));
}
ok("fragment is erased from the address bar", !t2.dom.window.location.hash, t2.dom.window.location.hash);
ok("no react errors on a clean redirect", t2.errors.length === 0, t2.errors.slice(0, 2).join(" | "));

/* ---------- the user denies access ---------- */

const t3 = await boot({
  login: true,
  respond: streamReply(["halo"]),
  hash: "error=access_denied&error_description=User+denied+access",
});
await t3.wait(500);
ok("denied redirect stores no session", !t3.dom.window.localStorage.getItem("nocturne.session.v1"));
ok("denied redirect explains itself", /denied|cancell?ed/i.test(t3.text()), t3.text().slice(-140));

/* ---------- garbage in the fragment ---------- */

const t4 = await boot({ login: true, respond: streamReply(["halo"]), hash: "access_token=notajwt&refresh_token=x" });
await t4.wait(500);
ok("malformed token is rejected, not crashed", t4.errors.length === 0, t4.errors.slice(0, 2).join(" | "));
ok("malformed token stores no session", !t4.dom.window.localStorage.getItem("nocturne.session.v1"));

/* ---------- a normal visit must be untouched ---------- */

const t5 = await boot({ login: true, respond: streamReply(["halo"]) });
await t5.wait(400);
ok("plain visit still boots", !!t5.dom.window.document.querySelector("#root"), "");
ok("plain visit has no session", !t5.dom.window.localStorage.getItem("nocturne.session.v1"));

// report() returns the number of failures, like every other suite here.
const failed = t2.report() + t3.report() + t4.report() + t5.report();
process.exit(failed ? 1 : 0);
