/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */
import { atom, read, update } from "claude-code";

// src/view/draw/scene.ts
const SCREENS = [
	"flow",
	"pr",
	"lane"
];
const DESIGN_SCREENS = ["flow", "designs"];
const [MARK_WIDTH, WORD_WIDTH] = [4, 8];

// src/view/round/demo.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
function demoJournal(table, steps) {
	const rows = [];
	const done = /* @__PURE__ */ new Set();
	const lanes = /* @__PURE__ */ new Map();
	const prs = /* @__PURE__ */ new Map();
	const built = /* @__PURE__ */ new Set();
	let n = 0;
	const start = (label) => {
		const key = `k${n++}`;
		rows.push({
			type: "started",
			key,
			label
		});
		return key;
	};
	const planOf = (id, i) => [
		`history ${id}`,
		`impl ${id}`,
		`commit ${id}`,
		`review ${id} sonnet 1`,
		...i % 3 === 0 ? [`fix ${id} sonnet1 0`, `review ${id} sonnet 2`] : [],
		...i % 7 === 0 ? [`fix ${id} sonnet2 0`, `review ${id} sonnet 3`] : [],
		`checks ${id}-c1`,
		`record ${id}`
	];
	for (let step = 0; step < steps; step++) {
		for (const [i, u] of table.units.entries()) {
			if (done.has(u.id) || lanes.has(u.lane) || !u.needs.every((x) => done.has(x))) continue;
			if (table.units.find((v) => v.lane === u.lane && !done.has(v.id))?.id !== u.id) continue;
			const plan = planOf(u.id, i);
			lanes.set(u.lane, {
				unit: u.id,
				plan,
				left: 2 + i * 5 % 7,
				key: start(plan[0])
			});
			if (i % 5 === 2) rows.push({
				type: "started",
				key: `d${u.id}`,
				label: `decide ${u.id} 0`
			});
		}
		for (const [lane, job] of lanes) {
			if (--job.left > 0) continue;
			if (job.key === "") {
				job.key = start(job.plan[0]);
				job.left = 2 + (step + job.unit.length) % 6;
				continue;
			}
			rows.push({
				type: "result",
				key: job.key
			});
			rows.push({
				type: "result",
				key: `d${job.unit}`
			});
			job.plan.shift();
			if (!job.plan.length) {
				done.add(job.unit);
				lanes.delete(lane);
				continue;
			}
			job.key = "";
			job.left = 3;
		}
		for (const p of table.prs) {
			if (built.has(p.id) || !p.units.every((u) => done.has(u))) continue;
			let job = prs.get(p.id);
			if (!job) {
				if (prs.size) continue;
				const plan = [
					`integrate ${p.id}`,
					`review ${p.id} opus 1`,
					`fix ${p.id} opus1 0`,
					`checks ${p.id}-c1`,
					`point ${p.id} after`
				];
				job = {
					plan,
					key: start(plan[0]),
					left: 4
				};
				prs.set(p.id, job);
				continue;
			}
			if (--job.left > 0) continue;
			rows.push({
				type: "result",
				key: job.key
			});
			job.plan.shift();
			if (!job.plan.length) {
				built.add(p.id);
				prs.delete(p.id);
				continue;
			}
			job.key = start(job.plan[0]);
			job.left = 4;
		}
	}
	return rows;
}

// src/view/round/labels.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const UNIT_STAGE = {
	impl: "implement",
	commit: "commit",
	batch: "commit",
	review: "review",
	audit: "review",
	fix: "fix",
	fixup: "fix",
	settle: "fix",
	checks: "checks",
	diagnose: "checks",
	tip: "record",
	record: "record",
	clean: "record"
};
const PREPARE = /* @__PURE__ */ new Set([
	"history",
	"head",
	"worktree"
]);
const NEXT = {
	implement: "commit",
	commit: "review"
};
const SIDE$1 = {
	decide: "decide",
	consult: "decide",
	advise: "decide",
	measure: "decide",
	recover: "recover"
};
const PR_STEPS = [
	"integrate",
	"review",
	"fix",
	"checks",
	"point"
];
const PR_STEP = {
	integrate: 0,
	review: 1,
	fix: 2,
	fixup: 2,
	settle: 2,
	checks: 3,
	diagnose: 3,
	point: 4
};
const verbOf = (label) => label.split(" ")[0];
const namesOf = (label) => label.split(" ").slice(1).map((w) => w.replace(/-c\d+.*$/, ""));

// src/view/round/history.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const isRecord = (label) => {
	const words = label.split(" ");
	return words[0] === "record" || words[0] === "batch" && words.includes("record");
};
function notePr(history, id, { label, type }) {
	const verb = verbOf(label);
	const pointed = verb === "point" && !label.split(" ").includes("before");
	if (verb in PR_STEP && (verb !== "point" || pointed)) history.prStep.set(id, PR_STEP[verb]);
	if (pointed && type === "result") history.prDone.add(id);
}
function noteUnit(history, id, lane, { label, type, at }) {
	if (type === "result" && isRecord(label)) history.done.add(id);
	const verb = verbOf(label);
	const stage = isRecord(label) ? "record" : UNIT_STAGE[verb];
	const before = history.latest.get(id);
	const fresh = {
		lane,
		unit: id,
		isEnded: false,
		at
	};
	if (stage && type === "started") {
		const round = verb === "review" ? Number(label.split(" ").at(-1)) || 1 : before?.round ?? 1;
		history.latest.set(id, {
			...fresh,
			stage,
			round
		});
	} else if (stage && type === "result" && before?.stage === stage) {
		before.isEnded = true;
		before.at = at;
	} else if (PREPARE.has(verb) && !before?.stage) history.latest.set(id, {
		...fresh,
		round: 1
	});
}
function readHistory(table, rows) {
	const lanes = new Map(table.units.map((u) => [u.id, u.lane]));
	const prIds = new Set(table.prs.map((p) => p.id));
	const history = {
		running: [],
		done: new Set(table.done),
		latest: /* @__PURE__ */ new Map(),
		prStep: /* @__PURE__ */ new Map(),
		prDone: new Set(table.donePrs)
	};
	const open = /* @__PURE__ */ new Map();
	const labels = /* @__PURE__ */ new Map();
	rows.forEach((row, at) => {
		if (row.type === "started" && row.key && row.label) {
			labels.set(row.key, row.label);
			open.set(row.key, row.label);
		} else if (row.key) open.delete(row.key);
		const label = row.key ? labels.get(row.key) : void 0;
		if (!label) return;
		const id = namesOf(label).find((w) => lanes.has(w) || prIds.has(w));
		if (!id) return;
		const call = {
			label,
			type: row.type,
			at
		};
		if (prIds.has(id)) notePr(history, id, call);
		else noteUnit(history, id, lanes.get(id), call);
	});
	history.running = [...open.values()];
	return history;
}

// src/view/round/derive.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
function activeUnits(table, running) {
	const units = new Set(table.units.map((u) => u.id));
	return new Set(running.filter((l) => UNIT_STAGE[verbOf(l)]).flatMap((l) => namesOf(l).filter((w) => units.has(w))));
}
function tokenOf(last, active, running) {
	const { lane, unit, stage, isEnded, round } = last;
	const own = {
		lane,
		unit,
		round
	};
	if (stage && active.has(unit)) return {
		...own,
		stage,
		state: "run"
	};
	const side = running.find((l) => SIDE$1[verbOf(l)] && namesOf(l).includes(unit));
	if (side) return {
		...own,
		stage: stage ?? "implement",
		state: "wait",
		wait: verbOf(side)
	};
	if (!stage) return {
		...own,
		stage: "implement",
		state: "move",
		from: "queue"
	};
	const next = isEnded ? NEXT[stage] : void 0;
	return next ? {
		...own,
		stage: next,
		state: "move",
		from: stage
	} : {
		...own,
		stage,
		state: "wait"
	};
}
function laneTokens(table, { latest, done, running }) {
	const active = activeUnits(table, running);
	const byLane = /* @__PURE__ */ new Map();
	for (const t of latest.values()) {
		if (done.has(t.unit) && !active.has(t.unit)) continue;
		const other = byLane.get(t.lane);
		if (!other || other.at < t.at) byLane.set(t.lane, t);
	}
	return Array.from(byLane.values(), (last) => tokenOf(last, active, running));
}
function idleLanes(table, done, busy) {
	const queue = [];
	const waiting = [];
	const doneByLane = [];
	for (const lane of new Set(table.units.map((u) => u.lane))) {
		const own = table.units.filter((u) => u.lane === lane);
		const finished = own.filter((u) => done.has(u.id)).map((u) => u.id);
		if (finished.length) doneByLane.push({
			lane,
			units: finished
		});
		if (busy.has(lane)) continue;
		const next = own.find((u) => !done.has(u.id));
		if (!next) continue;
		const on = next.needs.filter((n) => !done.has(n));
		if (on.length) waiting.push({
			lane,
			unit: next.id,
			on
		});
		else queue.push({
			lane,
			unit: next.id
		});
	}
	return {
		queue,
		waiting,
		doneByLane
	};
}
function sideTracks$1(table, running) {
	const lanes = new Map(table.units.map((u) => [u.id, u.lane]));
	const prIds = new Set(table.prs.map((p) => p.id));
	return running.flatMap((label) => {
		const kind = SIDE$1[verbOf(label)];
		if (!kind) return [];
		const id = namesOf(label).find((w) => lanes.has(w) || prIds.has(w));
		return [{
			who: id ? lanes.get(id) ?? id : "?",
			kind,
			label
		}];
	});
}
function prStates(table, { running, prStep, prDone }) {
	const active = new Set(running.flatMap(namesOf));
	return table.prs.map((p) => {
		const isBuilding = active.has(p.id) || prStep.has(p.id) && !prDone.has(p.id);
		return {
			id: p.id,
			state: isBuilding ? "active" : prDone.has(p.id) ? "done" : "todo",
			step: prStep.get(p.id) ?? 0
		};
	});
}
function derive(table, rows) {
	const history = readHistory(table, rows);
	const tokens = laneTokens(table, history);
	return {
		version: table.version,
		total: table.units.length,
		done: table.units.filter((u) => history.done.has(u.id)).map((u) => u.id),
		tokens,
		...idleLanes(table, history.done, new Set(tokens.map((t) => t.lane))),
		sides: sideTracks$1(table, history.running),
		prs: prStates(table, history)
	};
}

