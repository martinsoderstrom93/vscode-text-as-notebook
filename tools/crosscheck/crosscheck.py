"""Cross-check the TS transcoder against real jupytext on the fixture corpora.

For each fixture, parse it with both jupytext and our transcoder and compare the
resulting cell structure ((cell_type, source) per cell). This is the arbiter for
"do we agree with jupytext on where cells begin/end and what's in them?" — a
stronger, orthogonal check to the byte-identical round-trip gate in
tests/core/roundtrip.test.ts (a file can round-trip byte-identically in our
system yet still parse to different cells than jupytext).

Four corpora are checked:

1. fixtures/percent/ — our hand-written fixtures. These MUST agree with jupytext
   on cell structure; any mismatch fails the run.
2. fixtures/jupytext-corpus/ — the vendored jupytext 1.19.4 percent test
   notebooks. Any exceptional structural mismatch is listed in
   KNOWN_H3_DIVERGENCES with the feature that causes it and is
   reported as expected. A structural mismatch on any OTHER corpus file — or the
   unexpected disappearance of a listed one — fails the run.
3. fixtures/jupytext-md-corpus/ — the vendored jupytext 1.19.4 markdown
   (`ipynb_to_md`) test outputs, arbitrated with fmt="md". All agree today, so
   KNOWN_MD_DIVERGENCES is empty; any new drift fails the run.
4. fixtures/md/ — our hand-written markdown fixtures. Like fixtures/percent/,
   these MUST agree with jupytext (fmt="md"); any mismatch fails the run. They
   exercise cases the vendored md corpus can't, notably headerless main-language
   inference — every vendored md file carries a header.

Usage (from the repo root):
    python3 -m venv .venv && .venv/bin/pip install jupytext==1.19.4
    .venv/bin/python tools/crosscheck/crosscheck.py
"""

import json
import subprocess
import sys
from pathlib import Path

import jupytext

ROOT = Path(__file__).resolve().parents[2]
DUMP = ROOT / "tools" / "crosscheck" / "dump-parse.ts"

# Vendored-corpus files (path relative to fixtures/jupytext-corpus/) whose cell
# structure legitimately differs from jupytext because they use an H3 feature we
# don't parse yet. The value documents the H3 feature. See fixtures/README.md.
# Empty: all vendored percent files agree with jupytext on cell structure.
KNOWN_H3_DIVERGENCES: dict[str, str] = {}

# Markdown-corpus files (relative to fixtures/jupytext-md-corpus/) whose cell
# structure legitimately differs from jupytext. Empty: the markdown port agrees
# with jupytext on every vendored file. See fixtures/jupytext-md-corpus/README.md.
KNOWN_MD_DIVERGENCES: dict[str, str] = {}


def cell_pairs_jupytext(text, fmt="py:percent"):
    nb = jupytext.reads(text, fmt=fmt)
    return [(c.cell_type, c.source) for c in nb.cells], nb


def cell_pairs_ours(path):
    result = subprocess.run(
        ["npx", "tsx", str(DUMP), str(path)],
        capture_output=True,
        text=True,
        cwd=ROOT,
    )
    if result.returncode != 0:
        print(result.stderr, file=sys.stderr)
        result.check_returncode()
    ours = json.loads(result.stdout)
    return [
        (c["cell_type"], "".join(c["source"]) if isinstance(c["source"], list) else c["source"])
        for c in ours["cells"]
    ]


def report_mismatch(jt_cells, our_cells):
    for i, (jt, us) in enumerate(zip(jt_cells, our_cells)):
        if jt != us:
            print(f"  cell {i}: jupytext={jt!r}")
            print(f"           ours    ={us!r}")
    if len(jt_cells) != len(our_cells):
        print(f"  cell count: jupytext={len(jt_cells)} ours={len(our_cells)}")


failures = 0

