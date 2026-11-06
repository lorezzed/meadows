// Surface scanner for the editor's color backdrop: split DSL source into
// spans whose concatenation is exactly the input, tagging each identifier
// run with its normalized NAME so the editor can color every mention of a
// node alike, and flagging each comment so it can gray it — then the same
// spans line by line (lineSpans), which is what the backdrop renders: a
// block per source line, so each can wear its number, and a compile
// error's line (errorLine) its number in red. Pure and dependency-free (no
// imports at all), mirroring simulate.ts, so node can run it headlessly
// (test/highlight.mjs).
//
// This mirrors Lexer.purs only as far as coloring needs:
// - a word is letter (letter | digit | _)* — Unicode classes, like the
//   lexer's isAlpha/isAlphaNum;
// - words joined by horizontal whitespace form ONE name, normalized to
//   single spaces exactly as the lexer's joinWith (`water   in   tub` IS
//   the node `water in tub`);
// - `R(`/`B(` at a token start is the loop-open lexeme, not a name. A
//   letter reached by the scan IS a token start (a letter inside a word was
//   consumed by the run below) — and the greedy run consumption reproduces
//   the lexer's precedence, where a trailing one-letter word joins a
//   preceding identifier first (`foo R(` is the name "foo R", then `(`);
// - inside a FORMULA — a paren group opened right after a `:` (nested
//   parens counted, the context reset at each newline) — the reserved
//   words stay plain: `t` and `pi` always (`orders(t - delivery delay)`,
//   `2 * pi * t / 10`), and cos/sin/min/max exactly when the next
//   non-blank character is `(` (a call, mirroring the parser's dispatch).
//   A bare `cos` inside a formula is an ordinary reference, and ANY of
//   these words outside a formula is an ordinary node name — including a
//   statement-level `t` (`t -> b` names a node t, and so does `R(t -> b)`:
//   a loop-open never opens a formula);
// - `//` opens a comment that runs to the end of its line (the newline
//   excluded): one span flagged `comment`, naming nothing inside it, since
//   the lexer drops comments before the parser runs;
// - everything else — operators, numbers, brackets, clouds, newlines — is
//   plain. (A digit only joins a name after a leading letter: `a2` is one
//   name, but in `2x` the digit stays plain and `x` is the name, matching
//   the lexer's number-before-identifier ordering.)
export type Span = {
  /** Raw source slice; concatenating every span reproduces the input. */
  text: string;
  /** The normalized node name, present when this span is an identifier run. */
  name?: string;
  /** Present when this span is a comment: `//` to the end of its line. */
  comment?: true;
};

const letter = /\p{L}/u;
const wordChar = /[\p{L}\p{N}_]/u;

export function nameSpans(input: string): Span[] {
  const spans: Span[] = [];
  let plain = "";
  const flushPlain = () => {
    if (plain !== "") {
      spans.push({ text: plain });
      plain = "";
    }
  };
  let i = 0;
  // Formula-context nesting: 0 = statement level; >0 = inside a paren
  // group opened right after a `:` (the `: (expr)` annotation form), with
  // nested parens counted. Formulas never span lines, so a newline resets.
  let depth = 0;
  while (i < input.length) {
    const ch = input[i]!;
    if (ch === "/" && input[i + 1] === "/") {
      // The newline stays out of the comment, so it still resets `depth`.
      let j = i + 2;
      while (j < input.length && input[j] !== "\n" && input[j] !== "\r") j++;
      flushPlain();
      spans.push({ text: input.slice(i, j), comment: true });
      i = j;
      continue;
    }
    if (!letter.test(ch)) {
      if (ch === "\n") depth = 0;
      else if (ch === "(") {
        if (depth > 0) depth++;
        else {
          let k = i - 1;
          while (k >= 0 && (input[k] === " " || input[k] === "\t")) k--;
          if (k >= 0 && input[k] === ":") depth = 1;
        }
      } else if (ch === ")" && depth > 0) depth--;
      plain += ch;
      i++;
      continue;
    }
    if ((ch === "R" || ch === "B") && input[i + 1] === "(") {
      if (depth > 0) depth++; // scanner totality: count the paren anyway
      plain += ch + "(";
      i += 2;
      continue;
    }
    // Identifier run: word (spaces word)*, greedy like the lexer's
    // many(try spacedWord) — the spaces join only when a word follows.
    let raw = "";
    const words: string[] = [];
    let j = i;
    for (;;) {
      let w = "";
      while (j < input.length && wordChar.test(input[j]!)) {
        w += input[j]!;
        j++;
      }
      words.push(w);
      raw += w;
      let k = j;
      while (k < input.length && (input[k] === " " || input[k] === "\t")) k++;
      if (k > j && k < input.length && letter.test(input[k]!)) {
        raw += input.slice(j, k);
        j = k;
      } else break;
    }
    const name = words.join(" ");
    if (depth > 0) {
      // Reserved words are plain only INSIDE formulas: `t`/`pi` always,
      // function names exactly when a `(` follows (skip blanks forward the
      // way the lexer would — `cos (x)` still calls).
      if (name === "t" || name === "pi") {
        plain += raw;
        i = j;
        continue;
      }
      if (name === "cos" || name === "sin" || name === "min" || name === "max") {
        let k = j;
        while (k < input.length && (input[k] === " " || input[k] === "\t")) k++;
        if (k < input.length && input[k] === "(") {
          plain += raw;
          i = j;
          continue;
        }
      }
    }
    flushPlain();
    spans.push({ text: raw, name });
    i = j;
  }
  flushPlain();
  return spans;
}

// The same spans, one array per source LINE: what the editor's backdrop
// renders, a block per line, so every line can wear its number — the one a
// compile error names (`line 3, column 5`; the lexer counts every line,
// comments and blanks included, and so does this). The newlines separate
// the lines and appear in none of them: a name or a comment already stops
// at its line's end, and a plain run is cut here. So joining a line's spans
// gives that line's text, and there is always one more line than there are
// newlines — an empty source is one empty line, and a trailing newline
// opens a last empty one, as in the textarea.
export function lineSpans(input: string): Span[][] {
  const lines: Span[][] = [[]];
  for (const span of nameSpans(input)) {
    span.text.split("\n").forEach((text, k) => {
      if (k > 0) lines.push([]);
      if (text !== "") lines[lines.length - 1]!.push({ ...span, text });
    });
  }
  return lines;
}

// The line a compile error names, counted as lineSpans counts — or null.
// Lex and parse errors open with their position (`Parsing error: line 4,
// column 12: Expected …`); a model error (a formula cycle) names no one
// line. Only the opening position counts, never one quoted further on.
export function errorLine(message: string): number | null {
  const m = /^\w+ error: line (\d+), column \d+:/.exec(message);
  return m ? Number(m[1]) : null;
}
