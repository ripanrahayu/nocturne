import type { AgentEvent } from "../lib/types";
import { t } from "../lib/i18n";
import { IconCheck, IconFile, IconGlobe, IconRocket, IconSlash } from "./Icons";

/**
 * Rynex-style tool-call cards for an Agent turn.
 *
 * The broker returns the Codex events with the result; the browser loop
 * builds the same shapes for any other provider. Both render above the
 * final answer, in the order the agent did them: the agent's thoughts
 * (collapsible, like Rynex's "Thought process"), the commands it ran (a
 * terminal card with the command, its output and its exit code), and the
 * files it touched (a file card with the action, the path and whether it
 * worked). A failed command or file op shows its detail open so the error
 * is visible; a successful one keeps it collapsed to keep the chat tidy.
 */
/**
 * A risky action the broker is holding for the user's verdict (delete,
 * deploy). The buttons resolve the promise the browser loop is waiting
 * on; the loop then tells the broker and retries the action once, or
 * drops it and tells the model not to retry. The card stays in the
 * transcript with its final verdict, so the decision is visible later.
 */
export function AgentEvents({
  events,
  onApprovalDecision,
}: {
  events: AgentEvent[];
  onApprovalDecision?: (id: string, approved: boolean) => void;
}) {
  if (events.length === 0) return null;
  return (
    <div className="agent-events" aria-label="Agent activity">
      {events.map((ev, i) =>
        ev.kind === "thought" ? (
          <details key={i} className="agent-thought">
            <summary>
              <span className="agent-thought-label">Thought</span>
              <span className="agent-thought-preview">{firstLine(ev.text)}</span>
            </summary>
            <div className="agent-thought-body">{ev.text}</div>
          </details>
        ) : ev.kind === "file" ? (
          <div key={i} className="agent-file">
            <div className="agent-file-head">
              <IconFile size={14} />
              <span className="agent-file-action">{t(`agentFile.${ev.action}`)}</span>
              <code className="agent-file-path" title={ev.path}>
                {ev.path}
              </code>
              <span className={`agent-cmd-status ${ev.status === "ok" ? "ok" : ev.status === "error" ? "fail" : "run"}`}>
                {ev.status === "ok" ? (
                  <>
                    <IconCheck size={13} /> done
                  </>
                ) : ev.status === "error" ? (
                  "failed"
                ) : (
                  "running"
                )}
              </span>
            </div>
            {ev.detail?.trim() && (
              <details className="agent-cmd-out" open={ev.status === "error"}>
                <summary>{ev.status === "ok" ? "Detail" : "Detail (failed)"}</summary>
                <pre>{ev.detail}</pre>
              </details>
            )}
          </div>
        ) : ev.kind === "fetch" ? (
          <div key={i} className="agent-fetch">
            <div className="agent-file-head">
              <IconGlobe size={14} />
              <span className="agent-file-action">{t("agentFetch.fetch")}</span>
              <code className="agent-file-path" title={ev.url}>
                {ev.url}
              </code>
              <span className={`agent-cmd-status ${ev.status === "ok" ? "ok" : ev.status === "error" ? "fail" : "run"}`}>
                {ev.status === "ok" ? (
                  <>
                    <IconCheck size={13} /> done
                  </>
                ) : ev.status === "error" ? (
                  "failed"
                ) : (
                  "running"
                )}
              </span>
            </div>
            {ev.detail?.trim() && (
              <details className="agent-cmd-out" open={ev.status === "error"}>
                <summary>{ev.status === "ok" ? "Detail" : "Detail (failed)"}</summary>
                <pre>{ev.detail}</pre>
              </details>
            )}
          </div>
        ) : ev.kind === "deploy" ? (
          <div key={i} className="agent-deploy">
            <div className="agent-file-head">
              <IconRocket size={14} />
              <span className="agent-file-action">{t("agentDeploy.deploy")}</span>
              <code className="agent-file-path" title={ev.jobId}>
                {ev.jobId}
              </code>
              <span className={`agent-cmd-status ${ev.status === "ready" ? "ok" : ev.status === "error" ? "fail" : "run"}`}>
                {ev.status === "ready" ? (
                  <>
                    <IconCheck size={13} /> {t("agentDeploy.ready")}
                  </>
                ) : ev.status === "error" ? (
                  t("agentDeploy.failed")
                ) : (
                  t("agentDeploy.building")
                )}
              </span>
            </div>
            {ev.url && (
              <div className="agent-deploy-url">
                <a href={ev.url} target="_blank" rel="noreferrer">
                  {ev.url}
                </a>
              </div>
            )}
            {ev.detail?.trim() && (
              <details className="agent-cmd-out" open={ev.status === "error"}>
                <summary>{ev.status === "ready" ? "Detail" : "Detail (failed)"}</summary>
                <pre>{ev.detail}</pre>
              </details>
            )}
          </div>
        ) : ev.kind === "approval" ? (
          <div key={i} className="agent-approval">
            <div className="agent-file-head">
              <IconSlash size={14} />
              <span className="agent-file-action">{t("agentApproval.title")}</span>
              <code className="agent-file-path" title={ev.detail}>
                {ev.detail}
              </code>
              <span
                className={`agent-cmd-status ${ev.status === "approved" ? "ok" : ev.status === "denied" ? "fail" : "run"}`}
              >
                {ev.status === "approved"
                  ? t("agentApproval.approved")
                  : ev.status === "denied"
                    ? t("agentApproval.denied")
                    : t("agentApproval.pending")}
              </span>
            </div>
            {ev.status === "pending" && onApprovalDecision && (
              <div className="agent-approval-actions">
                <button
                  className="agent-approval-yes"
                  onClick={() => onApprovalDecision(ev.id, true)}
                >
                  {t("agentApproval.approve")}
                </button>
                <button
                  className="agent-approval-no"
                  onClick={() => onApprovalDecision(ev.id, false)}
                >
                  {t("agentApproval.deny")}
                </button>
              </div>
            )}
          </div>
        ) : ev.kind === "command" ? (
          <div key={i} className="agent-cmd">
            <div className="agent-cmd-head">
              <span className="agent-cmd-prompt" aria-hidden="true">&gt;_</span>
              <code className="agent-cmd-text" title={ev.command}>
                {shortCommand(ev.command)}
              </code>
              <span className={`agent-cmd-status ${ev.exitCode === 0 ? "ok" : ev.exitCode == null ? "run" : "fail"}`}>
                {ev.exitCode === 0 ? (
                  <>
                    <IconCheck size={13} /> done
                  </>
                ) : ev.exitCode == null ? (
                  "running"
                ) : (
                  `exit ${ev.exitCode}`
                )}
              </span>
            </div>
            {ev.output.trim() && (
              <details className="agent-cmd-out" open={ev.exitCode !== 0}>
                <summary>{ev.exitCode === 0 ? "Output" : "Output (failed)"}</summary>
                <pre>{ev.output}</pre>
              </details>
            )}
          </div>
        ) : null,
      )}
    </div>
  );
}

function firstLine(text: string): string {
  const line = text.split("\n").find((l) => l.trim()) ?? "";
  return line.length > 80 ? `${line.slice(0, 80)}…` : line;
}

/**
 * The raw command is a full `/bin/bash -lc "..."` wrapper; show the inner
 * command instead, so the card reads like Rynex's bash card, not a shell
 * invocation.
 */
function shortCommand(command: string): string {
  const m = command.match(/\/bin\/bash -lc\s+"([\s\S]*)"/);
  const inner = m ? m[1] : command;
  const unescaped = inner.replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  return unescaped.length > 120 ? `${unescaped.slice(0, 120)}…` : unescaped;
}
