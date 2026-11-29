/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/**
 * Frees disk after a unit or a PR stage of a run. It removes the unit's audit worktrees and
 * targets and the regenerable bulk of the lane's build output, and touches nothing outside the run
 * directory.
 *
 * usage: node clean-unit.mjs < {@link Input}
 * Prints one JSON line {@link Output}.
 */
import { execFileSync } from "node:child_process";
import { lstat, readdir, readFile, realpath, rm, statfs } from "node:fs/promises";
import path from "node:path";

/** The project's list of regenerable build output. */
interface Regenerable {
  /** How many directory levels below the lane target are searched. */
  maxDepth: number;
  /** The names of the directories that are removed. */
  dirs: string[];
  /** The names of the directories whose executable files without an extension are removed. */
  executablesIn: string[];
}

/** An audit worktree with its target and branch. */
interface Audit {
  wt: string;
  target: string;
  branch: string;
}

/** The input on stdin. */
interface Input {
  /** The run directory, `<runPrefix><version>`. */
  root?: string;
  /** The prefix of a run directory. */
  runPrefix?: string;
  /** The path of the project's list of regenerable build output. */
  regenerable?: string;
  /** The main checkout. */
  repo: string;
  /** How the lane target is cleaned, `regenerable` when missing. */
  mode?: string;
  /** The free space in GB below which the lane stops. */
  minFreeGB?: number | null;
  laneTarget?: string;
  laneBranch: string;
  audits?: Audit[];
}

/** What the tool prints. */
interface Output {
  /** Whether every check passed. */
  ok: boolean;
  /** Whether minFreeGB is given and the free space after the clean is below it. */
  stop: boolean;
  /** The free bytes before the clean. */
  freeBefore?: number;
  /** The free bytes after the clean. */
  freeAfter?: number;
  removedBytes?: number;
  /** Each path removed, with why and its size. */
  removed?: string[];
  /** Each audit worktree kept, with why. */
  kept?: string[];
  /** Why the lane stops, when it stops. */
  message?: string;
  errors: string[];
}

const errors: string[] = [];
const removed: string[] = [];
const kept: string[] = [];
let removedBytes = 0;
let input = "";
for await (const chunk of process.stdin) input += chunk;
let a: Input;
try {
  a = JSON.parse(input);
} catch (e) {
  console.log(
    JSON.stringify({
      ok: false,
      stop: false,
      errors: [`the input is not JSON: ${(e as Error).message}`],
    } satisfies Output),
  );
  process.exit(1);
}
const root = String(a.root || "");
const free = async () => {
  const s = await statfs(root);
  return s.bavail * s.bsize;
};
const done: (o?: Partial<Output>) => never = (o = {}) => {
  console.log(
    JSON.stringify({
      ok: errors.length === 0,
      stop: false,
      removedBytes,
      removed,
      kept,
      ...o,
      errors,
    } satisfies Output),
  );
  process.exit(errors.length ? 1 : 0);
};
const prefix = String(a.runPrefix || "");
if (
  !prefix.startsWith("/") ||
  !root.startsWith(prefix) ||
  !/^[A-Za-z0-9._-]+$/.test(root.slice(prefix.length)) ||
  (await realpath(root).catch(() => null)) !== root
) {
  errors.push(
    `the run directory ${root} is not a real directory ${prefix || "<runPrefix>"}<version>`,
  );
  done();
}
/**
 * A path is inside the run directory by its text and, when it exists, by its real path, so no
 * symbolic link leads out.
 */
