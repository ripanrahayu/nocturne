import { Fragment, memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { t } from "./i18n";
import { tokenize } from "./highlight";
import { usePush } from "./pushContext";
import { GitHubMark } from "../components/GitHubConnect";

/**
 * A deliberately small markdown renderer — no dependencies, tuned for chat output.
 * Handles: fenced code, headings, lists, blockquotes, tables, hr, inline
 * bold/italic/code/links, and paragraphs.
 */

export interface CodeBlock {
  lang: string;
  code: string;
}

export function extractCodeBlocks(md: string): CodeBlock[] {
  const blocks: CodeBlock[] = [];
  /*
   * Two things this pattern had to learn the hard way:
   *
   * - A fence with no language is written as three backticks then a newline, so
   *   the language group must be optional *including its newline*. Requiring one
   *   word there skipped every unlabelled block, which is why a reply full of
   *   plain HTML produced no artifacts at all.
   * - Models emit CRLF. Allowing only \n left the closing fence unreachable.
   */
  const fence = /```[ \t]*([\w+#.-]*)[ \t]*\r?\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  let closedAt = 0;
  while ((m = fence.exec(md))) {
    blocks.push({ lang: m[1] || "text", code: m[2] });
    closedAt = m.index + m[0].length;
  }

  /*
   * While a reply is still streaming, its last fence has no closing backticks
   * yet. Waiting for them means the artifact button appears only when the whole
   * answer is finished — which on a long reply is at the very end, and reads as
   * "the button is broken until you send a second message". A block that has
   * clearly opened is offered straight away; the closing fence only confirms it.
   */
  const open = /```[ \t]*([\w+#.-]*)[ \t]*\r?\n([\s\S]+)$/.exec(md.slice(closedAt));
  if (open && open[2].trim().length > 0) {
    blocks.push({ lang: open[1] || "text", code: open[2] });
  }

  return blocks;
}

/**
 * Schemes a chat reply is allowed to turn into a clickable link.
 *
 * Model output is untrusted: it can contain anything a prompt tells it to emit,
 * and that includes links. React does not run `javascript:` in an href on its
 * own — it warns and swallows it — so the visible bug was milder than the risk:
 * `[x](javascript:alert(1))` rendered as an anchor that opened a blank tab and
 * did nothing. "Does nothing" is still wrong to show as a link, and the same
 * hole with `data:` or a crafted `vbscript:` is a worse idea on a browser that
 * has not been patched. Anything not on this list renders as plain text.
 *
 * Relative links are refused too. A reply is not written against this app's
 * routes, so `/settings` in an answer is a coincidence, not a destination.
 */
const SAFE_SCHEME = /^(https?:|mailto:)/i;

function safeHref(raw: string): string | null {
  const href = raw.trim();
  /*
   * Control characters are stripped by the HTML parser but not by this check,
   * which is how `java\nscript:` slips past a naive prefix test. Compare with
   * them removed so the two agree.
   */
  const probe = href.replace(/[\u0000-\u0020\u007f]/g, "");
  if (!SAFE_SCHEME.test(probe)) return null;
  /*
   * A scheme-relative `//evil.com` has no scheme to check and would inherit
   * https from the page. Refuse it rather than reason about it.
   */
  if (probe.startsWith("//")) return null;
  return href;
}

function inline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  // Order matters: code first so its contents aren't re-parsed.
  const pattern =
    /(!\[[^\]]*\]\([^)]+\))|(`[^`]+`)|(\*\*[^*]+\*\*)|(__[^_]+__)|(\*[^*\n]+\*)|(_[^_\n]+_)|(\[[^\]]+\]\([^)]+\))|(~~[^~]+~~)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;

  while ((m = pattern.exec(text))) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    const token = m[0];
    const key = `${keyPrefix}-i${i++}`;

    if (token.startsWith("![")) {
      /*
       * An image. This used to fall through to the link branch, so
       * `![alt](url)` printed a literal "!" followed by a link — the text and
       * the destination, and never the picture.
       *
       * Only http(s) sources: the same safeHref rule as links. `data:` images
       * are the obvious temptation and are exactly what a reply should not be
       * able to make the page load.
       */
      const imgMatch = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(token);
      const src = imgMatch ? safeHref(imgMatch[2]) : null;
      if (imgMatch && src) {
        nodes.push(
          <img
            key={key}
            className="md-img"
            src={src}
            alt={imgMatch[1]}
            loading="lazy"
            /*
             * No referrer: the image is fetched from a third party, and the
             * app's URL should not travel with it.
             */
            referrerPolicy="no-referrer"
          />,
        );
      } else {
        /* Not a valid image: show the text rather than an empty broken box. */
        nodes.push(token);
      }
    } else if (token.startsWith("`")) {
      nodes.push(
        <code key={key} className="inline-code">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("**") || token.startsWith("__")) {
      nodes.push(<strong key={key}>{inline(token.slice(2, -2), key)}</strong>);
    } else if (token.startsWith("~~")) {
      nodes.push(<del key={key}>{inline(token.slice(2, -2), key)}</del>);
    } else if (token.startsWith("[")) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      const href = linkMatch ? safeHref(linkMatch[2]) : null;
      if (linkMatch && href) {
        nodes.push(
          <a key={key} href={href} target="_blank" rel="noreferrer noopener">
            {linkMatch[1]}
          </a>,
        );
      } else if (linkMatch) {
        /*
         * A refused scheme renders as its label, not as a dead anchor. The
         * words are still readable; nothing is clickable.
         */
        nodes.push(<span key={key}>{linkMatch[1]}</span>);
      } else nodes.push(token);
    } else {
      nodes.push(<em key={key}>{inline(token.slice(1, -1), key)}</em>);
    }
    last = m.index + token.length;
  }

  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function renderTable(rows: string[], key: string): ReactNode {
  const parse = (row: string) =>
    row
      .replace(/^\||\|$/g, "")
      .split("|")
      .map((c) => c.trim());

  const header = parse(rows[0]);
  const body = rows.slice(2).map(parse);

  return (
    <div className="table-wrap" key={key}>
      <table>
        <thead>
          <tr>
            {header.map((h, i) => (
              <th key={i}>{inline(h, `${key}-h${i}`)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((row, ri) => (
            <tr key={ri}>
              {row.map((cell, ci) => (
                <td key={ci}>{inline(cell, `${key}-r${ri}c${ci}`)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const push = usePush();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  /*
   * Tokenised once per render of this block, not per keystroke: a streaming
   * reply re-renders this often, and re-lexing a long file on every frame is
   * what makes a highlighter feel slow on a phone.
   */
  const tokens = useMemo(() => tokenize(code, lang), [code, lang]);

  const copy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1400);
    });
  };

  return (
    <div className="code-wrap">
      <div className="code-bar">
        <span className="code-lang">{lang || "text"}</span>
        <span className="code-actions">
          {push && (
            <button
              className="code-copy code-push"
              onClick={() => push.onPush({ content: code, lang })}
              aria-label={t("gh.pushCode")}
              title={t("gh.pushCode")}
            >
              <GitHubMark size={12} /> {t("gh.pushShort")}
            </button>
          )}
          <button className="code-copy" onClick={copy} aria-label={copied ? t("reply.copied") : t("reply.copy")}>
            {copied ? t("reply.copied") : t("reply.copy")}
          </button>
        </span>
      </div>
      <pre className="code-block">
        <code>
          {tokens.map((t, i) => (
            <span key={i} className={`tok-${t.kind}`}>
              {t.text}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}

/**
 * Split a reply into the model's reasoning and its actual answer.
 *
 * Models such as DeepSeek emit their chain of thought inline inside
 *  thinking…</think>. Left alone it renders as the answer: a wall of
 * mixed-language text that ends in a stray "</think>" before the real reply.
 * The reasoning is kept — it is sometimes worth reading — but it belongs in a
 * collapsed block above the answer, never as the answer itself.
 *
 * An unterminated block counts: while streaming, the closing tag has not
 * arrived yet, and showing raw reasoning is worse than showing a closed
 * disclosure.
 */
export function splitThinking(source: string): { thinking: string[]; answer: string } {
  const blocks: string[] = [];
  let answer = source;

  const closed = /<think(?:ing)?>([\s\S]*?)<\/think(?:ing)?>/gi;
  answer = answer.replace(closed, (_m, inner: string) => {
    const t = inner.trim();
    if (t) blocks.push(t);
    return "";
  });

  // Streaming: an opening tag with no closing tag yet. Showing raw reasoning
  // mid-answer is worse than a closed disclosure.
  const open = /<think(?:ing)?>([\s\S]*)$/i;
  const m = answer.match(open);
  if (m) {
    const t = m[1].trim();
    if (t) blocks.push(t);
    answer = answer.slice(0, m.index);
  }

  // A closing tag with no opener at all — a truncated stream, or a model that
  // forgot to open. Everything BEFORE it is still reasoning.
  const strays = /([\s\S]*?)<\/think(?:ing)?>/gi;
  answer = answer.replace(strays, (_m, inner: string) => {
    const t = inner.trim();
    if (t) blocks.push(t);
    return "";
  });

  return { thinking: blocks, answer: answer.replace(/^\s*\n+/, "") };
}

/*
 * Memoised on `source`: the body is a hand-written parser that walks every
 * line and builds the element tree from scratch. On a long answer with three
 * code blocks that is real work, and redoing it because a toast appeared is
 * wasted frames on a phone.
 */
export const Markdown = memo(function Markdown({ source }: { source: string }) {
  // Reasoning is stripped, not shown: it is the model talking to itself, and
  // in mixed languages it reads as garbage. Only the answer is rendered.
  const { answer } = splitThinking(source);
  return <MarkdownBody source={answer} />;
});

function MarkdownBody({ source }: { source: string }) {
  const lines = source.split("\n");
  const out: ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    // fenced code
    if (line.trimStart().startsWith("```")) {
      const lang = line.trim().slice(3).trim();
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trimStart().startsWith("```")) {
        buf.push(lines[i]);
        i++;
      }
      i++; // closing fence
      out.push(<CodeBlock key={key++} lang={lang} code={buf.join("\n")} />);
      continue;
    }

    // hr
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      out.push(<hr key={key++} />);
      i++;
      continue;
    }

    // heading
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const Tag = `h${Math.min(level + 1, 6)}` as keyof JSX.IntrinsicElements;
      out.push(<Tag key={key++}>{inline(heading[2], `h${key}`)}</Tag>);
      i++;
      continue;
    }

    // table
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])
    ) {
      const rows: string[] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        rows.push(lines[i]);
        i++;
      }
      out.push(renderTable(rows, `t${key++}`));
      continue;
    }

    // blockquote
    if (/^\s*>/.test(line)) {
      const buf: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        buf.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      out.push(
        <blockquote key={key++}>
          <Markdown source={buf.join("\n")} />
        </blockquote>,
      );
      continue;
    }

    // lists
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*([-*+]|\d+[.)])\s+/, ""));
        i++;
        // continuation lines
        while (
          i < lines.length &&
          lines[i].trim() &&
          !/^\s*([-*+]|\d+[.)])\s+/.test(lines[i]) &&
          !/^\s*```/.test(lines[i])
        ) {
          items[items.length - 1] += ` ${lines[i].trim()}`;
          i++;
        }
      }
      const Tag = ordered ? "ol" : "ul";
      out.push(
        <Tag key={key++}>
          {items.map((item, idx) => (
            <li key={idx}>{inline(item, `li${key}-${idx}`)}</li>
          ))}
        </Tag>,
      );
      continue;
    }

    // blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // paragraph
    const buf: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*(```|>|#{1,6}\s|([-*+]|\d+[.)])\s)/.test(lines[i])
    ) {
      buf.push(lines[i]);
      i++;
    }
    out.push(<p key={key++}>{inline(buf.join("\n"), `p${key}`)}</p>);
  }

  return <Fragment>{out}</Fragment>;
}
