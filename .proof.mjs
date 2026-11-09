import { readFileSync } from "node:fs";
const KEY = readFileSync(".tmp/riverkey.txt","utf8").trim();
const README = "Write a tight, clear README for the project I'm about to describe.";

for (const temp of [1.0, 1.85]) {
  const res = await fetch("https://api.river.ai/v1/chat/completions",{
    method:"POST",headers:{authorization:`Bearer ${KEY}`,"content-type":"application/json"},
    body: JSON.stringify({ model:"deepseek-ai/DeepSeek-V4.1-Flash", temperature:temp, max_tokens:4096,
      stream:true, stream_options:{include_usage:true}, messages:[{role:"user",content:README}] }),
  });
  const raw = await res.text();
  let c="",u=null;
  for (const line of raw.split("\n")){const t=line.trim();if(!t.startsWith("data:"))continue;const p=t.slice(5).trim();if(!p||p==="[DONE]")continue;
    try{const o=JSON.parse(p);c+=o.choices?.[0]?.delta?.content??"";if(o.usage)u=o.usage;}catch{}}
  const fg=(c.match(/[\u4e00-\u9fff\u0400-\u04ff]/g)||[]).length;
  const w=c.split(/\s+/).filter(Boolean).length;
  console.log(`temp=${temp}  in=${u?.prompt_tokens} out=${u?.completion_tokens} ${w}w ${c.length}chars fg=${fg} ${fg>0?"<- GARBAGE":""}`);
}
