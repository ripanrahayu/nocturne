/**
 * The profile photo, per account, on this device only. Resized to a small
 * square before it is stored so localStorage is not filled with camera images.
 */
import { useSyncExternalStore } from "react";

const keyFor = (userId: string) => `nocturne.avatar.v1.u.${userId}`;
const listeners = new Set<() => void>();

export function loadAvatar(userId: string | null): string | null {
  if (!userId) return null;
  try {
    return window.localStorage.getItem(keyFor(userId));
  } catch {
    return null;
  }
}

export function saveAvatar(userId: string, dataUrl: string | null): void {
  try {
    if (dataUrl) window.localStorage.setItem(keyFor(userId), dataUrl);
    else window.localStorage.removeItem(keyFor(userId));
  } catch {
    /* quota: the photo lasts for this page only */
  }
  for (const fn of listeners) fn();
}

export function useAvatar(userId: string | null): string | null {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => loadAvatar(userId),
    () => null,
  );
}

/** Read an image file and return a centred square JPEG data URL. */
export function resizeImage(file: File, size = 160): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        URL.revokeObjectURL(url);
        reject(new Error("canvas unavailable"));
        return;
      }
      ctx.drawImage(
        img,
        (img.naturalWidth - side) / 2,
        (img.naturalHeight - side) / 2,
        side,
        side,
        0,
        0,
        size,
        size,
      );
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("not an image"));
    };
    img.src = url;
  });
}
