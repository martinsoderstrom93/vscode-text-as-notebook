/**
 * Sanity-check that a parsed JSON value looks like an nbformat-v4 notebook
 * before handing it to serializePercent when converting an arbitrary `.ipynb`
 * from disk. An nbformat-3 file (`worksheets` wrapper, no
 * top-level `cells`) or an unrelated JSON file would otherwise convert
 * silently into a near-empty `.py` instead of failing with an actionable
 * message.
 */

export function validateNbformatJson(value: unknown): string | null {
  if (typeof value !== "object" || value === null) {
    return "not a JSON object";
  }
  const nbformat = (value as Record<string, unknown>).nbformat;
  if (nbformat !== 4) {
    return `unsupported nbformat version ${JSON.stringify(nbformat)} (this extension reads nbformat 4 only)`;
  }
  if (!Array.isArray((value as Record<string, unknown>).cells)) {
    return 'missing a top-level "cells" array';
  }
  return null;
}
