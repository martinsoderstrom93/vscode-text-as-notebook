/**
 * Pure decision + wording for the dual-editor hand-off.
 *
 * Kept vscode-free so the branch logic and the modal wording are unit-testable
 * headlessly (same split as renamePath.ts / foreignConventionText.ts). The
 * vscode glue that looks up tabs and drives the prompt lives in handoff.ts.
 */

/** What we know about the "other view" of the same on-disk file. */
export type CounterpartState = { open: boolean; dirty: boolean };

/**
 * - `proceed`     — nothing to hand off (counterpart not open); just open.
 * - `close`       — counterpart open and clean; close it, then open.
 * - `save-first`  — counterpart open and dirty; prompt to save before closing.
 */
export type HandoffPlan = "proceed" | "close" | "save-first";

/** Decide what to do with the counterpart editor before opening the other view. */
export function planHandoff(state: CounterpartState): HandoffPlan {
  if (!state.open) {
    return "proceed";
  }
  return state.dirty ? "save-first" : "close";
}

/**
 * The modal shown when the counterpart has unsaved changes. `opening` names the
 * view the user is switching *to*, so the message reads as a hand-off ("save
 * the text edits before I open the notebook") rather than two rival files.
 */
export function unsavedCounterpartPrompt(name: string, opening: "notebook" | "text"): string {
  const from = opening === "notebook" ? "text editor" : "notebook editor";
  const to = opening === "notebook" ? "a notebook" : "text";
  return `${name} has unsaved changes in its ${from}. Save them before opening it as ${to}?`;
}
