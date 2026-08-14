/**
 * Percent cell-marker grammar, per jupytext 1.19.4 (DoublePercentScriptCellReader):
 *
 *   start_code_re             = ^\s*#\s*%%(%*)\s(.*)$      (marker with options)
 *   alternative_start_code_re = ^\s*#\s*%%\s*$             (bare marker)
 *
 * Note `# %%foo` (no space after `%%`) is NOT a marker — it is an escaped
 * cell magic. jupytext's percent reader also accepts the legacy nbconvert
 * bare markers `# <codecell>` and `# In[ ]:` / `# In[5]:` (its
 * `alternative_start_code_re`, cell_reader.py) as code-cell boundaries; we
 * accept them on read and stash them verbatim so they save back unchanged
 * (H3-4d) — new cells are still written as `# %%` (decision #7).
 *
 * `parseMarker` returns the full option-line reading (cell type, cross-language
 * magic language, and remaining cell metadata) so that the H3 marker-metadata
 * features can reconstruct cell magics (4a) and honor JSON/flag metadata (4c).
 */

import { isActive, optionsToMetadata } from "./cellMetadata.js";
import type { CellType } from "./types.js";

const MARKER_WITH_OPTIONS_RE = /^\s*#\s*%%(%*)\s(.*)$/;
const BARE_MARKER_RE = /^\s*#\s*%%\s*$/;
// Legacy nbconvert markers, per jupytext's alternative_start_code_re. Always a
// bare code cell (no options), like a bare `# %%`.
const LEGACY_MARKER_RE = /^\s*#\s*(<codecell>|In\[[0-9 ]*\]:?)\s*$/;

export function isCellMarker(line: string): boolean {
  return MARKER_WITH_OPTIONS_RE.test(line) || BARE_MARKER_RE.test(line) || LEGACY_MARKER_RE.test(line);
}

/** Just the legacy nbconvert forms (`# <codecell>`, `# In[5]:`), not `# %%`. */
export function isLegacyMarker(line: string): boolean {
  return LEGACY_MARKER_RE.test(line);
}

export interface ParsedMarker {
  cellType: CellType;
  /** True when the type came from an explicit `[markdown]`/`[md]`/`[raw]` tag. */
  explicit: boolean;
  /** Cross-language cell-magic language declared via `language="…"`, if any. */
  language: string | null;
  /** Remaining jupyter cell metadata (magic_args, tags, run_control, …). */
  metadata: Record<string, unknown>;
}

/**
 * Read a marker line into its cell type, cross-language magic language, and
 * remaining cell metadata. Mirrors DoublePercentScriptCellReader's
 * metadata_and_language_from_option_line + the cell-type resolution in
 * find_cell_end.
 */
export function parseMarker(line: string): ParsedMarker {
  const match = MARKER_WITH_OPTIONS_RE.exec(line);
  if (!match) {
    // Bare marker (`# %%`): no options, always a code cell.
    return { cellType: "code", explicit: false, language: null, metadata: {} };
  }

  // Everything after the `%%` (jupytext slices there after uncommenting; the
  // leading indentation/`# ` before `%%` never affects the option text).
  const options = line.slice(line.indexOf("%%") + 2);
  const parsed = optionsToMetadata(options);
  const metadata = parsed.metadata;
  if (parsed.title !== undefined) metadata["title"] = parsed.title;
  if (parsed.cellDepth !== undefined) metadata["cell_depth"] = parsed.cellDepth;
  if (parsed.regionName !== undefined) metadata["region_name"] = parsed.regionName;

  const language = typeof metadata["language"] === "string" ? (metadata["language"] as string) : null;
  delete metadata["language"];

  let cellType: CellType;
  let explicit = false;
  if (parsed.cellType) {
    cellType = parsed.cellType;
    explicit = true;
  } else if (!isActive(metadata, "ipynb")) {
    // Inactive in the notebook => raw cell. jupytext drops an empty
    // `active=""` here (it is the writer's own no-op default for raw cells).
    if (metadata["active"] === "") {
      delete metadata["active"];
    }
    cellType = "raw";
  } else {
    cellType = "code";
  }

  return { cellType, explicit, language, metadata };
}

/**
 * The cell type declared on a marker line: `[markdown]` / `[md]` -> markdown,
 * `[raw]` -> raw, otherwise code (honoring the `active`/`run_control` grammar).
 */
export function cellTypeFromMarker(line: string): CellType {
  return parseMarker(line).cellType;
}

/** Canonical marker line for a cell type (decision: we always write `# %%`). */
export function canonicalMarker(cellType: CellType, indent = ""): string {
  switch (cellType) {
    case "markdown":
      return "# %% [markdown]";
    case "raw":
      return "# %% [raw]";
    case "code":
      return indent + "# %%";
  }
}
