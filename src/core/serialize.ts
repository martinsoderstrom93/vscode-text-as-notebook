/**
 * nbformat v4 notebook -> percent-format text.
 *
 * Mirrors jupytext 1.19.4's DoublePercentCellExporter: canonical `# %%`
 * markers (per project decision we only ever write the percent flavor),
 * `# `-commented markdown/raw bodies, magics escaped so the `.py` stays valid
 * Python, and one blank line between cells unless a cell's
 * `lines_to_next_cell` metadata says otherwise. Outputs and execution counts
 * are dropped — the format has nowhere to store them.
 *
 * Two write paths per cell:
 *
 *  1. Stash path — cells that came from `parsePercent` carry a
 *     `text_as_notebook` stash with the verbatim marker line. When the cell
 *     type still matches the marker, the body is re-encoded as the *exact
 *     inverse* of the read-side decommenting for that marker (same mode
 *     decision: active code / inactive code / cross-language magic /
 *     markdown / raw), which keeps unmodified round trips byte-identical.
 *  2. Reconstruction path — cells created fresh in a notebook UI (or whose
 *     type/magic line changed) get jupytext-canonical output: the marker is
 *     rebuilt from the cell metadata (title, [cell_type], key=value options),
 *     a leading `%%<lang>` cell magic becomes `language=`/`magic_args=`
 *     marker metadata, and the body is commented per jupytext's activity
 *     rules.
 */

import {
  cellLanguage,
  cellMagicLine,
  IGNORE_CELL_METADATA,
  isActive,
  isCellMagicLanguage,
  metadataToDoublePercentOptions,
  sameLanguage,
} from "./cellMetadata.js";
import {
  buildJupyterHeader,
  changedJupyterMetadata,
  emitStashedHeader,
  headerRawCellLines,
  splitStashedHeader,
} from "./header.js";
import { findHeaderCell, type SynthesizeHeaderOptions } from "./headerCore.js";
import { commentMagic } from "./magics.js";
import { parseMarker, type ParsedMarker } from "./marker.js";
import { sourceToLines, type CellMetadata, type Notebook, type NotebookCell } from "./types.js";

/** Options for {@link serializePercent}. */
export type SerializeOptions = SynthesizeHeaderOptions;

export function serializePercent(notebook: Notebook, options: SerializeOptions = {}): string {
  const stash = notebook.metadata?.text_as_notebook ?? {};
  const eol = stash.crlf ? "\r\n" : "\n";
  const bom = stash.bom ? "\uFEFF" : "";
  const out: string[] = [];

  const allCells = notebook.cells ?? [];

  // H3-4e: the leading raw cell peeled from non-jupyter YAML header content is
  // reproduced by the header, not emitted as a cell. Reproduce the header bytes
  // verbatim when that cell is unchanged; reassemble from it when it was edited.
  const headerParts = stash.header && splitStashedHeader(stash.header);
  const { cell: headerCell, edited: editedRawCell } = findHeaderCell(
    allCells,
    !!headerParts && headerRawCellLines(headerParts.inner).length > 0,
  );
  if (stash.header) {
    // Verbatim wins, except where a specific surface of the same header was
    // edited: the peeled raw cell (H3-4e) and/or the surfaced kernel metadata
    // during kernel-metadata write-back. emitStashedHeader reproduces the stash
    // byte-for-byte when neither changed, and surgically rewrites only what did.
    const kernelUpdates = changedJupyterMetadata(
      stash.header,
      (notebook.metadata ?? {}) as Record<string, unknown>,
    );
    out.push(...emitStashedHeader(stash.header, editedRawCell, kernelUpdates));
  } else if (options.synthesizeHeader) {
    // No stashed header (a fresh / converted notebook): build one from the
    // kernel metadata, followed by jupytext's single blank line. `null` when
    // there is nothing to carry — no header is written in that case.
    const synthesized = buildJupyterHeader((notebook.metadata ?? {}) as Record<string, unknown>);
    if (synthesized) {
      out.push(...synthesized, "");
    }
  }
  // The blank lines after the header go with it when it was deleted.
  if (!stash.header || out.length > 0) {
    out.push(...Array<string>(stash.header_blank_lines ?? 0).fill(""));
  }

  const cells = allCells.filter((cell) => cell !== headerCell);
  cells.forEach((cell, index) => {
    const isLast = index === cells.length - 1;
    out.push(...originalLines(cell, canonicalCellLines(cell, index === 0), isLast));

    const linesToNext = readLinesToNextCell(cell);
    // For the last cell, 1 means "just the final newline" (jupytext semantics).
    const blanks = isLast ? Math.max(0, linesToNext - 1) : Math.max(0, linesToNext);
    for (let i = 0; i < blanks; i++) {
      out.push("");
    }
  });

  if (out.length === 0) {
    return bom;
  }
  return bom + out.join(eol) + (stash.no_final_newline ? "" : eol);
}

