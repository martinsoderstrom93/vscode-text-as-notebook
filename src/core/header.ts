/**
 * YAML-header handling, ported from jupytext 1.19.4 (src/jupytext/header.py).
 *
 * jupytext splits the leading `# ---` … `# ---` header into two parts: the
 * `jupyter:` section (notebook metadata) and everything else — a `title:`, free
 * text, invalid YAML, non-dict YAML — which it peels off into a leading **raw
 * cell** so that content is visible/editable in the notebook UI (H3-4e).
 *
 * jupytext's own read→write is not byte-identical here (it re-dumps the YAML),
 * so we preserve the header bytes verbatim: on read we still stash the whole
 * header, and the peeled raw cell is *consumed* by that stash on write. Only
 * when the raw cell was edited do we reassemble (non-jupyter part re-commented
 * from the edited cell + the jupyter section verbatim), matching jupytext's
 * "jupyter section goes last" layout.
 *
 * The header parser handles the one thing the verbatim-stash approach skips:
 * parsing the
 * `jupyter:` section into real notebook metadata (`kernelspec`/`language_info`)
 * so an opened notebook reflects the file's recorded kernel, and the inverse —
 * synthesizing a `jupyter:` header from that metadata for the .ipynb->.py
 * conversion command. Both use the `yaml` library, matching jupytext's PyYAML.
 *
 * The codec-parameterized machinery this shares with the markdown
 * format's header (`md/header.ts`) lives in `headerCore.ts` — `# `-commenting
 * is this format's {@link HeaderLineCodec}.
 */

import { stringify as stringifyYaml } from "yaml";
import {
  changedMetadataFrom,
  emitStashedHeaderCore,
  parseJupyterSectionWith,
  selectJupyterMetadata,
  splitHeaderInnerWith,
  type HeaderLineCodec,
} from "./headerCore.js";

/** Commented `# ---` header delimiter (as it appears in a `.py`). */
export const HEADER_COMMENT_DELIM_RE = /^#\s*---\s*$/;
/** Uncommented `---` delimiter (inside a raw cell's source). */
const HEADER_DELIM_RE = /^---\s*$/;

/** jupytext's uncomment_line for the `#` prefix: strip `# ` or `#`. */
export function uncommentHeaderLine(line: string): string {
  return line.startsWith("# ") ? line.slice(2) : line.startsWith("#") ? line.slice(1) : line;
}

/** Inverse of uncommentHeaderLine: `# `-comment a line, bare `#` when empty. */
export function commentHeaderLine(line: string): string {
  return line ? "# " + line : "#";
}

/** The percent format's line codec: `# `-commented header lines. */
const PERCENT_CODEC: HeaderLineCodec = {
  uncomment: uncommentHeaderLine,
  comment: commentHeaderLine,
};

/** {@link splitHeaderInnerWith} for `# `-commented (percent) header lines. */
export function splitHeaderInner(inner: string[]): { nonJupyter: string[]; jupyter: string[] } {
  return splitHeaderInnerWith(inner, PERCENT_CODEC);
}

/** The non-jupyter header lines, uncommented — the source of the peeled raw cell. */
export function headerRawCellLines(inner: string[]): string[] {
  return splitHeaderInner(inner).nonJupyter.map(uncommentHeaderLine);
}

/**
 * Break a stashed verbatim header into its parts: the pre-YAML lines (shebang,
 * coding) and the `# ---`-delimited YAML block. Returns null when there is no
 * complete YAML block.
 */
export function splitStashedHeader(
  header: string[],
): { pre: string[]; open: string; inner: string[]; close: string } | null {
  const openIdx = header.findIndex((l) => HEADER_COMMENT_DELIM_RE.test(l));
  if (openIdx < 0) {
    return null;
  }
  const closeIdx = header.findIndex((l, i) => i > openIdx && HEADER_COMMENT_DELIM_RE.test(l));
  if (closeIdx < 0) {
    return null;
  }
  return {
    pre: header.slice(0, openIdx),
    open: header[openIdx]!,
    inner: header.slice(openIdx + 1, closeIdx),
    close: header[closeIdx]!,
  };
}

