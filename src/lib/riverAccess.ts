import { useEffect, useState } from "react";
import type { Session } from "./supabase";
import type { Settings } from "./types";
import { RIVER_PROXY_PATH } from "./providers";
import { needsProviderSetup } from "./store";

export type RiverAccess = "checking" | "allowed" | "locked";

/** user id -> verdict, kept for the page lifetime. */
const cache = new Map<string, "allowed" | "locked">();

/** Asks the server whether this token's account may use the shared River balance. Fails closed. */
export async function fetchRiverAccess(token: string): Promise<boolean> {
  try {
    const res = await fetch(RIVER_PROXY_PATH, { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) return false;
    const body = await res.json();
    return body?.allowed === true;
  } catch {
    return false;
  }
}

export function useRiverAccess(session: Session | null | undefined): RiverAccess {
  const uid = session?.user?.id ?? null;
  const token = session?.access_token ?? null;
  const [, bump] = useState(0);

  useEffect(() => {
    if (!uid || !token || cache.has(uid)) return;
    let live = true;
    fetchRiverAccess(token).then((ok) => {
      cache.set(uid, ok ? "allowed" : "locked");
      if (live) bump((n) => n + 1);
    });
    return () => {
      live = false;
    };
  }, [uid, token]);

  if (!uid) return "locked";
  return cache.get(uid) ?? "checking";
}

/** True when the account must pick a provider: none chosen yet, or River without access. */
export function providerSetupRequired(settings: Settings, access: RiverAccess): boolean {
  if (needsProviderSetup(settings)) return true;
  return settings.providerId === "river" && access === "locked";
}

/** Test hook. */
export function _resetRiverAccessCache(): void {
  cache.clear();
}
