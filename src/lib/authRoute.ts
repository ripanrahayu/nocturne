import { useCallback, useEffect, useState } from "react";

/** Signed-out pages. Vercel rewrites every path to index.html. */
export type AuthRoute = "/" | "/masuk" | "/daftar";

function read(): AuthRoute {
  const p = window.location.pathname.replace(/\/+$/, "") || "/";
  return p === "/masuk" || p === "/daftar" ? p : "/";
}

/**
 * Tiny history-based router for the signed-out flow. It never touches the
 * hash, which belongs to the OAuth return and share links.
 */
export function useAuthRoute() {
  const [route, setRoute] = useState<AuthRoute>(read);

  useEffect(() => {
    const onPop = () => setRoute(read());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = useCallback((to: AuthRoute) => {
    if (read() !== to) window.history.pushState(null, "", to);
    setRoute(to);
  }, []);

  /** Leave the auth pages without adding a history entry. */
  const home = useCallback(() => {
    if (window.location.pathname !== "/") {
      window.history.replaceState(null, "", "/" + window.location.search + window.location.hash);
    }
    setRoute("/");
  }, []);

  return { route, navigate, home };
}
