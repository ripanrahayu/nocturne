/**
 * The login screen is now the first thing a visitor sees.
 *
 * Two rules matter and they pull in opposite directions:
 *   1. Nobody reaches the workspace without signing in or choosing local mode.
 *   2. Nocturne is local-first, so "continue without an account" must genuinely
 *      work and be remembered — not a decoration.
 */
import { boot } from "./harness.mjs";

const t = await boot({ login: true, path: "/masuk" });
const { ok } = t;
await t.wait(700);
const w = t.dom.window;

const screen = w.document.querySelector(".login");
ok("the app opens on the login screen", !!screen);
ok("it is not the workspace yet", !w.document.querySelector(".composer"));
ok("it names the product", /Nocturne/.test(screen?.textContent ?? ""));

const title = w.document.querySelector(".login-title")?.textContent ?? "";
ok("it greets a returning user", /Welcome back/i.test(title), title);

const email = w.document.querySelector('.login-field input[type="email"]');
const pass = w.document.querySelector('.login-field input[type="password"]');
ok("there is an email field", !!email);
ok("there is a password field", !!pass);

const submit = w.document.querySelector(".login-submit");
ok("there is a submit button", !!submit);
ok("submit says sign in", /sign in/i.test(submit?.textContent ?? ""));

// Google is only offered when Supabase actually has a client configured. The
// harness reports none, so the button is correctly absent and the email form
// stands on its own — better than a button that lands on a Supabase error page.
const google = w.document.querySelector(".login-google");
ok("Google is hidden while the provider is unconfigured", !google);
ok("the email form works without it", !!w.document.querySelector(".login-field input[type=email]"));
ok(
  "the divider is hidden too, so there is no dangling 'or'",
  !w.document.querySelector(".login-divider"),
);

const local = w.document.querySelector(".login-local");
ok("there is a way in without an account", !!local);
ok(
  "and it says chats stay on the device",
  /stay on this device/i.test(local?.textContent ?? ""),
  local?.textContent,
);

/* ------------------------- switching between modes ---------------------- */

const switchBtn = w.document.querySelector(".login-switch button");
ok("sign in and sign up can be switched", !!switchBtn);
t.click(switchBtn);
await t.wait(300);
ok(
  "switching shows the sign-up copy",
  /Create your account/i.test(w.document.querySelector(".login-title")?.textContent ?? ""),
);
ok(
  "the submit button follows the mode",
  /create account/i.test(w.document.querySelector(".login-submit")?.textContent ?? ""),
);

/* ----------------------------- validation ------------------------------- */

t.click(w.document.querySelector(".login-submit"));
await t.wait(250);
const early = w.document.querySelector(".login-error")?.textContent ?? "";
ok("an empty email is refused before any request", /email/i.test(early), early);

// Back to sign in, then a short password.
t.click(w.document.querySelector(".login-switch button"));
await t.wait(250);
t.setInput(email, "someone@example.com");
t.setInput(pass, "abc");
t.click(w.document.querySelector(".login-submit"));
await t.wait(250);
const shortPw = w.document.querySelector(".login-error")?.textContent ?? "";
ok("a short password is refused locally", /6 characters/i.test(shortPw), shortPw);

/* ---------------------- entering without an account --------------------- */

t.click(w.document.querySelector(".login-local"));
await t.wait(700);

ok("continuing locally opens the workspace", !!w.document.querySelector(".composer"));
ok("the login screen is gone", !w.document.querySelector(".login"));
ok(
  "the choice is remembered",
  w.localStorage.getItem("nocturne.localmode.v1") === "1",
  String(w.localStorage.getItem("nocturne.localmode.v1")),
);

/* ----------------------- a returning visitor skips it ------------------- */

const t2 = await boot({ login: true, path: "/masuk" });
await t2.wait(600);
const w2 = t2.dom.window;
ok("a fresh visit shows the login screen again", !!w2.document.querySelector(".login"));

const t3 = await boot();
await t3.wait(600);
const w3 = t3.dom.window;
ok("remembered visitors go straight to the workspace", !w3.document.querySelector(".login"));
ok("and get a composer", !!w3.document.querySelector(".composer"));

const pass1 = t.checks.filter((c) => c.pass).length;
for (const c of t.checks) console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}${!c.pass && c.extra ? `  (${c.extra})` : ""}`);
console.log(`\nlogin: ${pass1}/${t.checks.length} passed`);
process.exit(pass1 === t.checks.length ? 0 : 1);
