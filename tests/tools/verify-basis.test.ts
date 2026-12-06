// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

// Each citation quotes a made-up file in a temporary directory.

import { execFile, execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { expect, test } from "vitest";

const tool = path.resolve(import.meta.dirname, "../../plugin/tools/verify-basis.mjs");
const here = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "vb-cited-")));
await fs.writeFile(path.join(here, "cited.md"), "The lamp stays lit.\nThe door stays shut.\n");
const holds = { file: "cited.md", line: 1, quote: "The lamp stays lit." };

const ledgerIn = async () =>
  path.join(await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "vb-"))), "DECISIONS.md");

const append = async (old: string | null, input: unknown) => {
  const ledger = await ledgerIn();
  if (old !== null) await fs.writeFile(ledger, old);
  const out = JSON.parse(
    execFileSync("node", [tool, here, "--append", ledger], {
      input: JSON.stringify(input),
    }).toString(),
  );
  return { out, text: await fs.readFile(ledger, "utf8") };
};

test("without a root a citation is read from the working directory", () => {
  const input = { citations: [holds], measurements: [] };
  const r = JSON.parse(
    execFileSync("node", [tool], { cwd: here, input: JSON.stringify(input) }).toString(),
  );
  expect(r.ok, JSON.stringify(r)).toBe(true);
});

