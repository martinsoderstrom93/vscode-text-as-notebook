/**
 * Extension-driven transcoder selection. The `pynb:` FileSystemProvider maps a
 * virtual URI back to the real file path and asks the core which transcoder to
 * use: percent (`.py`) or markdown (`.md`). Keeping the choice here — not in the
 * VS Code layer — keeps it `vscode`-free and unit-testable.
 */

import { parseMarkdown } from "./md/index.js";
import { serializeMarkdown } from "./md/index.js";
import { parsePercent } from "./parse.js";
import { serializePercent, type SerializeOptions } from "./serialize.js";
import type { Notebook } from "./types.js";

/** Does this path use the markdown format (`.md` or `.markdown`)? */
export function isMarkdownPath(path: string): boolean {
  return /\.(md|markdown)$/i.test(path);
}

/** Parse a text notebook by path extension: markdown for `.md`, else percent. */
export function parseTextNotebook(text: string, path: string): Notebook {
  return isMarkdownPath(path) ? parseMarkdown(text) : parsePercent(text);
}

/** Serialize a notebook by path extension: markdown for `.md`, else percent. */
export function serializeTextNotebook(notebook: Notebook, path: string, options: SerializeOptions = {}): string {
  return isMarkdownPath(path) ? serializeMarkdown(notebook, options) : serializePercent(notebook, options);
}
