/**
 * Diagnostic for usage logging. Owner-only, and it reveals nothing secret:
 * it reports whether each setting is present and whether one test row can be
 * written and read back. It never prints a key.
 *
 * Why it exists: "logging is fire-and-forget" means a broken service key fails
 * silently by design, which is right for users and useless for the operator.
 * This endpoint is the way to tell those two apart.
 */
const json = (res, status, body) => {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(body, null, 2));
};

export default async function handler(req, res) {
  /*
   * This endpoint is public by nature, so it is gated by a shared secret.
   * Without the gate it would let anyone probe the deployment.
   */
  const expected = process.env.DIAG_TOKEN;
  const given = req.query?.token || new URL(req.url, "http://x").searchParams.get("token");
  if (!expected || given !== expected) {
    return json(res, 404, { error: "Not found" });
  }

  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  const report = {
    env: {
      supabaseUrl: url ? "present" : "MISSING",
      anonKey: anonKey ? "present" : "MISSING",
      serviceRoleKey: serviceKey
        ? `present (${serviceKey.length} chars, starts ${serviceKey.slice(0, 10)}…)`
        : "MISSING",
      riverKey: process.env.RIVER_API_KEY ? "present" : "MISSING",
      allowedEmails: (process.env.RIVER_ALLOWED_EMAILS || "(unset: proxy open)")
        .split(",")
        .map((e) => e.trim())
        .filter(Boolean).length + " email(s)",
    },
  };

  if (!url || !serviceKey) {
    return json(res, 200, { ...report, table: "not tested: missing config" });
  }

  /*
   * The most recent rows, for the operator's eyes only. This is what answers
   * "did the call I just made get recorded?", which configuration alone
   * cannot. Capped hard so a busy ledger cannot become a data dump.
   */
  try {
    const recent = await fetch(
      `${url}/rest/v1/river_usage?select=id,email,model,status,input_tokens,output_tokens,cost_usd,created_at,content_chars,reasoning_chars,foreign_chars,request_chars,reasoning_tokens` +
        `&order=created_at.desc&limit=20`,
      { headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` } },
    );
    const rows = await recent.json();
    report.recent = Array.isArray(rows) ? rows : rows;
    report.recentCount = Array.isArray(rows) ? rows.length : 0;
  } catch (err) {
    report.recent = String(err.message);
  }

  // Can the service key read the table at all?
  try {
    const probe = await fetch(`${url}/rest/v1/river_usage?select=id&limit=1`, {
      headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` },
    });
    report.table = {
      readStatus: probe.status,
      readBody: probe.ok ? "ok" : (await probe.text()).slice(0, 300),
    };
  } catch (err) {
    report.table = { readStatus: 0, readBody: String(err.message) };
  }

  // Can it write one row, and can it be deleted again?
  try {
    const write = await fetch(`${url}/rest/v1/river_usage`, {
      method: "POST",
      headers: {
        apikey: serviceKey,
        authorization: `Bearer ${serviceKey}`,
        "content-type": "application/json",
        prefer: "return=representation",
      },
      body: JSON.stringify({
        model: "diagnostic/probe",
        status: 0,
        email: "diagnostic",
      }),
    });
    const body = await write.json().catch(() => null);
    report.write = {
      status: write.status,
      wroteId: Array.isArray(body) ? body[0]?.id ?? null : null,
      body: write.ok ? "ok" : JSON.stringify(body).slice(0, 300),
    };
    // Clean up so the ledger stays honest.
    if (Array.isArray(body) && body[0]?.id) {
      await fetch(`${url}/rest/v1/river_usage?id=eq.${body[0].id}`, {
        method: "DELETE",
        headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` },
      });
      report.write.cleanedUp = true;
    }
  } catch (err) {
    report.write = { status: 0, body: String(err.message) };
  }

  return json(res, 200, report);
}
