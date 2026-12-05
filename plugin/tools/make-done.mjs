/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";

// src/tools/make-done.ts
const args = process.argv.slice(2);
const flag = (name) => {
	const out = [];
	for (let i = 0; i < args.length; i++) if (args[i] === name && args[i + 1]) out.push(args[i + 1]);
	return out;
};
const [unitsFile, root] = args.filter((a, i) => !a.startsWith("--") && ![
	"--base",
	"--done",
	"--journal"
].includes(args[i - 1] ?? ""));
if (!unitsFile || !root) {
	console.error("usage: node make-done.mjs <units.json> <repo root> [--base <branch>] [--done <file>] [--journal <journal.jsonl>]...");
	process.exit(2);
}
const base = flag("--base")[0] ?? "main";
const git = (...a) => execFileSync("git", [
	"-C",
	root,
	...a
], {
	encoding: "utf8",
	stdio: [
		"ignore",
		"pipe",
		"pipe"
	]
}).trimEnd();
const tryGit = (...a) => {
	try {
		return git(...a);
	} catch {
		return null;
	}
};
const table = JSON.parse(await readFile(unitsFile, "utf8"));
const byId = new Map(table.units.map((u) => [u.id, u]));
const notes = [];
const results = /* @__PURE__ */ new Map();
for (const file of flag("--journal")) {
	const labels = /* @__PURE__ */ new Map();
	for (const line of (await readFile(file, "utf8")).split("\n").filter(Boolean)) {
		const e = JSON.parse(line);
		if (e.type === "started" && e.key && e.label) labels.set(e.key, e.label);
		else if (e.type === "result" && e.key && labels.has(e.key)) results.set(labels.get(e.key), e.result);
	}
}
const finished = /* @__PURE__ */ new Map();
for (const u of table.units) {
	if (u.kind !== "commit") continue;
	const rec = results.get(`record ${u.id}`);
	const clean = results.get(`clean ${u.id}`);
	if (rec?.ok && rec.subject && clean?.ok && !clean.stop) finished.set(u.id, { subject: rec.subject });
}
const doneFile = flag("--done")[0];
if (doneFile) {
	const raw = JSON.parse(await readFile(doneFile, "utf8"));
	for (const [id, d] of Object.entries(raw.done ?? raw)) if (byId.has(id) && !finished.has(id)) finished.set(id, { subject: d.subject });
}
const commitsOf = (branch) => {
	const out = tryGit("log", "--reverse", "--format=%H%x1f%s", `${base}..${branch}`);
	if (out === null) return null;
	return out.split("\n").filter(Boolean).map((l) => {
		const [sha = "", subject = ""] = l.split("");
		return {
			sha,
			subject
		};
	});
};
const done = {};
const lanes = [...new Set(table.units.map((u) => u.lane))];
const branchOf = (lane) => `lane/${table.version}/${lane}`;
const onLane = /* @__PURE__ */ new Map();
for (const lane of lanes) {
	const c = commitsOf(branchOf(lane));
	if (c) onLane.set(lane, c);
}
for (const [id, f] of finished) {
	const u = byId.get(id);
	const lists = [onLane.get(u.lane) ?? []];
	if (u.branch !== void 0) lists.push(commitsOf(`${branchOf(u.lane)}+${u.branch}`) ?? []);
	const found = lists.map((l) => l.filter((c) => c.subject === f.subject)).find((h) => h.length) ?? [];
	if (found.length === 1) done[id] = {
		lane: u.lane,
		sha: found[0].sha,
		extra: "",
		subject: f.subject
	};
	else notes.push(found.length ? `${id}: ${found.length} commits of ${branchOf(u.lane)} have the subject "${f.subject}"; it is not done` : `${id}: no commit of ${branchOf(u.lane)} has the subject "${f.subject}"; it is not done`);
}
const unfinished = [];
for (const [lane, commits] of onLane) {
	const shas = new Set(Object.values(done).filter((d) => d.lane === lane).map((d) => d.sha));
	const last = commits.map((c) => c.sha).findLastIndex((s) => shas.has(s));
	const above = commits.slice(last + 1);
	if (above.length) unfinished.push({
		lane,
		branch: branchOf(lane),
		after: last >= 0 ? commits[last].sha : base,
		commits: above
	});
	const between = commits.slice(0, last + 1).filter((c) => !shas.has(c.sha));
	if (between.length) notes.push(`${branchOf(lane)} holds ${between.length} commit(s) between finished units that no unit names (${between.map((c) => c.subject).join("; ")}): a submodule commit belongs in the \`extra\` of its unit as <parent>..<last commit>; a copy picked from another lane does not`);
}
console.log(JSON.stringify({
	done,
	unfinished,
	notes
}));

export {  };