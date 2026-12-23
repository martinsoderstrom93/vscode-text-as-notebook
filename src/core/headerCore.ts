/**
 * Shared core of the percent (`header.ts`) and markdown (`md/header.ts`)
 * `jupyter:`-header machinery. The two formats' header handling is otherwise
 * identical — they differ only in the line codec (percent's header lines are
 * `# `-commented, markdown's are plain) and the shape of the bytes around the
 * `jupyter:` block (percent allows leading `pre` lines before its `# ---`
 * delimiter; markdown's header is always the file's first line).
 */

import { parse as parseYaml, parseDocument } from "yaml";
import { sourceToLines, type NotebookCell } from "./types.js";

/** A lone `jupyter:` key line, already uncommented. */
const JUPYTER_KEY_RE = /^jupyter\s*:\s*$/;
/** An uncommented `---` delimiter (inside a raw cell's source). */
const HEADER_DELIM_RE = /^---\s*$/;

/** Converts a format's on-disk header lines to/from their plain-YAML form. */
export interface HeaderLineCodec {
  uncomment(line: string): string;
  comment(line: string): string;
}

/** Order-insensitive deep equality for the JSON-shaped metadata values (#7). */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((x, i) => deepEqual(x, b[i]))
    );
  }
  const ak = Object.keys(a as Record<string, unknown>);
  const bk = Object.keys(b as Record<string, unknown>);
  return (
    ak.length === bk.length &&
    ak.every(
      (k) =>
        Object.prototype.hasOwnProperty.call(b, k) &&
        deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
    )
  );
}

/**
 * Split a header block's inner lines into the `jupyter:` section and the
 * rest, mirroring jupytext's `header_to_metadata_and_cell` in_jupyter
 * toggling: `jupyter:` opens the section; any non-blank line that is not
 * indented closes it. Both lists are returned as the original (possibly
 * commented) lines.
 */
export function splitHeaderInnerWith(
  inner: string[],
  codec: HeaderLineCodec,
): { nonJupyter: string[]; jupyter: string[] } {
  const nonJupyter: string[] = [];
  const jupyter: string[] = [];
  let inJupyter = false;
  for (const raw of inner) {
    const line = codec.uncomment(raw);
    if (JUPYTER_KEY_RE.test(line)) {
      inJupyter = true;
    } else if (line && !/^\s/.test(line)) {
      inJupyter = false;
    }
    (inJupyter ? jupyter : nonJupyter).push(raw);
  }
  return { nonJupyter, jupyter };
}

/**
 * Parse a `jupyter:` section's lines into its mapping, returning `{}` when it
 * is absent or does not parse to a mapping. Best-effort — the verbatim header
 * stash stays the source of truth for serialization.
 */
export function parseJupyterSectionWith(
  jupyterLines: string[],
  codec: HeaderLineCodec,
): Record<string, unknown> {
  if (jupyterLines.length === 0) {
    return {};
  }
  let doc: unknown;
  try {
    doc = parseYaml(jupyterLines.map(codec.uncomment).join("\n"));
  } catch {
    return {};
  }
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) {
    return {};
  }
  const jup = (doc as Record<string, unknown>)["jupyter"];
  if (jup === null || typeof jup !== "object" || Array.isArray(jup)) {
    return {};
  }
  return jup as Record<string, unknown>;
}

/** The notebook-level metadata keys written to the `jupyter:` header section.
 * Jupytext restores more metadata, but the extension persists the kernel choice
 * and its language. */
const JUPYTER_METADATA_KEYS = ["kernelspec", "language_info"] as const;

/**
 * Pick the #7 metadata keys (`kernelspec`/`language_info`) out of a parsed
 * `jupyter:` section, dropping absent ones. Used to surface a header's kernel
 * choice onto notebook metadata on read.
 */
export function selectJupyterMetadata(jupyter: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of JUPYTER_METADATA_KEYS) {
    if (jupyter[key] !== undefined && jupyter[key] !== null) {
      out[key] = jupyter[key];
    }
  }
  return out;
}

/**
 * Replace the contiguous `jupyter:` run inside a header's inner block with
 * `newJupyter`, keeping every other inner line exactly in place — the
 * diff-locality guarantee for an in-UI kernel change on an otherwise-unedited
 * header. Mirrors the in_jupyter classification of {@link splitHeaderInnerWith}.
 */
export function spliceJupyterSectionWith(
  inner: string[],
  newJupyter: string[],
  codec: HeaderLineCodec,
): string[] {
  let start = -1;
  let end = -1;
  let inJupyter = false;
  inner.forEach((raw, i) => {
    const line = codec.uncomment(raw);
    if (JUPYTER_KEY_RE.test(line)) {
      inJupyter = true;
      if (start < 0) {
        start = i;
      }
    } else if (line && !/^\s/.test(line)) {
      inJupyter = false;
    }
    if (inJupyter) {
      end = i + 1;
    }
  });
  if (start < 0) {
    return inner;
  }
  return [...inner.slice(0, start), ...newJupyter, ...inner.slice(end)];
}

/**
 * Re-emit a header's commented `jupyter:` section with the given keys updated,
 * preserving the comments and formatting of every untouched sibling (crucially
 * a `jupyter.jupytext:` config block). Uncomment → `parseDocument` → `setIn`
 * (which replaces only the target node) → `toString` → re-comment. `lineWidth:
 * 0` disables YAML folding so a long value can't wrap into an
 * un-round-trippable multi-line scalar.
 */
