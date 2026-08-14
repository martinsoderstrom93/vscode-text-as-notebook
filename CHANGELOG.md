# Changelog

All notable changes to this project are documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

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

[0.1.0]: https://github.com/martinsoderstrom93/vscode-text-as-notebook
