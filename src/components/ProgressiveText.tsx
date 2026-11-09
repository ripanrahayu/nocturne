import { useEffect, useRef, useState } from "react";
import { createDrip } from "../lib/smooth";

/**
 * Reveals a streaming reply a little at a time instead of in lumps.
 *
 * Some models send a whole answer in one or two chunks. Rendering each chunk
 * the instant it lands makes the text jump, and a jump reads as a glitch. This
 * holds the full text and lets it out at a readable pace, so a burst looks like
 * typing.
 *
 * It exists as its own component for a reason: only this subtree re-renders on
 * every reveal tick. Putting the drip in App would re-render the sidebar, the
 * composer and every message on each frame.
 *
 * On the last tick everything is flushed, so a finished reply is always shown
 * in full — the smoothing can never hide the end of an answer.
 */
interface Props {
  /** the full text received so far */
  text: string;
  /** true while the turn is still streaming */
  streaming: boolean;
  /** renders the text; markdown work happens here, once per tick */
  render: (shown: string) => React.ReactNode;
}

/** ~30ms feels like typing; slower reads as lag, faster reads as a jump. */
const TICK_MS = 30;

export function ProgressiveText({ text, streaming, render }: Props) {
  const drip = useRef(createDrip());
  const [visible, setVisible] = useState(streaming ? 0 : text.length);

  useEffect(() => {
    // A new turn starts from nothing; the previous drip must not carry over.
    if (!streaming) {
      drip.current.flush();
      setVisible(text.length);
      return;
    }

    const timer = setInterval(() => {
      const next = drip.current.tick(text.length);
      setVisible((prev) => (next === prev ? prev : next));
    }, TICK_MS);

    return () => clearInterval(timer);
  }, [streaming, text.length]);

  /*
   * The turn ended, so stop dripping and show the whole thing. This runs on the
   * render where `streaming` flips, before paint, so there is no frame where a
   * finished answer is left half-visible.
   */
  if (!streaming && visible !== text.length) {
    drip.current.flush();
    if (visible !== text.length) setVisible(text.length);
  }

  const shown = streaming ? text.slice(0, Math.min(visible, text.length)) : text;
  return <>{render(shown)}</>;
}
