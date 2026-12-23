/**
 * Small user-facing message helpers shared across command modules.
 */

import * as vscode from "vscode";

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function showError(message: string): void {
  void vscode.window.showErrorMessage(`Text as Notebook: ${message}`);
}

export function basename(uri: vscode.Uri): string {
  return uri.path.split("/").pop() ?? uri.path;
}

export async function fileExists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}

/** Prompt before clobbering an existing file. True if it's fine to proceed. */
export async function confirmOverwrite(target: vscode.Uri): Promise<boolean> {
  if (!(await fileExists(target))) {
    return true;
  }
  const overwrite = "Overwrite";
  const choice = await vscode.window.showWarningMessage(
    `${basename(target)} already exists. Overwrite it?`,
    { modal: true },
    overwrite,
  );
  return choice === overwrite;
}

/**
 * A menu- or toolbar-contributed command may be invoked with a first argument
 * that is NOT a `vscode.Uri`: the notebook toolbar passes an editor-context
 * object, so a plain `uri ?? active…` fallback wrongly trusts it (the object is
 * truthy) and later reads `undefined` off `.scheme`. Trust the argument only
 * when it is actually a Uri; callers fall back to the active editor otherwise.
 */
export function commandArgUri(arg: unknown): vscode.Uri | undefined {
  return arg instanceof vscode.Uri ? arg : undefined;
}
