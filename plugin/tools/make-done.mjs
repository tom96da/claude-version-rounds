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
const labelsOf = [...results.keys()];
const lastResult = (label) => {
	const own = new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( again( \\d+)?)?$`);
	let found;
	for (const [k, v] of results) if (own.test(k)) found = v;
	return found;
};
for (const u of table.units) {
	if (u.kind !== "commit") continue;
	const rec = lastResult(`record ${u.id}`);
	const clean = results.get(`clean ${u.id}`);
	if (rec?.ok && rec.subject) {
		finished.set(u.id, clean?.ok && !clean.stop ? { subject: rec.subject } : {
			subject: rec.subject,
			at: "record"
		});
		continue;
	}
	const made = results.get(`commit ${u.id}`);
	const subject = made?.ok ? made.message?.split("\n")[0] : void 0;
	if (!subject) continue;
	const tip = results.get(`tip ${u.id}`);
	const checked = labelsOf.some((l) => l.startsWith(`checks ${u.id}-c`));
	finished.set(u.id, {
		subject,
		at: tip?.ok ? "record" : checked ? "checks" : "review"
	});
}
for (const u of table.units) {
	if (!u.batch) continue;
	const rec = lastResult(`batch ${u.id} record`);
	if (rec?.ok) {
		for (const x of rec.units ?? []) if (x.unit && x.subject && byId.has(x.unit)) finished.set(x.unit, { subject: x.subject });
	}
}
const doneFile = flag("--done")[0];
if (doneFile) {
	const raw = JSON.parse(await readFile(doneFile, "utf8"));
	for (const [id, d] of Object.entries(raw.done ?? raw)) if (byId.has(id) && !finished.has(id)) finished.set(id, {
		subject: d.subject,
		at: d.at
	});
}
const FORMAT = "%H%x1f%s%x1f%(trailers:key=Round-Unit,valueonly,separator=%x2C)";
const parse = (log) => log.split("\n").filter(Boolean).map((l) => {
	const [sha = "", subject = "", unit = ""] = l.split("");
	return {
		sha,
		subject,
		unit: unit.trim() || null
	};
});
const commitsOf = (branch) => {
	const out = tryGit("log", "--reverse", `--format=${FORMAT}`, `${base}..${branch}`);
	if (out === null) return null;
	return parse(out);
};
const done = {};
const lanes = [...new Set(table.units.map((u) => u.lane))];
const branchOf = (lane) => `lane/${table.version}/${lane}`;
const onLane = /* @__PURE__ */ new Map();
for (const lane of lanes) {
	const c = commitsOf(branchOf(lane));
	if (c) onLane.set(lane, c);
}
const listsOf = (u) => {
	const lists = [onLane.get(u.lane) ?? []];
	if (u.branch !== void 0) lists.push(commitsOf(`${branchOf(u.lane)}+${u.branch}`) ?? []);
	return lists;
};
const touches = (sha, u) => {
	return (tryGit("show", "--name-only", "--format=", sha) ?? "").split("\n").filter(Boolean).some((p) => (u.files ?? []).some((f) => p === f || p.startsWith(f.endsWith("/") ? f : `${f}/`)));
};
const reworded = [];
for (const [id, f] of finished) {
	const u = byId.get(id);
	const lists = listsOf(u);
	const named = lists.map((l) => l.filter((c) => c.unit === id)).find((h) => h.length);
	const hits = lists.map((l) => l.filter((c) => c.unit === null && c.subject === f.subject));
	const found = named ?? hits.find((h) => h.length) ?? [];
	if (found.length === 1) done[id] = {
		lane: u.lane,
		sha: found[0].sha,
		extra: "",
		subject: found[0].subject,
		...f.at ? { at: f.at } : {}
	};
	else if (!found.length) reworded.push([id, f]);
	else notes.push(found.length ? `${id}: ${found.length} commits of ${branchOf(u.lane)} have the subject "${f.subject}"; it is not done` : `${id}: no commit of ${branchOf(u.lane)} has the subject "${f.subject}"; it is not done`);
}
for (const [id, f] of reworded) {
	const u = byId.get(id);
	const lists = listsOf(u);
	const same = (v) => v.lane === u.lane && v.branch === u.branch;
	const before = table.units.slice(0, table.units.indexOf(u)).filter((v) => same(v) && done[v.id]).at(-1);
	const taken = new Set(Object.values(done).map((d) => d.sha));
	let found;
	for (const list of lists) {
		const at = before ? list.findIndex((c) => c.sha === done[before.id].sha) : -1;
		const next = list[at + 1];
		const free = next && next.unit === null && !taken.has(next.sha);
		if ((before ? at >= 0 : true) && free && touches(next.sha, u)) {
			found = next;
			break;
		}
	}
	if (found) {
		done[id] = {
			lane: u.lane,
			sha: found.sha,
			extra: "",
			subject: found.subject,
			...f.at ? { at: f.at } : {}
		};
		notes.push(`${id}: its commit was found by its parent and its files, as the subject changed from "${f.subject}" to "${found.subject}"`);
	} else notes.push(`${id}: no commit of ${branchOf(u.lane)} has the subject "${f.subject}", and none that follows the unit before it changes its files; it is not done`);
}
const unfinished = [];
for (const [lane, commits] of onLane) {
	const shas = new Set(Object.values(done).filter((d) => d.lane === lane).map((d) => d.sha));
	const last = commits.map((c) => c.sha).findLastIndex((s) => shas.has(s));
	const above = commits.slice(last + 1).map(({ sha, subject }) => ({
		sha,
		subject
	}));
	if (above.length) unfinished.push({
		lane,
		branch: branchOf(lane),
		after: last >= 0 ? commits[last].sha : base,
		commits: above
	});
	const between = commits.slice(0, last + 1).filter((c) => !shas.has(c.sha));
	if (between.length) notes.push(`${branchOf(lane)} holds ${between.length} commit(s) between finished units that no unit names (${between.map((c) => c.subject).join("; ")}): a submodule commit belongs in the \`extra\` of its unit as <parent>..<last commit>; a copy picked from another lane does not`);
}
const covered = {};
const lineOfUnit = (u) => u.branch === void 0 ? u.lane : `${u.lane}+${u.branch}`;
const lineNames = [...new Set(table.units.map(lineOfUnit))];
for (const line of lineNames) {
	const lane = line.split("+")[0];
	const fork = table.units.find((u) => lineOfUnit(u) === line && u.branch !== void 0);
	let head = tryGit("rev-parse", "--verify", `lane/${table.version}/${line}`);
	if (head === null && fork) {
		const before = table.units.slice(0, table.units.indexOf(fork)).filter((u) => u.lane === lane && u.branch === void 0).at(-1);
		head = before && done[before.id]?.sha || tryGit("rev-parse", "--verify", base);
	}
	if (head === null) continue;
	const below = commitsOf(head) ?? [];
	const subjects = new Set(below.map((c) => c.subject));
	const named = new Set(below.map((c) => c.unit));
	const inPr = new Set((table.prs ?? []).filter((pr) => tryGit("merge-base", "--is-ancestor", pr.branch, head) !== null && tryGit("merge-base", "--is-ancestor", pr.branch, base) === null).flatMap((pr) => pr.units));
	const held = Object.entries(done).filter(([id]) => byId.get(id)?.kind === "commit" && byId.get(id)?.lane !== lane).filter(([id, d]) => inPr.has(id) || named.has(id) || tryGit("merge-base", "--is-ancestor", d.sha, head) !== null || subjects.has(d.subject)).map(([id]) => id);
	if (held.length) covered[line] = held;
}
const joined = lineNames.filter((line) => {
	const ids = Object.keys(done).filter((id) => lineOfUnit(byId.get(id)) === line);
	const onItsLane = (id) => (onLane.get(byId.get(id).lane) ?? []).some((c) => c.sha === done[id].sha);
	return line.includes("+") && ids.length > 0 && ids.every(onItsLane);
});
const madeLines = lineNames.filter((l) => l.includes("+") && tryGit("rev-parse", "--verify", `lane/${table.version}/${l}`) !== null);
const baseOf = {};
const baseSha = tryGit("rev-parse", "--verify", base);
for (const lane of lanes) {
	const head = tryGit("rev-parse", "--verify", branchOf(lane));
	if (head === null) continue;
	const first = table.units.find((u) => u.lane === lane && u.branch === void 0 && done[u.id]);
	const below = first ? tryGit("rev-parse", "--verify", `${done[first.id].sha}^`) : head;
	if (below !== null && below !== baseSha) baseOf[lane] = below;
}
for (const line of madeLines) {
	const head = tryGit("rev-parse", "--verify", `lane/${table.version}/${line}`);
	if (head === null) continue;
	const own = table.units.find((u) => lineOfUnit(u) === line && done[u.id] && tryGit("merge-base", "--is-ancestor", done[u.id].sha, head) !== null);
	const below = own ? tryGit("rev-parse", "--verify", `${done[own.id].sha}^`) : head;
	if (below !== null && below !== baseSha) baseOf[line] = below;
}
const donePrs = {};
const prs = table.prs ?? [];
let below = base;
for (const pr of prs.slice(0, -1)) {
	const ok = lastResult(`point ${pr.id} after`)?.ok;
	const units = pr.units.filter((id) => byId.get(id)?.kind === "commit");
	if (!ok || units.some((id) => !done[id] || done[id].at) || tryGit("rev-parse", "--verify", pr.branch) === null) break;
	const commits = parse(tryGit("log", "--reverse", `--format=${FORMAT}`, `${below}..${pr.branch}`) ?? "").flatMap((c) => {
		const unit = units.find((id) => c.unit ? c.unit === id : done[id]?.subject === c.subject);
		return unit ? [{
			unit,
			sha: c.sha,
			message: c.subject
		}] : [];
	});
	if (commits.length !== units.length) {
		notes.push(`${pr.id}: its branch ${pr.branch} does not hold the commit of every unit; it is built again`);
		break;
	}
	donePrs[pr.id] = { commits };
	below = pr.branch;
}
console.log(JSON.stringify({
	done,
	donePrs,
	covered,
	joined,
	madeLines,
	baseOf,
	unfinished,
	notes
}));

export {  };