/**
 * User-facing text for the foreign-convention detection UX, shared by the 2d
 * `convertToPercentMarkers` command and the on-open dialog. Kept free of
 * `vscode` imports so it stays
 * headless-testable — only strings in, strings out.
 */
import type { ConventionDetection, ForeignConvention } from "../core/index.js";

export const CONVENTION_LABEL: Record<ForeignConvention, string> = {
  databricks: "Databricks",
  "legacy-markers": "legacy (# In[n]:) marker",
  "light-markers": "jupytext-light (# +) marker",
};

/**
 * Just the "Detected X format (N cells)." headline — no per-detection notes.
 * Used by the on-open dialog, which keeps its prose lean and explains the
 * choices through its own buttons.
 */
export function conventionHeadline(detection: ConventionDetection): string {
  const cellWord = detection.cellCount === 1 ? "cell" : "cells";
  return `Detected ${CONVENTION_LABEL[detection.convention]} format (${detection.cellCount} ${cellWord}).`;
}

/**
 * The headline plus any per-detection notes (e.g. Databricks magics kept
 * commented). Used by the explicit 2d convert command, where disclosing those
 * caveats up front is worthwhile.
 */
export function describeDetection(detection: ConventionDetection): string {
  return [conventionHeadline(detection), ...detection.notes].join("\n\n");
}
