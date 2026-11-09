/**
 * A drip feed for text that arrives in lumps.
 *
 * Not every model streams token by token. DeepSeek V4.1 Flash composes the
 * whole answer server-side and delivers it in a few large chunks, so the reply
 * appears as a jump or a stutter rather than a flow — users read that as a
 * "glitch" even when the text is perfectly correct.
 *
 * Nothing here changes what was asked for or what it cost. The full text still
 * arrives; this only controls how fast it is revealed, so a 3,000-character
 * blob becomes a readable stream instead of an instant paste.
 *
 * Deliberate choices:
 *
 * - It never holds back the end of a turn. `flush()` releases everything, so a
 *   finished reply can never be left partly hidden.
 * - It catches up rather than falling behind: the reveal rate scales with the
 *   backlog, so a large burst finishes in a bounded time instead of queueing.
 * - It is a pure data structure with no timers of its own, which makes it
 *   testable and keeps the React layer in charge of ticking.
 */

export interface Drip {
  /** show the next slice of what has arrived; returns what to display now */
  tick(available: number): number;
  /** release everything, for when the turn ends */
  flush(): void;
  /** how many characters should currently be visible */
  shown(): number;
}

/**
 * @param revealPerTick characters revealed per tick at a comfortable pace
 * @param caatchUpAbove backlog past which the pace accelerates
 */
export function createDrip(revealPerTick = 3, caatchUpAbove = 120): Drip {
  let visible = 0;
  let released = false;

  return {
    tick(available: number) {
      if (released) {
        visible = available;
        return visible;
      }
      if (visible >= available) return visible;

      const backlog = available - visible;
      /*
       * A steady rate alone would take too long on a big lump: 3,000 characters
       * at 3 per tick is 15 seconds of watching a clock. Scaling with the
       * backlog keeps a burst feeling immediate while still smoothing it.
       */
      const pace = backlog > caatchUpAbove
        ? Math.max(revealPerTick, Math.ceil(backlog / 24))
        : revealPerTick;

      visible = Math.min(available, visible + pace);
      return visible;
    },
    flush() {
      released = true;
    },
    shown() {
      return visible;
    },
  };
}
