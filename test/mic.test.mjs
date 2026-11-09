import fs from "node:fs";

/**
 * The microphone, tested against the device log that finally explained it.
 *
 * Device evidence (Chrome 156, Android 10):
 *
 *   onstart → onerror: aborted → onend        (about 40 ms apart)
 *   onaudiostart: never
 *   twenty-four sessions in ten seconds, no result, no error shown
 *
 * So the engine accepts start(), opens, is refused audio by the platform, and
 * cancels itself. Nothing in the app could see that: "aborted" was swallowed as
 * if it must have been our own abort(), and the restart loop made it look like
 * the app was listening while nothing at all was happening.
 */

let pass = 0;
const fail = [];
const ok = (n, c, d = "") => (c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d)));
const src = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

const d = src("src/lib/dictation.ts");

/* --------------------------- what the log proved ------------------------ */

ok("an engine abort is no longer ignored", !/if \(code === "aborted"\) return;/.test(d));
ok("it is remembered", /engineAborted\.current = true/.test(d));
ok("audio start is tracked", /const gotAudio = useRef\(false\)/.test(d));
ok("the session start time is tracked", /const sessionStart = useRef\(0\)/.test(d));

/* A session that never captured audio must not be retried forty times. */
ok("a session that never opened is not restarted", /if \(diedAtOnce\) \{/.test(d));
ok("the check needs engine abort or a very short session", /\|\| \(sessionStart\.current > 0 && Date\.now\(\) - sessionStart\.current < 300\)/.test(d));
ok("it stops listening", /wantListening\.current = false;[\s\S]{0,200}?diedAtOnce/.test(d) || /diedAtOnce[\s\S]{0,400}?wantListening\.current = false/.test(d));

/* The message must tell the user what to actually do. */
ok("the error names Play Services", /Play Services/.test(d));
ok("the error says site permission may already be granted", /Izin situs mungkin sudah diberikan|izin situs mungkin sudah/i.test(d));
ok("the error is in Indonesian", /Mikrofon tidak bisa dipakai/.test(d));
/* And it names the browser, not one brand of it, plus the keyboard escape. */
ok("the error says browser, not Chrome", /untuk browser di Pengaturan HP/.test(d) && !/untuk Chrome/.test(d));
ok("the error offers the keyboard mic", /mic keyboard/.test(d));

/* State must not leak between sessions. */
ok("the abort flag is reset on teardown", /engineAborted\.current = false;/.test(d));
ok("the audio flag is reset on start", /gotAudio\.current = false;/.test(d));

/* ------------------------------- the probe ------------------------------ */

const probe = src("public/mic-check.html");
/*
 * getUserMedia is the decisive test: if the microphone can be recorded, the
 * permission and the hardware are fine and only the recogniser is broken. If it
 * fails too, the problem is one level below this app entirely.
 */
ok("the probe records audio directly", /getUserMedia\(\{ audio: true \}\)/.test(probe));
ok("the probe reports the device label", /track\.label/.test(probe));
ok("the probe prints every event", ["onspeechstart", "onaudiostart", "onerror"].every((e) => probe.includes(e)));

/* ------------------------------ what we keep ---------------------------- */

/*
 * Whatever the platform does, the app must not lose a phrase that was heard.
 * Chrome Android often ends a session having only marked results interim.
 */
ok("an unfinalised phrase is still delivered", /const loose = heardWhole\.current;/.test(d));
ok("a fresh recogniser is built per session", /const next = build\(\);/.test(d));

console.log(`\nmic: ${pass}/${pass + fail.length} passed`);
if (fail.length) process.exit(1);
