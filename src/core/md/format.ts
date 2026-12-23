/**
 * Shared grammar for the jupytext **Markdown** (`.md`) format, ported from
 * jupytext 1.19.4 (`cell_reader.py` MarkdownCellReader, `cell_to_text.py`
 * MarkdownCellExporter, `languages.py`).
 *
 * The markdown format has no cell-marker comments the way percent does: prose
 * is markdown by default, and code is explicit — a fenced block whose info
 * string is a known Jupyter language (```` ```python ````). Everything else —
 * an untagged fence, or a fence tagged with a non-language (```` ```mermaid ````)
 * — stays *inside* a markdown cell. Raw cells and metadata-bearing / would-split
 * markdown cells are wrapped in `<!-- #raw -->` / `<!-- #region -->` HTML
 * comments.
 */

import { JUPYTER_LANGUAGES } from "../cellMetadata.js";

/**
 * jupytext's `_JUPYTER_LANGUAGES_LOWER_AND_UPPER`: the language set unioned with
 * the upper-case of each name (so a ```` ```R ```` / ```` ```SQL ```` fence is
 * recognized). `JUPYTER_LANGUAGES` already carries jupytext's exact lower-case
 * set (verified against `languages._JUPYTER_LANGUAGES` in the H3 pass); the
 * upper-casing here reproduces the 109-entry union byte-for-byte.
 */
export const JUPYTER_LANGUAGES_LOWER_AND_UPPER: ReadonlySet<string> = new Set(
  [...JUPYTER_LANGUAGES].flatMap((lang) => [lang, lang.toUpperCase()]),
);

/** Escape a string for literal use inside a RegExp (Python's `re.escape`). */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// `^```(`*)(\s*)(<language>)($|\s.*$)` — a fenced code block whose info string
// begins with a known Jupyter language. Groups: (extra backticks, spacing,
// language, rest-of-line). Mirrors MarkdownCellReader.start_code_re.
const LANGUAGE_ALTERNATION = [...JUPYTER_LANGUAGES_LOWER_AND_UPPER].map(escapeRegExp).join("|");
export const START_CODE_RE = new RegExp("^```(`*)(\\s*)(" + LANGUAGE_ALTERNATION + ")($|\\s.*$)");

/** Any fence open (`^```…`) — jupytext's `non_jupyter_code_re`. */
export const NON_JUPYTER_CODE_RE = /^```/;
/** A bare closing fence (`^```\s*$`) — the default `end_code_re`. */
export const DEFAULT_END_CODE_RE = /^```\s*$/;
/** An HTML-comment region/raw open: `<!-- #region … -->` etc. */
export const START_REGION_RE = /^<!--\s*#(region|markdown|md|raw)(.*)-->\s*$/;
/** A blank line. */
export const BLANK_RE = /^\s*$/;

/** The result of matching {@link START_CODE_RE}: the parsed fence pieces. */
export interface CodeFenceMatch {
  /** Extra backticks beyond the base three (```` ```` ```` ⇒ one extra). */
  extraBackticks: string;
  /** The declared language (info-string first token). */
  language: string;
  /** The remainder of the info string after the language (options). */
  rest: string;
}

/** Parse a code-fence open line, or return null when it is not one. */
export function matchCodeFence(line: string): CodeFenceMatch | null {
  const m = START_CODE_RE.exec(line);
  if (!m) {
    return null;
  }
  return { extraBackticks: m[1]!, language: m[3]!, rest: m[4]! };
}

/** The closing-fence matcher for a given open fence's extra backticks.
 * jupytext matches any line that *starts* with the fence, so in an unclosed block
 * it takes the next opening fence (```` ```bash ````) as the end and drops that
 * line. A closing fence carries nothing but backticks. */
export function endCodeRe(extraBackticks: string): RegExp {
  return new RegExp("^```" + extraBackticks + "`*\\s*$");
}

/**
 * jupytext's `three_backticks_or_more`: the fence needed to wrap a code cell
 * whose source may itself contain a ```` ``` ```` run — the fence must be
 * strictly longer than any backtick run that opens a source line (issue #712).
 */
export function threeBackticksOrMore(lines: string[]): string {
  let delimiter = "```";
  for (const line of lines) {
    if (!line.startsWith(delimiter)) {
      continue;
    }
    // Count the backtick run this line opens with, then require one more.
    for (const char of line.slice(delimiter.length)) {
      if (char !== "`") {
        break;
      }
      delimiter += "`";
    }
    delimiter += "`";
  }
  return delimiter;
}

/** Is `language` a known Jupyter language (info string that denotes code)? */
export function isJupyterFenceLanguage(language: string): boolean {
  return JUPYTER_LANGUAGES_LOWER_AND_UPPER.has(language);
}

/** Read a `string`-typed nested field, or `null` (empty string counts as set). */
function stringField(container: unknown, key: string): string | null {
  if (container && typeof container === "object") {
    const value = (container as Record<string, unknown>)[key];
    if (typeof value === "string") {
      return value;
    }
  }
  return null;
}

/**
 * Port of jupytext's `default_language_from_metadata_and_ext` for the `.md`
 * extension (which has no per-extension default language). Returns the notebook's
 * main language — `jupytext.main_language` if present, else `kernelspec.language`
 * — normalized as jupytext does (lower-cased with `#`→`sharp`, except
 * `R`/`sas`/`C++`), or `null` when neither is set. Precedence and the empty-string-
 * is-unset rule mirror jupytext's `main_language or kernelspec-language` chain.
 */
export function defaultLanguageFromMetadata(metadata: Record<string, unknown>): string | null {
  const mainLanguage = stringField(metadata["jupytext"], "main_language");
  const kernelLanguage = stringField(metadata["kernelspec"], "language");
  const raw = mainLanguage || kernelLanguage || "";
  if (raw === "") {
    return null;
  }
  if (raw === "R" || raw === "sas") {
    return raw;
  }
  if (raw.startsWith("C++")) {
    return "c++";
  }
  return raw.toLowerCase().replaceAll("#", "sharp");
}

/**
 * The notebook's main/default language for the write side. This is the language
 * a same-language code fence is compared against (so a `Wolfram Language`
 * kernel's ```` ```wolfram language ```` fence is *not* magic-wrapped) and the
 * language a bare code cell's fence is written with. `.md` has no per-extension
 * default; a headerless notebook that the reader could not infer a majority
 * language for (e.g. no code cells) falls back to `python`.
 */
export function mainLanguageFromMetadata(metadata: Record<string, unknown>): string {
  return defaultLanguageFromMetadata(metadata) ?? "python";
}