export function rewriteJupyterSectionWith(
  jupyterLines: string[],
  updates: Record<string, unknown>,
  codec: HeaderLineCodec,
): string[] {
  const doc = parseDocument(jupyterLines.map(codec.uncomment).join("\n"));
  for (const [key, value] of Object.entries(updates)) {
    doc.setIn(["jupyter", key], value);
  }
  return doc
    .toString({ lineWidth: 0 })
    .replace(/\n$/, "")
    .split("\n")
    .map(codec.comment);
}

/**
 * The `kernelspec`/`language_info` keys whose live
 * notebook value differs from `baseline` (the metadata recorded in a stashed
 * header's `jupyter:` section). Empty when nothing changed — and empty by two
 * guards: only keys already present in `baseline` are considered (**update,
 * never inject**: a headerless / kernelspec-less file never grows one on a
 * live save), and callers pass an empty baseline when the jupyter section
 * didn't parse (invalid-YAML 4e headers stay verbatim forever). A pure round
 * trip never mutates kernel metadata, so every corpus file returns `{}` here —
 * the byte-identity gate is untouched.
 */
export function changedMetadataFrom(
  baseline: Record<string, unknown>,
  liveMetadata: Record<string, unknown>,
): Record<string, unknown> {
  const live = selectJupyterMetadata(liveMetadata);
  const updates: Record<string, unknown> = {};
  for (const key of Object.keys(baseline)) {
    if (key in live && !deepEqual(baseline[key], live[key])) {
      updates[key] = live[key];
    }
  }
  return updates;
}

/**
 * Emit the header lines for a serialize where a verbatim header stash exists,
 * honoring two independent edits of the same header: the peeled raw cell
 * (H3-4e) and the surfaced kernel metadata (#7). `pre`/`open`/`inner`/`close`
 * are the header's envelope (percent carries leading `pre` lines — a shebang,
 * a coding declaration — before its `# ---`; markdown's header is always the
 * file's first line, so `pre` is empty). `editedRawCell` is the edited
 * content of the raw cell without its `---` lines (empty when the cell was
 * deleted), or `null` when unchanged; `kernelUpdates` is the
 * changed-key map from {@link changedMetadataFrom} (empty = no kernel change).
 * Callers only invoke this once they know at least one of the two changed —
 * with both empty they return the stash verbatim without composing this.
 */
export function emitStashedHeaderCore(
  pre: string[],
  open: string,
  inner: string[],
  close: string,
  editedRawCell: string[] | null,
  kernelUpdates: Record<string, unknown>,
  codec: HeaderLineCodec,
): string[] {
  const kernelChanged = Object.keys(kernelUpdates).length > 0;
  const { jupyter } = splitHeaderInnerWith(inner, codec);
  const newJupyter = kernelChanged ? rewriteJupyterSectionWith(jupyter, kernelUpdates, codec) : jupyter;

  if (editedRawCell === null) {
    // Header raw cell unchanged: keep pre/delimiters/non-jupyter lines verbatim,
    // swapping only the jupyter section in its original position.
    return [...pre, open, ...spliceJupyterSectionWith(inner, newJupyter, codec), close];
  }
  // Raw cell edited (± kernel changed): jupytext-style reassembly — edited
  // non-jupyter content first, then the (possibly rewritten) jupyter section
  // last. For a file whose `jupyter:` block was not last this reorders it (the
  // matches jupytext's canonical output).
  const newInner = [...editedRawCell.map(codec.comment), ...newJupyter];
  return newInner.length > 0 ? [...pre, open, ...newInner, close] : pre;
}

/** Options shared by {@link serializePercent} and {@link serializeMarkdown}. */
export interface SynthesizeHeaderOptions {
  /**
   * When the notebook has no verbatim header stash but carries
   * `kernelspec`/`language_info` metadata, synthesize a jupytext-style
   * `jupyter:` header to preserve the kernel choice. Off by default so the
   * live `pynb:` save path never injects a header into a file that lacked one
   * — only the .ipynb->.py / .ipynb->.md conversion commands opt in.
   */
  synthesizeHeader?: boolean;
}

/**
 * Find the raw cell that stands for the header's non-`jupyter:` content.
 * `edited` is that content now: `null` when unchanged, empty when the cell was
 * deleted. Like jupytext, only a raw cell that is one block between `---` lines
 * is a header; anything else is written as an ordinary cell, so that no text is
 * lost and the rest of the header stays valid.
 */
export function findHeaderCell(
  cells: NotebookCell[],
  hadContent: boolean,
): { cell: NotebookCell | undefined; edited: string[] | null } {
  if (!hadContent) {
    return { cell: undefined, edited: null };
  }
  // Only one cell: a copy carries the same stash, and is an ordinary raw cell.
  // Cutting and pasting the cell drops the stash, so look at the first cell too.
  const cell = cells.find((c) => c.metadata?.text_as_notebook?.from_header) ?? cells[0];
  if (cell?.cell_type !== "raw") {
    return { cell: undefined, edited: [] };
  }
  if (headerCellUnchanged(cell)) {
    return { cell, edited: null };
  }
  const lines = sourceToLines(cell.source).join("\n").trim().split("\n");
  const isBlock = lines.length >= 2 && HEADER_DELIM_RE.test(lines[0]!) && HEADER_DELIM_RE.test(lines[lines.length - 1]!);
  return isBlock ? { cell, edited: lines.slice(1, -1) } : { cell: undefined, edited: [] };
}

/** Is a peeled header raw cell (H3-4e) unchanged since it was read? */
function headerCellUnchanged(cell: NotebookCell): boolean {
  const original = cell.metadata?.text_as_notebook?.header_source;
  return typeof original === "string" && sourceToLines(cell.source).join("\n") === original;
}
