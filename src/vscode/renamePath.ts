/**
 * Pure path-remapping for the `onDidRenameFiles` retarget. Kept free of
 * `vscode` imports so it stays headless-testable —
 * the VS Code glue lives in `renameHandler.ts`.
 *
 * Given the real (`file:`) fs-path backing an open `pynb:` notebook and a
 * single old/new rename pair, return the notebook's new real fs-path, or
 * `undefined` when the rename doesn't affect it. Handles both a direct file
 * rename and a folder rename (the notebook's file lives *inside* the renamed
 * directory). Case-only renames are out of scope — the provider is
 * `isCaseSensitive: true` and that's folded into the Part 4 Windows pass — so
 * an exact-string compare is correct here.
 */
export function remapRenamedRealPath(
  realFsPath: string,
  oldFsPath: string,
  newFsPath: string,
): string | undefined {
  if (realFsPath === oldFsPath) return newFsPath;
  // Folder rename: match `<old>/…` under either separator so `/a/b` moving to
  // `/a/c` remaps `/a/b/nb.py` but never a sibling like `/a/bxyz/nb.py`.
  for (const sep of ["/", "\\"]) {
    const prefix = oldFsPath + sep;
    if (realFsPath.startsWith(prefix)) {
      return newFsPath + sep + realFsPath.slice(prefix.length);
    }
  }
  return undefined;
}
