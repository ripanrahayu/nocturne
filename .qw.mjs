import { readFileSync } from "node:fs";
const KEY = readFileSync(".tmp/riverkey.txt","utf8").trim();
const crash = Array.from({length:120},(_,i)=>
  `${String(i).padStart(2,"0")}-09 07:0${i%9}:12.334  1234  1567 W SurfaceControl: background can not be translucent: #0`).join("\n");

const res = await fetch("https://api.river.ai/v1/chat/completions", {
  method:"POST", headers:{authorization:`Bearer ${KEY}`,"content-type":"application/json"},
  body: JSON.stringify({ model:"Qwen/Qwen3.8-27B-FP8", temperature:1, max_tokens:4000, stream:false,
    messages:[{role:"user",content:`Analisa crash Log ini\n\n<file name="crash.txt">\n${crash}\n</file>`}]}),
});
const j = await res.json();
const m = j.choices?.[0]?.message ?? {};
console.log("finish_reason:", j.choices?.[0]?.finish_reason);
console.log("usage:", JSON.stringify(j.usage));
console.log("content length:", (m.content??"").length);
console.log("reasoning_content length:", (m.reasoning_content??"").length);
console.log("\n--- reasoning tail ---");
console.log((m.reasoning_content??"").slice(-700));
