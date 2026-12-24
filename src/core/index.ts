/**
 * Pure percent-text ⇄ nbformat-v4 transcoder core.
 *
 * No VS Code imports here — this module is the headless heart of the
 * extension and is exercised directly by the round-trip test suite.
 */

export { parsePercent } from "./parse.js";
export { serializePercent } from "./serialize.js";
export { parseMarkdown } from "./md/index.js";
export { serializeMarkdown, type SerializeMarkdownOptions } from "./md/index.js";
export {
  isMarkdownPath,
  parseTextNotebook,
  serializeTextNotebook,
} from "./dispatch.js";
export { isCellMarker, isLegacyMarker, cellTypeFromMarker, canonicalMarker } from "./marker.js";
export {
  detectForeignConvention,
  convertForeignConvention,
  type ForeignConvention,
  type ConventionDetection,
} from "./foreignConventions.js";
export { isMagic, commentMagic, uncommentMagic } from "./magics.js";
export { StringParser } from "./stringParser.js";
export { toPortableNotebook } from "./portable.js";
export { restoreLineEndings } from "./lineEndings.js";
export { validateNbformatJson } from "./nbformat.js";
export type {
  Notebook,
  NotebookCell,
  NotebookMetadata,
  CellMetadata,
  CellType,
  NotebookStash,
  CellStash,
} from "./types.js";
export { sourceToLines, linesToSource } from "./types.js";
