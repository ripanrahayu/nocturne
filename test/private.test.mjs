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
ok(
  "the account-free door is hidden on a private build",
  /\{!privateMode && \(/.test(login),
  "Continue without an account must not be offered",
);

console.log(`\nprivate: ${pass}/${pass + fail.length} passed`);
if (fail.length) process.exit(1);
