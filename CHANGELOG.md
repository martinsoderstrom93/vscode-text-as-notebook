# Changelog

All notable changes to this project are documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.1.1]

Fixes for cases where a file could lose or change content. No new features.

### Opening and saving

- Files that are not UTF-8 are no longer opened or converted. Saving one used to replace letters such as å, ä and ö with `�`. The message explains how to save the file as UTF-8 first.
- A UTF-8 byte order mark is kept.
- Files that mix Windows and Unix line endings keep the ending of each line.
- A copied YAML header cell is written to the file instead of being dropped.
- Cells you did not edit keep their text, except that magics in `.py` files are still commented. Saving used to comment out code under a `# %% [markdown]` marker, and to rewrite or drop Markdown region markers and some code fences.
- Pressing Enter at the end of the YAML header cell no longer breaks the header, and deleting the cell removes it from the file.
- Saving no longer adds `vscode={"languageId": "python"}` to code cells in files whose header has a title and a kernel.
- Python such as `ls += [1]` is no longer saved as a comment, and an indented `files = !ls` is code again when the file is reopened.
- A notebook can be saved after its folder was deleted.
- **File > Save As** no longer writes plain text into an `.ipynb` file. Use **Save as .ipynb with Outputs** instead.

### Files edited outside VS Code

- An open notebook keeps following outside edits. It used to follow only the first one, and then used processor time until it was closed.

### Save as .ipynb with Outputs

- Saving again to an `.ipynb` that is still open no longer empties it.
- It can no longer overwrite the text file itself, and a failed save puts the previous file back.
- An `.ipynb` that is open with unsaved changes is refused.

### Converting

- **Convert Cell Markers to # %%** keeps text on a Databricks `# MAGIC %md` line, Markdown heading marks, and the titles and metadata of Jupytext `# +` markers. It no longer takes indented comments, table borders, text inside strings, or list items in a `# %%` file for markers.
- Files converted from the Jupytext light format now name the percent format in their header, so Jupytext reads them correctly.
- Converting an `.ipynb` to `.py` leaves notebook display and timing details out of the cell markers.
- Converting to `.ipynb` asks to save unsaved changes first instead of leaving them out.
- A file that changes on disk while a conversion question is open is left alone.

### Renaming

- A notebook with unsaved edits reopens under its new name with the edits still unsaved, like a text file. The question about moving them is gone. Answering it could overwrite newer changes, or delete another file that took the old name.

## [0.1.0]

Initial public release.

### Text notebooks

- Open `.py`, `.md`, and `.markdown` files as native VS Code notebooks.
- Python `# %%` markers start cells; language-tagged Markdown code fences create code cells.
- Files remain plain text. Text files and `.ipynb` files are not paired or synchronized.
- Opening a file normally still uses the text editor.
- Notebook outputs are temporary. Use **Save as .ipynb with Outputs** to keep them.

### Commands

- Open text files as notebooks or return notebooks to the text editor.
- Create new percent-format Python or Markdown notebooks.
- Convert between text notebooks and `.ipynb` files. Conversions create independent files and do not retain outputs when converting to text.
- Convert supported foreign Python cell markers to `# %%`.

### Jupytext compatibility

- Matches jupytext 1.19.4 for `py:percent` (`# %%` Python files) and `md`.
- Other Jupytext formats, including `py:light`, MyST Markdown, R Markdown, and Quarto, are not directly supported.
- The marker-conversion command can convert recognized `py:light`, Databricks, and legacy Jupyter Python markers to `py:percent`.

### Requirements and limitations

- Requires VS Code 1.90 or newer, the Jupyter extension, and a Jupyter kernel to run cells.
- The desktop VS Code app is supported. Browser-only `vscode.dev` and `github.dev` are not supported.
- macOS has CI coverage but has not been manually tested.

[0.1.1]: https://github.com/martinsoderstrom93/vscode-text-as-notebook/releases/tag/v0.1.1
[0.1.0]: https://github.com/martinsoderstrom93/vscode-text-as-notebook