# 1. Hand-written percent fixtures — must agree fully.
print("== fixtures/percent/ (must agree) ==")
for path in sorted((ROOT / "fixtures" / "percent").glob("*.py")):
    text = path.read_text()
    jt_cells, nb = cell_pairs_jupytext(text)
    our_cells = cell_pairs_ours(path)

    status = []
    if jupytext.writes(nb, fmt="py:percent") != text:
        status.append("jupytext-roundtrip-differs (informational)")
    mismatch = jt_cells != our_cells
    if mismatch:
        status.append("CELL-MISMATCH")
        failures += 1
    print(f"{path.name}: {' '.join(status) if status else 'OK'}")
    if mismatch:
        report_mismatch(jt_cells, our_cells)

# 1b. Hand-written markdown fixtures — must agree fully (fmt="md").
print("\n== fixtures/md/ (must agree) ==")
for path in sorted((ROOT / "fixtures" / "md").glob("*.md")):
    text = path.read_text()
    jt_cells, nb = cell_pairs_jupytext(text, fmt="md")
    our_cells = cell_pairs_ours(path)

    status = []
    if jupytext.writes(nb, fmt="md") != text:
        status.append("jupytext-roundtrip-differs (informational)")
    mismatch = jt_cells != our_cells
    if mismatch:
        status.append("CELL-MISMATCH")
        failures += 1
    print(f"{path.name}: {' '.join(status) if status else 'OK'}")
    if mismatch:
        report_mismatch(jt_cells, our_cells)

# 2. Vendored jupytext corpus — agree except documented H3 divergences.
print("\n== fixtures/jupytext-corpus/ (H3 divergences expected & tracked) ==")
corpus_root = ROOT / "fixtures" / "jupytext-corpus"
seen_divergences = set()
for path in sorted(corpus_root.rglob("*.py")):
    rel = path.relative_to(corpus_root).as_posix()
    text = path.read_text()
    jt_cells, _ = cell_pairs_jupytext(text)
    our_cells = cell_pairs_ours(path)
    mismatch = jt_cells != our_cells
    known = rel in KNOWN_H3_DIVERGENCES

    if mismatch and known:
        seen_divergences.add(rel)
        print(f"{rel}: H3-divergence expected ({KNOWN_H3_DIVERGENCES[rel]})")
    elif mismatch and not known:
        failures += 1
        print(f"{rel}: UNEXPECTED CELL-MISMATCH")
        report_mismatch(jt_cells, our_cells)
    elif not mismatch and known:
        failures += 1
        print(f"{rel}: NO LONGER DIVERGES — remove from KNOWN_H3_DIVERGENCES")
    else:
        print(f"{rel}: OK")

# 3. Vendored jupytext markdown corpus — agree except documented md divergences.
print("\n== fixtures/jupytext-md-corpus/ (md structure vs jupytext) ==")
md_root = ROOT / "fixtures" / "jupytext-md-corpus"
seen_md_divergences = set()
for path in sorted(md_root.rglob("*.md")):
    rel = path.relative_to(md_root).as_posix()
    if "/" not in rel:  # the corpus README.md is documentation, not a fixture
        continue
    text = path.read_text()
    jt_cells, _ = cell_pairs_jupytext(text, fmt="md")
    our_cells = cell_pairs_ours(path)
    mismatch = jt_cells != our_cells
    known = rel in KNOWN_MD_DIVERGENCES

    if mismatch and known:
        seen_md_divergences.add(rel)
        print(f"{rel}: md-divergence expected ({KNOWN_MD_DIVERGENCES[rel]})")
    elif mismatch and not known:
        failures += 1
        print(f"{rel}: UNEXPECTED CELL-MISMATCH")
        report_mismatch(jt_cells, our_cells)
    elif not mismatch and known:
        failures += 1
        print(f"{rel}: NO LONGER DIVERGES — remove from KNOWN_MD_DIVERGENCES")
    else:
        print(f"{rel}: OK")

sys.exit(1 if failures else 0)
