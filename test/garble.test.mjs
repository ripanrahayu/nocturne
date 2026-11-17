// Garble detection must judge the ANSWER, not the reasoning. A reasoning
// model that thinks in Chinese inside <think> blocks used to get its clean
// Indonesian answers discarded whole ("campuran bahasa, jadi dibuang").
let pass = 0;
const fail = [];
const ok = (n, c, d = "") => (c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d)));

const { looksGarbled, stripThinking } = await import("../.test-build/lib/utils.js");

/* stripThinking: the three shapes splitThinking handles. */
{
  ok("closed block removed", stripThinking("a<think>secret</think>b") === "ab");
  ok("thinking tag variant removed", stripThinking("a<thinking>x</thinking>b") === "ab");
  ok("unclosed block removed to end", stripThinking("jawaban <think>berpikir terus") === "jawaban ");
  ok("stray close drops the prefix", stripThinking("berpikir dulu</think>ini jawaban") === "ini jawaban");
  ok("plain text unchanged", stripThinking("tidak ada tag sama sekali") === "tidak ada tag sama sekali");
  ok("thinking-only becomes empty", stripThinking("<think>semuanya mikir</think>").trim() === "");
}

const cjkReasoning = "这是深度求索模型的推理过程，需要仔细分析用户的问题，然后给出完整的答案。".repeat(6);
const idAnswer =
  "Baik, ini jawaban lengkapnya. File yang kamu kirim isinya sudah benar dan strukturnya rapi, " +
  "tinggal satu bagian kecil yang perlu diubah di baris terakhir supaya hasilnya sesuai. " +
  "Setelah itu simpan kembali berkasnya lalu coba jalankan sekali lagi di perangkat kamu, " +
  "dan kabari aku kalau masih ada pesan kesalahan yang muncul supaya bisa kita periksa bersama.";

/* The reported bug: Chinese-heavy reasoning + clean Indonesian answer. */
{
  const raw = `<think>${cjkReasoning}</think>\n${idAnswer}`;
  ok("raw reply trips the old check (the bug)", looksGarbled(raw) === true);
  ok("answer-only check passes the same reply", looksGarbled(stripThinking(raw)) === false);
}

/* An unclosed think block mid-stream must not poison the answer before it. */
{
  const raw = `${idAnswer}\n<think>${cjkReasoning}`;
  ok("unclosed thinking after a clean answer passes", looksGarbled(stripThinking(raw)) === false);
}

/* A genuinely derailed ANSWER is still caught. */
{
  const derailed =
    "This answer starts in English with plenty of ordinary words to pass the length gate " +
    "and then it falls apart completely into foreign script salad " +
    "这是一大段中文内容用来模拟模型输出损坏的情况继续更多中文字符填充比例" +
    "这是一大段中文内容用来模拟模型输出损坏的情况继续更多中文字符填充比例" +
    " plus some more English words at the end to make the mix unmistakable and long enough overall.";
  ok("derailed answer still flagged", looksGarbled(stripThinking(derailed)) === true);
  ok("derailed answer without tags still flagged", looksGarbled(derailed) === true);
}

/* Short replies stay exempt, tags or not. */
{
  ok("short mixed reply not flagged", looksGarbled(stripThinking("<think>好的</think>Siap, sudah beres.")) === false);
}

console.log(`\ngarble: ${pass} passed, ${fail.length} failed`);
if (fail.length) process.exit(1);
