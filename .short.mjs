import { readFileSync } from "node:fs";
const KEY = readFileSync(".tmp/riverkey.txt","utf8").trim();
const TEMP = Number(process.argv[2] ?? 0.7);
const prompt = "Analisa crash log ini";
for (let i = 1; i <= 3; i++) {
  const res = await fetch("https://api.river.ai/v1/chat/completions",{
    method:"POST",headers:{authorization:`Bearer ${KEY}`,"content-type":"application/json"},
    body: JSON.stringify({ model:"deepseek-ai/DeepSeek-V4.1-Flash", temperature:TEMP, max_tokens:4096,
      stream:true, stream_options:{include_usage:true}, messages:[{role:"user",content:prompt}] }),
  });
  const raw = await res.text();
  let c="",u=null;
  for (const line of raw.split("\n")){const t=line.trim();if(!t.startsWith("data:"))continue;const p=t.slice(5).trim();if(!p||p==="[DONE]")continue;
    try{const o=JSON.parse(p);c+=o.choices?.[0]?.delta?.content??"";if(o.usage)u=o.usage;}catch{}}
  const fg=(c.match(/[\u4e00-\u9fff\u0400-\u04ff]/g)||[]).length;
  console.log(`temp=${TEMP} #${i} in=${u?.prompt_tokens} out=${u?.completion_tokens} ${c.length}chars fg=${fg}`);
}
