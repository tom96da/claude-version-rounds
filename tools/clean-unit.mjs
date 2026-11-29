/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */
import { execFileSync } from "node:child_process";
import { lstat, readFile, readdir, realpath, rm, statfs } from "node:fs/promises";
import path from "node:path";

// src/tools/clean-unit.ts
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
	console.log(JSON.stringify({
		ok: false,
		stop: false,
		errors: [`the input is not JSON: ${e.message}`]
	}));
	process.exit(1);
}
const root = String(a.root || "");
const free = async () => {
	const s = await statfs(root);
	return s.bavail * s.bsize;
};
const done = (o = {}) => {
	console.log(JSON.stringify({
		ok: errors.length === 0,
		stop: false,
		removedBytes,
		removed,
		kept,
		...o,
		errors
	}));
	process.exit(errors.length ? 1 : 0);
};
const prefix = String(a.runPrefix || "");
if (!prefix.startsWith("/") || !root.startsWith(prefix) || !/^[A-Za-z0-9._-]+$/.test(root.slice(prefix.length)) || await realpath(root).catch(() => null) !== root) {
	errors.push(`the run directory ${root} is not a real directory ${prefix || "<runPrefix>"}<version>`);
	done();
}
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
	if (!await inside(p)) {
		errors.push(`refused, outside ${root}: ${p}`);
		return;
	}
	if (!await lstat(p).catch(() => null)) return;
	const n = await sizeOf(p);
	await rm(p, {
		recursive: true,
		force: true
	});
	removedBytes += n;
	removed.push(`${p} (${why}, ${n} bytes)`);
};
const git = (...x) => execFileSync("git", x, {
	encoding: "utf8",
	stdio: [
		"ignore",
		"pipe",
		"pipe"
	]
}).trim();
const freeBefore = await free();
const walk = async (list, dir, depth) => {
	if (depth > list.maxDepth) return;
	for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
		const p = path.join(dir, e.name);
		if (!e.isDirectory()) continue;
		if (list.dirs.includes(e.name)) await remove(p, e.name);
		else if (list.executablesIn.includes(e.name)) for (const f of await readdir(p, { withFileTypes: true })) {
			if (!f.isFile() || f.name.includes(".")) continue;
			const fp = path.join(p, f.name);
			if ((await lstat(fp)).mode & 73) await remove(fp, "executable");
		}
		else await walk(list, p, depth + 1);
	}
};
async function cleanLane() {
	const mode = a.mode || "regenerable";
	if (![
		"regenerable",
		"all",
		"none"
	].includes(mode)) errors.push(`cleanTarget ${mode} is not regenerable, all or none`);
	else if (a.laneTarget && mode !== "none") {
		if (!await inside(a.laneTarget)) errors.push(`refused, outside ${root}: ${a.laneTarget}`);
		else if (mode === "all") await remove(a.laneTarget, "the lane target");
		else if (await lstat(a.laneTarget).catch(() => null)) {
			const list = await readFile(String(a.regenerable || ""), "utf8").then(JSON.parse, () => null);
			if (!list || !Number.isInteger(list.maxDepth) || !Array.isArray(list.dirs) || !Array.isArray(list.executablesIn)) errors.push(`the list of regenerable build output ${a.regenerable} is not {"maxDepth", "dirs", "executablesIn"}`);
			else await walk(list, path.resolve(a.laneTarget), 0);
		}
	}
}
async function cleanAudits() {
	for (const au of a.audits || []) {
		await remove(au.target, "audit target");
		if (!await inside(au.wt)) {
			errors.push(`refused, outside ${root}: ${au.wt}`);
			continue;
		}
		if (!await lstat(au.wt).catch(() => null)) continue;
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
			const { stderr, message } = e;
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
	...stop ? { message: `the free space of ${root} is ${(freeAfter / 1024 ** 3).toFixed(1)} GB after the clean, below minFreeGB ${min}` } : {}
});

export {  };