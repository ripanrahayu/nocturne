// Reproduce toApiMessages for an attachment-only-ish message.
const msgs = [
  { id:"m1", role:"user", content:"Analisa crash Log ini",
    attachments:[{ id:"a1", name:"crash.txt", mime:"text/plain", size:5000, text:"W/System.err: background can not be translucent: #0\n".repeat(150) }],
    createdAt:1, parentId:null },
];
// Copy of the real logic from src/lib/api.ts
function toApiMessages(messages, historyLimit) {
  const limit = historyLimit > 0 ? messages.slice(-historyLimit * 2) : messages;
  return limit
    .filter((m) => !m.error && m.content.trim().length > 0)
    .map((m) => {
      const fileText = (m.attachments ?? []).filter(a=>a.text).map(a=>`<file name="${a.name}">\n${a.text}\n</file>`).join("\n\n");
      return { role: m.role, content: fileText ? `${fileText}\n\n${m.content}` : m.content };
    });
}
const out = toApiMessages(msgs, 20);
console.log("messages out:", out.length);
console.log("chars:", JSON.stringify(out[0]?.content ?? "").length);
console.log("/4 ≈ tokens:", Math.ceil((out[0]?.content.length ?? 0)/4));

// Now what the reporter actually did — attachment with EMPTY text.
const empty = [{ ...msgs[0], content: "" }];
console.log("\nWith empty text, messages kept:", toApiMessages(empty, 20).length, "  <-- file dropped");
