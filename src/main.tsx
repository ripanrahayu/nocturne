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
 * A shared link is a real route: /#/s/<token>. Hash routing rather than a path
 * because the app is static-hosted — a path would 404 on reload unless the host
 * is told to rewrite, and a link that breaks on refresh is not a link worth
 * sharing.
 *
 * The recipient gets the read-only page and nothing else. No session is created,
 * no chat list is loaded, and the app's own gate never runs.
 */
const shareMatch = /^#\/s\/([0-9a-f]{64})$/.exec(window.location.hash);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {shareMatch ? <SharedView token={shareMatch[1]} /> : <App />}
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
