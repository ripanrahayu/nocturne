import { readFileSync } from "node:fs";
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

let pass = 0;
const fail = [];
const ok = (n, c, d = "") => (c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d)));

const env = src("src/lib/env.ts");
const app = src("src/App.tsx");
const login = src("src/components/LoginScreen.tsx");
const signedOut = src("src/components/SignedOut.tsx");

ok("the owner allowlist is read from the environment", /VITE_OWNER_EMAILS/.test(env));
ok("an empty list leaves the gate off", /if \(!allowed\.length\) return true;/.test(env));
ok("the app knows it is a private instance", /isPrivateInstance\(\)/.test(app));
ok(
  "a signed-in stranger is turned away",
  /isOwnerEmail\(syncApi\.session\.user\.email\)/.test(app),
  "anyone with an account could reach the owner's balance",
);
ok(
  "no session means the front door, for everyone",
  /if \(!syncApi\.session\) \{\s*return \(\s*<SignedOut/.test(app) && !/localMode/.test(app),
  "local mode let visitors past the gate",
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
/*
 * The account-free door is gone for every build, not only private ones: no
 * control, no handler, no flag read on startup.
 */
ok(
  "there is no account-free door at all",
  !/login-local|onLocal|login\.local/.test(login) && !/nocturne\.localmode/.test(app),
  "Continue without an account must not be offered",
);

/*
 * Sign-up is now open on a private build too: Supabase accepts it server-side
 * regardless, and the owner gate in App still decides who gets in. What must
 * hold is that private mode passes through to the screen (so the local door
 * stays shut) and that a closed server hides the entry points.
 */
ok("private mode reaches the auth screen", /privateMode=\{privateMode\}/.test(signedOut));
ok(
  "the create-account switch is still hidden when the server closes sign-ups",
  /\(signup \|\| signupReady\)/.test(login),
  "a closed server must not advertise a dead end",
);
ok(
  "a forced sign-up on a closed server is refused before any request",
  login.indexOf("!signupReady") < login.indexOf("await onSignUp"),
  "the network call must come after the guard",
);

console.log(`\nprivate: ${pass}/${pass + fail.length} passed`);
if (fail.length) process.exit(1);
