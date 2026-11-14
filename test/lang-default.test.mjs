// English is the default interface language (stage 2): with nothing stored,
// storedLang() must answer "en" — login, landing and the app all read it.
// A stored choice, either way, is respected: the default is a starting
// point, never an override.
let pass = 0;
const fail = [];
const ok = (n, c, d = "") => (c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d)));

const { storedLang } = await import("../.test-build/lib/i18n.js");

// No window at all (SSR / very first run): the fallback is English.
ok("no stored choice defaults to English", storedLang() === "en", storedLang());

// Empty storage: still English.
const store = new Map();
globalThis.window = {
  localStorage: {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
  },
};
ok("empty storage defaults to English", storedLang() === "en", storedLang());

// Stored choices are respected.
store.set("nocturne.lang.v1", "id");
ok("a stored Indonesian choice is respected", storedLang() === "id", storedLang());
store.set("nocturne.lang.v1", "en");
ok("a stored English choice is respected", storedLang() === "en", storedLang());

console.log(`\nlang-default: ${pass}/${pass + fail.length} passed`);
process.exit(fail.length ? 1 : 0);
