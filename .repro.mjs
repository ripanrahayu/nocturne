import { readFileSync } from "node:fs";
const KEY = readFileSync(".tmp/riverkey.txt","utf8").trim();

// What the reporter sent: a SystemUI log whose content is that one warning
// repeating. This is the exact shape of the input that "went nuts".
const crash = Array.from({ length: 120 }, (_, i) =>
  `${String(i).padStart(2,"0")}-09 07:0${i%9}:12.334  1234  1567 W SurfaceControl: background can not be translucent: #0`
).join("\n");
const prompt = `Analisa crash Log ini\n\n<file name="crash.txt">\n${crash}\n</file>`;

const models = [
  "deepseek-ai/DeepSeek-V4.1-Flash",
  "nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4",
  "Qwen/Qwen3.8-27B-FP8",
  "zai-org/GLM-5.3-Flash",
  "GLM-5.3",
  "moonshotai/Kimi-K3",
];

for (const model of models) {
  const t0 = Date.now();
  const res = await fetch("https://api.river.ai/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ model, temperature: 1, max_tokens: 4000, stream: false,
      messages: [{ role: "system", content: "You are a helpful assistant." }, { role: "user", content: prompt }] }),
  });
  const j = await res.json().catch(() => ({}));
  const m = j.choices?.[0]?.message ?? {};
  const c = m.content ?? "", r = m.reasoning_content ?? "";
  const w = c.split(/\s+/).filter(Boolean).length;
  const bad = (c.match(/[\u4e00-\u9fff\u0400-\u04ff]/g)||[]).length;
  const rep = /background can not be translucent/.test(c);
  console.log(
    `${model.split("/").pop().slice(0,20).padEnd(22)} ${String(j.usage?.prompt_tokens).padStart(5)}in ${String(j.usage?.completion_tokens).padStart(5)}out ` +
    `${String(w).padStart(5)}w fg=${String(bad).padStart(4)} ${rep?"quotes-ok":"NO-QUOTE"} ${((Date.now()-t0)/1000).toFixed(1)}s`
  );
}
