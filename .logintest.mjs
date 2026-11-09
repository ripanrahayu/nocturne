const SUPA = "https://jtbkxyhxegkxsocarrke.supabase.co";
const ANON = "sb_publishable_s77IUfFZQdd21w0xsCBRGw_vGbm0Boy";
const res = await fetch(`${SUPA}/auth/v1/token?grant_type=password`, {
  method: "POST",
  headers: { apikey: ANON, "content-type": "application/json" },
  body: JSON.stringify({ email: "noc1794118114@mailinator.com", password: "testpass123" }),
});
const j = await res.json();
console.log("login:", res.status, j.error_description || j.error || "ok");
if (j.access_token) {
  const r = await fetch("https://nocturne-liard.vercel.app/api/river", {
    method: "POST",
    headers: { authorization: `Bearer ${j.access_token}`, "content-type": "application/json" },
    body: JSON.stringify({ model: "deepseek-ai/DeepSeek-V4.1-Flash", messages: [{ role: "user", content: "say hi" }], max_tokens: 20, stream: false }),
  });
  console.log("proxy:", r.status, (await r.text()).slice(0, 200));
}
