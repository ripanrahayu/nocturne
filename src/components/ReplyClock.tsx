import { useEffect, useRef, useState } from "react";
import { formatElapsed } from "../lib/utils";
import { t } from "../lib/i18n";

/**
 * The line under a reply: how long it took, or how long it is taking.
 *
 *   streaming → "Answering · 12s · 340 words"
 *   finished  → "12s · 340 words"
 *
 * Two revisions went into this:
 *
 * 1. A bare rising number ("Answering… 0", "Answering… 1") read like a token
 *    counter or a step count, not a duration. It now carries a unit from the
 *    first second.
 *
 * 2. When the clock was the only thing moving, people could not tell a slow
 *    model from a stalled one. Word count shows that text is actually arriving,
 *    which is the reassurance the clock alone could not give.
 *
 * It lives in its own component so the once-a-second tick re-renders this line
 * and nothing else: if elapsed time lived in MessageView, every second of a
 * long answer would re-render the whole markdown body, which is exactly the
 * sort of thing that makes streaming stutter on a phone.
 */
interface Props {
  /** ms timestamp the turn started */
  startedAt: number;
  /** true while tokens are still arriving */
  streaming: boolean;
  /** frozen duration once the turn ends; wins over the live clock */
  elapsedMs?: number;
  /** words received so far, so a slow answer does not look like a dead one */
  words?: number;
}

export function ReplyClock({ startedAt, streaming, elapsedMs, words = 0 }: Props) {
  const [now, setNow] = useState(() => Date.now());
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!streaming) {
      if (timer.current) clearInterval(timer.current);
      timer.current = null;
      return;
    }
    setNow(Date.now());
    timer.current = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      if (timer.current) clearInterval(timer.current);
      timer.current = null;
    };
  }, [streaming, startedAt]);

  // Under a second there is nothing useful to say yet; "0s" reads like a fault.
  const total = streaming ? now - startedAt : (elapsedMs ?? 0);
  const showTime = total >= 1000;
  const time = showTime ? `${formatElapsed(total)}s` : null;

  /*
   * "Answering" is a lie while nothing has arrived: some models spend ten or
   * twenty seconds composing the whole reply before sending a single
   * character, and a static label through that silence looks frozen. Saying
   * "Thinking" names what is actually happening.
   */
  const composing = streaming && words === 0;

  if (!streaming && elapsedMs == null) return null;

  return (
    <span className={`reply-clock${streaming ? " live" : ""}`} aria-live="off">
      {streaming && (
        <span className="reply-clock-state">{composing ? t("reply.thinking") : t("reply.answering")}</span>
      )}
      {composing && (
        <span className="reply-clock-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      )}
      {streaming && showTime && <span className="reply-clock-dot">·</span>}
      {time && <span className="reply-clock-n">{time}</span>}
      {words > 0 && (
        <>
          {(time || streaming) && <span className="reply-clock-dot">·</span>}
          <span className="reply-clock-n">
            {words === 1 ? t("reply.word", { n: words }) : t("reply.words", { n: words.toLocaleString() })}
          </span>
        </>
      )}
      {streaming && !showTime && words === 0 && null}
    </span>
  );
}
