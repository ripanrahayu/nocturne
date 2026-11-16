// Attachments: zip files become readable text; the reader's caps hold.
import { deflateRawSync } from "node:zlib";

let pass = 0;
const fail = [];
const ok = (n, c, d = "") => (c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d)));

const { readFileAsAttachment } = await import("../.test-build/lib/utils.js");

/* A minimal in-memory zip: local headers, central directory, EOCD. */
function buildZip(entries) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const name = enc.encode(e.name);
    const data = e.method === 8 ? deflateRawSync(e.data) : e.data;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(8, e.method, true);
    local.setUint32(14, 0, true); // crc — the reader does not verify it
    local.setUint32(18, data.length, true);
    local.setUint32(22, e.data.length, true);
    local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(10, e.method, true);
    cen.setUint32(20, data.length, true);
    cen.setUint32(24, e.data.length, true);
    cen.setUint16(28, name.length, true);
    cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const centralStart = offset;
  const centralSize = central.reduce((n, p) => n + p.length, 0);
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(8, entries.length, true);
  eocd.setUint16(10, entries.length, true);
  eocd.setUint32(12, centralSize, true);
  eocd.setUint32(16, centralStart, true);
  const all = [...parts, ...central, new Uint8Array(eocd.buffer)];
  const blob = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) {
    blob.set(p, at);
    at += p.length;
  }
  return blob;
}

const enc = new TextEncoder();
{
  const zip = buildZip([
    { name: "halo.txt", method: 0, data: enc.encode("halo dunia") },
    { name: "kode.py", method: 8, data: enc.encode("print('halo')") },
    { name: "img.png", method: 0, data: new Uint8Array([0x89, 0x50, 0x00, 0x01]) },
  ]);
  const file = new File([zip], "proyek.zip", { type: "application/zip" });
  const att = await readFileAsAttachment(file);
  ok("a zip is accepted", att.mime === "application/zip" && typeof att.text === "string");
  ok("the listing names every entry", /halo\.txt/.test(att.text) && /kode\.py/.test(att.text) && /img\.png/.test(att.text));
  ok("stored text files are inlined", att.text.includes("halo dunia"));
  ok("deflated text files are inlined", att.text.includes("print('halo')"));
  ok("binary entries are listed but not inlined", !att.text.includes('<file path="img.png">'));
}
{
  const notZip = new File([enc.encode("bukan zip")], "rusak.zip", { type: "application/zip" });
  let rejected = false;
  try {
    await readFileAsAttachment(notZip);
  } catch {
    rejected = true;
  }
  ok("a corrupt zip is rejected, not silently attached", rejected);
}
{
  const exe = new File([new Uint8Array([0x4d, 0x5a])], "app.exe", { type: "application/octet-stream" });
  let rejected = false;
  try {
    await readFileAsAttachment(exe);
  } catch {
    rejected = true;
  }
  ok("other binary types stay rejected", rejected);
}

console.log(`\nattach: ${pass}/${pass + fail.length} passed`);
process.exit(fail.length ? 1 : 0);
