import { readFileSync } from "node:fs";
const KEY = readFileSync(".tmp/riverkey.txt","utf8").trim();
const crash = Array.from({length:120},(_,i)=>
  `${String(i).padStart(2,"0")}-09 07:0${i%9}:12.334  1234  1567 W SurfaceControl: background can not be translucent: #0`).join("\n");
const prompt = `Analisa crash Log ini\n\n<file name="crash.txt">\n${crash}\n</file>`;
for (const model of ["Qwen/Qwen3.8-27B-FP8","GLM-5.3","nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4"]) {
  const t0 = Date.now();
  const j = await (await fetch("https://api.river.ai/v1/chat/completions",{
    method:"POST",headers:{authorization:`Bearer ${KEY}`,"content-type":"application/json"},
    body:JSON.stringify({model,temperature:1,max_tokens:16000,stream:false,messages:[{role:"user",content:prompt}]}),
  })).json();
  const m=j.choices?.[0]?.message??{};
  const w=(m.content??"").split(/\s+/).filter(Boolean).length;
  console.log(`${model.split("/").pop().slice(0,18).padEnd(20)} ${String(j.usage?.completion_tokens).padStart(5)}out ${String(w).padStart(5)}w finish=${j.choices?.[0]?.finish_reason} ${((Date.now()-t0)/1000).toFixed(1)}s`);
}
