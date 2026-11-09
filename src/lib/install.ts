import { useEffect, useState } from "react";

/**
 * The "add to home screen" prompt.
 *
 * Chrome fires `beforeinstallprompt` and lets the page keep the event, to be
 * replayed later from a button. Two things make this worth its own module:
 *
 * - The event fires very early, often before this component mounts, so it has to
 *   be captured at import time or the chance is lost.
 * - The button must disappear once the app is installed, otherwise it keeps
 *   offering something the user already did.
 */

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/*
 * Captured at module scope on purpose. Subscribing from inside the hook misses
 * the event whenever the app is already interactive by the time React mounts,
 * which on a fast connection is most of the time.
 */
let deferred: InstallPromptEvent | null = null;
const listeners = new Set<(available: boolean) => void>();

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    // Keeping the event is what allows a custom button; the browser's own
    // mini-infobar only appears if this is not prevented.
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    listeners.forEach((fn) => fn(true));
  });

  window.addEventListener("appinstalled", () => {
    deferred = null;
    listeners.forEach((fn) => fn(false));
  });
}

/** Already running as an installed app rather than a browser tab. */
function isStandalone(): boolean {
  try {
    return (
      window.matchMedia("(display-mode: standalone)").matches ||
      // iOS Safari predates display-mode and reports this instead.
      (navigator as any).standalone === true
    );
  } catch {
    return false;
  }
}

export interface InstallState {
  /** a real prompt is waiting; the button can do something */
  available: boolean;
  /** already installed; nothing left to offer */
  installed: boolean;
  install: () => Promise<"accepted" | "dismissed" | "unavailable">;
}

export function useInstall(): InstallState {
  const [available, setAvailable] = useState(() => deferred !== null);
  const [installed, setInstalled] = useState(() => isStandalone());

  useEffect(() => {
    const onAvail = (v: boolean) => setAvailable(v);
    listeners.add(onAvail);
    // The event may have landed between the first render and this effect.
    setAvailable(deferred !== null);
    setInstalled(isStandalone());
    return () => {
      listeners.delete(onAvail);
    };
  }, []);

  const install = async (): Promise<"accepted" | "dismissed" | "unavailable"> => {
    if (!deferred) return "unavailable";
    const event = deferred;
    // Single use: the prompt cannot be replayed after it is shown once.
    deferred = null;
    setAvailable(false);
    await event.prompt();
    const choice = await event.userChoice;
    return choice.outcome;
  };

  return { available, installed, install };
}
