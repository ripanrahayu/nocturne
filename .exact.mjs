import { readFileSync } from "node:fs";
const KEY = readFileSync(".tmp/riverkey.txt","utf8").trim();
const crash = Array.from({length:40},(_,i)=>
  `11-09 08:0${i%9}:12.334  1234  1567 W SurfaceControl: background can not be translucent: #0`).join("\n");
const prompt = `Analisa crash log ini\n\n<file name="crash.txt">\n${crash}\n</file>`;

// EXACTLY what the app sends: max_tokens 4096, streaming, stream_options.
for (const sys of [undefined, "You are Nocturne, a helpful assistant."]) {
  const msgs = sys ? [{role:"system",content:sys},{role:"user",content:prompt}] : [{role:"user",content:prompt}];
  const res = await fetch("https://api.river.ai/v1/chat/completions",{
    method:"POST",headers:{authorization:`Bearer ${KEY}`,"content-type":"application/json"},
    body: JSON.stringify({ model:"deepseek-ai/DeepSeek-V4.1-Flash", temperature:0.7, max_tokens:4096,
      stream:true, stream_options:{include_usage:true}, messages:msgs }),
  });
  const raw = await res.text();
  let content="", usage=null, finish="";
  for (const line of raw.split("\n")) {
    const t=line.trim(); if(!t.startsWith("data:")) continue;
    const p=t.slice(5).trim(); if(!p||p==="[DONE]") continue;
    try{ const o=JSON.parse(p); content += o.choices?.[0]?.delta?.content ?? "";
      if(o.choices?.[0]?.finish_reason) finish=o.choices[0].finish_reason;
      if(o.usage) usage=o.usage; }catch{}
  }
  const fg=(content.match(/[\u4e00-\u9fff\u0400-\u04ff]/g)||[]).length;
  const w=content.split(/\s+/).filter(Boolean).length;
  console.log(`sys=${sys?"yes":"no "} in=${usage?.prompt_tokens} out=${usage?.completion_tokens} ${w}w fg=${fg} finish=${finish}`);
}
