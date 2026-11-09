/**
 * Reading size for the transcript.
 *
 * A single root attribute rather than a React context: the value has to be on
 * <html> before first paint, the same way the theme does, or the first frame
 * renders at the wrong size and jumps.
 *
 * It scales one variable, `--read-size`. Nothing else in the sheet hardcodes a
 * body font size, so the whole transcript follows from that one number.
 */
export type FontSize = "small" | "medium" | "large";

const KEY = "nocturne.font.v1";

export const FONT_PX: Record<FontSize, string> = {
  small: "14px",
  medium: "15.5px",
  large: "17.5px",
};

export const FONT_LABEL: Record<FontSize, string> = {
  small: "Small",
  medium: "Medium",
  large: "Large",
};

export function storedFontSize(): FontSize {
  try {
    const v = window.localStorage.getItem(KEY);
    if (v === "small" || v === "medium" || v === "large") return v;
  } catch {
    /* storage blocked; medium is always safe */
  }
  return "medium";
}

export function applyFontSize(size: FontSize): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.font = size;
  document.documentElement.style.setProperty("--read-size", FONT_PX[size]);
}

export function saveFontSize(size: FontSize): void {
  applyFontSize(size);
  try {
    window.localStorage.setItem(KEY, size);
  } catch {
    /* the choice just will not persist */
  }
}

export function getFontSize(): FontSize {
  return storedFontSize();
}

export function initFontSize(): void {
  applyFontSize(storedFontSize());
}
