import { readFileSync } from "node:fs";
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

let pass = 0;
const fail = [];
const ok = (n, c, d = "") => (c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d)));

const env = src("src/lib/env.ts");
const app = src("src/App.tsx");
const login = src("src/components/LoginScreen.tsx");

ok("the owner allowlist is read from the environment", /VITE_OWNER_EMAILS/.test(env));
ok("an empty list leaves the gate off", /if \(!allowed\.length\) return true;/.test(env));
ok("the app knows it is a private instance", /isPrivateInstance\(\)/.test(app));
ok(
  "a signed-in stranger is turned away",
  /isOwnerEmail\(syncApi\.session\.user\.email\)/.test(app),
  "anyone with an account could reach the owner's balance",
);
ok(
  "no session means the login screen, even in local mode",
  /if \(privateMode && !syncApi\.session\)/.test(app),
  "localMode let a stranger past the gate",
);
/*
 * Two doors, both shut, and each tested by what it guards rather than by the
 * shape of the expression.
 *
 * The previous version asked whether the file contained "{!privateMode && (",
 * which the account-free button alone satisfied — so it would have kept
 * passing after sign-up was reopened. These look for the guard on each
 * specific control.
 */
const localDoor = login.slice(login.indexOf("login-local"));
ok(
  "the account-free door is hidden on a private build",
  /\{!privateMode && \(/.test(login.slice(0, login.indexOf("login-local"))),
  "Continue without an account must not be offered",
);

const switchDoor = login.slice(login.indexOf("login-switch"));
/*
 * Two conditions guard this now, and both are required.
 *
 * `privateMode` is this build refusing new accounts. `signupReady` is Supabase
 * reporting `disable_signup` — the server refusing them, which hides nothing on
 * its own but means the form would fail after being filled in. Matching either
 * one alone would let the other be dropped silently, so require both.
 */
const switchGuard = login.slice(0, login.indexOf("login-switch"));
ok(
  "the create-account switch is hidden on a private build too",
  /\{!privateMode && signupReady && \(/.test(switchGuard),
  "a stranger could still create an account in Supabase",
);
ok("the switch is what the slice actually saw", /Create one|acct\.createOne/.test(switchDoor), switchDoor.slice(0, 60));

/*
 * The switch is only hidden. A script can still call the handler, so the
 * submit path has to refuse a sign-up on a private build before it reaches
 * the network — every account created is a row in the owner's database.
 */
ok(
  "a forced sign-up is refused locally",
  /if \(mode === "signup" && privateMode\)/.test(login),
  "hiding a button is not a gate",
);

ok(
  "the refusal happens before any request",
  login.indexOf('mode === "signup" && privateMode') <
    login.indexOf("await onSignUp"),
  "the network call must come after the guard",
);

console.log(`\nprivate: ${pass}/${pass + fail.length} passed`);
if (fail.length) process.exit(1);
