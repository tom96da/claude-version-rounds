// Prints the input of the workflow: designs.json with `rules` merged from the project's rules file.
// usage: node merge-args.mjs [--impl] <designs.json or units.json>
// designs.json may name the project's rules file in `rulesFile` (relative to `root`). The lists of that file come first and the
// lists of designs.json `rules` follow; a path that is in both stays once.
// With --impl (the implementation round) the project's lists are `common` followed by `implCommon`, and `implRoles`. In both
// rounds the project file that `projectFile` names (relative to `root`: the values, limits and tools of the project) is
// printed as `project`.
// Every `chapter` that designs.json names (a design's, and the units' when it has one) must be a heading of the goal file
// (`goal`, relative to `root`); a missing chapter or goal file is an error and nothing is printed.
import fs from "node:fs/promises";
import path from "node:path";

const IMPL = process.argv.includes("--impl");
const file = process.argv.slice(2).find((a) => a !== "--impl");
if (!file) {
  console.error("usage: node merge-args.mjs [--impl] <designs.json or units.json>");
  process.exit(2);
}
const args = JSON.parse(await fs.readFile(file, "utf8"));
const project = args.rulesFile
  ? JSON.parse(await fs.readFile(path.resolve(args.root || ".", args.rulesFile), "utf8"))
  : { common: [], roles: {} };
const projectCommon = IMPL
  ? [...(project.common || []), ...(project.implCommon || [])]
  : project.common;
const projectRoles = (IMPL ? project.implRoles : project.roles) || {};
const own = args.rules || { common: [], roles: {} };
const union = (a = [], b = []) => [...new Set([...a, ...b])];
const roles = {};
for (const role of new Set([...Object.keys(projectRoles), ...Object.keys(own.roles || {})]))
  roles[role] = union(projectRoles[role], (own.roles || {})[role]);
const chapters = [...(args.designs || []), ...(args.units ? [args.units] : [])].filter(
  (d) => d.chapter,
);
if (chapters.length) {
  let goal;
  try {
    goal = await fs.readFile(path.resolve(args.root || ".", String(args.goal ?? "")), "utf8");
  } catch {
    console.error(`the goal file ${args.goal} does not exist`);
    process.exit(1);
  }
  const headings = new Set([...goal.matchAll(/^#+[ \t]+(.*?)[ \t]*$/gm)].map((m) => m[1]));
  const missing = chapters.filter((d) => !headings.has(d.chapter));
  if (missing.length) {
    for (const d of missing)
      console.error(
        `${d.letter || d.file}: the chapter "${d.chapter}" is no heading of ${args.goal}`,
      );
    process.exit(1);
  }
}
const values = args.projectFile
  ? {
      project: JSON.parse(
        await fs.readFile(path.resolve(args.root || ".", args.projectFile), "utf8"),
      ),
    }
  : {};
const rest = { ...args };
delete rest.rulesFile;
delete rest.projectFile;
console.log(
  JSON.stringify({
    ...rest,
    ...values,
    rules: { common: union(projectCommon, own.common), roles },
  }),
);
