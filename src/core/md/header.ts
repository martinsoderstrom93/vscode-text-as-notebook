/**
 * `---` YAML-header handling for the markdown format, ported from jupytext
 * 1.19.4 (`header.py`, `header_prefix=""`). The markdown header is an
 * *uncommented* `---` … `---` block (percent's is `# ---` … `# ---`), so this
 * mirrors `src/core/header.ts` but without the `# ` comment layer — the two
 * share their codec-parameterized machinery via `../headerCore.ts`.
 *
 * As in percent, jupytext's own read→write re-dumps the YAML and is not
 * byte-identical, so we preserve the whole header verbatim (stashed on the
 * notebook) and split it two ways only for the notebook the UI sees:
 *
 *  - the `jupyter:` section is surfaced as `kernelspec`/`language_info`
 *    notebook metadata, and
 *  - any non-`jupyter:` content (a `title:`, free text, invalid/non-dict YAML)
 *    is peeled into a leading raw cell (`---\n…\n---`) so it is visible and
 *    editable in the notebook UI (H3-4e).
 *
 * The peeled raw cell is *consumed* by the verbatim header stash on write, so
 * an unedited round trip stays byte-identical; when it was edited, or the
 * surfaced kernel metadata changed in the UI, the header is surgically
 * reassembled — the same "verbatim wins unless this surface was edited" rule
 * the percent header uses.
 */

import { stringify as stringifyYaml } from "yaml";
import {
  changedMetadataFrom,
  emitStashedHeaderCore,
  parseJupyterSectionWith,
  selectJupyterMetadata,
  splitHeaderInnerWith,
  type HeaderLineCodec,
} from "../headerCore.js";

const HEADER_DELIM_RE = /^---\s*$/;
const BLANK_RE = /^\s*$/;

/** The markdown format's line codec: plain (uncommented) header lines. */
const MARKDOWN_CODEC: HeaderLineCodec = {
  uncomment: (line) => line,
  comment: (line) => line,
};

/** The parsed markdown header, or `null` when the text has no `---` header. */
export interface MarkdownHeader {
  /** The verbatim header lines, delimiters included, for the round-trip stash. */
  headerLines: string[];
  /** Blank lines between the closing `---` and the first cell (0 or 1). */
  headerBlankLines: number;
  /** Source of the peeled non-`jupyter:` raw cell (`---\n…\n---`), or null. */
  rawCellSource: string[] | null;
  /** `kernelspec`/`language_info` surfaced from the `jupyter:` section. */
  jupyterMetadata: Record<string, unknown>;
  /** Index of the first line after the header (and its consumed blank). */
  pos: number;
}

/** {@link splitHeaderInnerWith} for plain (uncommented) markdown header lines. */
export function splitMarkdownHeaderInner(inner: string[]): {
  nonJupyter: string[];
  jupyter: string[];
} {
  return splitHeaderInnerWith(inner, MARKDOWN_CODEC);
}

/**
 * Parse a leading `---` YAML header from `lines`, or return `null` when the
 * file does not open with one. Consumes the header block plus at most one blank
 * line after it (jupytext's `header_to_metadata_and_cell` behavior for markdown).
 */
export function parseMarkdownHeader(lines: string[]): MarkdownHeader | null {
  if (lines.length === 0 || !HEADER_DELIM_RE.test(lines[0]!)) {
    return null;
  }
  let close = -1;
  for (let i = 1; i < lines.length; i++) {
    if (HEADER_DELIM_RE.test(lines[i]!)) {
      close = i;
      break;
    }
  }
  if (close < 0) {
    return null;
  }

  const inner = lines.slice(1, close);
  const { nonJupyter, jupyter } = splitMarkdownHeaderInner(inner);

  // Consume one blank line after the closing `---` (jupytext's lines_to_next_cell).
  let pos = close + 1;
  let headerBlankLines = 0;
  if (pos < lines.length && BLANK_RE.test(lines[pos]!)) {
    headerBlankLines = 1;
    pos++;
  }

  const rawCellSource = nonJupyter.length > 0 ? ["---", ...nonJupyter, "---"] : null;

  return {
    headerLines: lines.slice(0, close + 1),
    headerBlankLines,
    rawCellSource,
    jupyterMetadata: selectJupyterMetadata(parseJupyterSectionWith(jupyter, MARKDOWN_CODEC)),
    pos,
  };
}

/** The `kernelspec`/`language_info` recorded in a stashed header's `jupyter:` section. */
function headerBaseline(headerLines: string[]): Record<string, unknown> {
  const inner = headerLines.slice(1, headerLines.length - 1);
  const { jupyter } = splitMarkdownHeaderInner(inner);
  return selectJupyterMetadata(parseJupyterSectionWith(jupyter, MARKDOWN_CODEC));
}

/** {@link changedMetadataFrom}, with the baseline read out of a stashed header. */
export function changedMarkdownJupyterMetadata(
  headerLines: string[],
  liveMetadata: Record<string, unknown>,
): Record<string, unknown> {
  return changedMetadataFrom(headerBaseline(headerLines), liveMetadata);
}

/**
 * {@link emitStashedHeaderCore} for a markdown header stash: `pre` is always
 * empty (a markdown header is always the file's first line), and this
 * short-circuits to the stash verbatim when neither edit surface changed.
 */
export function emitStashedMarkdownHeader(
  headerLines: string[],
  editedRawCell: string[] | null,
  kernelUpdates: Record<string, unknown>,
): string[] {
  const kernelChanged = Object.keys(kernelUpdates).length > 0;
  if (editedRawCell === null && !kernelChanged) {
    return headerLines;
  }
  if (headerLines.length < 2) {
    return headerLines;
  }
  const open = headerLines[0]!;
  const close = headerLines[headerLines.length - 1]!;
  const inner = headerLines.slice(1, -1);
  return emitStashedHeaderCore([], open, inner, close, editedRawCell, kernelUpdates, MARKDOWN_CODEC);
}

/**
 * Synthesize a `---` header carrying a notebook's `kernelspec`/`language_info`,
 * for the opt-in synthesize path (parity with percent's `buildJupyterHeader`).
 * Returns `null` when the notebook has neither key. Emits jupytext's block
 * layout via the `yaml` dumper; the caller adds the blank line before the cells.
 */
export function buildMarkdownHeader(metadata: Record<string, unknown>): string[] | null {
  const jupyter = selectJupyterMetadata(metadata);
  if (Object.keys(jupyter).length === 0) {
    return null;
  }
  const yamlText = stringifyYaml({ jupyter }, { lineWidth: 0 }).replace(/\n$/, "");
  return ["---", ...yamlText.split("\n"), "---"];
}