// src/view/round/design.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const DESIGN_STAGES = [
	"write",
	"measure",
	"reconcile",
	"review",
	"fix",
	"units",
	"whole"
];
function isDesignTable(text) {
	try {
		const d = JSON.parse(text);
		return Array.isArray(d.designs) && d.designs.some((x) => typeof x.letter === "string");
	} catch {
		return false;
	}
}
function parseDesignTable(text) {
	const d = JSON.parse(text);
	return {
		version: d.version ?? "?",
		designs: (d.designs ?? []).map((x) => ({
			letter: String(x.letter),
			file: x.file ?? "",
			model: x.model
		}))
	};
}
const PHASE_STAGE = {
	Write: "write",
	Measure: "measure",
	Review: "review",
	Fix: "fix"
};
const PHASE_ORDER = {
	Write: 0,
	Measure: 1,
	Reconcile: 2,
	Review: 3,
	Fix: 4,
	Units: 5,
	"Whole review": 6
};
function stepOf(calls, isLater) {
	if (!calls.length) return "todo";
	if (calls.some((c) => c.isOpen)) return "run";
	return isLater || calls.length ? "done" : "todo";
}
function deriveDesign(table, rows) {
	const letters = new Set(table.designs.map((d) => d.letter));
	const open = /* @__PURE__ */ new Map();
	const calls = [];
	const written = /* @__PURE__ */ new Set();
	const latest = /* @__PURE__ */ new Map();
	const passes = /* @__PURE__ */ new Map();
	const rounds = /* @__PURE__ */ new Map();
	const seen = /* @__PURE__ */ new Map();
	let now = 0;
	for (const row of rows) if (row.type === "started" && row.key && row.label) {
		const call = {
			phase: row.phase ?? "",
			label: row.label,
			isOpen: true
		};
		seen.set(row.key, call);
		open.set(row.key, call);
		calls.push(call);
		now = Math.max(now, PHASE_ORDER[call.phase] ?? 0);
		const words = call.label.split(" ");
		const letter = words.slice(1).find((w) => letters.has(w));
		if (letter && call.phase in PHASE_STAGE) {
			latest.set(letter, call);
			if (call.phase === "Measure" && !/ (decide|classify)\b/.test(call.label) && words[0] === "measure") passes.set(letter, (passes.get(letter) ?? 0) + 1);
			const round = /^r(\d+)$/.exec(words[2] ?? "")?.[1];
			if (round) rounds.set(letter, Math.max(rounds.get(letter) ?? 0, Number(round)));
		}
	} else if (row.key) {
		const call = seen.get(row.key);
		if (call) {
			call.isOpen = false;
			const words = call.label.split(" ");
			if (call.phase === "Write" && words[0] === "write" && letters.has(words[1] ?? "")) written.add(words[1]);
		}
		open.delete(row.key);
	}
	const inPhase = (name) => calls.filter((c) => c.phase === name);
	const detailOf = (call, passesOf, model) => {
		if (!call) return "";
		const words = call.label.split(" ");
		if (call.phase === "Review") return words.slice(2).join(" ");
		if (call.phase === "Fix") return `fix ${words[2] ?? ""}`.trim();
		if (call.phase === "Measure") return `pass ${passesOf}`;
		return model ?? words[2] ?? "";
	};
	return {
		version: table.version,
		designs: table.designs.map((d) => {
			const call = latest.get(d.letter);
			const stage = PHASE_STAGE[call?.phase ?? "Write"];
			return {
				letter: d.letter,
				file: d.file,
				stage,
				state: call?.isOpen ? "run" : "wait",
				detail: detailOf(call, passes.get(d.letter) ?? 0, d.model),
				passes: passes.get(d.letter) ?? 0,
				round: rounds.get(d.letter) ?? 0,
				written: written.has(d.letter)
			};
		}),
		steps: {
			reconcile: stepOf(inPhase("Reconcile"), now > 2),
			units: stepOf(inPhase("Units"), now > 5),
			whole: stepOf(inPhase("Whole review"), false)
		},
		now,
		sides: [...open.values()].flatMap((c) => {
			if (c.phase !== "Advise" && c.phase !== "Decide") return [];
			return [{
				who: c.label.split(" ").slice(1).find((w) => letters.has(w)) ?? "?",
				kind: "decide",
				label: c.label
			}];
		})
	};
}

// src/view/round/journal.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
function parseJournal(text) {
	return text.split("\n").flatMap((line) => {
		try {
			return line.trim() ? [JSON.parse(line)] : [];
		} catch {
			return [];
		}
	});
}
const CHUNK = 4194304;
function utf8Length(text) {
	let n = 0;
	for (const ch of text) {
		const code = ch.codePointAt(0);
		n += code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4;
	}
	return n;
}
async function readTail(read, tail, size = CHUNK) {
	for (;;) {
		const chunk = await read(tail.offset, size);
		const isFull = utf8Length(chunk) >= size - 3;
		const end = chunk.lastIndexOf("\n") + 1;
		const taken = end > 0 ? chunk.slice(0, end) : isFull ? chunk : "";
		if (!taken) return;
		for (const row of parseJournal(taken)) tail.rows.push(row);
		tail.offset += utf8Length(taken);
		if (!isFull) return;
	}
}

// src/view/round/table.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
function parseTable(text) {
	const d = JSON.parse(text);
	const units = (d.units ?? []).map((u) => ({
		id: u.id,
		lane: u.branch ? `${u.lane}+${u.branch}` : u.lane,
		needs: u.needs ?? [],
		...u.after?.length ? { after: u.after } : {},
		title: u.title ?? ""
	}));
	return {
		version: d.version ?? "?",
		units,
		prs: (d.prs ?? []).map((p) => ({
			id: p.id,
			units: p.units ?? [],
			branch: p.branch
		})),
		done: Object.keys(d.done ?? {}),
		donePrs: Object.keys(d.donePrs ?? {}),
		maxLanes: [d.maxLanes, d.project?.maxLanes].find((v) => Number.isInteger(v) && v >= 1)
	};
}
function withPlan(table, text) {
	const live = parseTable(text);
	return {
		...table,
		units: live.units,
		prs: live.prs,
		maxLanes: table.maxLanes ?? live.maxLanes
	};
}
function sampleTable() {
	const u = (id, lane, needs = []) => ({
		id,
		lane,
		needs,
		title: `unit ${id}`
	});
	return {
		version: "demo",
		units: [
			u("D-1", "WDC"),
			u("D-2", "WCL"),
			u("A-1", "WAB"),
			u("A-2", "WAB", ["A-1", "D-1"]),
			u("A-3", "WAB", ["A-2"]),
			u("C-1", "WO"),
			u("C-2", "WS"),
			u("C-3", "WCD", [
				"A-2",
				"C-1",
				"C-2"
			]),
			u("E-1", "WE"),
			u("E-2", "WE", ["D-2"])
		],
		prs: [
			{
				id: "PR1",
				units: ["D-1", "D-2"]
			},
			{
				id: "PR2",
				units: [
					"A-1",
					"A-2",
					"A-3"
				]
			},
			{
				id: "PR3",
				units: [
					"C-1",
					"C-2",
					"C-3",
					"E-1",
					"E-2"
				]
			}
		],
		done: [],
		donePrs: []
	};
}

// src/view/panel/state.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const PANE = "round";
const frameAtom = atom({
	plugin: "version-rounds",
	key: "frame"
}, 0);
const EMPTY_VIEW = {
	version: "",
	total: 0,
	done: [],
	tokens: [],
	queue: [],
	waiting: [],
	doneByLane: [],
	sides: [],
	prs: []
};
const panel = {
	source: null,
	tail: {
		offset: 0,
		rows: []
	},
	view: null,
	designView: null,
	auto: false,
	ticker: null,
	ticks: 0,
	now: 0,
	isAnimated: true,
	isSquare: true,
	place: "band",
	isCompact: false,
	height: null,
	pulses: [],
	screen: "flow",
	selected: 0,
	pan: 0,
	fresh: /* @__PURE__ */ new Map(),
	since: /* @__PURE__ */ new Map()
};
function reset() {
	panel.view = null;
	panel.designView = null;
	panel.screen = "flow";
	panel.tail = {
		offset: 0,
		rows: []
	};
	panel.ticks = 0;
	panel.pulses = [];
	panel.selected = 0;
	panel.pan = 0;
	panel.fresh.clear();
	panel.since.clear();
}

// src/view/panel/refresh.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const TICK_MS = 150;
const POLL_TICKS = 7;
function stop() {
	panel.ticker?.cancel();
	panel.ticker = null;
}
async function rowsOf($, source) {
	const path = source.journal;
	if (!path) return source.kind === "implement" ? demoJournal(source.table, Math.floor(panel.ticks / 4) + 3) : [];
	try {
		await readTail((offset, length) => $.fs.read(path, {
			offset,
			length
		}), panel.tail);
	} catch {
		return null;
	}
	return panel.tail.rows;
}
async function followPlan($, source) {
	if (source.kind !== "implement" || !source.dir) return;
	const path = `${source.dir}/units.run.json`;
	try {
		const at = (await $.fs.stat(path)).mtimeMs;
		if (at === source.planAt || at < source.startedAt) return;
		source.table = withPlan(source.table, await $.fs.read(path));
		source.planAt = at;
	} catch {}
}
function noteMoves(table, before, next, frame) {
	const was = new Map(before.tokens.map((t) => [t.lane, t]));
	for (const t of next.tokens) {
		const old = was.get(t.lane);
		const from = !old ? "queue" : old.unit !== t.unit ? "record" : old.stage;
		if (from !== t.stage) panel.pulses.push({
			lane: t.lane,
			from,
			to: t.stage,
			at: frame
		});
	}
	for (const id of next.done) if (!before.done.includes(id)) {
		panel.fresh.set(id, frame);
		const lane = table.units.find((u) => u.id === id)?.lane;
		if (lane) panel.pulses.push({
			lane,
			from: "record",
			to: "done",
			at: frame
		});
	}
}
function age(next, frame) {
	panel.pulses = panel.pulses.filter((p) => frame - p.at < 12 + 8);
	for (const [id, at] of panel.fresh) if (frame - at >= 40) panel.fresh.delete(id);
	for (const t of next.tokens) {
		const key = `${t.unit} ${t.stage} ${t.round}`;
		if (panel.since.get(t.lane)?.key !== key) panel.since.set(t.lane, {
			key,
			at: panel.now
		});
	}
}
async function refresh($, frame) {
	const { source } = panel;
	if (!source) return;
	const rows = await rowsOf($, source);
	if (!rows) return;
	panel.now = await $.clock.now();
	if (source.kind === "design") {
		panel.designView = deriveDesign(source.designs, rows);
		panel.view = EMPTY_VIEW;
		return;
	}
	await followPlan($, source);
	const next = derive(source.table, rows);
	if (panel.view) noteMoves(source.table, panel.view, next, frame);
	age(next, frame);
	panel.view = next;
}
function startTicker($) {
	stop();
	panel.ticker = $.clock.every(TICK_MS, () => {
		panel.ticks++;
		(async () => {
			const isPoll = panel.ticks % POLL_TICKS === 0;
			if (isPoll) await refresh($, panel.ticks);
			if (panel.isAnimated || isPoll) await update($, frameAtom, () => panel.ticks);
		})();
	});
}

// src/view/panel/actions.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
async function redraw($) {
	await update($, frameAtom, (frame) => frame + 1);
}
async function showCompact($, isCompact) {
	panel.isCompact = isCompact;
	if (isCompact) {
		panel.place = "band";
		await $.ui.close({ id: PANE });
	}
	startTicker($);
	await redraw($);
}
async function closeView($) {
	stop();
	panel.source = null;
	await $.ui.close({ id: PANE });
	await redraw($);
}
async function toggleAnimation($) {
	panel.isAnimated = !panel.isAnimated;
	await redraw($);
}
async function showScreen($, screen) {
	const screens = panel.source?.kind === "design" ? DESIGN_SCREENS : SCREENS;
	const next = screens[(screens.indexOf(panel.screen) + 1) % screens.length];
	panel.screen = screen ?? next;
	await redraw($);
}
async function select($, step) {
	panel.selected += step;
	await redraw($);
}
async function scroll($, columns) {
	panel.pan = Math.max(0, panel.pan + columns);
	await redraw($);
}

