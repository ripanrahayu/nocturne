/**
 * Follow-up suggestions.
 *
 * Local and rule-based on purpose. Asking the model for three more questions
 * would double the cost of every reply to produce text the user did not ask
 * for, on a balance measured in cents. What a reader usually wants next is
 * predictable from the shape of the answer, and that costs nothing to detect.
 *
 * The chips are suggestions, never automatic: tapping one sends it, ignoring
 * them sends nothing.
 */

export interface FollowUps {
  /** Short questions to offer under the reply. */
  questions: string[];
}

const has = (s: string, re: RegExp) => re.test(s);

/** Length of the code in a reply, so prose-only answers skip code questions. */
function codeChars(text: string): number {
  let n = 0;
  for (const m of text.matchAll(/```[\s\S]*?```/g)) n += m[0].length;
  return n;
}

export function followUps(answer: string, lang: "en" | "id" = "id"): FollowUps {
  const text = answer.trim();
  if (text.length < 60) return { questions: [] };

  const q: string[] = [];
  const code = codeChars(text);
  const isCodey = code > 120;

  if (lang === "id") {
    if (isCodey) {
      q.push("Jelaskan bagian tersulit dari kode ini");
      q.push("Ada kasus tepi yang terlewat?");
      q.push("Bisa dibuat lebih sederhana?");
    } else if (has(text, /\b(langkah|step|cara|tutorial|panduan)\b/i)) {
      q.push("Perjelas langkah nomor 1");
      q.push("Apa yang biasanya gagal di sini?");
      q.push("Ringkas jadi daftar singkat");
    } else if (has(text, /\b(salah|masalah|error|gagal|bug)\b/i)) {
      q.push("Kenapa itu terjadi?");
      q.push("Bagaimana mencegahnya lagi?");
      q.push("Tunjukkan contoh minimalnya");
    } else {
      q.push("Beri contoh konkretnya");
      q.push("Apa lawan dari jawaban ini?");
      q.push("Ringkas dalam 3 poin");
    }
  } else {
    if (isCodey) {
      q.push("Explain the hardest part");
      q.push("Any edge cases missed?");
      q.push("Can this be simpler?");
    } else if (has(text, /\b(step|how to|guide|tutorial)\b/i)) {
      q.push("Expand step 1");
      q.push("What usually breaks here?");
      q.push("Summarise as a short list");
    } else if (has(text, /\b(bug|error|fail|problem|wrong)\b/i)) {
      q.push("Why does that happen?");
      q.push("How do I stop it recurring?");
      q.push("Show a minimal example");
    } else {
      q.push("Give a concrete example");
      q.push("What is the counterargument?");
      q.push("Summarise in 3 points");
    }
  }

  // Two is plenty on a phone; three pushes the composer off a small screen.
  return { questions: q.slice(0, 3) };
}
