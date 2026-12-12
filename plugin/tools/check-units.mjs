/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */
import { readFile } from "node:fs/promises";
import path from "node:path";

// src/tools/check-units.ts
const file = process.argv[2];
const root = process.argv[3] ?? process.cwd();
const errors = [];
const warnings = [];
const err = (m) => errors.push(m);
const exists = async (p) => {
	try {
		return await readFile(p, "utf8");
	} catch {
		return null;
	}
};
const isStr = (v) => typeof v === "string" && v.length > 0;
const isStrs = (v) => Array.isArray(v) && v.every(isStr);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
let t;
try {
	t = JSON.parse(await readFile(file, "utf8"));
} catch (e) {
	console.log(JSON.stringify({
		ok: false,
		errors: [`cannot read ${file}: ${e.message}`],
		warnings,
		criticalPath: [],
		widths: []
	}));
	process.exit(1);
}
if (!isStr(t.version)) err("version is missing");
if (!Array.isArray(t.prs) || !t.prs.length) err("prs is missing or empty");
if (!Array.isArray(t.units) || !t.units.length) err("units is missing or empty");
if (t.sharedFiles !== void 0 && !isStrs(t.sharedFiles)) err("sharedFiles is not a list of paths");
if (errors.length) {
	console.log(JSON.stringify({
		ok: false,
		errors,
		warnings,
		criticalPath: [],
		widths: []
	}));
	process.exit(1);
}
const KINDS = [
	"commit",
	"measure",
	"task"
];
const MODELS = ["sonnet", "haiku"];
const byId = /* @__PURE__ */ new Map();
for (const u of t.units) {
	if (!isStr(u.id)) {
		err("a unit has no id");
		continue;
	}
	if (byId.has(u.id)) err(`unit id ${u.id} is not unique`);
	byId.set(u.id, u);
	if (!isStr(u.design)) err(`${u.id}: design is missing`);
	if (!isStr(u.section)) err(`${u.id}: section is missing`);
	if (!MODELS.includes(u.model)) err(`${u.id}: model is not one of ${MODELS.join(", ")}`);
	if (!isStr(u.lane)) err(`${u.id}: lane is missing`);
	else if (!/^[A-Za-z0-9_-]+$/.test(u.lane) || u.lane === "integration") err(`${u.id}: lane ${u.lane} must be letters, digits, _ or - and not "integration"`);
	if (!isStrs(u.needs)) err(`${u.id}: needs is not a list of ids`);
	if (u.after === void 0) u.after = [];
	else if (!isStrs(u.after)) err(`${u.id}: after is not a list of ids`);
	if (!KINDS.includes(u.kind)) err(`${u.id}: kind is not one of ${KINDS.join(", ")}`);
	if (u.kind === "commit" && !isStr(u.title)) err(`${u.id}: a commit unit has no title`);
	if (!isStrs(u.files)) err(`${u.id}: files is not a list of paths`);
	if (!isStrs(u.checks)) err(`${u.id}: checks is not a list of commands`);
	if (u.bench !== void 0 && !["baseline", "gate"].includes(u.bench)) err(`${u.id}: bench is not baseline or gate`);
	if (!isStrs(u.measureRequests)) err(`${u.id}: measureRequests is not a list of ids`);
	if (u.branch !== void 0 && !(isStr(u.branch) && /^[A-Za-z0-9_-]+$/.test(u.branch))) err(`${u.id}: branch is not a name of letters, digits, _ or -`);
	if (u.batch !== void 0 && !(isStr(u.batch) && /^[A-Za-z0-9_-]+$/.test(u.batch))) err(`${u.id}: batch is not a name of letters, digits, _ or -`);
}
if (errors.length) {
	console.log(JSON.stringify({
		ok: false,
		errors,
		warnings,
		criticalPath: [],
		widths: []
	}));
	process.exit(1);
}
for (const u of t.units) {
	for (const n of u.needs) if (!byId.has(n)) err(`${u.id}: needs ${n}, which is not a unit`);
	for (const n of u.after) if (!byId.has(n)) err(`${u.id}: after ${n}, which is not a unit`);
	for (const n of u.after) if (u.needs.includes(n)) err(`${u.id}: ${n} is in both needs and after`);
}
const branchOf = (u) => u.branch === void 0 ? null : `${u.lane}\u0000${u.branch}`;
const prevInLane = /* @__PURE__ */ new Map();
const lastOfBranch = /* @__PURE__ */ new Map();
{
	const lastTrunk = /* @__PURE__ */ new Map();
	for (const u of t.units) {
		const b = branchOf(u);
		const prev = b ? lastOfBranch.has(b) ? lastOfBranch.get(b) : lastTrunk.get(u.lane) : lastTrunk.get(u.lane);
		prevInLane.set(u.id, prev === void 0 ? [] : [prev]);
		if (b) lastOfBranch.set(b, u.id);
		else lastTrunk.set(u.lane, u.id);
	}
	for (const u of t.units) {
		if (branchOf(u)) continue;
		for (const n of u.needs) {
			const k = byId.has(n) && byId.get(n).lane === u.lane ? branchOf(byId.get(n)) : null;
			if (k && !prevInLane.get(u.id).includes(lastOfBranch.get(k))) prevInLane.get(u.id).push(lastOfBranch.get(k));
		}
	}
}
const state = /* @__PURE__ */ new Map();
const visit = (id, stack) => {
	if (state.get(id) === 2) return;
	if (state.get(id) === 1) {
		err(`needs and after are circular: ${[...stack, id].join(" -> ")}`);
		return;
	}
	state.set(id, 1);
	const deps = [
		...byId.get(id).needs,
		...byId.get(id).after,
		...prevInLane.get(id)
	];
	for (const n of deps) if (byId.has(n)) visit(n, [...stack, id]);
	state.set(id, 2);
};
for (const id of byId.keys()) visit(id, []);
const laneIndex = /* @__PURE__ */ new Map();
for (const u of t.units) {
	const list = laneIndex.get(u.lane) ?? [];
	list.push(u.id);
	laneIndex.set(u.lane, list);
}
for (const u of t.units) {
	const list = laneIndex.get(u.lane);
	for (const n of [...u.needs, ...u.after]) {
		const other = byId.get(n);
		if (other && other.lane === u.lane && list.indexOf(n) > list.indexOf(u.id)) err(`${u.id}: needs ${n}, which comes later in lane ${u.lane}`);
	}
}
const batches = /* @__PURE__ */ new Map();
for (const u of t.units) if (isStr(u.batch)) batches.set(u.batch, [...batches.get(u.batch) ?? [], u]);
for (const [name, members] of batches) {
	const lanes = [...new Set(members.map((m) => m.lane))];
	if (lanes.length > 1) {
		err(`batch ${name} has units of two lanes (${lanes.join(", ")})`);
		continue;
	}
	const lane = lanes[0];
	const list = laneIndex.get(lane);
	const sorted = [...members].sort((x, y) => list.indexOf(x.id) - list.indexOf(y.id));
	const from = list.indexOf(sorted[0].id);
	const to = list.indexOf(sorted[sorted.length - 1].id);
	for (const id of list.slice(from, to + 1)) if (!members.some((m) => m.id === id)) err(`batch ${name} is not in a row of lane ${lane}: ${id} comes between its units`);
	for (const m of members) {
		if (m.kind !== "commit") err(`${m.id} (batch ${name}) is not a commit unit: a batch builds commits only`);
		if (m.branch !== void 0) err(`${m.id} (batch ${name}) is on a fork branch: a batch stays on the lane`);
		if (m.bench !== void 0) err(`${m.id} (batch ${name}) has a bench: it is measured before its own review`);
		if (m.measureRequests.length) err(`${m.id} (batch ${name}) has measure requests: they are answered before its own start`);
	}
	for (const m of sorted.slice(1)) for (const n of m.needs) {
		const o = byId.get(n);
		if (o && o.lane !== lane) err(`${m.id} (batch ${name}) needs ${n} of lane ${o.lane}: only the first unit of a batch gets the code of another lane, since the lane is rebased before a batch starts`);
	}
	const last = sorted[sorted.length - 1].id;
	for (const v of t.units) if (v.batch !== name) {
		for (const n of v.needs) if (members.some((m) => m.id === n) && n !== last) warnings.push(`${v.id} needs ${n}, which is in the middle of batch ${name}: it waits for the end of the batch`);
	}
}
for (const u of t.units) for (const n of u.needs) {
	const o = byId.get(n);
	const k = o && branchOf(o);
	if (!k) continue;
	if (branchOf(u) && branchOf(u) !== k) err(`${u.id} (branch ${u.branch}) needs ${n} of another branch ${o.branch}`);
	const last = lastOfBranch.get(k);
	const list = laneIndex.get(u.lane);
	if (!branchOf(u) && o.lane === u.lane && list.indexOf(last) > list.indexOf(u.id)) err(`${u.id} joins the branch ${o.branch} of lane ${u.lane} before its last unit ${last}`);
}
for (const [k, last] of lastOfBranch) {
	const lane = byId.get(last).lane;
	if (!t.units.some((u) => u.lane === lane && !branchOf(u) && u.needs.some((n) => byId.has(n) && branchOf(byId.get(n)) === k))) err(`the branch ${byId.get(last).branch} of lane ${lane} is joined by no unit`);
}
const histOf = /* @__PURE__ */ new Map();
for (const [lane] of laneIndex) {
	const out = [];
	const add = (keys) => {
		for (const v of t.units) if (keys.has(branchOf(v)) && !out.includes(v.id)) out.push(v.id);
	};
	for (const v of t.units.filter((x) => x.lane === lane && !branchOf(x))) {
		add(new Set(v.needs.filter((n) => byId.has(n) && byId.get(n).lane === lane && branchOf(byId.get(n))).map((n) => branchOf(byId.get(n)))));
		out.push(v.id);
	}
	for (const v of t.units) if (v.lane === lane && branchOf(v)) add(/* @__PURE__ */ new Set([branchOf(v)]));
	histOf.set(lane, out);
}
const laneStart = new Map([...laneIndex.keys()].map((l, i) => [l, i]));
for (const u of t.units) for (const n of [...u.needs, ...u.after]) {
	const o = byId.get(n);
	if (o && laneStart.get(o.lane) > laneStart.get(u.lane)) err(`${u.id} (lane ${u.lane}) waits for ${n} of lane ${o.lane}, which starts after it`);
}
{
	const waitsFor = new Map([...laneIndex.keys()].map((l) => [l, /* @__PURE__ */ new Set()]));
	for (const u of t.units) for (const n of [...u.needs, ...u.after]) if (byId.has(n) && byId.get(n).lane !== u.lane) waitsFor.get(u.lane).add(byId.get(n).lane);
	const needed = (l) => [...waitsFor.values()].some((s) => s.has(l));
	const order = [...laneIndex.keys()].sort((a, b) => Number(needed(b)) - Number(needed(a)) || laneIndex.get(b).length - laneIndex.get(a).length || laneStart.get(a) - laneStart.get(b));
	for (const [i, l] of order.entries()) for (const m of waitsFor.get(l)) if (order.indexOf(m) > i) warnings.push(`lane ${l} waits for lane ${m}, which the run starts after it: the plan may rely on starting a lane over the limit`);
}
const seen = /* @__PURE__ */ new Map();
for (const pr of t.prs) {
	if (!isStr(pr.id) || !isStr(pr.branch) || !isStrs(pr.units)) {
		err("a PR needs id, branch and units");
		continue;
	}
	const files = /* @__PURE__ */ new Set();
	for (const id of pr.units) {
		if (!byId.has(id)) {
			err(`${pr.id}: unit ${id} does not exist`);
			continue;
		}
		if (seen.has(id)) err(`unit ${id} is in two PRs (${seen.get(id)} and ${pr.id})`);
		seen.set(id, pr.id);
		for (const f of byId.get(id).files) files.add(f);
	}
	if (files.size > 100) {
		if (isStr(pr.overLimit) && pr.overLimit.trim()) warnings.push(`${pr.id} touches ${files.size} files, over the limit of 100: ${pr.overLimit.trim()}`);
		else err(`${pr.id} touches ${files.size} files, the limit is 100, and it has no overLimit reason`);
	}
}
for (const u of t.units) if (u.kind === "commit" && !seen.has(u.id)) err(`commit unit ${u.id} is in no PR`);
for (const [name, members] of batches) {
	const prs = [...new Set(members.map((m) => seen.get(m.id)).filter((x) => x !== void 0))];
	if (prs.length > 1) err(`batch ${name} is in two PRs (${prs.join(", ")}): a PR stage cannot run inside a batch`);
}
for (const [k, last] of lastOfBranch) {
	const lane = byId.get(last).lane;
	const join = t.units.find((u) => u.lane === lane && !branchOf(u) && u.needs.some((n) => byId.has(n) && branchOf(byId.get(n)) === k));
	if (!join) continue;
	for (const v of t.units) if (branchOf(v) === k && v.kind === "commit" && seen.has(v.id) && seen.get(v.id) !== seen.get(join.id)) err(`${v.id} (branch ${v.branch}) is in ${seen.get(v.id)}, but its join ${join.id} is in ${seen.get(join.id)}`);
}
if (laneIndex.size === 1) {
	const [lane] = [...laneIndex][0];
	const list = histOf.get(lane);
	let prev = null;
	for (const pr of t.prs) {
		if (!isStrs(pr.units)) continue;
		let last = prev;
		for (const id of pr.units) {
			const pos = list.indexOf(id);
			if (pos < 0) continue;
			if (prev && pos < prev.pos) err(`${pr.id}: unit ${id} comes before ${prev.unit} (${prev.pr}) in lane ${lane}; with one lane the PRs follow the order of the commits of the lane`);
			if (!last || pos > last.pos) last = {
				pr: pr.id,
				unit: id,
				pos
			};
		}
		prev = last;
	}
}
for (const u of t.units) for (const n of u.needs) if (byId.has(n) && byId.get(n).lane !== u.lane) warnings.push(`${u.id} (lane ${u.lane}) needs ${n} of lane ${byId.get(n).lane}: the lane is rebased onto its commit`);
for (const u of t.units) for (const n of u.after ?? []) if (byId.has(n) && byId.get(n).lane !== u.lane && !u.needs.includes(n)) warnings.push(`${u.id} (lane ${u.lane}) is after ${n} of lane ${byId.get(n).lane}: after only orders the start and brings no code; use needs when ${u.id} builds on the code of ${n}`);
const prOrder = new Map(t.prs.map((pr, i) => [pr.id, i]));
const ancestors = {
	code: /* @__PURE__ */ new Map(),
	all: /* @__PURE__ */ new Map()
};
const anc = (id, withAfter = false) => {
	const memo = withAfter ? ancestors.all : ancestors.code;
	if (memo.has(id)) return memo.get(id);
	const s = /* @__PURE__ */ new Set();
	memo.set(id, s);
	const u = byId.get(id);
	const deps = [
		...u.needs,
		...withAfter ? u.after : [],
		...prevInLane.get(id)
	];
	for (const n of deps) {
		if (!byId.has(n)) continue;
		s.add(n);
		for (const a of anc(n, withAfter)) s.add(a);
	}
	return s;
};
if (!errors.some((e) => e.includes("circular"))) for (const u of t.units) {
	if (u.kind !== "commit" || !seen.has(u.id)) continue;
	for (const n of anc(u.id)) if (seen.has(n) && prOrder.get(seen.get(n)) > prOrder.get(seen.get(u.id))) err(`${u.id} (${seen.get(u.id)}) depends on ${n}, which is in the later ${seen.get(n)}`);
}
const branches = t.prs.map((pr) => pr.branch);
for (const b of new Set(branches.filter((b, i) => branches.indexOf(b) !== i))) err(`the branch name ${b} is used by two PRs`);
const shared = new Set(t.sharedFiles ?? []);
const ids = [...byId.keys()];
if (!errors.some((e) => e.includes("circular"))) for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
	const a = byId.get(ids[i]);
	const b = byId.get(ids[j]);
	if (anc(a.id, true).has(b.id) || anc(b.id, true).has(a.id)) continue;
	if (a.lane === b.lane) {
		const line = (u) => u.branch === void 0 ? "the lane" : `branch ${u.branch}`;
		for (const f of a.files.filter((x) => b.files.includes(x))) warnings.push(`${a.id} (${line(a)}) and ${b.id} (${line(b)}) of lane ${a.lane} can run at the same time and both touch ${f}`);
		continue;
	}
	for (const f of a.files.filter((x) => b.files.includes(x))) if (shared.has(f)) warnings.push(`${a.id} and ${b.id} both touch the shared file ${f}`);
	else err(`${a.id} and ${b.id} can run at the same time and both touch ${f}, which is not in sharedFiles`);
}
const circular = errors.some((e) => e.includes("circular"));
if (!circular) {
	const explicit = /* @__PURE__ */ new Map();
	const reach = (id) => {
		const memo = explicit.get(id);
		if (memo) return memo;
		const r = /* @__PURE__ */ new Set();
		explicit.set(id, r);
		for (const n of [...byId.get(id).needs, ...byId.get(id).after]) {
			if (!byId.has(n)) continue;
			r.add(n);
			for (const a of reach(n)) r.add(a);
		}
		return r;
	};
	for (const u of t.units) {
		const [p] = prevInLane.get(u.id);
		if (p === void 0) continue;
		const prev = byId.get(p);
		if (branchOf(u) && branchOf(prev) !== branchOf(u)) continue;
		if (u.needs.some((n) => byId.has(n) && branchOf(byId.get(n)) && !branchOf(u))) continue;
		if (reach(u.id).has(p) || prev.lane !== u.lane) continue;
		warnings.push(`${u.id} (lane ${u.lane}) only follows ${p} by the order of its lane, with no needs or after between them: it could run beside ${p} on another lane or a branch, or it needs the dependency written`);
	}
}
let criticalPath = [];
let widths = [];
if (!circular) {
	const depth = /* @__PURE__ */ new Map();
	const via = /* @__PURE__ */ new Map();
	const level = (id) => {
		const known = depth.get(id);
		if (known !== void 0) return known;
		let best = 0;
		let from;
		const u = byId.get(id);
		for (const n of [
			...u.needs,
			...u.after,
			...prevInLane.get(id)
		]) {
			if (!byId.has(n)) continue;
			const d = level(n);
			if (d > best) {
				best = d;
				from = n;
			}
		}
		depth.set(id, best + 1);
		via.set(id, from);
		return best + 1;
	};
	for (const id of byId.keys()) level(id);
	let end;
	for (const [id, d] of depth) if (end === void 0 || d > depth.get(end)) end = id;
	for (let at = end; at !== void 0; at = via.get(at)) criticalPath.unshift(at);
	widths = Array.from({ length: criticalPath.length }, () => 0);
	for (const d of depth.values()) widths[d - 1]++;
}
const cache = /* @__PURE__ */ new Map();
for (const u of t.units) {
	const p = path.resolve(root, u.design);
	if (!cache.has(p)) cache.set(p, await exists(p));
	const text = cache.get(p);
	if (text === null) {
		err(`${u.id}: design file ${u.design} does not exist`);
		continue;
	}
	if (!new RegExp(`^#{1,6}\\s+(?:[A-Za-z]+[- ])?${esc(u.section)}(?:[.\\s:]|$)`, "m").test(text)) err(`${u.id}: ${u.design} has no heading for section ${u.section}`);
}
console.log(JSON.stringify({
	ok: errors.length === 0,
	errors,
	warnings,
	criticalPath,
	widths
}));
process.exit(errors.length ? 1 : 0);

export {  };