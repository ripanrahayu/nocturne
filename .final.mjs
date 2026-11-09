import { readFileSync } from "node:fs";
const KEY = readFileSync(".tmp/riverkey.txt","utf8").trim();

// Exact shape of the failing call: ~2707 chars, a SystemUI crash log.
const crash = Array.from({length:40},(_,i)=>
  `11-09 08:0${i%9}:12.334  1234  1567 W SurfaceControl: background can not be translucent: #0`).join("\n");
const prompt = `Analisa crash log ini\n\n<file name="crash.txt">\n${crash}\n</file>`;
console.log("request_chars:", JSON.stringify([{role:"user",content:prompt}]).length);

for (const max of [4096, 16000]) {
  const t0 = Date.now();
  const res = await fetch("https://api.river.ai/v1/chat/completions", {
    method:"POST", headers:{authorization:`Bearer ${KEY}`,"content-type":"application/json"},
    body: JSON.stringify({ model:"deepseek-ai/DeepSeek-V4.1-Flash", temperature:1, max_tokens:max, stream:false,
      messages:[{role:"user",content:prompt}] }),
  });
  const j = await res.json();
  const c = j.choices?.[0]?.message?.content ?? "";
  const fg = (c.match(/[\u4e00-\u9fff\u0400-\u04ff]/g)||[]).length;
  console.log(`max=${max}: in=${j.usage?.prompt_tokens} out=${j.usage?.completion_tokens} chars=${c.length} fg=${fg} finish=${j.choices?.[0]?.finish_reason} ${((Date.now()-t0)/1000).toFixed(1)}s`);
}
