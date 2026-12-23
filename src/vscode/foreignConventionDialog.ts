/**
 * On-open foreign-convention dialog.
 *
 * When a `.py` opened as a notebook uses a *foreign* cell convention we can
 * detect cheaply — Databricks, legacy `# In[n]:`, jupytext-light `# +` — offer
 * to normalize it to `# %%` before opening, so the user isn't surprised that
 * cells they add get written percent-style (decision #7: generation stays
 * percent-only). Detection + conversion already ship in
 * `src/core/foreignConventions.ts` (command 2d); this only fronts them.
 *
 * Policy (settled — see the planning doc, don't relitigate):
 *  - Plain markerless / already-percent scripts get **no** dialog — silent open
 *    is the documented safe behavior.
 *  - Convert is **in place**, the same code path as 2d (a parallel-file variant
 *    was explicitly deferred).
 *  - The dialog's only job is to not surprise the user; it never blocks opening
 *    except when the user themselves picks Cancel.
 */

import * as vscode from "vscode";
import {
  convertForeignConvention,
  detectForeignConvention,
} from "../core/index.js";
import { basename, errorText, showError } from "./messages.js";
import { conventionHeadline } from "./foreignConventionText.js";
import { decodeText, rewriteFile } from "./textFile.js";

/** Whether the open command should proceed to open `source` as a notebook. */
export type OpenDecision = "open" | "cancel";

/**
 * If `source` (a `.py` file on disk) uses a detectable foreign convention,
 * prompt Convert / Open as-is / Cancel and act on the choice; otherwise return
 * "open" with no dialog. A Convert failure is reported but still resolves to
 * "open" so the user isn't left with nothing (the file is untouched on failure).
 */
export async function resolveForeignConventionOnOpen(source: vscode.Uri): Promise<OpenDecision> {
  let bytes: Uint8Array;
  let text: string;
  try {
    bytes = await vscode.workspace.fs.readFile(source);
    text = decodeText(bytes, source);
  } catch {
    // Can't read it here — let the normal open/provider path surface the error.
    return "open";
  }

  const detection = detectForeignConvention(text);
  if (!detection) {
    return "open"; // markerless, already-percent, or unrecognized — open silently.
  }

  const convert = "Convert to # %%";
  const openAsIs = "Open as-is";
  const detail = [
    conventionHeadline(detection),
    "",
    `• ${convert} (recommended): rewrites ${basename(source)} in place with # %% cell ` +
      "markers, then opens it — so every cell shows separately.",
    `• ${openAsIs}: opens the file unchanged. Not all of this format's cell boundaries are ` +
      "recognized, so some cells may not show separately, and any new cells you add are saved as # %%.",
  ].join("\n");

  const choice = await vscode.window.showInformationMessage(
    `${basename(source)} uses a different cell-marker convention.`,
    { modal: true, detail },
    convert,
    openAsIs,
  );

  if (choice === undefined) {
    return "cancel"; // dismissed / Cancel — don't open.
  }
  if (choice === convert) {
    try {
      await rewriteFile(source, bytes, convertForeignConvention(text, detection.convention));
    } catch (err) {
      showError(`failed to convert ${source.fsPath}: ${errorText(err)} — opening it unchanged.`);
    }
  }
  return "open";
}
