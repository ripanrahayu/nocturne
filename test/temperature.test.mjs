import { readFileSync } from "node:fs";
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

let pass = 0;
const fail = [];
const ok = (n, c, d = "") => (c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d)));

const prov = src("src/lib/providers.ts");
const modal = src("src/components/SettingsModal.tsx");
const css = src("src/refresh.css");

ok("each risky model declares a temperature ceiling", /TEMP_CEILING/.test(prov));
ok("DeepSeek is capped at 1.5", /DeepSeek-V4\.1-Flash": 1\.5/.test(prov));
ok("an unknown model gets no invented number", /return TEMP_CEILING\[model\];/.test(prov));
ok("the settings screen warns above the ceiling", /field-warn/.test(modal) && /safeTemperature/.test(modal));
ok("the warning is styled", /\.field-warn/.test(css));
ok(
  "the warning uses the open conversation's model",
  /activeModel/.test(modal),
  "customModel is empty for River, so the warning would never show",
);

console.log(`\ntemperature: ${pass}/${pass + fail.length} passed`);
if (fail.length) process.exit(1);
