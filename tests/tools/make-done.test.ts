// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

// Each test builds a small repository with a lane branch and a journal in a temporary directory.

import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { expect, test } from "vitest";

const TOOL = path.resolve(import.meta.dirname, "../../plugin/tools/make-done.mjs");
const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "make-done-")));
const repo = path.join(dir, "repo");
const git = (...a: string[]) =>
  execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], {
    encoding: "utf8",
  }).trim();
await fs.mkdir(repo);
git("init", "-q", "-b", "main");
git("commit", "-q", "--allow-empty", "-m", "base");
git("switch", "-q", "-c", "lane/v/W1");
const subjects = ["one", "two", "submodule for two", "three", "four"];
const sha: Record<string, string> = {};
for (const s of subjects) {
  git("commit", "-q", "--allow-empty", "-m", s);
  sha[s] = git("rev-parse", "HEAD");
}
git("switch", "-q", "main");

const unit = (id: string, title: string) => ({ id, lane: "W1", kind: "commit", title });
const units = path.join(dir, "units.json");
await fs.writeFile(
  units,
  JSON.stringify({
    version: "v",
    units: [unit("A-1", "one"), unit("A-2", "two"), unit("A-3", "three"), unit("A-4", "four")],
  }),
);
/** The journal lines of a finished unit, and of one that stopped after its record. */
const steps = (id: string, subject: string, withClean: boolean) => [
  { type: "started", key: `r${id}`, label: `record ${id}` },
  { type: "result", key: `r${id}`, result: { ok: true, sha: "stale", subject } },
  ...(withClean
    ? [
        { type: "started", key: `c${id}`, label: `clean ${id}` },
        { type: "result", key: `c${id}`, result: { ok: true, stop: false } },
      ]
    : []),
];
const journal = path.join(dir, "journal.jsonl");
await fs.writeFile(
  journal,
  [
    { type: "launched" },
    ...steps("A-1", "one", true),
    ...steps("A-2", "two", true),
    ...steps("A-3", "three", false),
  ]
    .map((l) => JSON.stringify(l))
    .join("\n"),
);

interface Report {
  done: Record<string, { lane: string; sha: string; extra: string; subject: string; at?: string }>;
  donePrs: Record<string, { commits: { unit: string; sha: string; message: string }[] }>;
  unfinished: { lane: string; after: string; commits: { sha: string; subject: string }[] }[];
  notes: string[];
  baseOf?: Record<string, string>;
}
const run = (...extra: string[]): Report =>
  JSON.parse(execFileSync("node", [TOOL, units, repo, ...extra], { encoding: "utf8" }));

test("a unit with a record and a clean is done, with the sha its lane branch holds now", () => {
  const r = run("--journal", journal);
  expect(Object.keys(r.done)).toEqual(["A-1", "A-2", "A-3"]);
  expect(r.done["A-3"]?.at).toBe("record");
  expect(r.done["A-2"]).toEqual({ lane: "W1", sha: sha.two, extra: "", subject: "two" });
});

test("commits above the last finished unit are reported as unfinished, and none is changed", () => {
  const before = git("rev-parse", "lane/v/W1");
  const r = run("--journal", journal);
  expect(r.unfinished).toEqual([
    {
      lane: "W1",
      branch: "lane/v/W1",
      after: sha.three,
      commits: [{ sha: sha.four, subject: "four" }],
    },
  ]);
  expect(git("rev-parse", "lane/v/W1")).toBe(before);
});

const earlier = async (name: string, done: object) => {
  const file = path.join(dir, name);
  await fs.writeFile(file, JSON.stringify({ done }));
  return file;
};

test("a unit of an earlier done file stays done while its commit is on the lane branch", async () => {
  const r = run(
    "--journal",
    journal,
    "--done",
    await earlier("a.json", { "A-3": { subject: "three" } }),
  );
  expect(Object.keys(r.done)).toEqual(["A-1", "A-2", "A-3"]);
  expect(r.unfinished[0]?.commits.map((c) => c.subject)).toEqual(["four"]);
});

test("a commit between finished units that no unit names is left to the user", async () => {
  const r = run(
    "--journal",
    journal,
    "--done",
    await earlier("b.json", { "A-3": { subject: "three" } }),
  );
  expect(r.notes).toHaveLength(1);
  expect(r.notes[0]).toContain("submodule for two");
});

test("a unit whose subject is on no commit of the lane is not done", async () => {
  const r = run("--done", await earlier("c.json", { "A-4": { subject: "gone" } }));
  expect(r.done).toEqual({});
  expect(r.notes[0]).toContain('no commit of lane/v/W1 has the subject "gone"');
});