// src/view/panel/open.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
async function openPane($) {
	const { height } = panel;
	await $.ui.open({
		id: PANE,
		title: "Round",
		focus: true,
		closeOnEscape: true,
		...height !== null && height !== 1e400 ? {
			rows: height,
			columns: height * 2
		} : { placement: "full" }
	});
}
async function openView($) {
	reset();
	await refresh($, 0);
	await update($, frameAtom, () => 0);
	if (panel.place === "pane" && !panel.isCompact) await openPane($);
	startTicker($);
	const { journal } = panel.source;
	return journal ? `Watching ${journal}` : "Demo of a made-up round.";
}

// src/view/round/find.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const HEAD = 65536;
const KIND_OF_NAME = [["design-round", "design"], ["implement-round", "implement"]];
async function kindOf(port, scripts, runId) {
	const script = (await port.list(scripts).catch(() => [])).find((f) => f.name.endsWith(`-${runId}.js`));
	if (!script) return null;
	const head = await port.read(`${scripts}/${script.name}`, { length: 600 }).catch(() => "");
	const name = /name:\s*["']([^"']+)["']/.exec(head)?.[1] ?? "";
	return KIND_OF_NAME.find(([word]) => name.includes(word))?.[1] ?? null;
}
async function findRuns(port, root) {
	const runs = [];
	for (const session of await port.list(root).catch(() => [])) {
		if (session.kind !== "dir") continue;
		const base = `${root}/${session.name}`;
		const dirs = await port.list(`${base}/subagents/workflows`).catch(() => []);
		for (const entry of dirs) {
			const journal = `${base}/subagents/workflows/${entry.name}/journal.jsonl`;
			if (!entry.name.startsWith("wf_") || !await port.exists(journal)) continue;
			const kind = await kindOf(port, `${base}/workflows/scripts`, entry.name);
			if (!kind) continue;
			runs.push({
				runId: entry.name,
				dir: `${base}/subagents/workflows/${entry.name}`,
				journal,
				kind,
				isRunning: !await port.exists(`${base}/workflows/${entry.name}.json`),
				at: await port.mtime(journal)
			});
		}
	}
	return runs.sort((a, b) => Number(b.isRunning) - Number(a.isRunning) || b.at - a.at);
}
const PLACES = [
	/(\/[^\s"'\\]+)\/FEEDBACK\.md/,
	/check-units\.mjs (\/[^\s"'\\]+)\/units\.json/,
	/(\/[^\s"'\\]+)\/designs\.json/
];
async function tableOf(port, run) {
	const agents = parseJournal(await port.read(run.journal, { length: HEAD }).catch(() => "")).filter((r) => r.agentId).slice(0, 8);
	for (const agent of agents) {
		const text = await port.read(`${run.dir}/agent-${agent.agentId}.jsonl`, { length: HEAD }).catch(() => "");
		for (const place of PLACES) {
			const dir = place.exec(text)?.[1];
			if (!dir) continue;
			const names = run.kind === "design" ? ["designs.json"] : ["impl-args.json", "units.json"];
			for (const name of names) if (await port.exists(`${dir}/${name}`)) return `${dir}/${name}`;
		}
	}
	return null;
}

// src/view/panel/source.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
function portOf($) {
	return {
		list: (path) => $.fs.list(path),
		exists: (path) => $.fs.exists(path),
		read: (path, options) => options ? $.fs.read(path, options) : $.fs.read(path),
		mtime: async (path) => (await $.fs.stat(path)).mtimeMs
	};
}
async function projectRoot($) {
	return `${await $.env.get("HOME")}/.claude/projects/${(await $.session.cwd()).replace(/[^A-Za-z0-9]/g, "-")}`;
}
async function startOf($, journal) {
	try {
		const head = {
			offset: 0,
			length: 65536
		};
		const first = parseJournal(await $.fs.read(journal, head)).find((r) => r.agentId);
		const transcript = await $.fs.read(journal.replace("journal.jsonl", `agent-${first.agentId}.jsonl`), head);
		const at = /"timestamp":"([^"]+)"/.exec(transcript)?.[1];
		return at ? Date.parse(at) : await $.clock.now();
	} catch {
		return await $.clock.now();
	}
}
function sourceOf(text, journal, startedAt, runId, tablePath) {
	const common = {
		journal,
		startedAt,
		...runId ? { runId } : {}
	};
	const dir = tablePath?.slice(0, tablePath.lastIndexOf("/"));
	return isDesignTable(text) ? {
		kind: "design",
		designs: parseDesignTable(text),
		...common
	} : {
		kind: "implement",
		table: parseTable(text),
		...dir ? { dir } : {},
		...common
	};
}
async function demoSource($, tablePath) {
	return {
		kind: "implement",
		table: {
			...tablePath ? parseTable(await $.fs.read(tablePath)) : sampleTable(),
			done: [],
			donePrs: []
		},
		journal: null,
		startedAt: await $.clock.now()
	};
}
async function runSource($, tablePath, named) {
	const text = await $.fs.read(tablePath);
	const kind = isDesignTable(text) ? "design" : "implement";
	const run = named ? void 0 : (await findRuns(portOf($), await projectRoot($))).find((r) => r.kind === kind);
	const journal = named ?? run?.journal;
	if (!journal) return null;
	return sourceOf(text, journal, await startOf($, journal), run?.runId, tablePath);
}
async function detectSource($, runId) {
	const runs = await findRuns(portOf($), await projectRoot($));
	const run = runId ? runs.find((r) => r.runId === runId) : runs.find((r) => r.isRunning);
	if (!run) return { error: runId ? `No round of the plugin has the run ${runId} in this directory.` : "No round of the plugin is running in this directory." };
	const path = await tableOf(portOf($), run);
	if (!path) return { error: `The table of the run ${run.runId} was not found.` };
	return { source: sourceOf(await $.fs.read(path), run.journal, await startOf($, run.journal), run.runId, path) };
}

// src/view/panel/auto.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const KEY = "auto";
async function setAuto($, value) {
	if (value === "on" || value === "off") {
		await $.store.set("auto", value);
		panel.auto = value === "on";
	}
	const is = await $.store.get("auto") === "on";
	return `A round of the plugin ${is ? "opens the view when it starts" : "does not open the view by itself"} (${KEY} ${is ? "on" : "off"}).`;
}
async function tryOpen($) {
	if (panel.source || await $.store.get("auto") !== "on") return;
	try {
		const found = await detectSource($);
		if ("error" in found) return;
		panel.source = found.source;
		await openView($);
	} catch {
		panel.source = null;
	}
}

// src/view/panel/commands.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const COMMAND = "version-rounds:view";
const USAGE = "Usage: /version-rounds:view [units.json or impl-args.json or wf_id] [journal.jsonl] | /version-rounds:view demo [units.json] | /version-rounds:view anim on|off | /version-rounds:view shape square|full | /version-rounds:view height <rows>|full | /version-rounds:view place band|pane | /version-rounds:view compact [off] | /version-rounds:view screen [flow|pr|lane] | /version-rounds:view auto on|off | /version-rounds:view off";
async function animate(value) {
	panel.isAnimated = value !== "off";
	return `Animation ${panel.isAnimated ? "on" : "off"}.`;
}
async function compact($, value) {
	const isCompact = value !== "off";
	if (!panel.source) {
		panel.isCompact = isCompact;
		return `Run /version-rounds:view first. ${USAGE}`;
	}
	await showCompact($, isCompact);
	return isCompact ? "Only the first line shows, above the prompt." : "The whole view shows above the prompt.";
}
async function moveTo($, value) {
	panel.place = value === "pane" ? "pane" : "band";
	panel.isCompact = false;
	await $.ui.close({ id: PANE });
	return `The view opens ${panel.place === "band" ? "above the prompt" : "in a pane"}. Run /version-rounds:view again.`;
}
async function resize($, value) {
	const rows = Number(value);
	panel.height = rows > 0 ? Math.floor(rows) : value === "full" ? 1e400 : null;
	await $.ui.close({ id: PANE });
	return `The view takes ${panel.height === null ? "the default height" : panel.height === 1e400 ? "all the rows there are" : `${panel.height} rows`}. Run /version-rounds:view again.`;
}
async function reshape($, value) {
	panel.isSquare = value !== "full";
	await redraw($);
	return `The view is ${panel.isSquare ? "square" : "as large as the pane"}.`;
}
async function switchTo($, value) {
	const screen = SCREENS.find((x) => x === value);
	if (value && !screen) return `The screens are ${SCREENS.join(", ")}.`;
	await showScreen($, screen);
	return `The view shows the ${panel.screen} screen.`;
}
async function off($) {
	await closeView($);
	return "The view is closed.";
}
async function watch($, first, second) {
	try {
		if (first === "demo") panel.source = await demoSource($, second);
		else if (!first && !panel.source) {
			const found = await detectSource($);
			if ("error" in found) return `${found.error} ${USAGE}`;
			panel.source = found.source;
		} else if (first?.startsWith("wf_")) {
			const found = await detectSource($, first);
			if ("error" in found) return found.error;
			panel.source = found.source;
		} else if (first) {
			const source = await runSource($, first, second);
			if (!source) return `No workflow journal was found for this directory. ${USAGE}`;
			panel.source = source;
		}
	} catch (error) {
		return `Could not read the round: ${error instanceof Error ? error.message : String(error)}`;
	}
	return await openView($);
}
function registerCommand(on) {
	on("command.run", { command: COMMAND }, async ($, e) => {
		const [first, second] = e.args.trim().split(/\s+/).filter(Boolean);
		switch (first) {
			case "anim": return { text: await animate(second) };
			case "auto": return { text: await setAuto($, second) };
			case "compact": return { text: await compact($, second) };
			case "place": return { text: await moveTo($, second) };
			case "height": return { text: await resize($, second) };
			case "screen": return { text: await switchTo($, second) };
			case "shape": return { text: await reshape($, second) };
			case "off": return { text: await off($) };
			default: return { text: await watch($, first, second) };
		}
	});
}

// src/view/draw/theme.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const SPIN = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
const HALF = "◐◓◑◒";
const LANE_COLORS = [
	"#7aa2f7",
	"#9ece6a",
	"#e0af68",
	"#bb9af7",
	"#7dcfff",
	"#f7768e",
	"#73daca",
	"#ff9e64"
];
const MUTED = "#565f89";
const EDGE = "#737aa2";
const HOT = "#ffffff";
const WARN = "#f7768e";
const OK = "#9ece6a";
const BUSY = "#e0af68";
function laneColors({ view }) {
	const all = [
		...view.tokens,
		...view.queue,
		...view.waiting,
		...view.doneByLane
	];
	const lanes = [...new Set(all.map((t) => t.lane))].sort();
	return (lane) => LANE_COLORS[Math.max(0, lanes.indexOf(lane)) % LANE_COLORS.length];
}
const mark = (s, t) => t.state !== "run" ? "○" : s.isAnimated ? SPIN[(s.frame + t.lane.length) % 10] : "●";

// src/view/draw/canvas.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
var Canvas = class {
	w;
	h;
	cells;
	clip = 1e400;
	constructor(w, h) {
		this.w = w;
		this.h = h;
		this.cells = Array.from({ length: h }, () => Array.from({ length: w }, () => ({ ch: " " })));
	}
	put(x, y, text, color, bold) {
		const row = this.cells[y];
		if (!row) return x;
		for (const ch of text) {
			if (x >= 0 && x < Math.min(this.w, this.clip)) row[x] = {
				ch,
				color,
				bold
			};
			x++;
		}
		return x;
	}
	box(x, y, w, h, title, color, bold) {
		this.put(x, y, `╭${"─".repeat(w - 2)}╮`, color, bold);
		for (let i = 1; i < h - 1; i++) {
			this.put(x, y + i, "│", color, bold);
			this.put(x + w - 1, y + i, "│", color, bold);
		}
		this.put(x, y + h - 1, `╰${"─".repeat(w - 2)}╯`, color, bold);
		if (title) this.put(x + Math.max(2, Math.floor((w - title.length - 2) / 2)), y, ` ${title} `, bold ? HOT : color, true);
	}
	path(points, color) {
		const out = [];
		for (let i = 1; i < points.length; i++) {
			let [x, y] = points[i - 1];
			const [tx, ty] = points[i];
			const dx = Math.sign(tx - x);
			const dy = Math.sign(ty - y);
			while (x !== tx || y !== ty) {
				out.push([x, y]);
				x += dx;
				y += dy;
			}
		}
		out.push(points.at(-1));
		out.forEach(([x, y], i) => {
			const [px, py] = out[i - 1] ?? [x, y];
			const [nx, ny] = out[i + 1] ?? [x, y];
			const h = px !== x || nx !== x;
			const v = py !== y || ny !== y;
			let ch = v && !h ? "│" : "─";
			if (h && v) {
				const left = px < x || nx < x;
				ch = py < y || ny < y ? left ? "╯" : "╰" : left ? "╮" : "╭";
			}
			if (i === out.length - 1) ch = x > px ? "▶" : x < px ? "◀" : y > py ? "▼" : "▲";
			const under = this.cells[y]?.[x]?.ch;
			if (!h !== !v && (under === "─" || under === "│") && under !== ch) ch = "┼";
			this.put(x, y, ch, color);
		});
		return out;
	}
	runs() {
		return this.cells.map((row) => {
			const runs = [];
			for (const c of row) {
				const last = runs.at(-1);
				if (last && last.color === c.color && last.bold === c.bold) last.text += c.ch;
				else runs.push({
					text: c.ch,
					color: c.color,
					bold: c.bold
				});
			}
			return runs;
		});
	}
};

// src/view/draw/design/colors.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
function designColors(s) {
	const letters = (s.designs?.designs ?? []).map((d) => d.letter).sort();
	return (letter) => LANE_COLORS[Math.max(0, letters.indexOf(letter)) % LANE_COLORS.length];
}

// src/view/draw/footer.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const spinner = (s) => s.isAnimated ? SPIN[s.frame % SPIN.length] : "●";
function sideTracks(c, s, from, colorOf) {
	const sides = s.designs ? s.designs.sides : s.view.sides;
	const spin = spinner(s);
	let sy = from;
	for (const kind of s.designs ? ["decide"] : ["decide", "recover"]) {
		const items = sides.filter((x) => x.kind === kind);
		const name = kind === "decide" ? "DECIDE  " : "RECOVERY";
		let x = c.put(1, sy, name, items.length ? kind === "recover" ? WARN : BUSY : MUTED, items.length > 0);
		if (!items.length) c.put(x + 2, sy, "none", MUTED);
		for (const item of items) x = c.put(x + 2, sy, `${spin} ${item.who} (${item.label})`, colorOf(item.who), true);
		sy++;
	}
	return sy;
}
function prStage(c, s, sy) {
	const { view } = s;
	const spin = spinner(s);
	const active = view.prs.find((p) => p.state === "active");
	let x = c.put(1, sy, "PR STAGE  ", active ? HOT : MUTED, true);
	PR_STEPS.forEach((step, i) => {
		const on = active?.step === i;
		x = c.put(x, sy, on ? `[ ${spin} ${step.toUpperCase()} ]` : step.toUpperCase(), on ? BUSY : active && i < active.step ? OK : MUTED, on);
		if (i < PR_STEPS.length - 1) x = c.put(x, sy, " ──▶ ", EDGE);
	});
	if (active) c.put(x + 3, sy, active.id, BUSY, true);
	if (s.note) c.put(c.w - s.note.length - 1, sy, s.note, MUTED);
}
function footer(c, s, from, colorOf) {
	const sy = sideTracks(c, s, from, colorOf);
	if (s.designs) return sy - 1;
	prStage(c, s, sy);
	return sy;
}

// src/view/draw/design/header.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const NAMES = [
	"WRITE",
	"MEASURE",
	"RECONCILE",
	"REVIEW",
	"FIX",
	"UNITS",
	"WHOLE REVIEW"
];
function designHeader(c, s) {
	const view = s.designs;
	const last = DESIGN_STAGES.length;
	const width = Math.max(10, Math.min(60, c.w - 60 - (s.reserved ?? 0)));
	const filled = Math.round((view.now + (view.steps.whole === "done" ? 1 : 0)) / last * width);
	let x = c.put(1, 0, `${view.version}  DESIGN  `, HOT, true);
	x = c.put(x, 0, "█".repeat(filled), OK);
	x = c.put(x, 0, "░".repeat(width - filled), MUTED);
	x = c.put(x, 0, `  ${view.designs.length} designs  at ${NAMES[view.now]}`, HOT, true);
	c.put(x, 0, `   elapsed ${s.elapsed}`, EDGE);
	x = 1;
	NAMES.forEach((name, i) => {
		const isNow = i === view.now && view.steps.whole !== "done";
		const isPast = i < view.now || i === view.now && !isNow;
		const sign = isPast ? "✔" : isNow ? s.isAnimated ? HALF[Math.floor(s.frame / 3) % 4] : "◐" : "·";
		x = c.put(x, 1, `${name} ${sign}   `, isPast ? OK : isNow ? BUSY : MUTED, isNow);
	});
}
const stepMark = (state) => state === "done" ? "✔" : state === "run" ? "●" : "·";

// src/view/draw/design/flow.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const GAP = 6;
const TOP$3 = 3;
function stageBox(c, s, at, stage, colorOf) {
	const here = s.designs.designs.filter((d) => d.stage === stage);
	const running = here.filter((d) => d.state === "run").length;
	const title = running ? `${at.name} · ${running} running` : at.name;
	c.box(at.x, at.y, at.w, at.h, title, running ? BUSY : MUTED, running > 0);
	here.slice(0, at.h - 2).forEach((d, i) => {
		const isRun = d.state === "run";
		const sign = isRun ? s.isAnimated ? SPIN[(s.frame + i) % SPIN.length] : "●" : "○";
		const x = c.put(at.x + 2, at.y + 1 + i, `${sign} ${d.letter}  `, isRun ? colorOf(d.letter) : MUTED, isRun);
		c.put(x, at.y + 1 + i, d.detail, MUTED);
	});
}
function stepBox(c, s, at, state, lines) {
	const color = state === "run" ? BUSY : state === "done" ? OK : MUTED;
	c.box(at.x, at.y, at.w, at.h, at.name, color, state === "run");
	c.put(at.x + 2, at.y + 1, `${stepMark(state)} ${state === "run" ? "running" : state === "done" ? "done" : "waits"}`, color, state === "run");
	lines.slice(0, at.h - 3).forEach((l, i) => c.put(at.x + 2, at.y + 2 + i, l, MUTED));
}
function designFlow(s, colorOf) {
	const view = s.designs;
	const width = Math.max(14, Math.floor((s.cols - 24) / 5));
	const height = Math.max(5, Math.min(12, Math.floor((s.rows - TOP$3 - 12) / 2)));
	const col = (i) => i * (width + GAP);
	const first = [
		"WRITE",
		"MEASURE",
		"RECONCILE",
		"REVIEW",
		"FIX"
	].map((name, i) => ({
		name,
		x: col(i),
		y: TOP$3,
		w: width,
		h: height
	}));
	const second = ["UNITS", "WHOLE REVIEW"].map((name, i) => ({
		name,
		x: col(i),
		y: TOP$3 + height + 3,
		w: width,
		h: Math.min(height, 5)
	}));
	const c = new Canvas(s.cols, TOP$3 + height + 3 + 5 + 4);
	designHeader(c, s);
	const arrow = (a, b) => c.path([[a.x + a.w, a.y + 1], [b.x - 1, b.y + 1]], EDGE);
	for (let i = 0; i < 3; i++) arrow(first[i], first[i + 1]);
	c.path([[first[3].x + first[3].w, 4], [first[4].x - 1, 4]], EDGE);
	c.path([[first[4].x - 1, 5], [first[3].x + first[3].w, 5]], EDGE);
	arrow(second[0], second[1]);
	const down = [
		[first[4].x + Math.floor(width / 2), TOP$3 + height],
		[first[4].x + Math.floor(width / 2), TOP$3 + height + 1],
		[second[0].x + Math.floor(width / 2), TOP$3 + height + 1],
		[second[0].x + Math.floor(width / 2), second[0].y - 1]
	];
	c.path(down, EDGE);
	[
		"write",
		"measure",
		"review",
		"fix"
	].forEach((stage, i) => stageBox(c, s, first[[
		0,
		1,
		3,
		4
	][i]], stage, colorOf));
	stepBox(c, s, first[2], view.steps.reconcile, ["all designs together"]);
	stepBox(c, s, second[0], view.steps.units, ["the units table"]);
	stepBox(c, s, second[1], view.steps.whole, ["all designs together"]);
	const last = footer(c, s, second[0].y + second[0].h, colorOf);
	return c.runs().slice(0, last + 1);
}

// src/view/draw/design/table.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const COLUMNS = [
	"write",
	"measure",
	"reconcile",
	"review",
	"fix",
	"ready"
];
const TOP$2 = 3;
const LAST$1 = 8;
const LEAST$1 = 11;
function markOf(s, d, column) {
	const { steps } = s.designs;
	const spin = s.isAnimated ? SPIN[s.frame % SPIN.length] : "●";
	const at = (stage) => d.stage === stage ? d.state === "run" ? spin : "○" : "";
	const later = d.stage === "review" || d.stage === "fix" || steps.reconcile !== "todo";
	switch (column) {
		case "write": return at("write") || "✔";
		case "measure": return at("measure") || (later || d.stage !== "write" ? "✔" : "·");
		case "reconcile": return steps.reconcile === "done" ? "✔" : steps.reconcile === "run" ? spin : "·";
		case "review": return at("review") || (d.round > 0 || d.stage === "fix" ? "✔" : "·");
		case "fix": return at("fix") || "·";
		default: return steps.units === "todo" ? "·" : "✔";
	}
}
function designTable(s, colorOf) {
	const view = s.designs;
	const files = Math.min(30, Math.max(6, ...view.designs.map((d) => d.file.length)));
	const c = new Canvas(s.cols, TOP$2 + view.designs.length + 8);
	designHeader(c, s);
	const stages = 14 + files;
	const step = Math.max(LEAST$1, Math.floor((s.cols - 2 - stages - LAST$1) / (COLUMNS.length - 1)));
	c.box(0, TOP$2, c.w, view.designs.length + 3, "DESIGNS", MUTED, false);
	c.put(4, 4, "file", MUTED);
	COLUMNS.forEach((name, i) => c.put(stages + i * step, 4, name, MUTED));
	view.designs.forEach((d, i) => {
		const y = 5 + i;
		const color = colorOf(d.letter);
		c.put(2, y, d.letter, color, true);
		c.put(4, y, d.file.slice(0, files), EDGE);
		COLUMNS.forEach((name, k) => {
			const sign = markOf(s, d, name);
			const text = sign === "✔" || sign === "·" ? sign : `${sign} ${d.detail}`.trimEnd();
			c.put(stages + k * step, y, text, sign === "✔" ? OK : sign === "·" ? MUTED : BUSY, sign !== "✔" && sign !== "·");
		});
	});
	const last = footer(c, s, TOP$2 + view.designs.length + 3, colorOf);
	return c.runs().slice(0, last + 1);
}

// src/view/draw/header.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
function header(c, s) {
	if (s.designs) return designHeader(c, s);
	let x = c.put(1, 0, `${s.view.version}  IMPLEMENT  `, HOT, true);
	x = progressBar(c, s, x);
	x = c.put(x, 0, `  ${s.view.done.length}/${s.view.total} units`, HOT, true);
	c.put(x, 0, `   elapsed ${s.elapsed}`, EDGE);
	prRow(c, s);
}
function progressBar(c, s, from) {
	const { view, frame } = s;
	let x = from;
	const width = Math.max(10, Math.min(80, c.w - 56 - (s.reserved ?? 0)));
	const cellsPer = width / Math.max(1, view.total);
	const filled = Math.round(view.done.length * cellsPer);
	const newest = [...s.fresh.values()].filter((at) => frame - at < 40);
	const growing = Math.min(filled, Math.round(newest.length * cellsPer));
	for (let i = 0; i < width; i++) if (i >= filled) x = c.put(x, 0, "░", MUTED);
	else if (s.isAnimated && i >= filled - growing) {
		const t = (i - (filled - growing) + 1) / growing;
		const dots = 8 - Math.round(5 * t);
		let mask = 0;
		for (let k = 0, b = (i * 5 + Math.floor((frame + i) / 3)) % 8; k < dots; k++) mask |= 1 << (b + k * 3) % 8;
		x = c.put(x, 0, String.fromCharCode(10240 + mask), OK, true);
	} else x = c.put(x, 0, "█", OK);
	return x;
}
function prRow(c, { view, frame, isAnimated }) {
	let x = 1;
	for (const p of view.prs) {
		const mark = p.state === "done" ? "✔" : p.state === "active" ? isAnimated ? HALF[Math.floor(frame / 3) % 4] : "◐" : "·";
		const color = p.state === "done" ? OK : p.state === "active" ? BUSY : MUTED;
		x = c.put(x, 1, `${p.id} ${mark}   `, color, p.state === "active");
	}
}

// src/view/draw/layout.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
function layoutOf(cols, rows) {
	const side = Math.max(18, Math.min(30, Math.floor(cols * .17)));
	const gap = 7;
	const mid = Math.floor((cols - 2 * side - 21) / 2);
	const isLow = rows < 34;
	const vg = isLow ? 2 : 3;
	const top = 3;
	const bh = Math.max(isLow ? 5 : 6, Math.min(16, Math.floor((rows - top - 4 - 2 * vg) / 3)));
	const x1 = side + gap;
	const x2 = x1 + mid + gap;
	const x3 = cols - side;
	const [y0, y1, y2] = [
		top,
		top + bh + vg,
		top + 2 * (bh + vg)
	];
	const at = {
		implement: [x1, y0],
		commit: [x2, y0],
		record: [x1, y1],
		review: [x2, y1],
		checks: [x1, y2],
		fix: [x2, y2]
	};
	return {
		side,
		mid,
		bh,
		tall: 3 * bh + 2 * vg,
		isLow,
		vg,
		x1,
		x2,
		x3,
		y0,
		y1,
		y2,
		at
	};
}
const across = (l, x, part) => x + Math.floor(l.mid * part);
function routesOf(l) {
	const { side, mid, bh, isLow, x1, x2, x3, y0, y1, y2 } = l;
	const cx = (x, part) => across(l, x, part);
	const half = Math.floor(bh / 2);
	const turn = y1 + bh + (isLow ? 0 : 1);
	return {
		"queue>implement": [[side, y0 + half], [x1 - 1, y0 + half]],
		"implement>commit": [[x1 + mid, y0 + half], [x2 - 1, y0 + half]],
		"commit>review": [[cx(x2, .5), y0 + bh], [cx(x2, .5), y1 - 1]],
		"review>fix": [[cx(x2, .35), y1 + bh], [cx(x2, .35), y2 - 1]],
		"fix>review": [[cx(x2, .65), y2 - 1], [cx(x2, .65), y1 + bh]],
		"fix>checks": [[x2 - 1, y2 + half - 1], [x1 + mid, y2 + half - 1]],
		"checks>fix": [[x1 + mid, y2 + half + 1], [x2 - 1, y2 + half + 1]],
		"review>checks": [
			[x2 - 1, y1 + half],
			[x2 - 4, y1 + half],
			[x2 - 4, turn],
			[cx(x1, .8), turn],
			[cx(x1, .8), y2 - 1]
		],
		"checks>record": [[cx(x1, .35), y2 - 1], [cx(x1, .35), y1 + bh]],
		"record>implement": [[cx(x1, .35), y1 - 1], [cx(x1, .35), y0 + bh]],
		"record>done": [
			[cx(x1, .8), y1 - 1],
			[cx(x1, .8), y1 - 2],
			[x3 - 1, y1 - 2]
		]
	};
}

// src/view/draw/motion.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const DOT_GAP = 3;
const FLASH_FRAMES = 8;
function flashing({ isAnimated, pulses, frame }) {
	const since = (at) => frame - at - 12;
	return new Set(isAnimated ? pulses.filter((p) => since(p.at) >= 0 && since(p.at) < FLASH_FRAMES).map((p) => p.to) : []);
}
function movingLanes(c, s, arrows, colorOf) {
	const { view, frame } = s;
	const edges = /* @__PURE__ */ new Map();
	for (const t of view.tokens.filter((x) => x.state === "move")) {
		const edge = `${t.from}>${t.stage}`;
		edges.set(edge, [...edges.get(edge) ?? [], t]);
	}
	for (const [edge, lanes] of edges) {
		const cells = arrows.get(edge);
		if (!cells) continue;
		const loop = Math.max(cells.length, lanes.length * DOT_GAP);
		lanes.forEach((t, k) => {
			const step = s.isAnimated ? Math.floor(frame / 2) : Math.floor(cells.length / 2);
			const cell = cells[(step + k * DOT_GAP) % loop];
			if (cell) c.put(cell[0], cell[1], "●", colorOf(t.lane), true);
		});
	}
}
function travellingTokens(c, s, arrows, colorOf) {
	const { frame } = s;
	if (s.isAnimated) for (const p of s.pulses) {
		const cells = arrows.get(`${p.from}>${p.to}`);
		const t = (frame - p.at) / 12;
		if (!cells || t < 0 || t >= 1) continue;
		const i = Math.floor(t * cells.length);
		for (const [back, ch] of [
			[2, "·"],
			[1, "•"],
			[0, "●"]
		]) {
			const cell = cells[i - back];
			if (cell) c.put(cell[0], cell[1], ch, colorOf(p.lane), true);
		}
	}
}

// src/view/draw/sides.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
function queueColumn(c, { view }, l, colorOf) {
	const { side, bh, y0 } = l;
	c.box(0, y0, side, bh, "QUEUE", MUTED, false);
	view.queue.slice(0, bh - 2).forEach((q, i) => c.put(2, y0 + 1 + i, `· ${q.lane}  ${q.unit}`.slice(0, side - 4), colorOf(q.lane)));
}
function waitingColumn(c, { view }, l, colorOf) {
	const { side, bh, tall, vg, y1, isLow } = l;
	const waitH = tall - bh - vg;
	c.box(0, y1, side, waitH, "WAITING", MUTED, false);
	const per = isLow ? 1 : 3;
	view.waiting.slice(0, Math.floor((waitH - 2) / per)).forEach((w, i) => {
		const row = y1 + 1 + i * per;
		if (isLow) c.put(2, row, `⏸ ${w.lane} ${w.unit} < ${w.on.join(" ")}`.slice(0, side - 4), colorOf(w.lane));
		else {
			c.put(2, row, `⏸ ${w.lane}  ${w.unit}`.slice(0, side - 4), colorOf(w.lane));
			c.put(4, row + 1, `for ${w.on.join(" ")}`.slice(0, side - 6), MUTED);
		}
	});
}
function doneColumn(c, s, l, colorOf) {
	const { view, frame } = s;
	const { side, tall, x3, y0 } = l;
	c.box(x3, y0, side, tall, `DONE ${view.done.length}`, view.done.length ? OK : MUTED, false);
	let dy = y0 + 1;
	for (const d of view.doneByLane) {
		if (dy >= y0 + tall - 1) break;
		c.put(x3 + 2, dy, d.lane.slice(0, 10), colorOf(d.lane), true);
		let dx = x3 + 2 + Math.min(11, d.lane.length + 2);
		for (const u of d.units) {
			if (dx + u.length > s.cols - 2) {
				dy++;
				dx = x3 + 4;
			}
			if (dy >= y0 + tall - 1) break;
			const isNew = s.isAnimated && frame - (s.fresh.get(u) ?? -40) < 40;
			dx = c.put(dx, dy, u, isNew && Math.floor(frame / 3) % 2 ? HOT : OK, isNew) + 1;
		}
		dy++;
	}
}

// src/view/draw/stages.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
function token(c, s, l, t, x, at, color) {
	const looping = t.round >= 3;
	const isWaiting = t.state === "wait";
	const tone = isWaiting ? MUTED : looping && s.isAnimated && Math.floor(s.frame / 4) % 2 ? WARN : color;
	let tx = c.put(x + 3, at.row, `${mark(s, t)} ${t.lane}  ${t.unit}`, tone, !isWaiting);
	if (t.round > 1) tx = c.put(tx + 2, at.row, `↻${t.round}`, looping ? WARN : BUSY, true);
	const waits = t.wait ? `waits: ${t.wait}` : "waiting";
	c.put(tx + 2, at.row, isWaiting ? waits : s.age.get(t.lane) ?? "", MUTED);
	if (at.hasTitle) c.put(x + 5, at.row + 1, (s.titles.get(t.unit) ?? "").slice(0, l.mid - 7), MUTED);
}
function tokens(c, s, l, here, [x, y], colorOf) {
	const inner = l.bh - 2;
	const each = here.length * 3 <= inner + 1 ? 3 : here.length * 2 <= inner || here.length === 1 ? 2 : 1;
	here.slice(0, Math.max(1, Math.floor(inner / each))).forEach((t, i) => {
		const row = y + 1 + i * each + (each > 1 && inner > here.length * each ? 1 : 0);
		token(c, s, l, t, x, {
			row,
			hasTitle: each > 1 && row + 1 <= y + l.bh - 2
		}, colorOf(t.lane));
	});
}
function stageBoxes(c, s, l, flashing, colorOf) {
	for (const stage of Object.keys(l.at)) {
		const [x, y] = l.at[stage];
		const here = s.view.tokens.filter((t) => t.stage === stage && t.state !== "move");
		const running = here.filter((t) => t.state === "run").length;
		const color = here.length ? colorOf(here.find((t) => t.state === "run")?.lane ?? here[0].lane) : MUTED;
		c.box(x, y, l.mid, l.bh, running ? `${stage.toUpperCase()} · ${running} running` : stage.toUpperCase(), flashing.has(stage) ? HOT : color, running > 0 || flashing.has(stage));
		tokens(c, s, l, here, l.at[stage], colorOf);
	}
}

// src/view/draw/diagram.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
function arrows(c, l) {
	const { mid, bh, x1, x2, y0, y1, y2 } = l;
	const cx = (x, part) => across(l, x, part);
	const half = Math.floor(bh / 2);
	const drawn = new Map(Object.entries(routesOf(l)).map(([k, p]) => [k, c.path(p, EDGE)]));
	c.put(cx(x2, .35) - 9, y1 + bh + 1, "findings", MUTED);
	c.put(cx(x2, .65) + 2, y1 + bh + 1, "re-review", MUTED);
	c.put(x1 + mid + 2, y2 + half + 2, "fail", MUTED);
	c.put(cx(x1, .35) + 2, y0 + bh + 1, "next unit", MUTED);
	return drawn;
}
function diagram(s, colorOf) {
	const c = new Canvas(s.cols, s.rows);
	const l = layoutOf(s.cols, s.rows);
	header(c, s);
	const drawn = arrows(c, l);
	stageBoxes(c, s, l, flashing(s), colorOf);
	queueColumn(c, s, l, colorOf);
	waitingColumn(c, s, l, colorOf);
	doneColumn(c, s, l, colorOf);
	movingLanes(c, s, drawn, colorOf);
	travellingTokens(c, s, drawn, colorOf);
	const last = footer(c, s, l.y0 + l.tall, colorOf);
	return c.runs().slice(0, last + 1);
}

// src/view/draw/graph/wires.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const [UP, RIGHT, DOWN, LEFT] = [
	1,
	2,
	4,
	8
];
const GLYPHS = " │─╰││╭├─╯─┴╮┤┬┼";
const toward = ([x, y], [nx, ny]) => nx > x ? RIGHT : nx < x ? LEFT : ny > y ? DOWN : UP;
function cellsOf(points) {
	const cells = [points[0]];
	for (const [tx, ty] of points.slice(1)) {
		let [x, y] = cells.at(-1);
		while (x !== tx || y !== ty) {
			x += Math.sign(tx - x);
			y += Math.sign(ty - y);
			cells.push([x, y]);
		}
	}
	return cells;
}
var Wires = class {
	cells = /* @__PURE__ */ new Map();
	add(points, color, rank) {
		const cells = cellsOf(points);
		cells.forEach((point, i) => {
			const before = cells[i - 1];
			const after = cells[i + 1];
			const mask = (before ? toward(point, before) : LEFT) | (after ? toward(point, after) : 0);
			const key = point.join();
			const wire = this.cells.get(key) ?? {
				mask: 0,
				color,
				rank,
				isHead: false,
				point
			};
			wire.mask |= mask;
			wire.isHead ||= !after;
			if (rank >= wire.rank) Object.assign(wire, {
				color,
				rank
			});
			this.cells.set(key, wire);
		});
	}
	drawOn(c) {
		for (const { mask, color, isHead, point } of this.cells.values()) c.put(point[0], point[1], isHead ? "▶" : GLYPHS[mask], color);
	}
};

// src/view/draw/graph/grid.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const MIN_GAP = 4;
const MAX_GAP = 14;
function gridOf(units, columns, { isBoxed, pan = 0, room = 0 }) {
	const label = Math.max(...units.map((u) => u.id.length + 1));
	const width = isBoxed ? label + 4 : label;
	const count = Math.max(0, ...columns.values()) + 1;
	const spread = count > 1 ? Math.floor((room - count * width) / (count - 1)) : 4;
	return {
		lines: [...new Set(units.map((u) => u.lane))],
		columns,
		isBoxed,
		width,
		height: isBoxed ? 3 : 1,
		pan,
		gap: Math.max(4, Math.min(MAX_GAP, spread))
	};
}
function sizeOf(g) {
	const count = Math.max(0, ...g.columns.values()) + 1 - g.pan;
	return {
		w: Math.max(0, count * (g.width + g.gap) - g.gap),
		h: g.lines.length * g.height
	};
}
function placeOf(g, u, x, y) {
	const column = g.columns.get(u.id) - g.pan;
	if (column < 0) return null;
	const top = y + g.lines.indexOf(u.lane) * g.height;
	return {
		x: x + column * (g.width + g.gap),
		top,
		mid: top + Math.floor(g.height / 2)
	};
}
function route(g, from, to) {
	const start = from.x + g.width;
	const turns = Math.max(1, Math.floor((g.gap - 2) / 2));
	const turn = to.x - 2 - Math.floor(from.mid / g.height) % turns * 2;
	return from.mid === to.mid ? [[start, from.mid], [to.x - 1, to.mid]] : [
		[start, from.mid],
		[turn, from.mid],
		[turn, to.mid],
		[to.x - 1, to.mid]
	];
}
function drawGrid(c, g, units, links, strokeOf, looks, x, y) {
	const byId = new Map(units.map((u) => [u.id, u]));
	const wires = new Wires();
	for (const u of units) {
		const to = placeOf(g, u, x, y);
		if (!to) continue;
		for (const id of links.get(u.id) ?? []) {
			const need = byId.get(id);
			const from = need && placeOf(g, need, x, y);
			if (!from) continue;
			const { color, rank } = strokeOf(need, u);
			wires.add(route(g, from, to), color, rank);
		}
	}
	wires.drawOn(c);
	for (const u of units) {
		const at = placeOf(g, u, x, y);
		if (!at) continue;
		const look = looks(u.id);
		if (g.isBoxed) {
			c.put(at.x, at.top, `╭${"─".repeat(g.width - 2)}╮`, look.color, look.bold);
			c.put(at.x, at.mid, "│", look.color, look.bold);
			c.put(at.x + 1, at.mid, ` ${look.text}`.padEnd(g.width - 2), look.color, look.bold);
			c.put(at.x + g.width - 1, at.mid, "│", look.color, look.bold);
			c.put(at.x, at.top + 2, `╰${"─".repeat(g.width - 2)}╯`, look.color, look.bold);
		} else c.put(at.x, at.mid, look.text, look.color, look.bold);
	}
}

// src/view/draw/graph/columns.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const laneOf = (line) => line.split("+")[0];
function columnsOf$1(units, needs, starts = /* @__PURE__ */ new Map()) {
	const unitsById = new Map(units.map((u) => [u.id, u]));
	const among = new Set(units.map((u) => u.id));
	const columns = /* @__PURE__ */ new Map();
	const of = (id) => {
		let found = columns.get(id);
		if (found === void 0) {
			columns.set(id, 0);
			const before = (needs.get(id) ?? []).filter((n) => among.has(n));
			const floor = starts.get(laneOf(unitsById.get(id).lane)) ?? 0;
			found = Math.max(floor, before.length ? 1 + Math.max(...before.map(of)) : 0);
			columns.set(id, found);
		}
		return found;
	};
	for (const u of units) of(u.id);
	return columns;
}

// src/view/draw/graph/queue.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
function startOrder(units) {
	const lane = new Map(units.map((u) => [u.id, laneOf(u.lane)]));
	const lanes = [...new Set(units.map((u) => laneOf(u.lane)))];
	const waited = new Set(units.flatMap((u) => [...u.needs, ...u.after ?? []].filter((n) => lane.has(n) && lane.get(n) !== laneOf(u.lane)).map((n) => lane.get(n))));
	const size = (l) => units.filter((u) => laneOf(u.lane) === l).length;
	return [...lanes].sort((a, b) => Number(waited.has(b)) - Number(waited.has(a)) || size(b) - size(a) || lanes.indexOf(a) - lanes.indexOf(b));
}
function laneStarts(units, needs, maxLanes) {
	const starts = /* @__PURE__ */ new Map();
	const active = [];
	for (const lane of startOrder(units)) {
		if (active.length < maxLanes) {
			starts.set(lane, 0);
			active.push(lane);
			continue;
		}
		const columns = columnsOf$1(units, needs, starts);
		const end = (l) => Math.max(...units.filter((u) => laneOf(u.lane) === l).map((u) => columns.get(u.id)));
		const first = active.reduce((a, b) => end(b) < end(a) ? b : a);
		starts.set(lane, end(first) + 1);
		active.splice(active.indexOf(first), 1, lane);
	}
	return starts;
}

// src/view/draw/graph/links.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
function follows(units) {
	const last = /* @__PURE__ */ new Map();
	return new Map(units.map((u) => {
		const parent = u.lane.includes("+") ? u.lane.slice(0, u.lane.indexOf("+")) : void 0;
		const before = last.get(u.lane) ?? (parent ? last.get(parent) : void 0);
		last.set(u.lane, u.id);
		return [u.id, [.../* @__PURE__ */ new Set([
			...before ? [before] : [],
			...u.needs,
			...u.after ?? []
		])]];
	}));
}
function directNeeds(units) {
	const all = follows(units);
	const known = /* @__PURE__ */ new Map();
	const before = (id) => {
		let found = known.get(id);
		if (!found) {
			found = /* @__PURE__ */ new Set();
			known.set(id, found);
			for (const n of all.get(id) ?? []) for (const x of [n, ...before(n)]) found.add(x);
		}
		return found;
	};
	return new Map(units.map((u) => {
		const own = all.get(u.id);
		return [u.id, own.filter((n) => !own.some((other) => other !== n && before(other).has(n)))];
	}));
}
function columnsFor(units, needs, maxLanes = 4) {
	return columnsOf$1(units, needs, laneStarts(units, needs, maxLanes));
}
function unitOrder(table) {
	const columns = columnsFor(table.units, directNeeds(table.units), table.maxLanes);
	const lines = [...new Set(table.units.map((u) => u.lane))];
	const place = (u) => columns.get(u.id) * lines.length + lines.indexOf(u.lane);
	return [...table.units].sort((a, b) => place(a) - place(b)).map((u) => u.id);
}
function selection(table, selected) {
	const order = unitOrder(table);
	const id = order[(selected % order.length + order.length) % order.length];
	const needs = directNeeds(table.units);
	return {
		id,
		needs: id ? needs.get(id) ?? [] : [],
		unblocks: table.units.filter((u) => needs.get(u.id)?.includes(id)).map((u) => u.id)
	};
}

// src/view/draw/graph/marks.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
function lookOf(s, id, chosen, colorOf) {
	const token = s.view.tokens.find((t) => t.unit === id);
	const isDone = s.view.done.includes(id);
	const sign = isDone ? "✔" : token ? mark(s, token) : "·";
	const plain = isDone ? OK : token ? colorOf(token.lane) : MUTED;
	const marked = id === chosen.id ? HOT : chosen.needs.includes(id) ? WARN : chosen.unblocks.includes(id) ? BUSY : null;
	return {
		text: `${sign}${id}`,
		color: marked ?? plain,
		bold: marked !== null || token?.state === "run"
	};
}
const [WITHIN, ACROSS] = [EDGE, "#414868"];
function strokeOf(chosen) {
	return (need, unit) => {
		if (unit.id === chosen.id) return {
			color: WARN,
			rank: 2
		};
		if (need.id === chosen.id) return {
			color: BUSY,
			rank: 2
		};
		return need.lane === unit.lane ? {
			color: WITHIN,
			rank: 1
		} : {
			color: ACROSS,
			rank: 0
		};
	};
}

// src/view/draw/graph/laneBoard.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const AROUND = 10;
const SIDE = MARK_WIDTH + 2;
const span = (cols, label) => ({
	from: label + 3 + SIDE,
	to: cols - SIDE - 1
});
function laneLayout(s, needs) {
	const { units } = s.table;
	const columns = columnsFor(units, needs, s.table.maxLanes);
	const lines = [...new Set(units.map((u) => u.lane))];
	const label = Math.max(...lines.map((l) => l.length));
	const grid = gridOf(units, columns, {
		isBoxed: lines.length * 3 + AROUND <= s.rows,
		pan: s.pan ?? 0,
		room: span(s.cols, label).to - span(s.cols, label).from
	});
	return {
		grid,
		label,
		h: sizeOf(grid).h + 2
	};
}
function laneBoard(c, s, layout, looks, needs, top, colorOf) {
	const { grid, label, h } = layout;
	const { units } = s.table;
	const chosen = selection(s.table, s.selected ?? 0);
	c.box(0, top, c.w, h, grid.pan ? `LANES  ◀ ${grid.pan}` : "LANES", MUTED, false);
	grid.lines.forEach((line, i) => c.put(2, top + 1 + i * grid.height + Math.floor(grid.height / 2), line, colorOf(line)));
	const { from, to } = span(c.w, label);
	c.clip = to;
	drawGrid(c, grid, units, needs, strokeOf(chosen), looks, from, top + 1);
	c.clip = 1e400;
}
function laneSlots(s, needs, top) {
	const { grid, label, h } = laneLayout(s, needs);
	const { from, to } = span(s.cols, label);
	const row = top + Math.floor(h / 2);
	const slots = [];
	if (grid.pan > 0) slots.push({
		row,
		col: from - SIDE,
		width: MARK_WIDTH,
		key: "left"
	});
	if (from + sizeOf(grid).w > to) slots.push({
		row,
		col: to + 1,
		width: MARK_WIDTH,
		key: "right"
	});
	const end = s.cols - 2 - 2 * WORD_WIDTH;
	slots.push({
		row: top - 1,
		col: end,
		width: WORD_WIDTH,
		key: "prev"
	});
	slots.push({
		row: top - 1,
		col: end + WORD_WIDTH,
		width: WORD_WIDTH,
		key: "next"
	});
	return slots;
}

// src/view/draw/graph/index.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const TOP$1 = 3;
const BELOW$1 = 4;
function chosenLine(c, s, y) {
	const chosen = selection(s.table, s.selected ?? 0);
	const state = (id) => (s.view.done.includes(id) ? "✔" : "·") + id;
	let x = c.put(1, y, `selected ${chosen.id}`, HOT, true);
	x = c.put(x + 2, y, `needs ${chosen.needs.map(state).join(" ") || "nothing"}`, WARN);
	x = c.put(x + 3, y, `unblocks ${chosen.unblocks.map(state).join(" ") || "nothing"}`, BUSY);
	const pr = s.table.prs.find((p) => p.units.includes(chosen.id));
	if (pr) c.put(x + 3, y, pr.id, MUTED);
}
function graph(s, colorOf) {
	const needs = directNeeds(s.table.units);
	const chosen = selection(s.table, s.selected ?? 0);
	const looks = (id) => lookOf(s, id, chosen, colorOf);
	const lanes = laneLayout(s, needs);
	const bottom = TOP$1 + lanes.h;
	const c = new Canvas(s.cols, bottom + BELOW$1);
	header(c, s);
	laneBoard(c, s, lanes, looks, needs, TOP$1, colorOf);
	chosenLine(c, s, bottom);
	const last = footer(c, s, bottom + 1, colorOf);
	return c.runs().slice(0, last + 1);
}
const graphSlots = (s) => laneSlots(s, directNeeds(s.table.units), TOP$1);

// src/view/draw/list.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
function list(s, colorOf) {
	const { view } = s;
	const c = new Canvas(Math.max(40, s.cols), 4 + view.tokens.length + view.waiting.length + view.queue.length);
	header(c, s);
	let y = 3;
	for (const t of view.tokens) c.put(1, y++, `${mark(s, t)} ${t.lane} ${t.unit}  ${t.stage.toUpperCase()}`, colorOf(t.lane), t.state === "run");
	for (const w of view.waiting) c.put(1, y++, `⏸ ${w.lane} ${w.unit} waits for ${w.on.join(" ")}`, MUTED);
	for (const q of view.queue) c.put(1, y++, `· ${q.lane} ${q.unit} queued`, MUTED);
	return c.runs();
}

// src/view/draw/prs.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const STAGES = [
	"units",
	...PR_STEPS.slice(0, -1),
	"ready"
];
const [TOP, BOX] = [3, 5];
const BELOW = 3;
function waitsFor(s, pr, units, before) {
	const done = new Set(s.view.done);
	const own = new Set(pr.units);
	const open = units.every((u) => done.has(u.id)) ? void 0 : units.flatMap((u) => u.needs).find((n) => !own.has(n) && !done.has(n));
	if (open) return `waits for ${open} (${s.table.prs.find((p) => p.units.includes(open))?.id})`;
	return before && before.state !== "done" ? `waits for ${before.pr.id}` : "";
}
function progressOf(s) {
	const out = [];
	for (const pr of s.table.prs) {
		const units = s.table.units.filter((u) => pr.units.includes(u.id));
		const known = s.view.prs.find((p) => p.id === pr.id);
		const state = known?.state ?? "todo";
		const done = units.filter((u) => s.view.done.includes(u.id)).length;
		const at = state === "done" ? STAGES.length : state === "active" ? 1 + known.step : 0;
		const waits = state !== "todo" || s.view.tokens.some((t) => pr.units.includes(t.unit)) ? "" : waitsFor(s, pr, units, out.at(-1));
		out.push({
			pr,
			units,
			state,
			done,
			at,
			waits
		});
	}
	return out;
}
const signOf = (p) => p.state === "done" ? "✔" : p.state === "active" ? "◐" : "·";
const colorOfPr = (p) => p.state === "done" ? OK : p.state === "active" ? BUSY : p.done ? HOT : MUTED;
function bar(c, p, x, y, width) {
	const filled = Math.round(p.done / Math.max(1, p.units.length) * width);
	let at = c.put(x, y, "█".repeat(filled), OK);
	at = c.put(at, y, "░".repeat(width - filled), MUTED);
	return c.put(at, y, `  ${p.done}/${p.units.length} units`, HOT);
}
function pipeline(c, s, p, y, x, step, isNamed) {
	STAGES.forEach((name, i) => {
		const left = x + i * step;
		const isPast = i < p.at;
		const isHere = i === p.at && (p.state === "active" || i === 0 && !p.waits);
		const spin = s.isAnimated ? SPIN[s.frame % SPIN.length] : "●";
		const label = isNamed ? ` ${name}` : "";
		const text = isHere ? `${spin} ${name.toUpperCase()}` : `${isPast ? "✔" : "·"}${label}`;
		const color = isPast ? OK : isHere ? BUSY : MUTED;
		const end = c.put(left, y, text, color, isHere);
		if (i < STAGES.length - 1) c.put(end + 1, y, (isPast ? "━" : "┄").repeat(Math.max(0, left + step - end - 2)), color);
	});
}
function units(c, s, p, y, x, colorOf) {
	let at = x;
	for (const u of p.units) {
		const token = s.view.tokens.find((t) => t.unit === u.id);
		const isDone = s.view.done.includes(u.id);
		const sign = isDone ? "✔" : token ? mark(s, token) : "·";
		const stage = token?.state === "run" ? ` ${token.stage}` : "";
		const color = isDone ? OK : token ? colorOf(token.lane) : MUTED;
		at = c.put(at, y, `${sign}${u.id}${stage}`, color, stage !== "") + 2;
	}
	if (p.waits) c.put(at + 2, y, p.waits, WARN);
}
function box(c, s, p, y, colorOf) {
	const name = `${p.pr.id} ${signOf(p)}${p.pr.branch ? `  ${p.pr.branch}` : ""}`;
	c.box(0, y, c.w, BOX, "", colorOfPr(p), p.state === "active");
	c.put(3, y, ` ${name} `, p.state === "todo" ? EDGE : colorOfPr(p), true);
	bar(c, p, 4, y + 1, Math.max(10, Math.min(60, Math.floor(c.w / 3))));
	pipeline(c, s, p, y + 2, 4, stepFor(c.w - 8), true);
	units(c, s, p, y + 3, 4, colorOf);
}
const LAST = 8;
const LEAST = 11;
const COUNT = 8;
const stepFor = (width) => Math.floor((width - LAST) / (STAGES.length - 1));
function columnsOf(s, width) {
	const longest = Math.max(6, ...s.table.prs.map((p) => p.branch?.length ?? 0));
	const branch = 10;
	const bar = branch + Math.min(longest, 32, Math.floor(width * .18)) + 3;
	const stages = width - 2 - (STAGES.length - 1) * LEAST - LAST;
	const barWidth = Math.max(10, Math.min(100, stages - bar - COUNT));
	return {
		branch,
		bar,
		barWidth,
		stages: bar + barWidth + COUNT,
		step: 0
	};
}
function row(c, s, p, at, y) {
	c.put(2, y, `${p.pr.id} ${signOf(p)}`, colorOfPr(p), true);
	c.put(at.branch, y, (p.pr.branch ?? "").slice(0, at.bar - at.branch - 3), EDGE);
	const filled = Math.round(p.done / Math.max(1, p.units.length) * at.barWidth);
	const x = c.put(at.bar, y, "█".repeat(filled), OK);
	c.put(x, y, "░".repeat(at.barWidth - filled), MUTED);
	c.put(at.bar + at.barWidth + 1, y, `${p.done}/${p.units.length}`, HOT);
	pipeline(c, s, p, y, at.stages, at.step, false);
}
function table(c, s, all, per, colorOf) {
	const at = columnsOf(s, c.w);
	at.step = stepFor(c.w - 2 - at.stages);
	c.box(0, TOP, c.w, all.length * per + 3, "PULL REQUESTS", MUTED, false);
	c.put(at.branch, TOP + 1, "branch", MUTED);
	c.put(at.bar, TOP + 1, "done", MUTED);
	STAGES.forEach((name, i) => c.put(at.stages + i * at.step, TOP + 1, name, MUTED));
	all.forEach((p, i) => {
		const y = TOP + 2 + i * per;
		row(c, s, p, at, y);
		if (per > 1) units(c, s, p, y + 1, at.branch, colorOf);
		else if (p.waits) c.put(at.stages + at.step, y, ` ${p.waits} `, WARN);
	});
}
function prScreen(s, colorOf) {
	const all = progressOf(s);
	const isBoxed = TOP + all.length * BOX + BELOW <= s.rows;
	const room = Math.floor((s.rows - TOP - 3 - BELOW) / Math.max(1, all.length));
	const per = Math.max(1, Math.min(3, room));
	const bottom = TOP + (isBoxed ? all.length * BOX : all.length * per + 3);
	const c = new Canvas(s.cols, bottom + BELOW + 1);
	header(c, s);
	if (isBoxed) all.forEach((p, i) => box(c, s, p, TOP + i * BOX, colorOf));
	else table(c, s, all, per, colorOf);
	const last = footer(c, s, bottom, colorOf);
	return c.runs().slice(0, last + 1);
}

