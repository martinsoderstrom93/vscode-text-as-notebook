/**
 * Markdown-format text -> nbformat v4 notebook.
 *
 * Faithful port of jupytext 1.19.4's MarkdownCellReader (`cell_reader.py`) and
 * the markdown branch of TextNotebookConverter.reads (`jupytext.py`), for
 * format version 1.3. The reader is deliberately stateful, mirroring the
 * upstream class, because the write-side region-protection check (see
 * serialize.ts) re-runs exactly this reader over a single cell's source.
 *
 * Markdown is the default: prose becomes markdown cells split on blank-line
 * boundaries; a fence whose info string is a known Jupyter language becomes a
 * code cell; `<!-- #region -->` / `<!-- #raw -->` HTML comments delimit
 * metadata-bearing markdown cells and raw cells. Untagged or foreign-language
 * fences stay *inside* markdown. There is no magic escaping and no `#`
 * commenting — `extract_content` is the identity for `.md`.
 */

import { isActive, JUPYTER_LANGUAGES, textToMetadata, usualLanguageName } from "../cellMetadata.js";
import { StringParser } from "../stringParser.js";
import {
  linesToSource,
  type CellMetadata,
  type CellType,
  type Notebook,
  type NotebookCell,
  type NotebookMetadata,
  type NotebookStash,
} from "../types.js";
import {
  BLANK_RE,
  DEFAULT_END_CODE_RE,
  defaultLanguageFromMetadata,
  endCodeRe,
  isJupyterFenceLanguage,
  mainLanguageFromMetadata,
  matchCodeFence,
  NON_JUPYTER_CODE_RE,
  START_CODE_RE,
  START_REGION_RE,
} from "./format.js";
import { parseMarkdownHeader } from "./header.js";
import { markdownCellText } from "./serialize.js";

/** One cell read from markdown text: the cell and the index of the next line. */
export interface ReadResult {
  cell: NotebookCell;
  /** How many lines the cell itself takes up, without the blank lines after it. */
  length: number;
  /** A region or code fence that is never closed, so it runs to the end. */
  unclosed: boolean;
  pos: number;
}

/**
 * Read a single markdown cell from `lines` (no header handling). Used by the
 * serializer's region-protection check, which re-reads a cell's own source to
 * decide whether it must be wrapped in `<!-- #region -->` — the exact
 * `self.cell_reader(...).read(self.source)` call in jupytext's exporter.
 */
export function readMarkdownCell(lines: string[]): ReadResult {
  return new MarkdownCellReader().read(lines);
}

/** Port of jupytext's MarkdownCellReader for the `.md` format (version 1.3). */
class MarkdownCellReader {
  private metadata: Record<string, unknown> | null = null;
  private language: string | null = null;
  private cellType: CellType = "code";
  private explicitEoc = false;
  private inRegion = false;
  private endRegionRe: RegExp | null = null;
  private endCodeRe: RegExp = DEFAULT_END_CODE_RE;
  private linesToNextCell = 1;
  private content: string[] = [];
  private length = 0;
  private unclosed = false;

  /** Read one cell from `lines`; return the cell and the index of the next. */
  read(lines: string[]): ReadResult {
    this.metadataAndLanguageFromOptionLine(lines[0]!);
    if (this.metadata && "language" in this.metadata) {
      this.language = this.metadata["language"] as string;
      delete this.metadata["language"];
    }

    const posNextCell = this.findCellContent(lines);

    const metadata: Record<string, unknown> = this.metadata ?? {};
    if (this.linesToNextCell !== 1) {
      metadata["lines_to_next_cell"] = this.linesToNextCell;
    }
    if (this.language) {
      metadata["language"] = this.language;
    }

    const cell: NotebookCell = {
      cell_type: this.cellType,
      source: linesToSource(this.content),
      metadata: metadata as CellMetadata,
    };
    if (this.cellType === "code") {
      cell.outputs = [];
      cell.execution_count = null;
    }
    return { cell, length: this.length, unclosed: this.unclosed, pos: posNextCell };
  }

