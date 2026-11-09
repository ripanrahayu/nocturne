import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";
// Loaded after the base sheet so it can retune it without specificity wars.
import "./refresh.css";
// Last, so the light palette can override every surface without specificity
// fights of its own.
import "./light.css";
import { initTheme } from "./lib/theme";
import { initLang } from "./lib/i18n";

/*
 * Applied before the first render. Doing it inside App would paint one frame of
 * the dark theme to every light-theme user, which is the flash you see on sites
 * that get this wrong.
 */
initTheme();
initLang();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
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