// src/view/draw/index.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
function headline(s) {
	const c = new Canvas(s.cols, 1);
	header(c, s);
	return c.runs()[0];
}
function draw(s) {
	if (s.designs && s.cols >= 90) {
		const designColor = designColors(s);
		return s.screen === "designs" ? designTable(s, designColor) : designFlow(s, designColor);
	}
	const colorOf = laneColors(s);
	if (s.table && s.cols >= 90) {
		if (s.screen === "pr") return prScreen(s, colorOf);
		if (s.screen === "lane") return graph(s, colorOf);
	}
	return s.cols < 90 || s.rows < 26 ? list(s, colorOf) : diagram(s, colorOf);
}
function frameOf(cols, rows, isSquare) {
	if (!isSquare) return {
		cols,
		rows
	};
	const high = Math.min(rows, Math.floor(cols / 2));
	return {
		cols: Math.min(cols, Math.max(high * 2, 100)),
		rows: high
	};
}
function slotsOf(s) {
	return s.screen === "lane" && s.table && s.cols >= 90 ? graphSlots(s) : [];
}

// src/view/panel/lines.tsx
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const BUTTON_ROOM = 44;
function between(runs, from, to) {
	let at = 0;
	return runs.flatMap((run) => {
		const chars = Array.from(run.text);
		const text = chars.slice(Math.max(0, from - at), Math.max(0, to - at)).join("");
		at += chars.length;
		return text ? [{
			...run,
			text
		}] : [];
	});
}
function line({ Box, Text }, runs) {
	return /* @__PURE__ */ h(Box, null, runs.map((run) => /* @__PURE__ */ h(Text, {
		color: run.color,
		bold: run.bold,
		wrap: "clip"
	}, run.text)));
}
const SLOT_BUTTONS = {
	left: {
		hotkey: "h",
		label: "◀",
		step: -1
	},
	right: {
		hotkey: "l",
		label: "▶",
		step: 1
	},
	prev: {
		hotkey: "k",
		label: "prev",
		step: -1
	},
	next: {
		hotkey: "j",
		label: "next",
		step: 1
	}
};
function withButtons($, ui, runs, slots) {
	const { Box, Text, Button } = ui;
	const parts = [];
	let from = 0;
	const text = (to) => between(runs, from, to).map((run) => /* @__PURE__ */ h(Text, {
		color: run.color,
		bold: run.bold,
		wrap: "clip"
	}, run.text));
	for (const slot of [...slots].sort((a, b) => a.col - b.col)) {
		const { hotkey, label, step } = SLOT_BUTTONS[slot.key];
		const isSelect = slot.key === "prev" || slot.key === "next";
		parts.push(text(slot.col), /* @__PURE__ */ h(Box, { width: slot.width }, /* @__PURE__ */ h(Button, {
			plain: true,
			key: slot.key,
			hotkey,
			label,
			onPress: () => isSelect ? select($, step) : scroll($, step)
		})));
		from = slot.col + slot.width;
	}
	parts.push(text(1e400));
	return /* @__PURE__ */ h(Box, null, parts);
}
function topRow($, ui, runs, cols) {
	const { Box, Button } = ui;
	let room = cols - 44;
	const shown = runs.flatMap((run) => {
		const text = Array.from(run.text).slice(0, Math.max(0, room)).join("");
		room -= text.length;
		return text ? [{
			...run,
			text
		}] : [];
	});
	return /* @__PURE__ */ h(Box, { gap: 1 }, line(ui, shown), !panel.isCompact && /* @__PURE__ */ h(Button, {
		key: "view",
		hotkey: "v",
		label: panel.screen,
		onPress: () => showScreen($)
	}), /* @__PURE__ */ h(Button, {
		key: "compact",
		hotkey: "c",
		label: panel.isCompact ? "expand" : "compact",
		onPress: () => showCompact($, !panel.isCompact)
	}), /* @__PURE__ */ h(Button, {
		key: "anim",
		hotkey: "a",
		label: "anim",
		onPress: () => toggleAnimation($)
	}), /* @__PURE__ */ h(Button, {
		key: "close",
		hotkey: "x",
		label: "close",
		onPress: () => closeView($)
	}));
}
function drawing($, ui, lines, cols, slots) {
	const [first, ...others] = lines;
	return [topRow($, ui, first, cols), ...others.map((runs, i) => {
		const here = slots.filter((slot) => slot.row === i + 1);
		return here.length ? withButtons($, ui, runs, here) : line(ui, runs);
	})];
}