  private metadataAndLanguageFromOptionLine(line: string): void {
    const region = START_REGION_RE.exec(line);
    if (region) {
      this.inRegion = true;
      const regionName = region[1]!;
      const rest = region[2]!;
      this.endRegionRe = new RegExp("^<!--\\s*#end" + regionName + "\\s*-->\\s*$");
      const [title, metadata] = textToMetadata(rest, true);
      this.metadata = metadata;
      this.cellType = regionName === "raw" ? "raw" : "markdown";
      if (title) {
        this.metadata["title"] = title;
      }
      if (regionName === "markdown" || regionName === "md") {
        this.metadata["region_name"] = regionName;
      }
      return;
    }
    if (START_CODE_RE.test(line)) {
      const [language, metadata] = this.optionsToMetadata(line);
      this.language = language;
      this.metadata = metadata;
      // A `.noeval` attribute marks a plain markdown code sample (#347).
      if (".noeval" in metadata && metadata[".noeval"] === null) {
        this.cellType = "markdown";
        this.metadata = {};
        this.language = null;
      }
    }
  }

  /** Port of options_to_metadata for a matched code fence. */
  private optionsToMetadata(line: string): [string | null, Record<string, unknown>] {
    const fence = matchCodeFence(line)!;
    this.endCodeRe = endCodeRe(fence.extraBackticks);
    // jupytext joins (space, language, rest) — reproduce that exactly. (It also
    // tracks cell_metadata_json here to pick the JSON option form on write; no
    // vendored md file exercises that form, so we keep the key=value writer.)
    const options = ["", fence.language, fence.rest].join(" ");
    return textToMetadata(options);
  }

  private findCellContent(lines: string[]): number {
    const [cellEndMarkerIn, nextCellStartIn, explicitEoc] = this.findCellEnd(lines);
    let cellEndMarker = cellEndMarkerIn;
    let nextCellStart = nextCellStartIn;
    this.explicitEoc = explicitEoc;

    let cellStart: number;
    if (this.metadata === null) {
      cellStart = 0;
      this.metadata = {};
    } else {
      cellStart = 1;
    }

    // extract_content is the identity for `.md` (comment == "", no magic
    // escaping, no doxygen), so the cell source is these lines verbatim.
    this.content = lines.slice(cellStart, cellEndMarker);

    // Inactive code cell -> raw; a code chunk with no language -> markdown
    // (dead for v1.3, where a code fence always carries a language, but kept
    // for faithfulness).
    if (this.cellType === "code") {
      if (!isActive(this.metadata, "ipynb")) {
        if (this.metadata["active"] === "") {
          delete this.metadata["active"];
        }
        this.cellType = "raw";
      } else if (!this.language) {
        this.cellType = "markdown";
        this.explicitEoc = false;
        cellEndMarker += 1;
        this.content = lines.slice(0, cellEndMarker);
      }
    }

    // Consume trailing blank line(s) so they are not re-read as the next cell.
    if (
      nextCellStart + 1 < lines.length &&
      BLANK_RE.test(lines[nextCellStart]!) &&
      !BLANK_RE.test(lines[nextCellStart + 1]!)
    ) {
      nextCellStart += 1;
    } else if (
      this.explicitEoc &&
      nextCellStart + 2 < lines.length &&
      BLANK_RE.test(lines[nextCellStart]!) &&
      BLANK_RE.test(lines[nextCellStart + 1]!) &&
      !BLANK_RE.test(lines[nextCellStart + 2]!)
    ) {
      nextCellStart += 2;
    }

    const delimited = this.inRegion || this.cellType !== "markdown";
    this.length = cellEndMarker + (this.explicitEoc && delimited ? 1 : 0);
    this.unclosed = delimited && !this.explicitEoc;
    this.linesToNextCell = countLinesToNextCell(
      cellEndMarker,
      nextCellStart,
      lines.length,
      this.explicitEoc,
    );
    return nextCellStart;
  }

