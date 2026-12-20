/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */
import { atom, read, update } from "claude-code";

// src/view/demo.ts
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

// src/view/model.ts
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
function parseJournal(text) {
	return text.split("\n").flatMap((line) => {
		try {
			return line.trim() ? [JSON.parse(line)] : [];
		} catch {
			return [];
		}
	});
}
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
function derive(table, rows) {
	const units = new Map(table.units.map((u) => [u.id, u]));
	const prIds = new Set(table.prs.map((p) => p.id));
	const open = /* @__PURE__ */ new Map();
	const done = new Set(table.done);
	const latest = /* @__PURE__ */ new Map();
	const prStep = /* @__PURE__ */ new Map();
	const prDone = new Set(table.donePrs);
	const labels = /* @__PURE__ */ new Map();
	const names = (label) => label.split(" ").slice(1).map((w) => w.replace(/-c\d+.*$/, ""));
	rows.forEach((row, at) => {
		if (row.type === "started" && row.key && row.label) {
			labels.set(row.key, row.label);
			open.set(row.key, row.label);
		} else if (row.key) open.delete(row.key);
		const label = row.key ? labels.get(row.key) : void 0;
		if (!label) return;
		const words = label.split(" ");
		const verb = words[0];
		const id = names(label).find((w) => units.has(w) || prIds.has(w));
		if (!id) return;
		const recorded = verb === "record" || verb === "batch" && words.includes("record");
		if (row.type === "result" && units.has(id) && recorded) done.add(id);
		if (prIds.has(id)) {
			const pointed = verb === "point" && !words.includes("before");
			if (verb in PR_STEP && (verb !== "point" || pointed)) prStep.set(id, PR_STEP[verb]);
			if (pointed && row.type === "result") prDone.add(id);
			return;
		}
		const stage = recorded ? "record" : UNIT_STAGE[verb];
		const before = latest.get(id);
		const lane = units.get(id).lane;
		if (stage && row.type === "started") {
			const round = verb === "review" ? Number(words.at(-1)) || 1 : before?.round ?? 1;
			latest.set(id, {
				lane,
				unit: id,
				stage,
				isEnded: false,
				round,
				at
			});
		} else if (stage && row.type === "result" && before?.stage === stage) {
			before.isEnded = true;
			before.at = at;
		} else if (PREPARE.has(verb) && !before?.stage) latest.set(id, {
			lane,
			unit: id,
			isEnded: false,
			round: 1,
			at
		});
	});
	const running = [...open.values()];
	const activeUnits = new Set(running.filter((l) => UNIT_STAGE[l.split(" ")[0]]).flatMap((l) => names(l).filter((w) => units.has(w))));
	const sides = running.flatMap((label) => {
		const kind = SIDE[label.split(" ")[0]];
		if (!kind) return [];
		const id = names(label).find((w) => units.has(w) || prIds.has(w));
		return [{
			who: id ? units.get(id)?.lane ?? id : "?",
			kind,
			label
		}];
	});
	const sideOf = (unit) => running.find((l) => SIDE[l.split(" ")[0]] && names(l).includes(unit))?.split(" ")[0];
	const tokenOf = ({ lane, unit, stage, isEnded, round }) => {
		const own = {
			lane,
			unit,
			round
		};
		if (stage && activeUnits.has(unit)) return {
			...own,
			stage,
			state: "run"
		};
		const wait = sideOf(unit);
		if (wait) return {
			...own,
			stage: stage ?? "implement",
			state: "wait",
			wait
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
	};
	const byLane = /* @__PURE__ */ new Map();
	for (const t of latest.values()) {
		if (done.has(t.unit) && !activeUnits.has(t.unit)) continue;
		const other = byLane.get(t.lane);
		if (!other || other.at < t.at) byLane.set(t.lane, t);
	}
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
		if (byLane.has(lane)) continue;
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
	const activePrs = new Set(running.flatMap((l) => names(l).filter((w) => prIds.has(w))));
	const prs = table.prs.map((p) => ({
		id: p.id,
		state: activePrs.has(p.id) || prStep.has(p.id) && !prDone.has(p.id) ? "active" : prDone.has(p.id) ? "done" : "todo",
		step: prStep.get(p.id) ?? 0
	}));
	return {
		version: table.version,
		total: table.units.length,
		done: table.units.filter((u) => done.has(u.id)).map((u) => u.id),
		tokens: Array.from(byLane.values(), tokenOf),
		queue,
		waiting,
		doneByLane,
		sides,
		prs
	};
}

// src/view/draw.ts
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
const DOT_GAP = 3;
const PULSE_FRAMES = 12;
const FRESH_FRAMES = 40;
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
function header(c, s) {
	const { view, frame } = s;
	let x = c.put(1, 0, `${view.version}  IMPLEMENT  `, HOT, true);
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
	x = c.put(x, 0, `  ${view.done.length}/${view.total} units`, HOT, true);
	c.put(x, 0, `   elapsed ${s.elapsed}`, EDGE);
	x = 1;
	for (const p of view.prs) {
		const mark = p.state === "done" ? "✔" : p.state === "active" ? s.isAnimated ? HALF[Math.floor(frame / 3) % 4] : "◐" : "·";
		const color = p.state === "done" ? OK : p.state === "active" ? "#e0af68" : MUTED;
		x = c.put(x, 1, `${p.id} ${mark}   `, color, p.state === "active");
	}
}
function headline(s) {
	const c = new Canvas(s.cols, 1);
	header(c, s);
	return c.runs()[0];
}
function draw(s) {
	const lanes = [...new Set([
		...s.view.tokens,
		...s.view.queue,
		...s.view.waiting,
		...s.view.doneByLane
	].map((t) => t.lane))].sort();
	const colorOf = (lane) => LANE_COLORS[Math.max(0, lanes.indexOf(lane)) % LANE_COLORS.length];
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
const mark = (s, t) => t.state !== "run" ? "○" : s.isAnimated ? SPIN[(s.frame + t.lane.length) % 10] : "●";
function diagram(s, colorOf) {
	const { view, frame } = s;
	const c = new Canvas(s.cols, s.rows);
	const side = Math.max(18, Math.min(30, Math.floor(s.cols * .17)));
	const gap = 7;
	const mid = Math.floor((s.cols - 2 * side - 21) / 2);
	const isLow = s.rows < 34;
	const vg = isLow ? 2 : 3;
	const top = 3;
	const bh = Math.max(isLow ? 5 : 6, Math.min(16, Math.floor((s.rows - top - 4 - 2 * vg) / 3)));
	const x1 = side + gap;
	const x2 = x1 + mid + gap;
	const x3 = s.cols - side;
	const [y0, y1, y2] = [
		top,
		top + bh + vg,
		top + 2 * (bh + vg)
	];
	const tall = 3 * bh + 2 * vg;
	header(c, s);
	const at = {
		implement: [x1, y0],
		commit: [x2, y0],
		record: [x1, y1],
		review: [x2, y1],
		checks: [x1, y2],
		fix: [x2, y2]
	};
	const cx = (x, part) => x + Math.floor(mid * part);
	const half = Math.floor(bh / 2);
	const turn = y1 + bh + (isLow ? 0 : 1);
	const routes = {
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
	const drawn = new Map(Object.entries(routes).map(([k, p]) => [k, c.path(p, EDGE)]));
	c.put(cx(x2, .35) - 9, y1 + bh + 1, "findings", MUTED);
	c.put(cx(x2, .65) + 2, y1 + bh + 1, "re-review", MUTED);
	c.put(x1 + mid + 2, y2 + half + 2, "fail", MUTED);
	c.put(cx(x1, .35) + 2, y0 + bh + 1, "next unit", MUTED);
	const flashing = new Set(s.isAnimated ? s.pulses.filter((p) => frame - p.at >= 12 && frame - p.at < 20).map((p) => p.to) : []);
	for (const stage of Object.keys(at)) {
		const [x, y] = at[stage];
		const here = view.tokens.filter((t) => t.stage === stage && t.state !== "move");
		const running = here.filter((t) => t.state === "run").length;
		const busy = running > 0;
		const color = here.length ? colorOf(here.find((t) => t.state === "run")?.lane ?? here[0].lane) : MUTED;
		c.box(x, y, mid, bh, running ? `${stage.toUpperCase()} · ${running} running` : stage.toUpperCase(), flashing.has(stage) ? HOT : color, busy || flashing.has(stage));
		const inner = bh - 2;
		const each = here.length * 3 <= inner + 1 ? 3 : here.length * 2 <= inner || here.length === 1 ? 2 : 1;
		here.slice(0, Math.max(1, Math.floor(inner / each))).forEach((t, i) => {
			const row = y + 1 + i * each + (each > 1 && inner > here.length * each ? 1 : 0);
			const looping = t.round >= 3;
			const isWaiting = t.state === "wait";
			const tone = isWaiting ? MUTED : looping && s.isAnimated && Math.floor(frame / 4) % 2 ? WARN : colorOf(t.lane);
			let tx = c.put(x + 3, row, `${mark(s, t)} ${t.lane}  ${t.unit}`, tone, !isWaiting);
			if (t.round > 1) tx = c.put(tx + 2, row, `↻${t.round}`, looping ? WARN : "#e0af68", true);
			const waits = t.wait ? `waits: ${t.wait}` : "waiting";
			c.put(tx + 2, row, isWaiting ? waits : s.age.get(t.lane) ?? "", MUTED);
			if (each > 1 && row + 1 <= y + bh - 2) c.put(x + 5, row + 1, (s.titles.get(t.unit) ?? "").slice(0, mid - 7), MUTED);
		});
	}
	c.box(0, y0, side, bh, "QUEUE", MUTED, false);
	view.queue.slice(0, bh - 2).forEach((q, i) => c.put(2, y0 + 1 + i, `· ${q.lane}  ${q.unit}`.slice(0, side - 4), colorOf(q.lane)));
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
	const edges = /* @__PURE__ */ new Map();
	for (const t of view.tokens.filter((x) => x.state === "move")) {
		const edge = `${t.from}>${t.stage}`;
		edges.set(edge, [...edges.get(edge) ?? [], t]);
	}
	for (const [edge, lanes] of edges) {
		const cells = drawn.get(edge);
		if (!cells) continue;
		const loop = Math.max(cells.length, lanes.length * DOT_GAP);
		lanes.forEach((t, k) => {
			const step = s.isAnimated ? Math.floor(frame / 2) : Math.floor(cells.length / 2);
			const cell = cells[(step + k * DOT_GAP) % loop];
			if (cell) c.put(cell[0], cell[1], "●", colorOf(t.lane), true);
		});
	}
	if (s.isAnimated) for (const p of s.pulses) {
		const cells = drawn.get(`${p.from}>${p.to}`);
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
	let sy = top + tall;
	const spin = s.isAnimated ? SPIN[frame % 10] : "●";
	for (const kind of ["decide", "recover"]) {
		const items = view.sides.filter((x) => x.kind === kind);
		const name = kind === "decide" ? "DECIDE  " : "RECOVERY";
		let x = c.put(1, sy, name, items.length ? kind === "recover" ? WARN : "#e0af68" : MUTED, items.length > 0);
		if (!items.length) c.put(x + 2, sy, "none", MUTED);
		for (const item of items) x = c.put(x + 2, sy, `${spin} ${item.who} (${item.label})`, colorOf(item.who), true);
		sy++;
	}
	const active = view.prs.find((p) => p.state === "active");
	let x = c.put(1, sy, "PR STAGE  ", active ? HOT : MUTED, true);
	PR_STEPS.forEach((step, i) => {
		const on = active?.step === i;
		x = c.put(x, sy, on ? `[ ${spin} ${step.toUpperCase()} ]` : step.toUpperCase(), on ? "#e0af68" : active && i < active.step ? OK : MUTED, on);
		if (i < PR_STEPS.length - 1) x = c.put(x, sy, " ──▶ ", EDGE);
	});
	if (active) c.put(x + 3, sy, active.id, "#e0af68", true);
	if (s.note) c.put(c.w - s.note.length - 1, sy, s.note, MUTED);
	return c.runs().slice(0, sy + 1);
}

// src/view/journal.ts
/*!
* Copyright (c) 2026 tom96da
* SPDX-License-Identifier: MIT OR Apache-2.0
*/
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

// src/core/runnerPrompt.ts
const RUNNER_HEADER = "[version-rounds runner]";
const RUNNER_COMMAND = "COMMAND:";

// src/view/runner.ts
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

// src/view/runnerHooks.ts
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
const PANE = "round";
const COMMAND = "version-rounds:view";
const TICK_MS = 150;
const POLL_TICKS = 7;
const USAGE = "Usage: /version-rounds:view <units.json or impl-args.json> [journal.jsonl] | /version-rounds:view demo [units.json] | /version-rounds:view anim on|off | /version-rounds:view shape square|full | /version-rounds:view height <rows>|full | /version-rounds:view place band|pane | /version-rounds:view compact [off] | /version-rounds:view off";
const frameAtom = atom({
	plugin: "version-rounds",
	key: "frame"
}, 0);
const sample = () => {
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
};
let source = null;
let tail = {
	offset: 0,
	rows: []
};
let view = null;
let ticker = null;
let ticks = 0;
let now = 0;
let isAnimated = true;
let isSquare = true;
let place = "band";
let isCompact = false;
let height = null;
const BAND_ROWS = 36;
let pulses = [];
const fresh = /* @__PURE__ */ new Map();
const since = /* @__PURE__ */ new Map();
const stop = () => {
	ticker?.cancel();
	ticker = null;
};
async function refresh($, frame) {
	if (!source) return;
	let rows;
	if (source.journal) {
		const path = source.journal;
		try {
			await readTail((offset, length) => $.fs.read(path, {
				offset,
				length
			}), tail);
		} catch {
			return;
		}
		rows = tail.rows;
	} else rows = demoJournal(source.table, Math.floor(ticks / 4) + 3);
	const next = derive(source.table, rows);
	now = await $.clock.now();
	if (view) {
		const before = new Map(view.tokens.map((t) => [t.lane, t]));
		for (const t of next.tokens) {
			const was = before.get(t.lane);
			const from = !was ? "queue" : was.unit !== t.unit ? "record" : was.stage;
			if (from !== t.stage) pulses.push({
				lane: t.lane,
				from,
				to: t.stage,
				at: frame
			});
		}
		for (const id of next.done) if (!view.done.includes(id)) {
			fresh.set(id, frame);
			const lane = source.table.units.find((u) => u.id === id).lane;
			pulses.push({
				lane,
				from: "record",
				to: "done",
				at: frame
			});
		}
	}
	pulses = pulses.filter((p) => frame - p.at < 12 + 8);
	for (const [id, at] of fresh) if (frame - at >= 40) fresh.delete(id);
	for (const t of next.tokens) {
		const key = `${t.unit} ${t.stage} ${t.round}`;
		if (since.get(t.lane)?.key !== key) since.set(t.lane, {
			key,
			at: now
		});
	}
	view = next;
}
function startTicker($) {
	stop();
	ticker = $.clock.every(TICK_MS, () => {
		ticks++;
		(async () => {
			if (ticks % POLL_TICKS === 0) await refresh($, ticks);
			if (isAnimated || ticks % POLL_TICKS === 0) await update($, frameAtom, () => ticks);
		})();
	});
}
const BUTTON_ROOM = 34;
function toggleCompact($) {
	return (async () => {
		isCompact = !isCompact;
		if (isCompact) {
			place = "band";
			await $.ui.close({ id: PANE });
		}
		startTicker($);
		await update($, frameAtom, (frame) => frame + 1);
	})();
}
async function closeView($) {
	stop();
	source = null;
	await $.ui.close({ id: PANE });
	await update($, frameAtom, (frame) => frame + 1);
}
async function toggleAnimation($) {
	isAnimated = !isAnimated;
	await update($, frameAtom, (frame) => frame + 1);
}
function topRow($, ui, runs, cols) {
	const { Box, Text, Button } = ui;
	let room = cols - BUTTON_ROOM;
	const shown = runs.flatMap((run) => {
		const text = Array.from(run.text).slice(0, Math.max(0, room)).join("");
		room -= text.length;
		return text ? [{
			...run,
			text
		}] : [];
	});
	return /* @__PURE__ */ h(Box, { gap: 1 }, /* @__PURE__ */ h(Box, null, shown.map((run) => /* @__PURE__ */ h(Text, {
		color: run.color,
		bold: run.bold,
		wrap: "clip"
	}, run.text))), /* @__PURE__ */ h(Button, {
		key: "compact",
		hotkey: "c",
		label: isCompact ? "expand" : "compact",
		onPress: () => toggleCompact($)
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
function sceneOf(source, view, cols, rows, frame) {
	const words = (ms) => {
		const all = Math.max(0, Math.floor(ms / 1e3));
		const m = Math.floor(all / 60);
		const sec = String(all % 60).padStart(2, "0");
		return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
	};
	return {
		view,
		cols,
		rows,
		frame,
		isAnimated,
		elapsed: words(now - source.startedAt),
		pulses,
		fresh,
		age: new Map([...since].map(([lane, v]) => [lane, words(now - v.at)])),
		titles: new Map(source.table.units.map((u) => [u.id, u.title]))
	};
}
const register = (on) => {
	registerRunners(on);
	on("command.run", { command: COMMAND }, async ($, e) => {
		const [first, second] = e.args.trim().split(/\s+/).filter(Boolean);
		if (first === "anim") {
			isAnimated = second !== "off";
			return { text: `Animation ${isAnimated ? "on" : "off"}.` };
		}
		if (first === "compact") {
			isCompact = second !== "off";
			if (!source) return { text: `Run /version-rounds:view first. ${USAGE}` };
			if (isCompact) {
				place = "band";
				await $.ui.close({ id: PANE });
			}
			startTicker($);
			await update($, frameAtom, (frame) => frame + 1);
			return { text: isCompact ? "Only the first line shows, above the prompt." : "The whole view shows above the prompt." };
		}
		if (first === "place") {
			place = second === "pane" ? "pane" : "band";
			isCompact = false;
			await $.ui.close({ id: PANE });
			return { text: `The view opens ${place === "band" ? "above the prompt" : "in a pane"}. Run /version-rounds:view again.` };
		}
		if (first === "off") {
			await closeView($);
			return { text: "The view is closed." };
		}
		if (first === "height") {
			const rows = Number(second);
			height = rows > 0 ? Math.floor(rows) : second === "full" ? 1e400 : null;
			await $.ui.close({ id: PANE });
			return { text: `The view takes ${height === null ? "the default height" : height === 1e400 ? "all the rows there are" : `${height} rows`}. Run /version-rounds:view again.` };
		}
		if (first === "shape") {
			isSquare = second !== "full";
			await update($, frameAtom, (frame) => frame + 1);
			return { text: `The view is ${isSquare ? "square" : "as large as the pane"}.` };
		}
		try {
			if (first === "demo") source = {
				table: {
					...second ? parseTable(await $.fs.read(second)) : sample(),
					done: [],
					donePrs: []
				},
				journal: null,
				startedAt: await $.clock.now()
			};
			else if (first) {
				const journal = second ?? await newestJournal($);
				if (!journal) return { text: `No workflow journal was found for this directory. ${USAGE}` };
				source = {
					table: parseTable(await $.fs.read(first)),
					journal,
					startedAt: await startOf($, journal)
				};
			} else if (!source) return { text: USAGE };
		} catch (error) {
			return { text: `Could not read the round: ${error instanceof Error ? error.message : String(error)}` };
		}
		view = null;
		tail = {
			offset: 0,
			rows: []
		};
		ticks = 0;
		pulses = [];
		fresh.clear();
		since.clear();
		await refresh($, 0);
		await update($, frameAtom, () => 0);
		if (place === "pane" && !isCompact) await $.ui.open({
			id: PANE,
			title: "Round",
			focus: true,
			closeOnEscape: true,
			...height !== null && height !== 1e400 ? {
				rows: height,
				columns: height * 2
			} : { placement: "full" }
		});
		startTicker($);
		return { text: source.journal ? `Watching ${source.journal}` : "Demo of a made-up round." };
	});
	on("ui.close", async ($, e, next) => {
		if (e.id === PANE && place === "pane") stop();
		return next(e);
	});
	on("ui.render", {
		component: "Pane",
		requestId: PANE
	}, async ($, e) => {
		const { Box, Text, Button } = $.ui.resolve(e);
		const frame = await read($, frameAtom);
		if (!source || !view) return /* @__PURE__ */ h(Text, { dimColor: true }, USAGE);
		const room = height !== null && height !== 1e400 ? height : e.props.scroll.bodyRows;
		const size = frameOf(e.props.bodyColumns, Math.max(20, room), isSquare);
		const [first, ...others] = draw({
			...sceneOf(source, view, size.cols, size.rows, frame),
			reserved: BUTTON_ROOM,
			note: `${e.props.bodyColumns}x${e.props.scroll.bodyRows}`
		});
		return /* @__PURE__ */ h(Box, {
			flexDirection: "column",
			paddingLeft: Math.floor((e.props.bodyColumns - size.cols) / 2)
		}, topRow($, {
			Box,
			Text,
			Button
		}, first, size.cols), others.map((runs) => /* @__PURE__ */ h(Box, null, runs.map((run) => /* @__PURE__ */ h(Text, {
			color: run.color,
			bold: run.bold,
			wrap: "clip"
		}, run.text)))));
	});
	on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
		const frame = await read($, frameAtom);
		if (place !== "band" || !source || !view || e.props.hasSurvey) return next(e);
		const { Box, Text, Button } = $.ui.resolve(e);
		if (isCompact) return topRow($, {
			Box,
			Text,
			Button
		}, headline({
			...sceneOf(source, view, e.props.bodyColumns, 1, frame),
			reserved: BUTTON_ROOM
		}), e.props.bodyColumns);
		const rows = Math.max(8, Math.min(height ?? BAND_ROWS, e.props.maxRows - 3));
		const [first, ...others] = draw({
			...sceneOf(source, view, e.props.bodyColumns, rows, frame),
			reserved: BUTTON_ROOM,
			note: `${e.props.bodyColumns}x${e.props.maxRows}`
		});
		return /* @__PURE__ */ h(Box, { flexDirection: "column" }, topRow($, {
			Box,
			Text,
			Button
		}, first, e.props.bodyColumns), others.map((runs) => /* @__PURE__ */ h(Box, null, runs.map((run) => /* @__PURE__ */ h(Text, {
			color: run.color,
			bold: run.bold,
			wrap: "clip"
		}, run.text)))));
	});
};

export { register };