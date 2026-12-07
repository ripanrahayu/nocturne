import { memo, useEffect, useRef, useState } from "react";
import type { Message, Usage } from "../lib/types";
import { Markdown, splitThinking } from "../lib/markdown";
import { clockTime, copyText, downloadFile, formatCost, formatTokens, relativeTime } from "../lib/utils";
import { ReplyClock } from "./ReplyClock";
import { ProgressiveText } from "./ProgressiveText";
import { AgentEvents } from "./AgentEvents";
import { modelInfo } from "../lib/providers";
import {
  IconArrowDown,
  IconCheck,
  IconCopy,
  IconDownload,
  IconPin,
  IconSpeak,
  IconSpeakOff,
} from "./Icons";
import { t } from "../lib/i18n";
import { GitHubMark } from "./GitHubConnect";

function UsageBadge({ usage, model }: { usage: Usage; model?: string }) {
  if (!usage.inputTokens && !usage.outputTokens) return null;
  const title = `${model ?? ""}\n${t("msg.tokTitle", { in: usage.inputTokens, out: usage.outputTokens })}`;
  /* Tokens and cost are separate pills, like the clock and word count. */
  return (
    <>
      <span className="meta-pill tok-pill" title={title}>
        <span className="tok-in">{formatTokens(usage.inputTokens)} {t("msg.tokIn")}</span>
        <span className="tok-dot">·</span>
        <span className="tok-out">{formatTokens(usage.outputTokens)} {t("msg.tokOut")}</span>
      </span>
      {usage.costUsd > 0 && (
        <span className="meta-pill cost-pill" title={title}>
          {formatCost(usage.costUsd)}
        </span>
      )}
    </>
  );
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

interface Props {
  /** this message's branch siblings as a pipe-joined id list, plus its index
   * in it — strings and numbers, so the memo survives store rebuilds that
   * hand every message a fresh conversation object */
  siblingKey: string;
  siblingIdx: number;
  message: Message;
  isStreaming: boolean;
  isLast: boolean;
  busy: boolean;
  onRegenerate: (msg: Message) => void;
  onEdit: (msg: Message, newText: string) => void;
  onSwitchBranch: (siblingId: string) => void;
  onDeleteBranch: (msgId: string) => void;
  onSavePreset: (text: string) => void;
  /** read this reply aloud; owned by the app so only one reply speaks at a time */
  speaking?: boolean;
  onSpeak?: (id: string, text: string) => void;
  onStopSpeak?: () => void;
  /** suggested next questions, shown under the newest answer only */
  followUps?: string[];
  /** Save this message out of the transcript. */
  onSave?: (m: { id: string; role: "user" | "assistant"; content: string }) => void;
  /** Push this reply to GitHub as a Markdown file (stage 3). */
  onPushMessage?: (text: string) => void;
  /** Push one of this reply's code blocks to GitHub (stage 3). */
  onPushCode?: (lang: string, code: string) => void;
  /** The reply hit the token ceiling and can be picked up where it stopped. */
  truncated?: boolean;
  /** Resolve a pending approval card (delete/deploy) with the user's tap. */
  onApprovalDecision?: (id: string, approved: boolean) => void;
  onContinue?: (id: string) => void;
  onFollowUp?: (question: string) => void;
}

function MessageViewInner({
  siblingKey,
  siblingIdx,
  message,
  isStreaming,
  isLast,
  busy,
  onRegenerate,
  onEdit,
  onSwitchBranch,
  onDeleteBranch,
  onSavePreset,
  speaking = false,
  onSpeak,
  onStopSpeak,
  followUps = [],
  onFollowUp,
  onSave,
  truncated = false,
  onContinue,
  onPushMessage,
  onPushCode,
  onApprovalDecision,
}: Props) {
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);
  const taRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!editing) setDraft(message.content);
  }, [message.content, editing]);

  useEffect(() => {
    if (editing && taRef.current) {
      taRef.current.focus();
      taRef.current.style.height = "auto";
      taRef.current.style.height = `${taRef.current.scrollHeight}px`;
    }
  }, [editing]);

  const copy = async () => {
    // Copy the answer, not the model's private reasoning.
    const { answer } = splitThinking(message.content);
    if (await copyText(answer.trim() || message.content)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  };

  const meta = message.model ? modelInfo(message.model) : null;
  const siblingIds = siblingKey.split("|");
  const idx = siblingIdx;
  const hasSiblings = siblingIds.length > 1;

  const step = (delta: number) => {
    const next = siblingIds[idx + delta];
    if (next) onSwitchBranch(next);
  };

  return (
    <div className={`msg ${message.role}`} data-msg-id={message.id}>
      <div className="msg-meta">
        {/*
         * A user message has no name. A right-aligned bubble is already
         * unmistakably yours — Claude, ChatGPT and Rynex all drop the label, and
         * repeating "You" next to every bubble is noise on a phone.
         */}
        {message.role !== "user" && (
          <span className="who">{meta?.label ?? "Assistant"}</span>
        )}
        {(message.stopReason === "max_tokens" || message.stopReason === "length") && (
          <span style={{ color: "var(--ember)" }}>· {t("msg.truncated")}</span>
        )}
        {message.stopReason === "aborted" && <span>· {t("msg.stopped")}</span>}

        {hasSiblings && (
          <div className="branch-nav" title={t("msg.versions")}>
            <button
              className="branch-arrow"
              onClick={() => step(-1)}
              disabled={idx <= 0}
              aria-label={t("msg.prevVersion")}
            >
              ‹
            </button>
            <span className="branch-count">
              {idx + 1}/{siblingIds.length}
            </span>
            <button
              className="branch-arrow"
              onClick={() => step(1)}
              disabled={idx >= siblingIds.length - 1}
              aria-label={t("msg.nextVersion")}
            >
              ›
            </button>
          </div>
        )}
      </div>

      {message.attachments && message.attachments.length > 0 && (
        <div className="attachment-chips">
          {message.attachments.map((a) => (
            <div className="chip" key={a.id}>
              {a.data && a.mime.startsWith("image/") ? (
                <img src={`data:${a.mime};base64,${a.data}`} alt={a.name} />
              ) : null}
              <span>{a.name}</span>
            </div>
          ))}
        </div>
      )}

      <div className="msg-body">
        {message.error ? (
          <div className="error-box">{message.error}</div>
        ) : message.role === "user" ? (
          editing ? (
            <div>
              <textarea
                ref={taRef}
                className="textarea"
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  e.target.style.height = "auto";
                  e.target.style.height = `${e.target.scrollHeight}px`;
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    onEdit(message, draft);
                    setEditing(false);
                  }
                  if (e.key === "Escape") {
                    setDraft(message.content);
                    setEditing(false);
                  }
                }}
              />
              <div style={{ display: "flex", gap: 8, marginTop: 8, justifyContent: "flex-end" }}>
                <button
                  className="btn ghost"
                  onClick={() => {
                    setDraft(message.content);
                    setEditing(false);
                  }}
                >
                  {t("lib.cancel")}
                </button>
                <button
                  className="btn primary"
                  onClick={() => {
                    onEdit(message, draft);
                    setEditing(false);
                  }}
                >
                  {t("composer.send")}
                </button>
              </div>
              <div className="hint" style={{ marginTop: 6, textAlign: "right" }}>
                {t("msg.editHint")}
              </div>
            </div>
          ) : (
            <>
              <div className="user-bubble">{message.content}</div>
              {/* Under the bubble, right-aligned, small and grey — the same
                  place the assistant's metadata line sits. */}
              <div className="user-when">
                <span className="msg-clock" title={relativeTime(message.createdAt)}>
                  {clockTime(message.createdAt)}
                </span>
              </div>
            </>
          )
        ) : (
          <div className="assistant-body">
            {/*
              Agent tool-call cards (Fase 2): what the agent did, in the order
              it did it, above the final answer — the way Rynex shows its bash
              cards and thought process.
            */}
            {message.agentEvents && message.agentEvents.length > 0 && (
              <AgentEvents events={message.agentEvents} onApprovalDecision={onApprovalDecision} />
            )}
            {/*
              Some models deliver a whole answer in one lump, which makes the
              text jump and look glitched. Revealing it at a readable pace
              turns that burst into something that reads like typing.
            */}
            <ProgressiveText
              text={message.content}
              streaming={isStreaming}
              render={(shown) => <Markdown source={shown} onPushCode={onPushCode} />}
            />
            {isStreaming && <span className="caret" />}
            {truncated && !isStreaming && (
              <p className="truncated-note" role="note">
                {t("msg.truncatedWhy", {
                  n: message.usage?.outputTokens
                    ? ` (${t("msg.tokenCount", { n: formatTokens(message.usage.outputTokens) })})`
                    : "",
                })}
              </p>
            )}
            {/*
             * Below the message, each fact in its own pill: time, elapsed and
             * words, tokens, cost — the way Rynex shows them.
             */}
            <div className="reply-meta">
              <span className="meta-one">
                <span className="meta-pill msg-clock" title={relativeTime(message.createdAt)}>
                  {clockTime(message.createdAt)}
                </span>
                {(isStreaming || message.elapsedMs != null) && (
                  <ReplyClock
                    startedAt={message.createdAt}
                    streaming={isStreaming}
                    elapsedMs={message.elapsedMs}
                    words={countWords(message.content)}
                  />
                )}
                {message.usage && <UsageBadge usage={message.usage} model={message.model} />}
              </span>
            </div>
          </div>
        )}
      </div>

      {!message.error && !editing && !isStreaming && (
        <>
        {isLast &&
          message.role === "assistant" &&
          !isStreaming &&
          followUps.length > 0 &&
          onFollowUp && (
            <div className="followups" aria-label={t("follow.title")}>
              {followUps.map((q) => (
                <button key={q} className="followup" onClick={() => onFollowUp(q)} disabled={busy}>
                  {q}
                </button>
              ))}
            </div>
          )}
        <div className="msg-actions">
          <button className="act" onClick={copy}>
            {copied ? <IconCheck size={13} /> : <IconCopy size={13} />}
            {copied ? t("reply.copied") : t("reply.copy")}
          </button>
          {truncated && !isStreaming && isLast && onContinue && (
            <button className="act continue-btn" onClick={() => onContinue(message.id)} title={t("reply.continueHint")}>
              <IconArrowDown size={13} />
              {t("reply.continue")}
            </button>
          )}
          {onSave && !isStreaming && !message.error && (
            <button
              className="act"
              onClick={() => onSave({ id: message.id, role: message.role, content: message.content })}
              title={t("saved.save")}
            >
              <IconPin size={13} />
              {t("saved.save")}
            </button>
          )}
          {onPushMessage && message.role === "assistant" && !isStreaming && !message.error && (
            <button
              className="act"
              onClick={() => onPushMessage(splitThinking(message.content).answer.trim() || message.content)}
              title={t("gh.push")}
            >
              <GitHubMark size={13} />
              {t("gh.pushShort")}
            </button>
          )}
          {message.role === "assistant" && !isStreaming && (onSpeak || onStopSpeak) && (
            <button
              className={`act speak-btn${speaking ? " on" : ""}`}
              onClick={() => (speaking ? onStopSpeak?.() : onSpeak?.(message.id, message.content))}
              title={speaking ? t("reply.stopSpeak") : t("reply.speak")}
              aria-pressed={speaking}
            >
              {speaking ? <IconSpeakOff size={13} /> : <IconSpeak size={13} />}
              {speaking ? t("reply.stopSpeak") : t("reply.speak")}
            </button>
          )}
          {message.role === "user" && (
            <>
              <button
                className="act"
                onClick={() => {
                  setDraft(message.content);
                  setEditing(true);
                }}
              >
                {t("app.edit")}
              </button>
              <button className="act" onClick={() => onSavePreset(message.content)}>
                {t("lib.savePreset")}
              </button>
            </>
          )}
          {message.role === "assistant" && (
            <button className="act" onClick={() => onRegenerate(message)} disabled={busy}>
              {t("app.regenerate")}
            </button>
          )}
          {message.role === "assistant" && (
            <button
              className="act"
              onClick={() => downloadFile(`response-${message.id}.md`, message.content)}
            >
              <IconDownload size={13} />
              {t("app.export")}
            </button>
          )}
          {hasSiblings && (
            <button
              className="act"
              onClick={() => onDeleteBranch(message.id)}
              title={t("msg.deleteVersionTitle")}
            >
              {t("msg.deleteVersion")}
            </button>
          )}
        </div>
        </>
      )}
    </div>
  );
}

/*
 * Memoised because App re-renders for reasons that have nothing to do with
 * any given message — opening a sheet, a toast, the sidebar. Without this, every
 * one of those re-parsed the markdown and re-highlighted the code of every
 * message on screen. The props are kept stable at the call site for the same
 * reason; a memo around unstable props is decoration.
 */
export const MessageView = memo(MessageViewInner);