  /** Port of MarkdownCellReader.find_cell_end: [cellEndMarker, nextCellStart, explicitEoc]. */
  private findCellEnd(lines: string[]): [number, number, boolean] {
    if (this.inRegion) {
      for (let i = 0; i < lines.length; i++) {
        if (this.endRegionRe!.test(lines[i]!)) {
          return [i, i + 1, true];
        }
      }
    } else if (this.metadata === null) {
      // Default markdown: split on (the last of) two consecutive blank lines,
      // a jupyter-language fence, or a region start — but never inside an
      // explicit or indented code block.
      this.cellType = "markdown";
      let prevBlank = 0;
      let inExplicitCodeBlock = false;
      let inIndentedCodeBlock = false;

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        if (inExplicitCodeBlock && this.endCodeRe.test(line)) {
          inExplicitCodeBlock = false;
          continue;
        }
        if (prevBlank && line.startsWith("    ") && !BLANK_RE.test(line)) {
          inIndentedCodeBlock = true;
          prevBlank = 0;
          continue;
        }
        if (inIndentedCodeBlock && !BLANK_RE.test(line) && !line.startsWith("    ")) {
          inIndentedCodeBlock = false;
        }
        if (inIndentedCodeBlock || inExplicitCodeBlock) {
          continue;
        }

        if (START_REGION_RE.test(line)) {
          return i > 1 && prevBlank ? [i - 1, i, false] : [i, i, false];
        }

        const fence = matchCodeFence(line);
        if (fence) {
          // A jupyter-language fence ends the markdown cell; a `.noeval`
          // sample does not (#347).
          const [, metadata] = this.optionsToMetadata(line);
          const isSample = ".noeval" in metadata && metadata[".noeval"] === null;
          if (!isJupyterFenceLanguage(fence.language) || isSample) {
            inExplicitCodeBlock = true;
            prevBlank = 0;
            continue;
          }
          return i > 1 && prevBlank ? [i - 1, i, false] : [i, i, false];
        }
        if (line.startsWith("```{")) {
          inExplicitCodeBlock = true;
          prevBlank = 0;
          continue;
        }
        if (NON_JUPYTER_CODE_RE.test(line)) {
          if (prevBlank >= 2) {
            return [i - 2, i, true];
          }
          inExplicitCodeBlock = true;
          prevBlank = 0;
          continue;
        }

        if (BLANK_RE.test(line)) {
          prevBlank += 1;
        } else if (prevBlank >= 2) {
          return [i - 2, i, true];
        } else {
          prevBlank = 0;
        }
      }
    } else {
      // Code cell: end at the closing fence, skipping fences inside strings.
      // The shared Python StringParser is a safe superset here — no vendored md
      // file carries a triple-quote-opening fence inside a non-Python code cell.
      this.cellType = "code";
      const parser = new StringParser();
      for (let i = 0; i < lines.length; i++) {
        if (i === 0) {
          continue;
        }
        if (parser.isQuoted()) {
          parser.readLine(lines[i]!);
          continue;
        }
        parser.readLine(lines[i]!);
        if (this.endCodeRe.test(lines[i]!)) {
          return [i, i + 1, true];
        }
      }
    }
    return [lines.length, lines.length, false];
  }
}

/** Port of count_lines_to_next_cell. */
function countLinesToNextCell(
  cellEndMarker: number,
  nextCellStart: number,
  total: number,
  explicitEoc: boolean,
): number {
  if (cellEndMarker < total) {
    let value = nextCellStart - cellEndMarker;
    if (explicitEoc) {
      value -= 1;
    }
    if (nextCellStart >= total) {
      value += 1;
    }
    return value;
  }
  return 1;
}

/**
 * Notebook-level cross-language handling — a faithful port of jupytext's
 * `set_main_and_cell_language` (`languages.py`).
 *
 * First it resolves the notebook's main language: `jupytext.main_language` or
 * `kernelspec.language` when the header declared one, otherwise the majority
 * fence language across the cells (jupytext seeds the tally with `python: 0.5`,
 * so python wins ties and an empty notebook stays python). When no kernelspec
 * language is set — the headerless case — the inferred language is recorded back
 * as `jupytext.main_language` so the write side re-emits bare fences in it
 * (without this, a headerless all-```` ```R ```` file would round-trip through
 * python and gain a spurious `%%R` line on every code cell; #12).
 *
 * Then, per cell: a code cell whose fence language is not the main language gets
 * its `%%<lang>` cell-magic line prepended back onto its source (`#!<lang>` when
 * the main language is C#); a same-language cell drops its `language` metadata.
 * Mirrors the percent reader's marker-magic rebuild.
 */
