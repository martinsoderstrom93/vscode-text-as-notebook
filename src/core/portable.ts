/**
 * Strip this extension's internal round-trip bookkeeping from a notebook
 * before it is written to disk as a real, standalone `.ipynb` by conversion
 * commands.
 *
 * The `text_as_notebook` stash (see types.ts) exists only for the transient
 * bytes handed to the Jupyter serializer while a `pynb:` notebook is open —
 * it is never meant to leak into a real `.ipynb` a user might share, commit,
 * or reopen elsewhere. Jupytext-standard keys that a real jupytext pairing
 * would also store in ipynb metadata (`lines_to_next_cell`, `cell_marker`,
 * and anything else) are left untouched.
 */

import type { Notebook, NotebookCell, NotebookMetadata } from "./types.js";

export function toPortableNotebook(notebook: Notebook): Notebook {
  return {
    ...notebook,
    metadata: stripNotebookStash(notebook.metadata),
    cells: notebook.cells.map(stripCellStash),
  };
}

function stripNotebookStash(metadata: NotebookMetadata): NotebookMetadata {
  const { text_as_notebook: _stash, ...rest } = metadata;
  return rest;
}

function stripCellStash(cell: NotebookCell): NotebookCell {
  const { text_as_notebook: _stash, ...rest } = cell.metadata;
  return { ...cell, metadata: rest };
}
