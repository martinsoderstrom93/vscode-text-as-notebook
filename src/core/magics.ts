/**
 * Jupyter magic escaping, matching jupytext's `comment_magics=True` behavior
 * for Python so that files round-trip byte-identically with jupytext.
 *
 * On write, magic lines (`%magic`, `%%cellmagic`, `!shell`, `?help`, magic
 * assignments, bare automagic shell commands) are commented with `# ` so the
 * `.py` stays valid Python; already-escaped magics gain one more level. On
 * read, one level is stripped. A trailing `# escape` / `# noescape` comment
 * forces / suppresses escaping, and lines inside string literals are left
 * alone.
 *
 * Port of jupytext 1.19.4 src/jupytext/magics.py (Python language rules).
 */

import { StringParser } from "./stringParser.js";

// A line/cell/metakernel magic, escaped zero or more times.
const MAGIC_RE = /^\s*(# |#)*(%|%%|%%%)[a-zA-Z]/;
const MAGIC_FORCE_ESC_RE = /^\s*(# |#)*(%|%%|%%%)[a-zA-Z](.*)#\s*escape/;
const MAGIC_NOT_ESC_RE = /^\s*(# |#)*(%|%%|%%%)[a-zA-Z](.*)#\s*noescape/;
const LINE_CONTINUATION_RE = /.*\\\s*$/;

// Commands starting with a question or exclamation mark have to be escaped.
const PYTHON_HELP_OR_BASH_CMD = /^\s*(# |#)*\s*(\?|!)\s*[A-Za-z.~$\\/{}]/;

// A bash command not followed by an equal sign or a parenthesis is a magic command.
// Unlike jupytext, `ls += [1]` is not one either: it can only be Python.
const PYTHON_MAGIC_CMD = new RegExp(
  "^(# |#)*(" +
    ["cat", "cd", "cp", "mv", "rm", "rmdir", "mkdir", "copy", "ddir", "echo", "ls", "ldir", "ren"].join("|") +
    ")($|\\s$|\\s(?!(?:[-+*/%@&|^]|//|\\*\\*|<<|>>)=)[^=,])",
);

// Python help commands end with ?
const IPYTHON_MAGIC_HELP = /^\s*(# )*[^\s]*\?\s*$/;

// Unlike jupytext, this also matches an indented line that is already commented:
// `    # files = !ls` has to be uncommented again when the file is opened.
const PYTHON_MAGIC_ASSIGN = /^\s*(# |#)*\s*([a-zA-Z_][a-zA-Z_$0-9]*)\s*=\s*(%|%%|%%%|!)[a-zA-Z](.*)/;

/** Is this line a (possibly escaped) Jupyter magic that should be commented? */
export function isMagic(line: string, explicitlyCode = true): boolean {
  if (MAGIC_FORCE_ESC_RE.test(line)) {
    return true;
  }
  if (MAGIC_NOT_ESC_RE.test(line)) {
    return false;
  }
  if (MAGIC_RE.test(line)) {
    return true;
  }
  if (PYTHON_HELP_OR_BASH_CMD.test(line)) {
    return true;
  }
  if (PYTHON_MAGIC_ASSIGN.test(line)) {
    return true;
  }
  if (explicitlyCode && IPYTHON_MAGIC_HELP.test(line)) {
    return true;
  }
  return PYTHON_MAGIC_CMD.test(line);
}

/** Escape magics with one more `# ` level. Returns a new array. */
export function commentMagic(lines: string[]): string[] {
  const parser = new StringParser();
  let nextIsMagic = false;
  return lines.map((line) => {
    let result = line;
    if (!parser.isQuoted() && (nextIsMagic || isMagic(line))) {
      let unindented: string;
      let indent: string;
      if (nextIsMagic) {
        // Continuation line of a magic on the previous line: no indent handling.
        unindented = line;
        indent = "";
      } else {
        unindented = line.trimStart();
        indent = line.slice(0, line.length - unindented.length);
      }
      result = indent + "# " + unindented;
      nextIsMagic = LINE_CONTINUATION_RE.test(line);
    }
    parser.readLine(line);
    return result;
  });
}

/** Remove one `# ` escape level from a line, preserving indentation. */
export function unesc(line: string): string {
  const unindented = line.trimStart();
  const indent = line.slice(0, line.length - unindented.length);
  if (unindented.startsWith("# ")) {
    return indent + unindented.slice(2);
  }
  if (unindented.startsWith("#")) {
    return indent + unindented.slice(1);
  }
  return line;
}

/** Unescape magics (one `# ` level). Returns a new array. */
export function uncommentMagic(lines: string[]): string[] {
  const parser = new StringParser();
  let nextIsMagic = false;
  return lines.map((line) => {
    let result = line;
    if (!parser.isQuoted() && (nextIsMagic || isMagic(line))) {
      result = unesc(line);
      nextIsMagic = LINE_CONTINUATION_RE.test(line);
    }
    parser.readLine(line);
    return result;
  });
}