// src/view/panel/scene.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
function clockText(ms) {
	const all = Math.max(0, Math.floor(ms / 1e3));
	const m = Math.floor(all / 60);
	const sec = String(all % 60).padStart(2, "0");
	return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}
function sceneOf(source, view, cols, rows, frame) {
	const { now, isAnimated, pulses, fresh, since } = panel;
	if (source.kind === "design") return {
		view,
		designs: panel.designView ?? void 0,
		screen: panel.screen,
		cols,
		rows,
		frame,
		isAnimated,
		elapsed: clockText(now - source.startedAt),
		pulses,
		fresh,
		age: /* @__PURE__ */ new Map(),
		titles: /* @__PURE__ */ new Map()
	};
	return {
		view,
		table: source.table,
		screen: panel.screen,
		selected: panel.selected,
		pan: panel.pan,
		cols,
		rows,
		frame,
		isAnimated,
		elapsed: clockText(now - source.startedAt),
		pulses,
		fresh,
		age: new Map([...since].map(([lane, v]) => [lane, clockText(now - v.at)])),
		titles: new Map(source.table.units.map((u) => [u.id, u.title]))
	};
}

// src/view/panel/render.tsx
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const BAND_ROWS = 36;
function registerDrawing(on) {
	on("ui.close", async ($, e, next) => {
		if (e.id === "round" && panel.place === "pane") stop();
		return next(e);
	});
	on("ui.render", {
		component: "Pane",
		requestId: PANE
	}, async ($, e) => {
		const { Box, Text, Button } = $.ui.resolve(e);
		const frame = await read($, frameAtom);
		const { source, view, height } = panel;
		if (!source || !view) return /* @__PURE__ */ h(Text, { dimColor: true }, USAGE);
		const room = height !== null && height !== 1e400 ? height : e.props.scroll.bodyRows;
		const size = frameOf(e.props.bodyColumns, Math.max(20, room), panel.isSquare);
		const scene = {
			...sceneOf(source, view, size.cols, size.rows, frame),
			reserved: 44,
			note: `${e.props.bodyColumns}x${e.props.scroll.bodyRows}`
		};
		return /* @__PURE__ */ h(Box, {
			flexDirection: "column",
			paddingLeft: Math.floor((e.props.bodyColumns - size.cols) / 2)
		}, drawing($, {
			Box,
			Text,
			Button
		}, draw(scene), size.cols, slotsOf(scene)));
	});
	on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
		const frame = await read($, frameAtom);
		const { source, view } = panel;
		if (panel.place !== "band" || !source || !view || e.props.hasSurvey) return next(e);
		const { Box, Text, Button } = $.ui.resolve(e);
		const cols = e.props.bodyColumns;
		if (panel.isCompact) {
			const scene = {
				...sceneOf(source, view, cols, 1, frame),
				reserved: 44
			};
			return topRow($, {
				Box,
				Text,
				Button
			}, headline(scene), cols);
		}
		const rows = Math.max(8, Math.min(panel.height ?? BAND_ROWS, e.props.maxRows - 3));
		const scene = {
			...sceneOf(source, view, cols, rows, frame),
			reserved: 44,
			note: `${cols}x${e.props.maxRows}`
		};
		return /* @__PURE__ */ h(Box, { flexDirection: "column" }, drawing($, {
			Box,
			Text,
			Button
		}, draw(scene), cols, slotsOf(scene)));
	});
}

