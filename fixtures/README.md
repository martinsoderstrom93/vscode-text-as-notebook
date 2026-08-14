# Round-trip test files

A **corpus** is a collection of test files. These percent-format files must make a
**round trip** through `parsePercent` → `serializePercent`: reading and then writing them must
produce **byte-identical** output, meaning exactly the same file contents. The check is enforced by
`tests/core/roundtrip.test.ts`. It keeps this TypeScript converter in step with
[jupytext](https://github.com/mwouts/jupytext)'s percent format.

`tests/core/roundtrip.test.ts` globs two directories:

- `fixtures/percent/` — hand-written test files based on the jupytext 1.19.4 source
  rules (`cell_reader.py`, `cell_to_text.py`, `magics.py`, `header.py`), each run
  in LF, CRLF, and no-final-newline variants.
- `fixtures/jupytext-corpus/` — a curated subset of jupytext 1.19.4's *own* test
  notebooks (MIT, copied unchanged into this repository — see its README). These are the real-world
  contract; **every file round-trips byte-identically.**

The Markdown (`.md`) format has its own test-file collections. `tests/core/roundtrip-md.test.ts`
checks byte-identical round trips, while `crosscheck.py` compares results with jupytext:

- `fixtures/jupytext-md-corpus/` — 31 copied jupytext `ipynb_to_md` outputs (the real-world
  contract; see [`jupytext-md-corpus/README.md`](jupytext-md-corpus/README.md)).
- `fixtures/md/` — hand-written **headerless** fixtures for cases the vendored corpus can't reach
  because every vendored file carries a header, notably main-language inference: a headerless file
  with no `kernelspec` takes its main language from the majority fence
  language (`headerless-all-R.md`, `headerless-csharp-majority.md`, …). Like `fixtures/percent/`,
  these **must agree** with jupytext (`crosscheck.py`) and round-trip byte-identically.

This file documents the Python percent-format test files.

## Verified against real jupytext (1.19.4, 2026-07-04)

`tools/crosscheck/crosscheck.py` parses every test file with both jupytext and
this converter. Their cell types and source text agree on every file. Three deliberate
write-side differences remain: this converter preserves unchanged bytes where jupytext rewrites
them.

1. jupytext stamps a `jupytext:` block (version, format) into the YAML header
   on write; we preserve the header verbatim.
2. jupytext inserts an explicit `# %%` marker above content that appeared
   before the first marker; we keep that implicit first cell marker-less.
3. **Legacy nbconvert markers** (`# <codecell>`, `# In[ ]:`, `# In[5]:`; H3-4d):
   both readers split cells on them, but jupytext *normalizes* them to `# %%` on
   write, whereas we save the original marker bytes back verbatim (new cells
   still emit `# %%`). Exercised by
   `legacy-markers.py`, which crosscheck reports as
   `jupytext-roundtrip-differs (informational)`.

## Earlier differences in copied jupytext files

Earlier compatibility work found **9 files** with different cell structures because they used
advanced percent-format features. The converter now handles all of them.

### Resolved (now agree with jupytext, structure + bytes)

| Files | H3 feature | How |
|---|---|---|
| `Notebook with html and latex cells.py`, `Notebook_with_R_magic.py`, `Notebook_with_more_R_magic_111.py` | **4a — cell magics via marker metadata** (`# %% language="R"`, `magic_args=…`) | On read we rebuild the `%%R`/`%%html`/`%%latex` line and uncomment the body; on write we detect the leading `%%…`, re-emit `language=`/`magic_args=` marker metadata, and re-comment the body — see `src/core/cellMetadata.ts`. |
| `frozen_cell.py` | **4c — JSON/flag cell metadata on the marker line** (`deletable=false editable=false run_control={"frozen": true}`, tags, marker titles, `{JSON}` blocks) | On read the marker's `key=value`/`{JSON}` options parse into cell metadata (`src/core/cellMetadata.ts`), and the body decommenting follows the cell's `.py` activity — a `run_control.frozen`/`active="ipynb"` cell is plain-uncommented, not magic-unescaped. On write the metadata rebuilds the marker and the body is re-commented to match. |
| `Line_breaks_in_LateX_305.py` | **4b — triple-quote cell markers** (`r'''…'''` / `"""…"""`, jupytext #305) | On read a not-active-as-code cell whose body is a single triple-quoted string is stored with the quotes stripped and the marker stashed as `cell_marker` (`extractTripleQuote` in `src/core/parse.ts`). On write a `cell_marker` cell wraps its body in those quotes instead of `# `-commenting, promoting a bare `'''` to `r'''` when the body contains a backslash (`markdownToText` in `src/core/serialize.ts`). Was the only corpus file that missed the byte gate; now byte-identical. |
| `jupyter_with_raw_cell_on_top.py`, `jupyter_with_raw_cell_with_invalid_yaml.py`, `raw_cell_with_complex_yaml_like_content.py`, `raw_cell_with_non_dict_yaml_content.py` | **4e — non-`jupyter:` YAML header → leading raw cell** (a `title:`, free text, invalid or non-dict YAML) | On read the non-`jupyter:` header lines are peeled into a leading `# %% [raw]`-style raw cell (`---\n…\n---`), matching jupytext (`src/core/header.ts`). jupytext's own read→write re-dumps the YAML and is *not* byte-identical here, so we keep the whole header stashed verbatim and *consume* the raw cell on write — reproducing the exact bytes when it is unchanged, or reassembling (edited non-jupyter part re-commented + the `jupyter:` section verbatim) when it was edited. |

### Deferred

None — all differences have been resolved. `KNOWN_H3_DIVERGENCES` in
`crosscheck.py` is empty.

**All 26 corpus files round-trip byte-identically *and* agree with jupytext on
cell structure.** `crosscheck.py` still fails if a new file differs, so format drift cannot
sneak in.

If a future difference must be deferred, list it in `KNOWN_H3_DIVERGENCES`. When it is fixed,
remove it there, update any affected round-trip test, rerun `crosscheck.py` and `npm test`, and
record the result above.