/** The journal lines of a unit that was committed and went no further than a step. */
const committed = (id: string, message: string, ...later: string[]) => [
  { type: "started", key: `m${id}`, label: `commit ${id}` },
  { type: "result", key: `m${id}`, result: { ok: true, message: `${message}\n\nbody` } },
  ...later.flatMap((label) => [
    { type: "started", key: label, label },
    { type: "result", key: label, result: { ok: true } },
  ]),
];
const stoppedAt = async (...later: string[]) => {
  const file = path.join(dir, `j-${later.join("-")}.jsonl`);
  await fs.writeFile(
    file,
    [...steps("A-1", "one", true), ...committed("A-2", "two", ...later)]
      .map((l) => JSON.stringify(l))
      .join("\n"),
  );
  return run("--journal", file).done["A-2"]?.at;
};

test("a unit that stopped after its commit resumes at the step it did not end", async () => {
  expect(await stoppedAt()).toBe("review");
  expect(await stoppedAt("checks A-2-c1")).toBe("checks");
  expect(await stoppedAt("checks A-2-c1", "tip A-2")).toBe("record");
});

test("the PRs whose branch holds every commit of their units are done, but not the last PR", async () => {
  git("branch", "-f", "pr/one", sha.two);
  git("branch", "-f", "pr/two", sha.two);
  const withPrs = path.join(dir, "units-prs.json");
  await fs.writeFile(
    withPrs,
    JSON.stringify({
      version: "v",
      units: [unit("A-1", "one"), unit("A-2", "two")],
      prs: [
        { id: "PR1", branch: "pr/one", units: ["A-1", "A-2"] },
        { id: "PR2", branch: "pr/two", units: [] },
      ],
    }),
  );
  const file = path.join(dir, "j-prs.jsonl");
  await fs.writeFile(
    file,
    [
      ...steps("A-1", "one", true),
      ...steps("A-2", "two", true),
      { type: "started", key: "p", label: "point PR1 after" },
      { type: "result", key: "p", result: { ok: true } },
    ]
      .map((l) => JSON.stringify(l))
      .join("\n"),
  );
  const r = JSON.parse(
    execFileSync("node", [TOOL, withPrs, repo, "--journal", file], { encoding: "utf8" }),
  ) as Report;
  expect(Object.keys(r.donePrs)).toEqual(["PR1"]);
  expect(r.donePrs["PR1"]?.commits.map((c) => c.unit)).toEqual(["A-1", "A-2"]);
});

test("a PR whose branch check passed only after a recovery is done, by the last result of its check", async () => {
  git("branch", "-f", "pr/one", sha.two);
  git("branch", "-f", "pr/two", sha.two);
  const table = path.join(dir, "units-again.json");
  await fs.writeFile(
    table,
    JSON.stringify({
      version: "v",
      units: [unit("A-1", "one"), unit("A-2", "two")],
      prs: [
        { id: "PR1", branch: "pr/one", units: ["A-1", "A-2"] },
        { id: "PR2", branch: "pr/two", units: [] },
      ],
    }),
  );
  const file = path.join(dir, "j-again.jsonl");
  await fs.writeFile(
    file,
    [
      ...steps("A-1", "one", true),
      ...steps("A-2", "two", true),
      { type: "started", key: "p", label: "point PR1 after" },
      { type: "result", key: "p", result: { ok: false } },
      { type: "started", key: "q", label: "point PR1 after again" },
      { type: "result", key: "q", result: { ok: true } },
    ]
      .map((l) => JSON.stringify(l))
      .join("\n"),
  );
  const r = JSON.parse(
    execFileSync("node", [TOOL, table, repo, "--journal", file], { encoding: "utf8" }),
  ) as Report;
  expect(Object.keys(r.donePrs)).toEqual(["PR1"]);
});

test("a commit is found by the unit of its trailer, whatever its subject is", async () => {
  git("switch", "-q", "-c", "lane/v/W2", "main");
  git("commit", "-q", "--allow-empty", "-m", "another title\n\nRound-Unit: B-1");
  const head = git("rev-parse", "HEAD");
  git("switch", "-q", "main");
  const table = path.join(dir, "units-mark.json");
  await fs.writeFile(
    table,
    JSON.stringify({ version: "v", units: [{ ...unit("B-1", "first title"), lane: "W2" }] }),
  );
  const file = path.join(dir, "j-mark.jsonl");
  await fs.writeFile(
    file,
    steps("B-1", "first title", true)
      .map((l) => JSON.stringify(l))
      .join("\n"),
  );
  const r = JSON.parse(
    execFileSync("node", [TOOL, table, repo, "--journal", file], { encoding: "utf8" }),
  ) as Report;
  expect(r.done["B-1"]).toMatchObject({ sha: head, subject: "another title" });
});

