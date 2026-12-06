/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/**
 * Prints the input of a round, designs.json or units.json with `rules` merged from the project's
 * rules file and the project file as `project`.
 *
 * usage: node merge-args.mjs [--impl] <designs.json or units.json>
 * --impl marks the implementation round. Nothing is printed when a chapter that the input names is
 * no heading of the plan (`<outDir>/PLAN.md`, the design round) or of the goal file (the
 * implementation round), or that file is missing.
 */
import fs from "node:fs/promises";
import path from "node:path";

/** Lists of rules shared by every role and lists per role. */
interface Rules {
  common?: string[];
  roles?: Record<string, string[]>;
}

/** The project's rules file. */
interface ProjectRules extends Rules {
  /** The lists the implementation round adds after `common`. */
  implCommon?: string[];
  /** The lists per role of the implementation round, in place of `roles`. */
  implRoles?: Record<string, string[]>;
}

/** A design or the units, which may name a chapter of the goal file. */
interface Chapter {
  /** A heading of the goal file. */
  chapter?: string;
  letter?: string;
  file?: string;
}

/** designs.json or units.json. */
interface Args {
  /** The directory the other paths are relative to, the working directory when missing. */
  root?: string;
  /** The project's rules file. */
  rulesFile?: string;
  /** The project file, with the values, limits and tools of the project, printed as `project`. */
  projectFile?: string;
  /** The goal file. */
  goal?: string;
  /** The artifact directory, which holds the plan. */
  outDir?: string;
  /** The round's own rules. */
  rules?: Rules;
  designs?: Chapter[];
  units?: Chapter;
}

const IMPL = process.argv.includes("--impl");
const file = process.argv.slice(2).find((a) => a !== "--impl");
if (!file) {
  console.error("usage: node merge-args.mjs [--impl] <designs.json or units.json>");
  process.exit(2);
}

/**
 * The paths of two lists, each once.
 *
 * @param a - the list that comes first
 * @param b - the list that follows
 * @returns the paths of a, then the paths of b that a lacks
 */
function union(a: string[] = [], b: string[] = []) {
  return [...new Set([...a, ...b])];
}

/**
 * Merges the project's rules with the round's own. The project's lists come first, and with
 * --impl they are `common` followed by `implCommon`, and `implRoles`.
 *
 * @param args - designs.json or units.json
 * @returns the merged rules
 */
async function mergeRules(args: Args) {
  const project: ProjectRules = args.rulesFile
    ? JSON.parse(await fs.readFile(path.resolve(args.root || ".", args.rulesFile), "utf8"))
    : { common: [], roles: {} };
  const projectCommon = IMPL
    ? [...(project.common || []), ...(project.implCommon || [])]
    : project.common;
  const projectRoles = (IMPL ? project.implRoles : project.roles) || {};
  const own = args.rules || { common: [], roles: {} };
  const roles: Record<string, string[]> = {};
  for (const role of new Set([...Object.keys(projectRoles), ...Object.keys(own.roles || {})]))
    roles[role] = union(projectRoles[role], (own.roles || {})[role]);
  return { common: union(projectCommon, own.common), roles };
}

/**
 * Exits with an error unless every chapter that the input names, a design's and the units', is a
 * heading of its file: the plan (`<outDir>/PLAN.md`) in the design round, the goal file in the
 * implementation round (where it may be the plan).
 *
 * @param args - designs.json or units.json
 */
async function checkChapters(args: Args) {
  const chapters = [...(args.designs || []), ...(args.units ? [args.units] : [])].filter(
    (d) => d.chapter,
  );
  if (!chapters.length) return;
  const place = IMPL ? String(args.goal ?? "") : path.join(args.outDir || ".", "PLAN.md");
  const name = IMPL ? "the goal file" : "the plan";
  let goal: string;
  try {
    goal = await fs.readFile(path.resolve(args.root || ".", place), "utf8");
  } catch {
    console.error(`${name} ${place} does not exist`);
    process.exit(1);
  }
  const headings = new Set<string | undefined>(
    [...goal.matchAll(/^#+[ \t]+(.*?)[ \t]*$/gm)].map((m) => m[1]),
  );
  const missing = chapters.filter((d) => !headings.has(d.chapter));
  if (missing.length) {
    for (const d of missing)
      console.error(`${d.letter || d.file}: the chapter "${d.chapter}" is no heading of ${place}`);
    process.exit(1);
  }
}

const args: Args = JSON.parse(await fs.readFile(file, "utf8"));
const rules = await mergeRules(args);
await checkChapters(args);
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
console.log(JSON.stringify({ ...rest, ...values, rules }));
