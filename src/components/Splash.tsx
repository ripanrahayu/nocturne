/**
 * The boot splash: Nocturne's mark, dropped in from above with a breathing
 * ember glow. It covers page refresh, re-login, and the sign-in → dashboard
 * hop — the moments that used to be a plain blank. App decides when it
 * lifts; this only renders it.
 */
export function Splash({ leaving }: { leaving: boolean }) {
  return (
    <div className={`splash${leaving ? " leaving" : ""}`} aria-hidden="true">
      <span className="splash-mark">N</span>
      <span className="splash-word">Nocturne</span>
    </div>
  );
}