function readLinesToNextCell(cell: NotebookCell): number {
  const value = cell.metadata?.lines_to_next_cell;
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 1;
}

/** Comment a markdown/raw (or inactive-code) body: `# ` prefix, bare `#` when empty. */
function commentLines(lines: string[]): string[] {
  return lines.map((line) => (line ? "# " + line : "#"));
}

/** The jupyter cell metadata, minus display state and our round-trip bookkeeping. */
function jupyterMetadata(metadata: CellMetadata | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(metadata ?? {})) {
    if (IGNORE_CELL_METADATA.has(key)) {
      continue;
    }
    out[key] = (metadata as Record<string, unknown>)[key];
  }
  return out;
}

/** Marker + body, collapsing an empty body to just the marker line. */
function emit(marker: string, body: string[]): string[] {
  if (body.length === 0 || (body.length === 1 && body[0] === "")) {
    return [marker];
  }
  return [marker, ...body];
}

/**
 * jupytext's markdown_to_text for a non-code cell that carries a `cell_marker`
 * (a triple-quote marker, jupytext #305 / H3-4b): wrap the body in the recorded
 * quotes instead of `# `-commenting it. Returns null when the metadata is not a
 * usable triple-quote marker (the caller then comments the body). Port of
 * cell_to_text.BaseCellExporter.markdown_to_text.
 */
function markdownToText(source: string[], cellMarker: unknown): string[] | null {
  if (typeof cellMarker !== "string") {
    return null;
  }
  let left: string;
  let right: string;
  if (cellMarker.includes(",")) {
    const comma = cellMarker.indexOf(",");
    left = cellMarker.slice(0, comma);
    right = cellMarker.slice(comma + 1);
  } else {
    left = cellMarker + "\n";
    const inner = cellMarker.startsWith("r") || cellMarker.startsWith("R") ? cellMarker.slice(1) : cellMarker;
    right = "\n" + inner;
  }

  const rightTriple = right.slice(-3);
  const symmetric = left.slice(0, 3) === rightTriple;
  const rawPrefixed = (left[0] === "r" || left[0] === "R") && left.slice(1, 4) === rightTriple;
  if (!((symmetric || rawPrefixed) && (rightTriple === '"""' || rightTriple === "'''"))) {
    return null;
  }

  // Markdown cells that contain a backslash must be encoded as raw strings.
  if (left[0] !== "r" && left[0] !== "R" && source.join("\n").includes("\\")) {
    left = "r" + left;
  }

  const body = source.length > 0 ? [...source] : [""];
  body[0] = left + body[0];
  body[body.length - 1] = body[body.length - 1] + right;
  // Split the marker's embedded newlines back into their own lines (keeps the
  // eol-join in serializePercent correct, incl. CRLF).
  return body.join("\n").split("\n");
}

/**
 * The lines to write for a cell: `lines` as serialized, or the ones that were on
 * disk when the cell is still what it was then.
 */
export function originalLines(cell: NotebookCell, lines: string[], isLast: boolean): string[] {
  const verbatim = cell.metadata?.text_as_notebook?.verbatim;
  const unchanged = verbatim?.written === lines.join("\n") && (isLast || !verbatim.unclosed);
  return unchanged ? verbatim.original.split("\n") : lines;
}

/** A cell's marker and body, not considering what they looked like on disk. */
export function canonicalCellLines(cell: NotebookCell, isFirst: boolean): string[] {
  const cellStash = cell.metadata?.text_as_notebook ?? {};
  const source = sourceToLines(cell.source);
  const cellType = cell.cell_type;
  const cellMarker = cell.metadata?.cell_marker;

  // Content that originally appeared before any marker stays marker-less,
  // but only as the first code cell — anywhere else it needs a marker.
  if (isFirst && cellStash.implicit && cellType === "code") {
    return commentMagic(source);
  }

  // Stash path: reproduce the original marker verbatim and invert the
  // read-side body transformation it implies.
  if (cellStash.marker !== undefined) {
    const parsed = parseMarker(cellStash.marker);
    if (parsed.cellType === cellType) {
      const body = stashInverseBody(parsed, cellType, source, cellMarker);
      if (body !== null) {
        return emit(cellStash.marker, body);
      }
    }
  }

  return reconstructedCellLines(cell, cellType, source);
}