function setMainAndCellLanguage(metadata: NotebookMetadata, cells: NotebookCell[]): void {
  let mainLanguage = defaultLanguageFromMetadata(metadata);
  if (mainLanguage === null) {
    // Majority vote, jupytext-style: python is seeded at 0.5 (tie-breaker), each
    // code cell's fence language adds 1, first-inserted wins an exact tie.
    const languages = new Map<string, number>([["python", 0.5]]);
    for (const cell of cells) {
      const meta = cell.metadata as Record<string, unknown>;
      if (typeof meta["language"] === "string") {
        const language = usualLanguageName(meta["language"]);
        languages.set(language, (languages.get(language) ?? 0) + 1);
      }
    }
    mainLanguage = maxByValue(languages);
  }

  // Save the inferred main language when the kernelspec declares none — so a
  // headerless file's language survives the round trip (jupytext writes this key
  // too). Never grows a header on its own: serialize only emits one from a
  // verbatim stash or the opt-in synthesize path.
  const kernelspec = metadata["kernelspec"];
  const kernelHasLanguage =
    !!kernelspec && typeof kernelspec === "object" && "language" in kernelspec;
  if (!kernelHasLanguage && cells.length > 0) {
    const jupytext = (metadata["jupytext"] as Record<string, unknown> | undefined) ?? {};
    jupytext["main_language"] = mainLanguage;
    metadata["jupytext"] = jupytext;
  }

  for (const cell of cells) {
    const meta = cell.metadata as Record<string, unknown>;
    if (typeof meta["language"] !== "string") {
      continue;
    }
    const language = meta["language"] as string;
    if (language === mainLanguage) {
      delete meta["language"];
      continue;
    }
    if (usualLanguageName(language) === mainLanguage) {
      continue;
    }
    if (JUPYTER_LANGUAGES.has(language)) {
      delete meta["language"];
      const magic = mainLanguage === "csharp" ? "#!" : "%%";
      const magicArgs = meta["magic_args"];
      delete meta["magic_args"];
      const magicLine =
        typeof magicArgs === "string" && magicArgs !== ""
          ? `${magic}${language} ${magicArgs}`
          : `${magic}${language}`;
      const src = sourceLines(cell.source);
      cell.source = linesToSource([magicLine, ...src]);
    }
  }
}

/** The key with the strictly-greatest value; ties go to the first inserted. */
function maxByValue(values: Map<string, number>): string {
  let bestKey: string | null = null;
  let bestValue = -Infinity;
  for (const [key, value] of values) {
    if (value > bestValue) {
      bestValue = value;
      bestKey = key;
    }
  }
  return bestKey!;
}

function sourceLines(source: string | string[]): string[] {
  const text = Array.isArray(source) ? source.join("") : source;
  return text === "" ? [""] : text.split("\n");
}

export function parseMarkdown(text: string): Notebook {
  const stash: NotebookStash = {};

  if (text.startsWith("\uFEFF")) {
    stash.bom = true;
    text = text.slice(1);
  }
  if (text.includes("\r\n")) {
    stash.crlf = true;
    text = text.replaceAll("\r\n", "\n");
  }
  if (text !== "" && !text.endsWith("\n")) {
    stash.no_final_newline = true;
  }

  let lines = text.split("\n");
  if (!stash.no_final_newline) {
    lines.pop(); // drop the empty string after the final newline
  }

  const cells: NotebookCell[] = [];
  const originals: { original: string; unclosed?: boolean }[] = [];
  const metadata: NotebookMetadata = {};

  const header = parseMarkdownHeader(lines);
  if (header) {
    stash.header = header.headerLines;
    if (header.headerBlankLines > 0) {
      stash.header_blank_lines = header.headerBlankLines;
    }
    Object.assign(metadata, header.jupyterMetadata);
    if (header.rawCellSource) {
      cells.push({
        cell_type: "raw",
        source: linesToSource(header.rawCellSource),
        metadata: {
          text_as_notebook: {
            from_header: true,
            header_source: header.rawCellSource.join("\n"),
          },
        },
      });
    }
    lines = lines.slice(header.pos);
  }

  while (lines.length > 0) {
    const { cell, length, unclosed, pos } = new MarkdownCellReader().read(lines);
    cells.push(cell);
    originals.push({ original: lines.slice(0, length).join("\n"), ...(unclosed ? { unclosed } : {}) });
    if (pos <= 0) {
      throw new Error("markdown parse stuck at: " + lines.slice(0, 3).join("\\n"));
    }
    lines = lines.slice(pos);
  }

  setMainAndCellLanguage(metadata, cells);

  const language = mainLanguageFromMetadata(metadata);
  cells.slice(cells.length - originals.length).forEach((cell, i) => {
    const written = markdownCellText(cell, language).join("\n");
    if (written !== originals[i]!.original) {
      cell.metadata.text_as_notebook = { verbatim: { written, ...originals[i]! } };
    }
  });

  if (Object.keys(stash).length > 0) {
    metadata.text_as_notebook = stash;
  }

  return { nbformat: 4, nbformat_minor: 5, metadata, cells };
}