// src/core/runnerPrompt.ts
const RUNNER_HEADER = "[version-rounds runner]";
const RUNNER_COMMAND = "COMMAND:";

// src/view/runner/answers.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const TIMEOUT_MS = 6e5;
function commandOf(prompt) {
	if (!prompt.startsWith(`${"[version-rounds runner]"}\n`)) return void 0;
	const mark = `\n${RUNNER_COMMAND}\n`;
	const at = prompt.indexOf(mark);
	return at < 0 ? void 0 : prompt.slice(at + mark.length);
}
function outputOf(ran) {
	if (ran.deny || ran.isError && !/^Exit code \d+/.test(String(ran.text))) return void 0;
	const file = ran.result?.persistedOutputPath;
	if (file) return { file };
	const { text } = ran;
	if (typeof text !== "string") return void 0;
	return /^<persisted-output>|\[\d+ (lines|characters) truncated\]/m.test(text) ? void 0 : { text };
}
function isRunnerCall(runnerCommand, input) {
	const { command } = input ?? {};
	return runnerCommand !== void 0 && command === runnerCommand;
}
function jsonOf(output) {
	for (const line of output.split("\n").reverse()) {
		if (!line.startsWith("{")) continue;
		try {
			const value = JSON.parse(line);
			return {
				...value,
				errors: value["errors"] ?? []
			};
		} catch {}
	}
}
function nextUse(step, command, output) {
	if (step === 0) return {
		name: "Bash",
		input: {
			command,
			timeout: TIMEOUT_MS
		}
	};
	if (step !== 1 || !output) return void 0;
	return {
		name: "StructuredOutput",
		input: jsonOf(output.text) ?? {
			notRun: true,
			ok: false,
			errors: [output.text]
		}
	};
}

