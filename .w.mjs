import { readFileSync } from "node:fs";
const KEY = readFileSync(".tmp/riverkey.txt","utf8").trim();
const SR = process.env.SR;
console.log("service role length:", SR?.length, "prefix:", SR?.slice(0,14));
const res = await fetch("https://jtbkxyhxegkxsocarrke.supabase.co/rest/v1/river_usage", {
  method: "POST",
  headers: { apikey: SR, authorization: `Bearer ${SR}`, "content-type":"application/json", prefer:"return=minimal" },
  body: JSON.stringify({ model:"test", status:200 }),
});
console.log("insert status:", res.status, (await res.text()).slice(0,300));
