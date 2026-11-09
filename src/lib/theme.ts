/**
 * Theme preference: dark, light, or follow the system.
 *
 * Kept as a tiny module rather than state inside App so the preference can be
 * applied before React mounts. Applying it after the first paint would flash the
 * dark palette to anyone using the light one, on every single load.
 */

export type Theme = "dark" | "light" | "auto";

const KEY = "nocturne.theme.v1";

export function storedTheme(): Theme {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw === "light" || raw === "dark" || raw === "auto") return raw;
  } catch {
    /* private mode: fall through to the default */
  }
  return "dark";
}

/** What "auto" resolves to right now. */
function systemTheme(): "dark" | "light" {
  try {
    return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
  } catch {
    return "dark";
  }
}

export function resolveTheme(theme: Theme): "dark" | "light" {
  return theme === "auto" ? systemTheme() : theme;
}

/**
 * Paint the choice onto <html>. The CSS keys off data-theme, so this is the
 * only thing that has to run for the whole app to change.
 */
export function applyTheme(theme: Theme): void {
  const resolved = resolveTheme(theme);
  document.documentElement.dataset.theme = resolved;
  // Some phone browsers colour the address bar from this, and getting it wrong
  // leaves a dark band above a white page.
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", resolved === "light" ? "#faf8f5" : "#0b0b0e");
}

export function saveTheme(theme: Theme): void {
  try {
    window.localStorage.setItem(KEY, theme);
  } catch {
    /* the choice just will not survive a reload */
  }
  applyTheme(theme);
}

/**
 * Runs once at startup. Also keeps "auto" honest: when the system flips while
 * the app is open, the page follows without a reload.
 */
export function initTheme(): () => void {
  applyTheme(storedTheme());
  let mq: MediaQueryList | null = null;
  try {
    mq = window.matchMedia?.("(prefers-color-scheme: light)") ?? null;
  } catch {
    mq = null;
  }
  if (!mq) return () => {};
  const onChange = () => {
    if (storedTheme() === "auto") applyTheme("auto");
  };
  mq.addEventListener?.("change", onChange);
  return () => mq?.removeEventListener?.("change", onChange);
}

export const THEME_LABEL: Record<Theme, string> = {
  dark: "Dark",
  light: "Light",
  auto: "Auto",
};