test("an appended entry takes the id after the highest one of the record", async () => {
  const { out, text } = await append("# Decisions\n\n## D2\n\nx\n\n## D7\n\ny\n", {
    citations: [holds],
    entry: { from: "A-1", question: "q", decision: "d", basis: "b" },
  });
  expect(out.entry).toBe("D8");
  expect(text).toMatch(/\n## D8\n\n\*\*Question\*\* \(from A-1\): q\n/);
});

test("an entry whose basis does not hold is appended as provisional and reported afterwards", async () => {
  const { out, text } = await append(null, {
    citations: [{ ...holds, quote: "not there" }],
    entry: {
      from: "A-1",
      question: "q",
      decision: "d",
      basis: "b",
      reportAfterwards: ["important kind"],
      importantKind: "public API",
    },
  });
  expect(out.ok).toBe(false);
  expect(out.entry).toBe("D1");
  expect(text).toMatch(/\nPROVISIONAL\n/);
  expect(text).toMatch(/REPORT AFTERWARDS \(provisional, important kind \(public API\)\)/);
});

test("an impossible feature on a basis that holds is marked so, and on one that fails it stays", async () => {
  const ok = await append(null, {
    citations: [holds],
    entry: { from: "A-1", question: "q", decision: "d", basis: "b", impossible: true },
  });
  expect(ok.text).toMatch(/\nIMPOSSIBLE FEATURE\n/);
  expect(ok.text).not.toMatch(/PROVISIONAL/);
  const weak = await append(null, {
    citations: [],
    entry: { from: "A-1", question: "q", decision: "d", basis: "b", impossible: true },
  });
  expect(weak.text).toMatch(/IMPOSSIBILITY NOT VERIFIED: the feature stays/);
});

test("an action of the recovery role without a citation is not marked provisional", async () => {
  const { out, text } = await append(null, {
    citations: [],
    entry: {
      from: "A-1",
      question: "Recovery: low disk",
      decision: "removed the incremental directories",
      basis: "free space",
      recovery: true,
    },
  });
  expect(out.ok).toBe(false);
  expect(text).not.toMatch(/PROVISIONAL|REPORT AFTERWARDS/);
});

test("without --append nothing is written and no entry is printed", () => {
  const r = JSON.parse(
    execFileSync("node", [tool, here], {
      input: JSON.stringify({ citations: [holds], entry: { question: "q" } }),
    }).toString(),
  );
  expect(Object.keys(r)).toEqual(["ok", "items"]);
});

test("the reasons of approval no and of a design change are derived from the entry", async () => {
  const { text } = await append(null, {
    citations: [holds],
    entry: {
      from: "A-1",
      question: "q",
      decision: "d",
      basis: "b",
      approval: "no",
      designChange: "A: the specification drops it",
    },
  });
  expect(text).toMatch(/REPORT AFTERWARDS \(approval no, design change\)/);
});

test("appends that run at once each take an id of their own", async () => {
  const ledger = await ledgerIn();
  const run = (n: number) =>
    new Promise<string>((resolve, reject) => {
      const p = execFile("node", [tool, here, "--append", ledger], (e, stdout) =>
        e ? reject(e) : resolve(JSON.parse(stdout).entry),
      );
      p.stdin?.end(
        JSON.stringify({
          citations: [holds],
          entry: { from: "A-1", question: `q${n}`, decision: "d", basis: "b" },
        }),
      );
    });
  const ids = await Promise.all([1, 2, 3, 4, 5, 6].map(run));
  expect(ids.toSorted((a, b) => a.localeCompare(b))).toEqual(["D1", "D2", "D3", "D4", "D5", "D6"]);
  const text = await fs.readFile(ledger, "utf8");
  expect([...text.matchAll(/^## D\d+$/gm)]).toHaveLength(6);
});

test("a lock left by an append that died long ago is taken over", async () => {
  const ledger = await ledgerIn();
  await fs.writeFile(`${ledger}.lock`, "");
  const old = new Date(Date.now() - 600_000);
  await fs.utimes(`${ledger}.lock`, old, old);
  const out = JSON.parse(
    execFileSync("node", [tool, here, "--append", ledger], {
      input: JSON.stringify({ citations: [holds], entry: { from: "A-1", question: "q" } }),
    }).toString(),
  );
  expect(out.entry).toBe("D1");
  await expect(fs.stat(`${ledger}.lock`)).rejects.toThrow();
});

test("an entry that supersedes another marks the heading of the old one and deletes nothing", async () => {
  const old = "# Decisions\n\n## D3\n\n**Decision:** keep it\n";
  const { out, text } = await append(old, {
    citations: [holds],
    entry: { from: "A-1", question: "q", decision: "drop it", basis: "b", supersedes: "D3" },
  });
  expect(out.entry).toBe("D4");
  expect(text).toMatch(/^## D3 \(superseded by D4\)$/m);
  expect(text).toMatch(/\*\*Decision:\*\* keep it\n/);
  expect(text).toMatch(/\n## D4\n\n\*\*Question\*\* \(from A-1\): q\n\nSupersedes D3\n/);
});

test("an entry that is the same as another is short and cites nothing", async () => {
  const old = "## D3\n\n**Question** (from A-1): q\n\n**Decision:** d\n\n**Basis:** b\n";
  const { out, text } = await append(old, {
    entry: {
      from: "C-2",
      question: "May the lane be rebased?  Same again.",
      decision: "a long decision",
      basis: "a long basis",
      approval: "yes",
      sameAs: "D3",
    },
  });
  expect(out.ok).toBe(true);
  expect(out.entry).toBe("D4");
  const entry = text.slice(text.indexOf("## D4"));
  expect(entry).toBe(
    "## D4\n\n**Question** (from C-2): May the lane be rebased? Same again.\n\n**Decision:** same as D3: yes\n\n**Basis:** D3 (the same case; its basis holds)\n",
  );
});

test("an entry that is the same as a provisional one is provisional", async () => {
  const { text } = await append(
    "## D3\n\n**Question** (from A-1): q\n\n**Decision:** d\n\n**Basis:** b\n\nPROVISIONAL\n",
    { entry: { from: "C-2", question: "q", sameAs: "D3" } },
  );
  expect(text.slice(text.indexOf("## D4"))).toContain("\nPROVISIONAL");
});

test("an entry that is the same as one that the record lacks, replaced or short is refused", async () => {
  const run = async (old: string, sameAs: string) => {
    const ledger = await ledgerIn();
    await fs.writeFile(ledger, old);
    const r = spawnSync("node", [tool, here, "--append", ledger], {
      input: JSON.stringify({ entry: { from: "C-2", question: "q", sameAs } }),
      encoding: "utf8",
    });
    return {
      status: r.status,
      out: JSON.parse(r.stdout),
      text: await fs.readFile(ledger, "utf8"),
      old,
    };
  };
  const full =
    "## D3 (superseded by D5)\n\n**Decision:** d\n\n## D4\n\n**Decision:** same as D5: yes\n\n## D5\n\n**Decision:** e\n";
  for (const [sameAs, reason] of [
    ["D9", "the record has no D9"],
    ["D3", "D3 is superseded by D5: name D5"],
    ["D4", "D4 only refers to D5: name D5"],
  ] as const) {
    const r = await run(full, sameAs);
    expect(r.status).toBe(1);
    expect(r.out.items[0].reason).toBe(reason);
    expect(r.text).toBe(full);
  }
});
