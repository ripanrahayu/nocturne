/**
 * A small syntax highlighter.
 *
 * Why not Prism or Shiki: the app is a single offline bundle installed on a
 * phone, and Prism's full grammar set is ~60KB while Shiki ships a WASM engine.
 * For reading answers in a chat window, a lexer for the four constructs that
 * carry the meaning of code — strings, comments, numbers, keywords — gets most
 * of the visual benefit for a fraction of the weight.
 *
 * It is a tokenizer, not a parser: it walks the text once, left to right, and
 * every character lands in exactly one token. That guarantee is what keeps it
 * safe — no regex can run past a token boundary and colour half a line wrong.
 *
 * Deliberately no HTML is produced. Tokens become React elements, so model
 * output can never inject markup here, which is the classic way a highlighter
 * becomes an XSS hole.
 */

export type TokenKind = "plain" | "keyword" | "string" | "comment" | "number" | "fn" | "punct";

export interface Token {
  kind: TokenKind;
  text: string;
}

/** Keywords per language family. Anything unlisted falls back to `generic`. */
const KEYWORDS: Record<string, string[]> = {
  generic: [
    "if", "else", "for", "while", "return", "function", "const", "let", "var",
    "class", "new", "import", "export", "from", "try", "catch", "finally",
    "throw", "switch", "case", "break", "continue", "typeof", "instanceof",
    "async", "await", "yield", "in", "of", "delete", "void", "this", "super",
  ],
  ts: [
    "interface", "type", "enum", "implements", "extends", "public", "private",
    "protected", "readonly", "namespace", "declare", "abstract", "as", "satisfies",
  ],
  py: [
    "def", "elif", "lambda", "pass", "with", "yield", "global", "nonlocal",
    "assert", "raise", "except", "and", "or", "not", "is", "None", "True",
    "False", "self", "print", "len", "range", "dict", "list", "str", "int",
  ],
  rust: [
    "fn", "mut", "impl", "trait", "struct", "enum", "match", "pub", "use",
    "mod", "crate", "where", "unsafe", "Some", "None", "Ok", "Err",
  ],
  go: ["func", "package", "defer", "go", "chan", "select", "map", "struct", "interface", "nil"],
  java: ["public", "private", "protected", "static", "final", "void", "extends", "implements", "throws"],
  sh: ["echo", "cd", "export", "then", "fi", "esac", "done", "do", "elif", "local", "source"],
  sql: ["select", "from", "where", "insert", "update", "delete", "join", "on", "group", "order", "by", "create", "table", "alter", "drop", "and", "or", "null"],
};

/** Which family a fence tag belongs to. */
function family(lang: string): keyof typeof KEYWORDS {
  const l = lang.toLowerCase();
  if (/^(ts|tsx|typescript|jsx?|javascript)$/.test(l)) return l.includes("t") || l === "tsx" ? "ts" : "generic";
  if (/^(py|python)$/.test(l)) return "py";
  if (/^(rs|rust)$/.test(l)) return "rust";
  if (/^(go|golang)$/.test(l)) return "go";
  if (/^(java|kt|kotlin)$/.test(l)) return "java";
  if (/^(sh|bash|zsh|shell|console|terminal)$/.test(l)) return "sh";
  if (/^(sql|postgres|psql)$/.test(l)) return "sql";
  return "generic";
}

/** Languages where a # starts a comment rather than a decorator. */
const HASH_COMMENT = /^(py|python|sh|bash|zsh|shell|console|terminal|yaml|yml|toml|rb|ruby|r)$/;
/** Languages where a -- or // starts a comment. */
const needsCssDashComment = /^(sql|postgres|psql|lua)$/;

export function tokenize(code: string, lang: string): Token[] {
  const l = lang.toLowerCase();
  const fam = family(lang);
  const words = new Set([...(KEYWORDS.generic ?? []), ...(KEYWORDS[fam] ?? [])]);
  const hashComments = HASH_COMMENT.test(l);
  const dashComments = needsCssDashComment.test(l);
  const cComments = !hashComments && !dashComments;
  // These languages distinguish case for identifiers.
  const caseSensitive = !/^(sql|postgres|psql|vb|basic)$/.test(l);

  const out: Token[] = [];
  const push = (kind: TokenKind, text: string) => {
    if (!text) return;
    const last = out[out.length - 1];
    // Merge neighbours of the same kind so React renders fewer spans.
    if (last && last.kind === kind) last.text += text;
    else out.push({ kind, text });
  };

  let i = 0;
  let plain = "";

  const flushPlain = () => {
    push("plain", plain);
    plain = "";
  };

  while (i < code.length) {
    const c = code[i];
    const next = code[i + 1];

    // --- comments ---
    if (cComments && c === "/" && next === "/") {
      const end = code.indexOf("\n", i);
      const stop = end === -1 ? code.length : end;
      flushPlain();
      push("comment", code.slice(i, stop));
      i = stop;
      continue;
    }
    if (cComments && c === "/" && next === "*") {
      const end = code.indexOf("*/", i + 2);
      const stop = end === -1 ? code.length : end + 2;
      flushPlain();
      push("comment", code.slice(i, stop));
      i = stop;
      continue;
    }
    if (hashComments && c === "#") {
      const end = code.indexOf("\n", i);
      const stop = end === -1 ? code.length : end;
      flushPlain();
      push("comment", code.slice(i, stop));
      i = stop;
      continue;
    }
    if (dashComments && c === "-" && next === "-") {
      const end = code.indexOf("\n", i);
      const stop = end === -1 ? code.length : end;
      flushPlain();
      push("comment", code.slice(i, stop));
      i = stop;
      continue;
    }

    // --- strings (both quote styles, template literals included) ---
    if (c === '"' || c === "'" || c === "`") {
      const quote = c;
      let j = i + 1;
      while (j < code.length) {
        if (code[j] === "\\") {
          j += 2;
          continue;
        }
        if (code[j] === quote) {
          j++;
          break;
        }
        j++;
      }
      flushPlain();
      push("string", code.slice(i, j));
      i = j;
      continue;
    }

    // --- numbers, including 0x, separators and decimals ---
    if (/[0-9]/.test(c) && !/[A-Za-z_$]/.test(code[i - 1] ?? "")) {
      let j = i;
      while (j < code.length && /[0-9a-fA-FxX._]/.test(code[j])) j++;
      // Do not swallow a trailing dot that belongs to member access.
      while (code[j - 1] === "." && j > i + 1) j--;
      flushPlain();
      push("number", code.slice(i, j));
      i = j;
      continue;
    }

    // --- words: keyword, call, or plain ---
    if (/[A-Za-z_$]/.test(c)) {
      let j = i;
      while (j < code.length && /[A-Za-z0-9_$]/.test(code[j])) j++;
      const word = code.slice(i, j);
      const probe = caseSensitive ? word : word.toLowerCase();
      if (words.has(probe)) {
        flushPlain();
        push("keyword", word);
      } else if (code[j] === "(") {
        // A name followed by "(" is almost always a call; colouring it makes
        // long code scannable at a glance.
        flushPlain();
        push("fn", word);
      } else {
        plain += word;
      }
      i = j;
      continue;
    }

    plain += c;
    i++;
  }
  flushPlain();
  return out;
}

/** Fence tags a preview can actually render. */
export function isPreviewable(lang: string): boolean {
  return /^(html|htm|svg|xml)$/i.test(lang.trim());
}
