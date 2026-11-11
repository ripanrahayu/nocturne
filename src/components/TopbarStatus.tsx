import { useEffect, useRef, useState } from "react";
import { t } from "../lib/i18n";
import { splitThinking } from "../lib/markdown";

export type TopbarPhase = "thinking" | "running" | "done" | "stopped" | "failed";

/**
 * What the AI is doing right now, from the reply being written.
 *
 * Nothing visible yet (or only an open <think> block) is thinking; visible
 * answer text is running; once the request settles the last reply decides.
 */
export function topbarPhase(busy: boolean, streamText: string, last: { error?: string; stopReason?: string } | null): TopbarPhase | null {
  if (busy) return splitThinking(streamText).answer.trim() ? "running" : "thinking";
  if (!last) return null;
  if (last.error) return "failed";
  if (last.stopReason === "aborted") return "stopped";
  return "done";
}

function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}

interface Props {
  title: string | null;
  busy: boolean;
  streamText: string;
  last: { error?: string; stopReason?: string } | null;
}

/** The open chat's name, and under it the live status of the AI. */
export function TopbarStatus({ title, busy, streamText, last }: Props) {
  const phase = topbarPhase(busy, streamText, last);
  const startedAt = useRef<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // The timer covers the whole request, thinking and writing together.
  if (busy && startedAt.current === null) startedAt.current = Date.now();
  if (!busy && startedAt.current !== null) startedAt.current = null;

  useEffect(() => {
    if (!busy) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [busy]);

  if (!title && !phase) return null;
  const label =
    phase === "thinking"
      ? t("top.thinking")
      : phase === "running"
        ? t("top.running")
        : phase === "failed"
          ? t("top.failed")
          : phase === "stopped"
            ? t("top.stopped")
            : phase === "done"
              ? t("top.done")
              : null;

  return (
    <>
      {title && (
        <span className="topbar-chat" title={title}>
          {title}
        </span>
      )}
      {phase && label && (
        <span className={`topbar-status s-${phase}`} role="status" aria-live="polite">
          <i className="topbar-status-dot" aria-hidden="true" />
          {label}
          {busy && startedAt.current !== null && (
            <span className="topbar-status-time">{elapsed(now - startedAt.current)}</span>
          )}
        </span>
      )}
    </>
  );
}
