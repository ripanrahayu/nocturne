/**
 * The login screen is the door to the app, and the only one.
 *
 *   1. Nobody reaches the workspace without signing in or signing up.
 *   2. There is no "continue without an account" option any more, and an old
 *      local-mode flag on the device does not open the workspace either.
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

ok("there is no way in without an account", !w.document.querySelector(".login-local"));
ok("nor any text offering one", !/without an account|tanpa akun/i.test(w.document.body.textContent ?? ""));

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

/* -------------------- an old local-mode flag is ignored ----------------- */

{
  // Earlier versions remembered "continue without an account" here. A device
  // that still has the flag must land on the front door, not in the app.
  const old = await boot({ login: true, path: "/", local: { "nocturne.localmode.v1": "1" } });
  await old.wait(600);
  const d = old.dom.window.document;
  ok("a stale local-mode flag does not open the workspace", !d.querySelector(".composer"));
  ok("it shows the landing page instead", !!d.querySelector(".lp, .landing, [class*='lp-']"), d.body.className);
  const oldLogin = await boot({ login: true, path: "/masuk", local: { "nocturne.localmode.v1": "1" } });
  await oldLogin.wait(400);
  ok("and /masuk still asks to sign in", !!oldLogin.dom.window.document.querySelector(".login-form"));
}

/* ----------------------- a signed-in visitor skips it ------------------- */

const t3 = await boot();
await t3.wait(600);
const w3 = t3.dom.window;
ok("signed-in visitors go straight to the app", !w3.document.querySelector(".login"));
ok("and get a composer", !!w3.document.querySelector(".composer"));

const pass1 = t.checks.filter((c) => c.pass).length;
for (const c of t.checks) console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}${!c.pass && c.extra ? `  (${c.extra})` : ""}`);
console.log(`\nlogin: ${pass1}/${t.checks.length} passed`);
process.exit(pass1 === t.checks.length ? 0 : 1);
