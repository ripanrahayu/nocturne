// Payload slimming: a long, heavy chat must stay sendable without deleting
// or altering the stored conversation. Only the outgoing copy shrinks.
let pass = 0;
const fail = [];
const ok = (n, c, d = "") => (c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d)));

const { slimMessagesForSend, ATTACHMENT_KEEP_CHARS, CODE_KEEP_CHARS } = await import(
  "../.test-build/lib/payload.js"
);

const M = (id, role, content, attachments) => ({
  id,
  role,
  content,
  createdAt: 0,
  ...(attachments ? { attachments } : {}),
});
const bigText = (n, ch = "x") => ch.repeat(n);
const codeBlock = (lang, code) => "```" + lang + "\n" + code + "\n```";

/* 1. A lone message (or none) is returned as-is. */
{
  const one = [M("a", "user", "halo")];
  ok("single message returned untouched", slimMessagesForSend(one) === one);
  ok("empty history returned untouched", slimMessagesForSend([]).length === 0);
}

/* 2. The newest message always goes in full — it is the one being asked about. */
{
  const last = M("z", "user", "tolong liat file ini " + codeBlock("js", bigText(9000, "c")), [
    { id: "1", name: "foto.png", mime: "image/png", size: 10, data: bigText(50000, "B") },
    { id: "2", name: "big.txt", mime: "text/plain", size: 10, text: bigText(90000) },
  ]);
  const out = slimMessagesForSend([M("a", "user", "hai"), last]);
  ok("newest message is the same object", out[1] === last);
  ok("newest image data intact", out[1].attachments[0].data.length === 50000);
  ok("newest attachment text intact", out[1].attachments[1].text.length === 90000);
}

/* 3. Old image: data dropped, a note names the file, input not mutated. */
{
  const orig = M("a", "user", "ini fotonya", [
    { id: "1", name: "screenshot.png", mime: "image/png", size: 10, data: bigText(80000, "B") },
  ]);
  const out = slimMessagesForSend([orig, M("b", "assistant", "o ok"), M("c", "user", "lanjut")]);
  ok("old image data dropped", out[0].attachments[0].data === undefined);
  ok("old image leaves a note naming the file", out[0].content.includes("screenshot.png"));
  ok("original message not mutated", orig.attachments[0].data.length === 80000);
}

/* 4. An image-only old message survives on its note alone. */
{
  const orig = M("a", "user", "", [
    { id: "1", name: "a.jpg", mime: "image/jpeg", size: 10, data: bigText(1000, "B") },
  ]);
  const out = slimMessagesForSend([orig, M("b", "user", "gimana?")]);
  ok("image-only message keeps a non-empty note", out[0].content.trim().length > 0);
}

/* 5. Text attachments: big bodies stubbed, small ones kept whole. */
{
  const big = M("a", "user", "cek", [
    { id: "1", name: "log.txt", mime: "text/plain", size: 10, text: bigText(ATTACHMENT_KEEP_CHARS + 5000) },
  ]);
  const small = M("b", "user", "cek juga", [
    { id: "2", name: "note.txt", mime: "text/plain", size: 10, text: bigText(ATTACHMENT_KEEP_CHARS - 100) },
  ]);
  const out = slimMessagesForSend([big, small, M("c", "user", "oke")]);
  ok(
    "big attachment body stubbed",
    out[0].attachments[0].text.length < 200 && out[0].attachments[0].text.includes("omitted"),
    out[0].attachments[0].text.slice(0, 80),
  );
  ok("stub keeps the attachment itself", out[0].attachments[0].name === "log.txt");
  ok("small attachment kept whole", out[1] === small);
}

/* 6. Code blocks: the most recent large one survives; older ones stubbed. */
{
  const older = M("a", "assistant", "versi lama:\n" + codeBlock("html", bigText(CODE_KEEP_CHARS + 3000, "A")));
  const newer = M("b", "assistant", "versi baru:\n" + codeBlock("html", bigText(CODE_KEEP_CHARS + 4000, "B")));
  const out = slimMessagesForSend([older, newer, M("c", "user", "ubah warnanya")]);
  ok("newest big code block kept whole", out[1].content.includes(bigText(100, "B")));
  ok(
    "older big code block stubbed but fence kept",
    out[0].content.includes("code omitted") && out[0].content.includes("```html"),
    out[0].content.slice(0, 120),
  );
  ok("stubbed block is much smaller", out[0].content.length < 500);
}

/* 7. Small code blocks and plain messages pass through by reference. */
{
  const plain = M("a", "assistant", "jawaban biasa " + codeBlock("js", bigText(1000, "c")));
  const out = slimMessagesForSend([plain, M("b", "user", "ok")]);
  ok("small code block untouched (same object)", out[0] === plain);
}

/* 8. A realistically heavy history shrinks from megabytes to kilobytes. */
{
  const heavy = [];
  for (let i = 0; i < 8; i++) {
    heavy.push(
      M("u" + i, "user", "lampiran " + i, [
        { id: "t" + i, name: "f" + i + ".txt", mime: "text/plain", size: 10, text: bigText(100000) },
        { id: "i" + i, name: "p" + i + ".png", mime: "image/png", size: 10, data: bigText(300000, "B") },
      ]),
    );
    heavy.push(M("a" + i, "assistant", "hasilnya:\n" + codeBlock("html", bigText(50000, "h"))));
  }
  heavy.push(M("last", "user", "terus gimana?"));
  const before = JSON.stringify(heavy).length;
  const after = JSON.stringify(slimMessagesForSend(heavy)).length;
  ok("heavy history was multi-megabyte", before > 3000000, String(before));
  ok("slimmed history is small", after < 150000, String(after));
}

console.log(`\npayload: ${pass} passed, ${fail.length} failed`);
if (fail.length) process.exit(1);