// src/view/runner/hooks.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const runners = /* @__PURE__ */ new Map();
function registerRunners(on) {
	on("agent.spawn", async ($, e, next) => {
		const command = e.workflow ? commandOf(e.prompt) : void 0;
		const isOff = command !== void 0 && await $.env.get("VERSION_ROUNDS_RUNNER") === "model";
		const spawned = await next(e);
		const agentId = spawned.agentId;
		if (command !== void 0 && !isOff && agentId) runners.set(agentId, { command });
		if (e.workflow) await tryOpen($);
		return spawned;
	});
	on("tool.judge", { tool: "Bash" }, async (_, e, next) => {
		const runner = e.agentId ? runners.get(e.agentId) : void 0;
		if (isRunnerCall(runner?.command, e.input)) return {
			decision: "allow",
			reason: "the command of the runner prompt"
		};
		return await next(e);
	});
	on("tool.call", { tool: "Bash" }, async ($, e, next) => {
		const ran = await next(e);
		const runner = e.agentId ? runners.get(e.agentId) : void 0;
		if (runner && e.command === runner.command) {
			const output = outputOf(ran);
			if (output && "file" in output) runner.output = await $.fs.read(output.file).then((text) => ({ text }), () => void 0);
			else runner.output = output;
		}
		return ran;
	});
	on("turn.step", async function* (_, e, next) {
		const runner = e.agentId ? runners.get(e.agentId) : void 0;
		const use = runner && nextUse(e.index, runner.command, runner.output);
		if (!use) return yield* next(e);
		yield {
			kind: "tool",
			index: 0,
			id: `toolu_runner_${e.agentId}_${e.index}`,
			name: use.name
		};
		yield {
			kind: "input",
			index: 0,
			json: JSON.stringify(use.input)
		};
		yield {
			kind: "stop",
			stopReason: "tool_use",
			usage: null
		};
		return {
			turnId: e.turnId,
			index: e.index,
			answer: "",
			toolUses: [use],
			stopReason: "tool_use",
			usage: null
		};
	});
}

// src/view/register.tsx
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const register = (on) => {
	registerRunners(on);
	registerCommand(on);
	registerDrawing(on);
};

export { register };