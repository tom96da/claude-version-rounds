/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { appendFile, copyFile, mkdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";

// src/tools/step.ts
const END = "";
const mode = process.argv[2] ?? "";
let text = "";
for await (const chunk of process.stdin) text += chunk;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const run = (cmd, args, cwd) => {
	const r = spawnSync(cmd, args, {
		cwd,
		encoding: "utf8",
		maxBuffer: 67108864
	});
	return {
		ok: r.status === 0,
		out: (r.stdout ?? "").trimEnd(),
		all: `${r.stdout ?? ""}${r.stderr ?? ""}${r.error?.message ?? ""}`.trim()
	};
};
const git = (dir, ...args) => run("git", [
	"-C",
	dir,
	...args
]);
const read = (dir, ...args) => {
	const r = git(dir, ...args);
	if (!r.ok) throw new Error(`git ${args.join(" ")}: ${r.all}`);
	return r.out;
};
const lines = (s) => s.split("\n").filter(Boolean);
const done = (ok, note = "") => ({
	ok,
	note
});
const dirty = (wt) => read(wt, "status", "--porcelain", "--untracked-files=all");
async function advice({ file, entry, fields }) {
	await mkdir(path.dirname(file), { recursive: true });
	const before = existsSync(file) ? await readFile(file, "utf8") : "";
	const last = Math.max(0, ...[...before.matchAll(/^## A(\d+)$/gm)].map((m) => Number(m[1])));
	const said = (v) => typeof v === "string" ? v : JSON.stringify(v ?? "");
	const body = fields.map((f) => `${f}: ${said(entry[f])}`);
	await appendFile(file, `## A${last + 1}\n${body.join("\n")}\n\n`);
	return done(true);
}
async function summaryOf(file, waitSeconds) {
	const until = Date.now() + waitSeconds * 1e3;
	for (;;) {
		const summary = existsSync(file) ? await readFile(file, "utf8") : "";
		const isDone = /^DONE\s*$/m.test(summary);
		if (isDone || Date.now() >= until) return {
			ok: true,
			done: isDone,
			summary
		};
		await sleep(Math.min(2e3, Math.max(100, until - Date.now())));
	}
}
const MODES = {
	async copy({ from, to }) {
		await mkdir(path.dirname(to), { recursive: true });
		await copyFile(from, to);
		return done(true);
	},
	async append({ file, text: added }) {
		await mkdir(path.dirname(file), { recursive: true });
		await appendFile(file, `${added}\n`);
		return done(true);
	},
	advice,
	worktree({ repo, wt, branch, command }) {
		if (existsSync(wt) && git(wt, "branch", "--show-current").out === branch) return done(true);
		const [cmd = "", ...args] = command;
		const r = run(cmd, args, repo);
		return done(r.out.split("\n").at(-1) === `worktree ${wt}`, r.all.slice(-2e3));
	},
	head: ({ wt }) => ({
		ok: true,
		sha: read(wt, "rev-parse", "HEAD"),
		note: ""
	}),
	resume({ wt, sha }) {
		const head = read(wt, "rev-parse", "HEAD");
		const detail = lines(read(wt, "show", "--name-only", "--format=", "HEAD"));
		const note = head === sha ? "" : `the head is ${head}`;
		return {
			ok: head === sha,
			sha: read(wt, "rev-parse", "HEAD^"),
			detail,
			note
		};
	},
	tip({ wt }) {
		const note = read(wt, "log", "-1", "--format=%H%n%s");
		return {
			ok: !/^(fixup|squash)! /.test(note.split("\n")[1] ?? ""),
			note,
			detail: lines(dirty(wt))
		};
	},
	ref({ wt, name }) {
		const r = git(wt, "update-ref", name, "HEAD");
		return done(r.ok, r.all);
	},
	switch({ wt, branch }) {
		const left = dirty(wt);
		if (left) return done(false, left);
		const r = git(wt, "switch", branch);
		return done(r.ok, r.ok ? "" : r.all);
	},
	detach({ wt, branch }) {
		const r = git(wt, "switch", "--detach", branch);
		return done(r.ok, r.ok ? "" : r.all);
	},
	async exists({ files }) {
		const missing = [];
		for (const f of files) {
			const found = await stat(f).catch(() => null);
			if (!found || !found.size) missing.push(f);
		}
		return done(!missing.length, missing.join(", "));
	},
	log: ({ repo, base, branches }) => ({
		ok: true,
		prs: branches.map((branch, i) => ({
			branch,
			commits: read(repo, "log", "--reverse", `--format=%H%x00%B${END}`, `${branches[i - 1] ?? base}..${branch}`).split(END).map((c) => c.trim()).filter(Boolean).map((c) => {
				const [sha = "", message = ""] = c.split("\0");
				return {
					sha,
					message: message.trim()
				};
			})
		}))
	}),
	gather: ({ repo, root, version, into, lanes }) => ({
		ok: true,
		lanes: lanes.map((name) => {
			const wt = path.join(root, "wt", name);
			const status = existsSync(wt) ? dirty(wt) : "";
			const cherry = git(repo, "cherry", into, `lane/${version}/${name}`).out;
			return {
				name,
				status,
				cherry,
				plus: lines(cherry).filter((l) => l.startsWith("+ ")).map((l) => l.slice(2)).map((sha) => ({
					sha,
					unit: git(repo, "log", "-1", "--format=%(trailers:key=Round-Unit,valueonly)", sha).out
				}))
			};
		})
	}),
	remove: ({ repo, commands }) => ({
		ok: true,
		removed: [],
		evidence: [],
		kept: commands.flatMap((command) => {
			const r = run("bash", ["-c", command], repo);
			return r.ok ? [] : [{
				name: command,
				place: repo,
				reason: r.all
			}];
		})
	}),
	async checks({ repo, file, start, waitSeconds, delaySeconds }) {
		await rm(file, { force: true });
		await sleep(delaySeconds * 1e3);
		spawn("bash", ["-c", start], {
			cwd: repo,
			detached: true,
			stdio: "ignore"
		}).unref();
		return summaryOf(file, waitSeconds);
	},
	wait: ({ file, waitSeconds }) => summaryOf(file, waitSeconds)
};
async function main() {
	const of = MODES[mode];
	if (!of) throw new Error(`usage: step.mjs ${Object.keys(MODES).join("|")}`);
	return of(JSON.parse(text));
}
try {
	console.log(JSON.stringify(await main()));
} catch (e) {
	console.log(JSON.stringify({
		ok: false,
		note: e.message
	}));
	process.exitCode = 1;
}

export {  };