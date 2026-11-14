import { ensureFresh, loadSession } from "./supabase";

/**
 * Whether the signed-in account may use River at all.
 *
 * River spends a shared test balance held server-side. /api/river-models
 * answers the same allowlist question as the chat proxy (401 signed out,
 * 403 not on the list), so the provider picker asks it before offering
 * River as a choice. The server stays the real gate — this only keeps the
 * UI honest, so nobody picks a provider the server is about to refuse.
 *
 * Anything short of a clear yes is "locked": a picker that fails open
 * would offer exactly what the allowlist exists to withhold.
 */
export type RiverAccess = "allowed" | "locked";

let cached: { userId: string; result: RiverAccess } | null = null;

export async function probeRiverAccess(): Promise<RiverAccess> {
  const stored = loadSession();
  if (!stored) return "locked";
  if (cached && cached.userId === stored.user.id) return cached.result;
  let result: RiverAccess = "locked";
  try {
    const session = await ensureFresh(stored);
    if (session?.access_token) {
      const res = await fetch("/api/river-models", {
        // The answer is this account's permission, not a document: no
        // cache layer may keep a copy of it.
        cache: "no-store",
        headers: { authorization: `Bearer ${session.access_token}` },
      });
      if (res.ok) result = "allowed";
    }
  } catch {
    /* Unreachable or unconfigured — stays locked; the server decides anyway. */
  }
  cached = { userId: stored.user.id, result };
  return result;
}