/**
 * The exact inverse of parsePercent's body decommenting for a cell whose
 * marker (and hence mode) is unchanged. Returns null when the source no
 * longer matches what the marker implies (e.g. the `%%R` line of a
 * cross-language magic cell was edited away) — the caller then falls back to
 * reconstructing a canonical marker.
 */
function stashInverseBody(
  parsed: ParsedMarker,
  cellType: NotebookCell["cell_type"],
  source: string[],
  cellMarker: unknown,
): string[] | null {
  const meta = parsed.metadata;
  let body = source;

  // Cross-language cell magic (H3-4a): the marker's language/magic_args were
  // turned into a leading `%%<lang>` line on read; strip that exact line back
  // off. If it was edited, the marker no longer describes the cell.
  if (isCellMagicLanguage(parsed.language)) {
    if (body.length === 0 || body[0] !== cellMagicLine(parsed.language, meta["magic_args"])) {
      return null;
    }
    body = body.slice(1);
    return commentLines(body);
  }

  const activeRaw = cellType === "raw" && !parsed.explicit && isActive(meta, "py");
  if (activeRaw) {
    // Read kept the body verbatim except magic unescaping (comment = "").
    return commentMagic(body);
  }
  if (!isActive(meta, "py")) {
    // Inactive for .py (frozen cell, active="ipynb", …): plain `# ` comment.
    return commentLines(body);
  }
  if (cellType === "code") {
    return commentMagic(body);
  }
  // Markdown / raw: a triple-quote cell marker (H3-4b) wraps the body, otherwise
  // it is `# `-commented.
  return markdownToText(body, cellMarker) ?? commentLines(body);
}

/**
 * jupytext's DoublePercentCellExporter for cells without a usable stash:
 * canonical marker rebuilt from the cell metadata, body commented per the
 * cell's activity.
 */
function reconstructedCellLines(
  cell: NotebookCell,
  cellType: NotebookCell["cell_type"],
  source: string[],
): string[] {
  const meta = jupyterMetadata(cell.metadata);
  let body = source;

  // A leading `%%R` / `%%html` line is a cross-language cell magic (H3-4a):
  // strip it and carry it as language/magic_args marker metadata.
  let detectedLanguage: string | null = null;
  if (cellType === "code" || cellType === "raw") {
    const detected = cellLanguage(body);
    if (detected.matched) {
      detectedLanguage = detected.language;
      body = body.slice(1);
      if (detected.magicArgs) {
        meta["magic_args"] = detected.magicArgs;
      }
      meta["language"] = detected.language;
    }
  }

  // An empty active="" on a raw cell is the writer's own no-op default.
  if (cellType === "raw" && meta["active"] === "") {
    delete meta["active"];
  }

  // Raw cells with an explicit `active` scope are written as code-style cells
  // (scoped by the active option), everything else non-code gets `[cell_type]`.
  const tags = Array.isArray(meta["tags"]) ? (meta["tags"] as unknown[]) : [];
  const isCode =
    cellType === "code" ||
    (cellType === "raw" &&
      ("active" in meta || tags.some((t) => typeof t === "string" && t.startsWith("active-"))));
  if (!isCode) {
    meta["cell_type"] = cellType;
  }

  const effLang =
    detectedLanguage ?? (typeof meta["language"] === "string" ? (meta["language"] as string) : "python");
  const active = isActive(meta, "py", sameLanguage(effLang, "python"));

  // jupytext indents a code cell's marker to match its first content line.
  let indent = "";
  if (isCode && active && body.length > 0 && body[0]!.trim()) {
    indent = /^\s*/.exec(body[0]!)![0];
  }

  const options = metadataToDoublePercentOptions(meta);
  const core = options.startsWith("%") || !options ? "%%" + options : "%% " + options;
  const marker = indent + "# " + core;

  if (isCode && active) {
    return emit(marker, commentMagic(body));
  }
  // Markdown / raw: triple-quote wrap when the cell has a `cell_marker` (H3-4b),
  // else `# `-comment the body.
  return emit(marker, markdownToText(body, cell.metadata?.cell_marker) ?? commentLines(body));
}
