import type { Message } from "./types";

/**
 * Why a long chat dies with "Request Entity Too Large" — and what this does
 * about it.
 *
 * Every send re-sends the conversation history, and history is heavy: image
 * attachments ride along as base64, text attachments as their full extracted
 * text, and artifacts as the full code inside every old reply. A few of those
 * add up to megabytes, and the host rejects the request body outright
 * (HTTP 413, FUNCTION_PAYLOAD_TOO_LARGE) before the model ever sees it.
 *
 * The fix is NOT to delete anything: the stored conversation is never
 * touched, and nothing here mutates the messages it is given. Only the
 * outgoing copy is slimmed. In older messages, image data is dropped (a note
 * in the text says an image was there) and the bodies of large attachments
 * and large code blocks are replaced by short stubs naming their size. The
 * newest message always goes in full — its attachments are the ones the
 * model is being asked about right now — and the single most recent large
 * code block is kept whole, because it is usually the artifact the
 * conversation is still editing.
 */

/** Attachment text up to this many characters is cheap context; keep it. */
export const ATTACHMENT_KEEP_CHARS = 4000;
/** A fenced code block up to this many characters stays whole. */
export const CODE_KEEP_CHARS = 6000;

function slimMessage(m: Message, state: { keptBigBlock: boolean }): Message {
  let content = m.content;
  let attachments = m.attachments;
  let changed = false;

  // Images first: base64 is the heaviest thing in any history. Drop the data
  // and leave a note in the text so the model knows an image was attached
  // instead of silently losing the message.
  if (attachments?.some((a) => a.mime.startsWith("image/") && a.data)) {
    const notes: string[] = [];
    attachments = attachments.map((a) => {
      if (a.mime.startsWith("image/") && a.data) {
        notes.push(
          `[image "${a.name}" was attached here — image data is not re-sent with history]`,
        );
        return { ...a, data: undefined };
      }
      return a;
    });
    content = content ? `${content}\n\n${notes.join("\n")}` : notes.join("\n");
    changed = true;
  }

  // Text attachments: small ones are useful context and stay; the bodies of
  // big ones become a stub. The <file name="…"> wrapper is added later by the
  // request builder, so the model still sees which file was shared.
  if (attachments?.some((a) => (a.text?.length ?? 0) > ATTACHMENT_KEEP_CHARS)) {
    attachments = attachments.map((a) =>
      (a.text?.length ?? 0) > ATTACHMENT_KEEP_CHARS
        ? {
            ...a,
            text: `[attachment content omitted from history to keep this chat sendable — originally ${a.text!.length} characters]`,
          }
        : a,
    );
    changed = true;
  }

  // Fenced code blocks: the most recent large one survives whole (state is
  // shared across the walk, which goes newest → oldest); the rest become
  // stubs that keep the fence and language so the text still parses.
  if (content.includes("```")) {
    const fenceRe = /```([^\n`]*)\n([\s\S]*?)```/g;
    const matches = [...content.matchAll(fenceRe)];
    const big = matches
      .map((mm, idx) => ({ idx, len: mm[2].length }))
      .filter((b) => b.len > CODE_KEEP_CHARS);
    if (big.length) {
      const keepIdx = state.keptBigBlock ? -1 : big[big.length - 1].idx;
      state.keptBigBlock = true;
      let mi = 0;
      content = content.replace(fenceRe, (whole, lang: string, code: string) => {
        const idx = mi++;
        if (code.length <= CODE_KEEP_CHARS || idx === keepIdx) return whole;
        changed = true;
        return `\`\`\`${lang}\n[code omitted from history to keep this chat sendable — originally ${code.length} characters]\n\`\`\``;
      });
    }
  }

  return changed ? { ...m, content, attachments } : m;
}

/**
 * The outgoing copy of a history window, slimmed as described above. The
 * last message is returned untouched; earlier messages may be replaced by
 * slimmed copies. The input array and its messages are never mutated.
 */
export function slimMessagesForSend(messages: Message[]): Message[] {
  if (messages.length <= 1) return messages;
  const state = { keptBigBlock: false };
  const out = messages.slice();
  for (let i = messages.length - 2; i >= 0; i--) {
    out[i] = slimMessage(messages[i], state);
  }
  return out;
}
