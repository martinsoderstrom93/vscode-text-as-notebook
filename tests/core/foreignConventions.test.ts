import { describe, expect, it } from "vitest";

import { convertForeignConvention, detectForeignConvention } from "../../src/core/index.js";

describe("detectForeignConvention", () => {
  it("returns null for plain percent files", () => {
    expect(detectForeignConvention("# %%\nprint(1)\n")).toBeNull();
  });

  it("returns null for markerless plain scripts", () => {
    expect(detectForeignConvention("import numpy as np\nprint(np.pi)\n")).toBeNull();
  });

  it("detects Databricks exports", () => {
    const text = [
      "# Databricks notebook source",
      "import numpy as np",
      "",
      "# COMMAND ----------",
      "",
      "# MAGIC %md",
      "# MAGIC # Title",
      "# MAGIC Some text",
      "",
      "# COMMAND ----------",
      "",
      "# MAGIC %sql",
      "# MAGIC SELECT 1",
      "",
      "# COMMAND ----------",
      "",
      "df = spark.read.csv('x')",
      "",
    ].join("\n");
    const detection = detectForeignConvention(text);
    expect(detection?.convention).toBe("databricks");
    expect(detection?.cellCount).toBe(4);
    expect(detection?.notes[0]).toMatch(/sql/);
  });

  it("detects legacy nbconvert markers", () => {
    const text = ["# In[1]:", "print(1)", "", "# In[2]:", "print(2)", ""].join("\n");
    const detection = detectForeignConvention(text);
    expect(detection?.convention).toBe("legacy-markers");
    expect(detection?.cellCount).toBe(2);
  });

  it("detects jupytext-light explicit markers", () => {
    const text = ["import numpy as np", "", "# + tags=[\"parameters\"]", "alpha = 0.5", "# -", "", "print(alpha)", ""].join(
      "\n",
    );
    const detection = detectForeignConvention(text);
    expect(detection?.convention).toBe("light-markers");
    expect(detection?.cellCount).toBe(3);
  });
});

describe("convertForeignConvention: databricks", () => {
  it("rewrites separators to # %%, converts %md, keeps other magics commented", () => {
    const text = [
      "# Databricks notebook source",
      "import numpy as np",
      "",
      "# COMMAND ----------",
      "",
      "# MAGIC %md",
      "# MAGIC # Title",
      "# MAGIC Some text",
      "",
      "# COMMAND ----------",
      "",
      "# MAGIC %sql",
      "# MAGIC SELECT 1",
      "",
      "# COMMAND ----------",
      "",
      "df = spark.read.csv('x')",
      "",
    ].join("\n");

    const out = convertForeignConvention(text, "databricks");
    expect(out).toBe(
      [
        "import numpy as np",
        "",
        "# %% [markdown]",
        "",
        "# Title",
        "Some text",
        "",
        "# %%",
        "",
        "# MAGIC %sql",
        "# MAGIC SELECT 1",
        "",
        "# %%",
        "",
        "df = spark.read.csv('x')",
        "",
      ].join("\n"),
    );
    expect(out).not.toContain("# Databricks notebook source");
    expect(out).not.toContain("# COMMAND");
  });
});

describe("convertForeignConvention: legacy-markers", () => {
  it("rewrites # In[n]: to # %%, preserving original cell spacing", () => {
    const text = ["# In[1]:", "print(1)", "", "", "# In[2]:", "print(2)", ""].join("\n");
    const out = convertForeignConvention(text, "legacy-markers");
    expect(out).toBe(["# %%", "print(1)", "", "", "# %%", "print(2)", ""].join("\n"));
  });

  it("rewrites # <codecell> to # %%", () => {
    const text = ["# <codecell>", "print(1)", ""].join("\n");
    const out = convertForeignConvention(text, "legacy-markers");
    expect(out).toBe(["# %%", "print(1)", ""].join("\n"));
  });
});

describe("convertForeignConvention: light-markers", () => {
  it("replaces explicit # + / # - pairs, leaves surrounding text unmarked", () => {
    const text = ["import numpy as np", "", "# + tags=[\"parameters\"]", "alpha = 0.5", "# -", "", "print(alpha)", ""].join(
      "\n",
    );
    const out = convertForeignConvention(text, "light-markers");
    expect(out).toBe(
      ["import numpy as np", "", "# %%", "alpha = 0.5", "# %%", "", "print(alpha)", ""].join("\n"),
    );
  });

  it("tags a [markdown] region", () => {
    const text = ["# + [markdown]", "# Some heading", "# -", "print(1)", ""].join("\n");
    const out = convertForeignConvention(text, "light-markers");
    expect(out).toBe(["# %% [markdown]", "# Some heading", "# %%", "print(1)", ""].join("\n"));
  });

  it("leaves blank-line-inferred boundaries alone (no # + present)", () => {
    const text = ["a = 1", "", "b = 2", ""].join("\n");
    expect(detectForeignConvention(text)).toBeNull();
  });
});