test("a fork whose commits are on its lane is listed as joined, one that is not is left out", async () => {
  git("switch", "-q", "-c", "lane/v/W3", "main");
  git("commit", "-q", "--allow-empty", "-m", "on x\n\nRound-Unit: C-2");
  git("switch", "-q", "-c", "lane/v/W3+y", "main");
  git("commit", "-q", "--allow-empty", "-m", "on y\n\nRound-Unit: C-3");
  git("switch", "-q", "main");
  const table = path.join(dir, "units-join.json");
  const fork = (id: string, branch: string) => ({ ...unit(id, id), lane: "W3", branch });
  await fs.writeFile(
    table,
    JSON.stringify({ version: "v", units: [fork("C-2", "x"), fork("C-3", "y")] }),
  );
  const file = path.join(dir, "j-join.jsonl");
  await fs.writeFile(
    file,
    [...steps("C-2", "on x", true), ...steps("C-3", "on y", true)]
      .map((l) => JSON.stringify(l))
      .join("\n"),
  );
  const r = JSON.parse(
    execFileSync("node", [TOOL, table, repo, "--journal", file], { encoding: "utf8" }),
  ) as { joined: string[] };
  expect(r.joined).toEqual(["W3+x"]);
});

test("the units of a batch are done when its record is, each with the subject that the record names", async () => {
  git("switch", "-q", "-c", "lane/v/W5", "main");
  for (const n of [1, 2, 3])
    git("commit", "-q", "--allow-empty", "-m", `step ${n}\n\nRound-Unit: K-${n}`);
  git("switch", "-q", "main");
  const batched = path.join(dir, "units-batch.json");
  const member = (n: number) => ({
    id: `K-${n}`,
    lane: "W5",
    kind: "commit",
    title: `step ${n}`,
    batch: "b",
  });
  await fs.writeFile(batched, JSON.stringify({ version: "v", units: [1, 2, 3].map(member) }));
  const lines = (withRecord: boolean) =>
    [
      { type: "started", key: "b1", label: "batch K-1" },
      { type: "result", key: "b1", result: { ok: true } },
      ...(withRecord
        ? [
            { type: "started", key: "b2", label: "batch K-1 record" },
            {
              type: "result",
              key: "b2",
              result: {
                ok: true,
                units: [1, 2, 3].map((n) => ({ unit: `K-${n}`, new: "x", subject: `step ${n}` })),
              },
            },
          ]
        : []),
    ]
      .map((l) => JSON.stringify(l))
      .join("\n");
  const run = async (withRecord: boolean) => {
    const file = path.join(dir, `j-batch-${withRecord}.jsonl`);
    await fs.writeFile(file, lines(withRecord));
    return JSON.parse(
      execFileSync("node", [TOOL, batched, repo, "--journal", file], { encoding: "utf8" }),
    ) as Report;
  };
  const whole = await run(true);
  expect(Object.keys(whole.done).sort()).toEqual(["K-1", "K-2", "K-3"]);
  expect(whole.done["K-2"]?.subject).toBe("step 2");
  expect(whole.done["K-2"]?.at).toBeUndefined();
  // the commits of a batch that was not recorded are not done: the batch is built again
  const half = await run(false);
  expect(Object.keys(half.done)).toEqual([]);
});

test("a fork line that exists sits on its head, or below its own first commit, as a lane does", async () => {
  git("switch", "-q", "-c", "lane/v/W6", "main");
  git("commit", "-q", "--allow-empty", "-m", "fork base\n\nRound-Unit: N-1");
  git("switch", "-q", "-c", "lane/v/W6+x");
  git("commit", "-q", "--allow-empty", "-m", "picked from another lane\n\nRound-Unit: M-1");
  const picked = git("rev-parse", "HEAD");
  git("switch", "-q", "-c", "lane/v/W6+y");
  git("commit", "-q", "--allow-empty", "-m", "own of y\n\nRound-Unit: N-3");
  git("switch", "-q", "main");
  const forked = path.join(dir, "units-fork.json");
  const unitOfLine = (id: string, title: string, branch?: string) => ({
    id,
    lane: "W6",
    kind: "commit",
    title,
    ...(branch ? { branch } : {}),
  });
  await fs.writeFile(
    forked,
    JSON.stringify({
      version: "v",
      units: [
        unitOfLine("N-1", "fork base"),
        unitOfLine("N-2", "own of x", "x"),
        unitOfLine("N-3", "own of y", "y"),
      ],
    }),
  );
  const file = path.join(dir, "j-fork.jsonl");
  await fs.writeFile(
    file,
    [...steps("N-1", "fork base", true), ...steps("N-3", "own of y", true)]
      .map((l) => JSON.stringify(l))
      .join("\n"),
  );
  const out = JSON.parse(
    execFileSync("node", [TOOL, forked, repo, "--journal", file], { encoding: "utf8" }),
  ) as Report;
  expect(out.baseOf?.["W6+x"]).toBe(picked);
  expect(out.baseOf?.["W6+y"]).toBe(picked);
});
