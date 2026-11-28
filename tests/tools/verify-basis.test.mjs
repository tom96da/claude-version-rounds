// node --test verify-basis.test.mjs   (the checker cites its own source)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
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
