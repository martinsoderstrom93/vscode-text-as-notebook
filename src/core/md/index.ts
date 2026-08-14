/**
 * The markdown (`.md`) transcoder — jupytext's markdown format, ported to
 * TypeScript. Mirrors the percent core: `parseMarkdown` (text -> nbformat) and
 * `serializeMarkdown` (nbformat -> text), `vscode`-free and headless-testable.
 */

export { parseMarkdown } from "./parse.js";
export { serializeMarkdown, type SerializeMarkdownOptions } from "./serialize.js";
