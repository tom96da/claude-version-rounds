// usage: node merge-args.test.mjs   (exits 1 on a failure)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "merge-args-"));
await fs.writeFile(
  path.join(dir, "rules.json"),
  JSON.stringify({ common: ["a.md", "b.md"], roles: { decider: ["d.md"], writer: ["w.md"] } }),
);
const run = async (designs) => {
  await fs.writeFile(path.join(dir, "designs.json"), JSON.stringify({ root: dir, ...designs }));
  return JSON.parse(
    execFileSync(
      "node",
      [
        new URL("../../tools/merge-args.mjs", import.meta.url).pathname,
        path.join(dir, "designs.json"),
      ],
      { encoding: "utf8" },
    ),
  );
};
let out = await run({
  rulesFile: "rules.json",
  rules: { common: ["b.md", "c.md"], roles: { decider: ["d2.md"], measurer: ["m.md"] } },
});
assert.deepEqual(out.rules.common, ["a.md", "b.md", "c.md"]); // the project's list first, a path once
assert.deepEqual(out.rules.roles.decider, ["d.md", "d2.md"]);
assert.deepEqual(out.rules.roles.writer, ["w.md"]); // only in the project's file
assert.deepEqual(out.rules.roles.measurer, ["m.md"]); // only in designs.json
assert.equal(out.rulesFile, undefined);
out = await run({ rules: { common: ["x.md"], roles: { writer: ["w.md"] } } }); // no rulesFile
assert.deepEqual(out.rules, { common: ["x.md"], roles: { writer: ["w.md"] } });
// the chapters that designs.json names are headings of the goal file
await fs.writeFile(
  path.join(dir, "GOAL.md"),
  "# Goal\n\n## Designs\n\n### A: Pointer\n\n### B: Focus\n",
);
const fails = async (designs) => {
  await fs.writeFile(path.join(dir, "designs.json"), JSON.stringify({ root: dir, ...designs }));
  try {
    execFileSync(
      "node",
      [
        new URL("../../tools/merge-args.mjs", import.meta.url).pathname,
        path.join(dir, "designs.json"),
      ],
      { encoding: "utf8", stdio: "pipe" },
    );
  } catch (e) {
    return e.stderr;
  }
  return null;
};
const two = [
  { letter: "A", chapter: "A: Pointer" },
  { letter: "B", chapter: "B: Focus" },
];
out = await run({ goal: "GOAL.md", designs: two, units: { letter: "U" } });
assert.deepEqual(out.designs, two); // every chapter is a heading
assert.match(
  await fails({ goal: "GOAL.md", designs: [two[0], { letter: "C", chapter: "C: Scroll" }] }),
  /C: the chapter "C: Scroll" is no heading of GOAL\.md/,
);
assert.match(
  await fails({ goal: "GOAL.md", designs: two, units: { letter: "U", chapter: "U: Units" } }),
  /U: the chapter "U: Units"/,
); // the units' chapter too
assert.match(
  await fails({ goal: "GOAL.md", designs: [{ letter: "A", chapter: "Pointer" }] }),
  /A: the chapter "Pointer"/,
); // a part of a heading is no heading
assert.match(
  await fails({ goal: "MISSING.md", designs: two }),
  /the goal file MISSING\.md does not exist/,
);
assert.match(
  await fails({ goal: "GOAL.md", designs: [{ file: "C-scroll.md", chapter: "C: Scroll" }] }),
  /^C-scroll\.md: the chapter "C: Scroll"/,
); // a design without a letter is named by its file
// --impl: the project's common and implCommon lists, then implRoles, merged with the rules of units.json
await fs.writeFile(
  path.join(dir, "rules-impl.json"),
  JSON.stringify({
    common: ["a.md"],
    roles: { reviewer: ["design-only.md"] },
    implCommon: ["<outDir>/FEEDBACK.md", "a.md"],
    implRoles: { reviewer: ["r.md"], committer: ["c.md"] },
  }),
);
const runImpl = async (units) => {
  await fs.writeFile(path.join(dir, "units.json"), JSON.stringify({ root: dir, ...units }));
  return JSON.parse(
    execFileSync(
      "node",
      [
        new URL("../../tools/merge-args.mjs", import.meta.url).pathname,
        "--impl",
        path.join(dir, "units.json"),
      ],
      { encoding: "utf8" },
    ),
  );
};
out = await runImpl({
  rulesFile: "rules-impl.json",
  units: [{ id: "A-1" }],
  rules: { common: ["u.md"], roles: { reviewer: ["r2.md"] } },
});
assert.deepEqual(out.rules.common, ["a.md", "<outDir>/FEEDBACK.md", "u.md"]); // common, then implCommon, then units.json, a path once
assert.deepEqual(out.rules.roles, { reviewer: ["r.md", "r2.md"], committer: ["c.md"] }); // implRoles only, never the design round's roles
assert.deepEqual(out.units, [{ id: "A-1" }]);
assert.equal(out.rulesFile, undefined);
// --impl: the project file is printed as project, and the design round passes projectFile on as it is
await fs.writeFile(path.join(dir, "project.json"), JSON.stringify({ runDirPrefix: "/tmp/p-" }));
out = await runImpl({ rulesFile: "rules-impl.json", projectFile: "project.json" });
assert.deepEqual(out.project, { runDirPrefix: "/tmp/p-" });
assert.equal(out.projectFile, undefined);
out = await run({ projectFile: "project.json" });
assert.equal(out.projectFile, "project.json");
assert.equal(out.project, undefined);
console.log("ok");
