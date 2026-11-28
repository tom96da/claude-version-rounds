// node --test verify-basis.test.mjs   (the checker cites its own source)
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdtemp, readFile, realpath, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const here = new URL("../../tools/", import.meta.url).pathname;

test("without a root a citation is read from the working directory", () => {
  const input = {
    citations: [{ file: "verify-basis.mjs", line: 1, quote: "// usage: node verify-basis.mjs" }],
    measurements: [],
  };
  const r = JSON.parse(
    execFileSync("node", [here + "verify-basis.mjs"], {
      cwd: here,
      input: JSON.stringify(input),
    }).toString(),
  );
  assert.equal(r.ok, true, JSON.stringify(r));
});

const append = async (old, input) => {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), "vb-")));
  const ledger = path.join(dir, "DECISIONS.md");
  if (old !== null) await writeFile(ledger, old);
  const out = JSON.parse(
    execFileSync("node", [here + "verify-basis.mjs", here, "--append", ledger], {
      input: JSON.stringify(input),
    }).toString(),
  );
  return { out, text: await readFile(ledger, "utf8") };
};
const holds = { file: "verify-basis.mjs", line: 1, quote: "// usage: node verify-basis.mjs" };

test("an appended entry takes the id after the highest one of the record", async () => {
  const { out, text } = await append("# Decisions\n\n## D2\n\nx\n\n## D7\n\ny\n", {
    citations: [holds],
    entry: { from: "A-1", question: "q", decision: "d", basis: "b" },
  });
  assert.equal(out.entry, "D8");
  assert.match(text, /\n## D8\n\n\*\*Question\*\* \(from A-1\): q\n/);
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
  assert.equal(out.ok, false);
  assert.equal(out.entry, "D1");
  assert.match(text, /\nPROVISIONAL\n/);
  assert.match(text, /REPORT AFTERWARDS \(provisional, important kind \(public API\)\)/);
});

test("an impossible feature on a basis that holds is marked so, and on one that fails it stays", async () => {
  const ok = await append(null, {
    citations: [holds],
    entry: { from: "A-1", question: "q", decision: "d", basis: "b", impossible: true },
  });
  assert.match(ok.text, /\nIMPOSSIBLE FEATURE\n/);
  assert.doesNotMatch(ok.text, /PROVISIONAL/);
  const weak = await append(null, {
    citations: [],
    entry: { from: "A-1", question: "q", decision: "d", basis: "b", impossible: true },
  });
  assert.match(weak.text, /IMPOSSIBILITY NOT VERIFIED: the feature stays/);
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
  assert.equal(out.ok, false);
  assert.doesNotMatch(text, /PROVISIONAL|REPORT AFTERWARDS/);
});

test("without --append nothing is written and no entry is printed", () => {
  const r = JSON.parse(
    execFileSync("node", [here + "verify-basis.mjs", here], {
      input: JSON.stringify({ citations: [holds], entry: { question: "q" } }),
    }).toString(),
  );
  assert.deepEqual(Object.keys(r), ["ok", "items"]);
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
  assert.match(text, /REPORT AFTERWARDS \(approval no, design change\)/);
});

test("appends that run at once each take an id of their own", async () => {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), "vb-")));
  const ledger = path.join(dir, "DECISIONS.md");
  const run = (n) =>
    new Promise((resolve, reject) => {
      const p = execFile(
        "node",
        [here + "verify-basis.mjs", here, "--append", ledger],
        (e, stdout) => (e ? reject(e) : resolve(JSON.parse(stdout).entry)),
      );
      p.stdin.end(
        JSON.stringify({
          citations: [holds],
          entry: { from: "A-1", question: `q${n}`, decision: "d", basis: "b" },
        }),
      );
    });
  const ids = await Promise.all([1, 2, 3, 4, 5, 6].map(run));
  assert.deepEqual(
    [...ids].sort((a, b) => a.localeCompare(b)),
    ["D1", "D2", "D3", "D4", "D5", "D6"],
  );
  const text = await readFile(ledger, "utf8");
  assert.equal([...text.matchAll(/^## D\d+$/gm)].length, 6);
});

test("a lock left by an append that died long ago is taken over", async () => {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), "vb-")));
  const ledger = path.join(dir, "DECISIONS.md");
  await writeFile(`${ledger}.lock`, "");
  const old = new Date(Date.now() - 600_000);
  await utimes(`${ledger}.lock`, old, old);
  const out = JSON.parse(
    execFileSync("node", [here + "verify-basis.mjs", here, "--append", ledger], {
      input: JSON.stringify({ citations: [holds], entry: { from: "A-1", question: "q" } }),
    }).toString(),
  );
  assert.equal(out.entry, "D1");
  await assert.rejects(stat(`${ledger}.lock`));
});

test("an entry that supersedes another marks the heading of the old one and deletes nothing", async () => {
  const old = "# Decisions\n\n## D3\n\n**Decision:** keep it\n";
  const { out, text } = await append(old, {
    citations: [holds],
    entry: { from: "A-1", question: "q", decision: "drop it", basis: "b", supersedes: "D3" },
  });
  assert.equal(out.entry, "D4");
  assert.match(text, /^## D3 \(superseded by D4\)$/m);
  assert.match(text, /\*\*Decision:\*\* keep it\n/);
  assert.match(text, /\n## D4\n\n\*\*Question\*\* \(from A-1\): q\n\nSupersedes D3\n/);
});