const inside = async (p: string | undefined) => {
  const r = path.resolve(String(p || ""));
  if (r === root || !r.startsWith(root + "/")) return false;
  const real = await realpath(r).catch(() => null);
  return real === null || real.startsWith(root + "/");
};
const sizeOf = async (p: string): Promise<number> => {
  const s = await lstat(p);
  if (!s.isDirectory()) return s.size;
  let n = 0;
  for (const e of await readdir(p)) n += await sizeOf(path.join(p, e));
  return n;
};
const remove = async (p: string, why: string) => {
  if (!(await inside(p))) {
    errors.push(`refused, outside ${root}: ${p}`);
    return;
  }
  const s = await lstat(p).catch(() => null);
  if (!s) return;
  const n = await sizeOf(p);
  await rm(p, { recursive: true, force: true });
  removedBytes += n;
  removed.push(`${p} (${why}, ${n} bytes)`);
};
const git = (...x: string[]) =>
  execFileSync("git", x, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const freeBefore = await free();

/** Removes the regenerable bulk that the project's list names, following no symbolic link. */
const walk = async (list: Regenerable, dir: string, depth: number): Promise<void> => {
  if (depth > list.maxDepth) return;
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    if (!e.isDirectory()) continue;
    if (list.dirs.includes(e.name)) await remove(p, e.name);
    else if (list.executablesIn.includes(e.name)) {
      for (const f of await readdir(p, { withFileTypes: true })) {
        if (!f.isFile() || f.name.includes(".")) continue;
        const fp = path.join(p, f.name);
        if ((await lstat(fp)).mode & 0o111) await remove(fp, "executable");
      }
    } else await walk(list, p, depth + 1);
  }
};
/**
 * Cleans the lane target by mode. regenerable removes what the project's list names down to its
 * maxDepth, all removes the whole lane target, and none keeps it.
 */
async function cleanLane() {
  const mode = a.mode || "regenerable";
  if (!["regenerable", "all", "none"].includes(mode))
    errors.push(`cleanTarget ${mode} is not regenerable, all or none`);
  else if (a.laneTarget && mode !== "none") {
    if (!(await inside(a.laneTarget))) errors.push(`refused, outside ${root}: ${a.laneTarget}`);
    else if (mode === "all") await remove(a.laneTarget, "the lane target");
    else if (await lstat(a.laneTarget).catch(() => null)) {
      const list = await readFile(String(a.regenerable || ""), "utf8").then(JSON.parse, () => null);
      if (
        !list ||
        !Number.isInteger(list.maxDepth) ||
        !Array.isArray(list.dirs) ||
        !Array.isArray(list.executablesIn)
      )
        errors.push(
          `the list of regenerable build output ${a.regenerable} is not {"maxDepth", "dirs", "executablesIn"}`,
        );
      else await walk(list, path.resolve(a.laneTarget), 0);
    }
  }
}

/**
 * Removes every audit target, and an audit worktree and its branch only when the worktree is clean
 * and the branch has no commit that the lane branch lacks.
 */
async function cleanAudits() {
  for (const au of a.audits || []) {
    await remove(au.target, "audit target");
    if (!(await inside(au.wt))) {
      errors.push(`refused, outside ${root}: ${au.wt}`);
      continue;
    }
    if (!(await lstat(au.wt).catch(() => null))) continue;
    try {
      const dirty = git("-C", au.wt, "status", "--porcelain");
      const own = git("-C", a.repo, "rev-list", `${a.laneBranch}..${au.branch}`);
      if (dirty || own) {
        kept.push(`${au.wt}: ${dirty ? "uncommitted changes" : "commits the lane branch lacks"}`);
        continue;
      }
      const n = await sizeOf(au.wt);
      git("-C", a.repo, "worktree", "remove", "--force", path.resolve(au.wt));
      git("-C", a.repo, "branch", "-D", au.branch);
      removedBytes += n;
      removed.push(`${au.wt} and ${au.branch} (audit worktree, ${n} bytes)`);
    } catch (e) {
      const { stderr, message } = e as { stderr?: Buffer; message: string };
      kept.push(`${au.wt}: ${String(stderr || message).trim()}`);
    }
  }
}

await cleanLane();
await cleanAudits();
const freeAfter = await free();
const min = typeof a.minFreeGB === "number" ? a.minFreeGB : null;
const stop = min !== null && freeAfter < min * 1024 ** 3;
done({
  freeBefore,
  freeAfter,
  stop,
  ...(stop
    ? {
        message: `the free space of ${root} is ${(freeAfter / 1024 ** 3).toFixed(1)} GB after the clean, below minFreeGB ${min}`,
      }
    : {}),
});