/**
 * Reassemble the commented header lines for a possibly-edited header raw cell:
 * the pre-YAML lines and delimiters verbatim, the edited non-jupyter content
 * re-commented, and the original `jupyter:` section verbatim after it.
 *
 * The `jupyter:` section always lands last — jupytext's canonical layout, and
 * a file whose `jupyter:` block was *not*
 * last (never emitted by jupytext) is reproduced byte-for-byte while unedited,
 * but once the raw cell is edited it reassembles jupyter-last, exactly as
 * jupytext 1.19.4 rewrites the same file. The peel flattened the block's original
 * position away, and matching jupytext keeps the output a jupytext fixed point.
 */
export function reassembleHeader(stashedHeader: string[], rawCellSource: string[]): string[] {
  const parts = splitStashedHeader(stashedHeader);
  if (!parts) {
    return stashedHeader;
  }
  const { jupyter } = splitHeaderInner(parts.inner);
  // Drop the raw cell's `---` fences, keep its inner (edited) lines.
  let editedInner = rawCellSource;
  if (editedInner.length >= 2 && HEADER_DELIM_RE.test(editedInner[0]!) && HEADER_DELIM_RE.test(editedInner[editedInner.length - 1]!)) {
    editedInner = editedInner.slice(1, -1);
  }
  return [...parts.pre, parts.open, ...editedInner.map(commentHeaderLine), ...jupyter, parts.close];
}

/** {@link parseJupyterSectionWith} for a stashed header's full (commented) inner. */
export function parseJupyterHeaderMetadata(inner: string[]): Record<string, unknown> {
  const { jupyter } = splitHeaderInner(inner);
  return parseJupyterSectionWith(jupyter, PERCENT_CODEC);
}

export { selectJupyterMetadata };

/**
 * Inverse of {@link parseJupyterHeaderMetadata}: synthesize the commented
 * `# ---` header lines carrying a notebook's `kernelspec`/`language_info`, in
 * jupytext's block-style layout (via the same `yaml` dumper). Returns `null`
 * when the notebook has neither key — "no reason to write a header we don't
 * need". The caller is responsible for the blank line before the first cell.
 */
export function buildJupyterHeader(metadata: Record<string, unknown>): string[] | null {
  const jupyter = selectJupyterMetadata(metadata);
  if (Object.keys(jupyter).length === 0) {
    return null;
  }
  const yamlText = stringifyYaml({ jupyter }).replace(/\n$/, "");
  return ["# ---", ...yamlText.split("\n").map(commentHeaderLine), "# ---"];
}

/** {@link changedMetadataFrom}, with the baseline read out of a stashed header. */
export function changedJupyterMetadata(
  stashedHeader: string[],
  liveMetadata: Record<string, unknown>,
): Record<string, unknown> {
  const parts = splitStashedHeader(stashedHeader);
  if (!parts) {
    return {};
  }
  const baseline = selectJupyterMetadata(parseJupyterHeaderMetadata(parts.inner));
  return changedMetadataFrom(baseline, liveMetadata);
}

/**
 * {@link emitStashedHeaderCore} for a stashed `stash.header`: finds its
 * pre/open/inner/close envelope first (falling back to the H3-4e raw-cell
 * reassembly when the header has no complete `# ---` block), and short-circuits
 * to the stash verbatim when neither edit surface changed.
 */
export function emitStashedHeader(
  stashedHeader: string[],
  editedRawCell: string[] | null,
  kernelUpdates: Record<string, unknown>,
): string[] {
  const kernelChanged = Object.keys(kernelUpdates).length > 0;
  if (editedRawCell === null && !kernelChanged) {
    return stashedHeader;
  }
  const parts = splitStashedHeader(stashedHeader);
  if (!parts) {
    // No complete `# ---` block: nothing to rewrite surgically. Fall back to the
    // raw-cell reassembly (itself verbatim when there is no block).
    return editedRawCell !== null ? reassembleHeader(stashedHeader, editedRawCell) : stashedHeader;
  }
  return emitStashedHeaderCore(
    parts.pre,
    parts.open,
    parts.inner,
    parts.close,
    editedRawCell,
    kernelUpdates,
    PERCENT_CODEC,
  );
}
