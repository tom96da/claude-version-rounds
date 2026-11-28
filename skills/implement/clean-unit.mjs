// Frees disk after a unit (or a PR stage) of a run: removes the unit's audit worktrees and targets and the regenerable
// bulk of the lane's build output. Touches nothing outside the run directory <runPrefix><version>.
// usage: node clean-unit.mjs   stdin {"root": run directory, "runPrefix": the prefix of a run directory, "regenerable": the
//   project's list of regenerable build output, "repo": main checkout, "mode": "regenerable"|"all"|"none",
//   "minFreeGB": number|null, "laneTarget": path, "laneBranch": branch,
//   "audits": [{"wt": path, "target": path, "branch": branch}]}
// Prints one JSON line {"ok", "stop", "freeBefore", "freeAfter", "removedBytes", "removed", "kept", "errors"}.
// mode applies to the lane target only: regenerable removes what the list names ({"maxDepth": n, "dirs": [names],
// "executablesIn": [names]}: every directory of a name in dirs, and every executable file without an extension in a
// directory of a name in executablesIn, down to maxDepth levels); all removes the whole lane target; none keeps it.
// An audit target is always removed; an audit worktree and its branch only when the worktree is clean and the branch
// has no commit that the lane branch lacks. ok is false when a check fails; stop is true when minFreeGB is given and
// the free space after the clean is below it.
import { execFileSync } from "node:child_process";
import { lstat, readdir, readFile, realpath, rm, statfs } from "node:fs/promises";
import path from "node:path";

const errors = [];
const removed = [];
const kept = [];
let removedBytes = 0;
let input = "";
for await (const chunk of process.stdin) input += chunk;
let a;
try {
  a = JSON.parse(input);
} catch (e) {
  console.log(
    JSON.stringify({ ok: false, stop: false, errors: [`the input is not JSON: ${e.message}`] }),
  );
  process.exit(1);
}
const root = String(a.root || "");
const free = async () => {
  const s = await statfs(root);
  return s.bavail * s.bsize;
};
const done = (o = {}) => {
  console.log(
    JSON.stringify({
      ok: errors.length === 0,
      stop: false,
      removedBytes,
      removed,
      kept,
      ...o,
      errors,
    }),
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
// a path is inside the run directory by its text and, when it exists, by its real path (no symbolic link leads out)
const inside = async (p) => {
  const r = path.resolve(String(p || ""));
  if (r === root || !r.startsWith(root + "/")) return false;
  const real = await realpath(r).catch(() => null);
  return real === null || real.startsWith(root + "/");
};
const sizeOf = async (p) => {
  const s = await lstat(p);
  if (!s.isDirectory()) return s.size;
  let n = 0;
  for (const e of await readdir(p)) n += await sizeOf(path.join(p, e));
  return n;
};
const remove = async (p, why) => {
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
const git = (...x) =>
  execFileSync("git", x, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const freeBefore = await free();

// the regenerable bulk that the project's list names: walk the target without following a symbolic link
const walk = async (list, dir, depth) => {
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
    kept.push(`${au.wt}: ${String(e.stderr || e.message).trim()}`);
  }
}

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
