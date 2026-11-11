import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { SharedView } from "./components/ShareModal";
import "./styles.css";
// Loaded after the base sheet so it can retune it without specificity wars.
import "./refresh.css";
// Last, so the light palette can override every surface without specificity
// fights of its own.
import "./light.css";
import "./landing.css";
import "./shell.css";
import { initTheme } from "./lib/theme";
import { initLang } from "./lib/i18n";
import { initFontSize } from "./lib/fontsize";

/*
 * Applied before the first render. Doing it inside App would paint one frame of
 * the dark theme to every light-theme user, which is the flash you see on sites
 * that get this wrong.
 */
initTheme();
initLang();
initFontSize();

/*
 * A shared link is a real route. Two shapes are accepted:
 *
 *   /#/s/<token>   the canonical one, and the only one that can be built
 *                  without host cooperation — a static host serves index.html
 *                  for it, so a reload cannot 404.
 *   /s/<token>     what people type, and what a chat app that shortens links
 *                  tends to produce. Vercel rewrites it (see vercel.json), and
 *                  it is read here so the same page renders either way.
 *
 * The path form used to be a trap: it returned 200 and then rendered the login
 * screen, so a working link looked broken. Reading it costs one line.
 *
 * The recipient gets the read-only page and nothing else. No session is created,
 * no chat list is loaded, and the app's own gate never runs.
 */
const TOKEN_RE = /^[0-9a-f]{64}$/;
function sharedToken(): string | null {
  const hash = /^#\/s\/([0-9a-f]{64})$/.exec(window.location.hash);
  if (hash) return hash[1];
  const path = /^\/s\/([0-9a-f]{64})\/?$/.exec(window.location.pathname);
  return path ? path[1] : null;
}

const shareMatch = sharedToken();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {shareMatch ? <SharedView token={shareMatch} /> : <App />}
  </StrictMode>,
);

// Offline shell: the app is a single bundle with no runtime backend, so the
// only thing worth caching is the build itself. API calls always go to the
// network. Registered late so it never competes with first paint.
if ("serviceWorker" in navigator && location.protocol === "https:") {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      /* offline support is a nicety, not a requirement */
    });
  });
}
