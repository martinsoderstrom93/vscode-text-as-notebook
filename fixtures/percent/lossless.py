#!/usr/bin/env python
# -*- coding: utf-8 -*-
# ---
# jupyter:
#   kernelspec:
#     display_name: Python 3
#     name: python3
# ---

import os

# %% A titled cell {"tags": ["setup"]}
import sys
print(sys.executable, os.name)

# %% [markdown]
# # Heading
#
# Some *markdown* prose.

# %% [raw]
# This raw cell is kept commented on disk.

# %%
s = """
# %% not a marker — inside a string
"""
print(s)


# %%
class Widget:
    def size(self):
        return 1

    # %%
    def name(self):
        return "w"

# %% [markdown]
# Zero blank lines above this cell.
# %%
total = 1 + 1
total
