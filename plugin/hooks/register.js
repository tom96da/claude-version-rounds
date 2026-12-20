/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */
import { atom, read, update } from "claude-code";

// src/view/round/demo.ts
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
const SIDE = {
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
	const side = running.find((l) => SIDE[verbOf(l)] && namesOf(l).includes(unit));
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
		const kind = SIDE[verbOf(label)];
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
const panel = {
	source: null,
	tail: {
		offset: 0,
		rows: []
	},
	view: null,
	ticker: null,
	ticks: 0,
	now: 0,
	isAnimated: true,
	isSquare: true,
	place: "band",
	isCompact: false,
	height: null,
	pulses: [],
	fresh: /* @__PURE__ */ new Map(),
	since: /* @__PURE__ */ new Map()
};
function reset() {
	panel.view = null;
	panel.tail = {
		offset: 0,
		rows: []
	};
	panel.ticks = 0;
	panel.pulses = [];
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
	if (!path) return demoJournal(source.table, Math.floor(panel.ticks / 4) + 3);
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
function noteMoves(source, before, next, frame) {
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
		const lane = source.table.units.find((u) => u.id === id).lane;
		panel.pulses.push({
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
	const next = derive(source.table, rows);
	panel.now = await $.clock.now();
	if (panel.view) noteMoves(source, panel.view, next, frame);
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
		title: u.title ?? ""
	}));
	return {
		version: d.version ?? "?",
		units,
		prs: (d.prs ?? []).map((p) => ({
			id: p.id,
			units: p.units ?? []
		})),
		done: Object.keys(d.done ?? {}),
		donePrs: Object.keys(d.donePrs ?? {})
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

// src/view/panel/source.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
async function newestJournal($) {
	const root = `${await $.env.get("HOME")}/.claude/projects/${(await $.session.cwd()).replace(/[^A-Za-z0-9]/g, "-")}`;
	let best = null;
	for (const session of await $.fs.list(root)) {
		const runs = `${root}/${session.name}/subagents/workflows`;
		if (session.kind !== "dir" || !await $.fs.exists(runs)) continue;
		for (const run of await $.fs.list(runs)) {
			const path = `${runs}/${run.name}/journal.jsonl`;
			if (!await $.fs.exists(path)) continue;
			const at = (await $.fs.stat(path)).mtimeMs;
			if (!best || at > best.at) best = {
				path,
				at
			};
		}
	}
	return best?.path ?? null;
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
async function demoSource($, tablePath) {
	return {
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
	const journal = named ?? await newestJournal($);
	if (!journal) return null;
	return {
		table: parseTable(await $.fs.read(tablePath)),
		journal,
		startedAt: await startOf($, journal)
	};
}

// src/view/panel/commands.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const COMMAND = "version-rounds:view";
const USAGE = "Usage: /version-rounds:view <units.json or impl-args.json> [journal.jsonl] | /version-rounds:view demo [units.json] | /version-rounds:view anim on|off | /version-rounds:view shape square|full | /version-rounds:view height <rows>|full | /version-rounds:view place band|pane | /version-rounds:view compact [off] | /version-rounds:view off";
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
async function off($) {
	await closeView($);
	return "The view is closed.";
}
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
async function watch($, first, second) {
	try {
		if (first === "demo") panel.source = await demoSource($, second);
		else if (first) {
			const source = await runSource($, first, second);
			if (!source) return `No workflow journal was found for this directory. ${USAGE}`;
			panel.source = source;
		} else if (!panel.source) return USAGE;
	} catch (error) {
		return `Could not read the round: ${error instanceof Error ? error.message : String(error)}`;
	}
	reset();
	await refresh($, 0);
	await update($, frameAtom, () => 0);
	if (panel.place === "pane" && !panel.isCompact) await openPane($);
	startTicker($);
	const { journal } = panel.source;
	return journal ? `Watching ${journal}` : "Demo of a made-up round.";
}
function registerCommand(on) {
	on("command.run", { command: COMMAND }, async ($, e) => {
		const [first, second] = e.args.trim().split(/\s+/).filter(Boolean);
		switch (first) {
			case "anim": return { text: await animate(second) };
			case "compact": return { text: await compact($, second) };
			case "place": return { text: await moveTo($, second) };
			case "height": return { text: await resize($, second) };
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
	constructor(w, h) {
		this.w = w;
		this.h = h;
		this.cells = Array.from({ length: h }, () => Array.from({ length: w }, () => ({ ch: " " })));
	}
	put(x, y, text, color, bold) {
		const row = this.cells[y];
		if (!row) return x;
		for (const ch of text) {
			if (x >= 0 && x < this.w) row[x] = {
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
		this.put(x + Math.max(2, Math.floor((w - title.length - 2) / 2)), y, ` ${title} `, bold ? HOT : color, true);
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

// src/view/draw/footer.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const spinner = (s) => s.isAnimated ? SPIN[s.frame % SPIN.length] : "●";
function sideTracks(c, s, from, colorOf) {
	const { view } = s;
	const spin = spinner(s);
	let sy = from;
	for (const kind of ["decide", "recover"]) {
		const items = view.sides.filter((x) => x.kind === kind);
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
	prStage(c, s, sy);
	return sy;
}

// src/view/draw/header.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
function header(c, s) {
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
	const colorOf = laneColors(s);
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

// src/view/panel/lines.tsx
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
const BUTTON_ROOM = 34;
function line({ Box, Text }, runs) {
	return /* @__PURE__ */ h(Box, null, runs.map((run) => /* @__PURE__ */ h(Text, {
		color: run.color,
		bold: run.bold,
		wrap: "clip"
	}, run.text)));
}
function topRow($, ui, runs, cols) {
	const { Box, Button } = ui;
	let room = cols - 34;
	const shown = runs.flatMap((run) => {
		const text = Array.from(run.text).slice(0, Math.max(0, room)).join("");
		room -= text.length;
		return text ? [{
			...run,
			text
		}] : [];
	});
	return /* @__PURE__ */ h(Box, { gap: 1 }, line(ui, shown), /* @__PURE__ */ h(Button, {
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
function drawing($, ui, lines, cols) {
	const [first, ...others] = lines;
	return [topRow($, ui, first, cols), ...others.map((runs) => line(ui, runs))];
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
	return {
		view,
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
		const lines = draw({
			...sceneOf(source, view, size.cols, size.rows, frame),
			reserved: 34,
			note: `${e.props.bodyColumns}x${e.props.scroll.bodyRows}`
		});
		return /* @__PURE__ */ h(Box, {
			flexDirection: "column",
			paddingLeft: Math.floor((e.props.bodyColumns - size.cols) / 2)
		}, drawing($, {
			Box,
			Text,
			Button
		}, lines, size.cols));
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
				reserved: 34
			};
			return topRow($, {
				Box,
				Text,
				Button
			}, headline(scene), cols);
		}
		const rows = Math.max(8, Math.min(panel.height ?? BAND_ROWS, e.props.maxRows - 3));
		const lines = draw({
			...sceneOf(source, view, cols, rows, frame),
			reserved: 34,
			note: `${cols}x${e.props.maxRows}`
		});
		return /* @__PURE__ */ h(Box, { flexDirection: "column" }, drawing($, {
			Box,
			Text,
			Button
		}, lines, cols));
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
	const file = ran.result?.persistedOutputPath;
	if (file) return { file };
	const { text } = ran;
	if (typeof text !== "string") return void 0;
	return /^<persisted-output>|\[\d+ (lines|characters) truncated\]/m.test(text) ? void 0 : { text };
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
		return spawned;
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