/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */
import fs from "node:fs/promises";
import path from "node:path";

// src/tools/search-record.ts
const STOP = new Set("the and for are but not you all can had her was one our out has have this that with from they will would there their what when which been into than then them these those also only must should could does did how who why its is it of to in on at by be as an or if so we no do".split(" "));
function words(text) {
	return (text.toLowerCase().replace(/\b[0-9a-f]{7,40}\b/g, " ").replace(/\bd\d+\b/g, " ").match(/[a-z0-9_]{3,}/g) ?? []).filter((w) => !STOP.has(w) && !/^\d+$/.test(w));
}
function decisionsOf(text) {
	const docs = [];
	for (const part of text.split(/\n(?=## D\d+)/)) {
		const head = /^## (D\d+)(?: \(superseded by (D\d+)\))?/.exec(part);
		if (!head) continue;
		const field = (name) => new RegExp(`\\*\\*${name}:\\*\\*\\s*([\\s\\S]*?)(?=\\n\\n|$)`).exec(part)?.[1]?.trim() ?? "";
		const q = /\*\*Question\*\*(?: \(from (.*?)\))?:\s*([\s\S]*?)(?=\n\n)/.exec(part);
		const title = (q?.[2] ?? "").replace(/\s+/g, " ").trim();
		const decision = field("Decision").replace(/\s+/g, " ");
		const basis = field("Basis").replace(/\s+/g, " ");
		const options = field("Options considered").replace(/\s+/g, " ");
		docs.push({
			kind: "decision",
			id: head[1],
			title,
			text: `${title} ${title} ${decision} ${basis} ${options}`,
			whole: part.trim(),
			decision,
			basis,
			from: q?.[1] ?? "",
			provisional: /\nPROVISIONAL/.test(part),
			...head[2] ? { superseded: head[2] } : {},
			.../^same as (D\d+)/.exec(decision) ? { sameAs: /^same as (D\d+)/.exec(decision)?.[1] } : {}
		});
	}
	return docs;
}
function measuresOf(file, text) {
	const prose = (t) => t.replace(/```[\s\S]*?```/g, " ");
	const docs = [];
	const parts = text.split(/\n(?=## )/);
	const intro = prose(parts[0] ?? "").replace(/\s+/g, " ").trim();
	for (const part of parts.slice(1)) {
		const heading = /^## (.*)/.exec(part)?.[1]?.trim() ?? "";
		const body = prose(part.replace(/^## .*\n?/, "")).replace(/\s+/g, " ").trim();
		docs.push({
			kind: "measure",
			id: `${file}#${heading}`,
			title: heading,
			text: `${heading} ${heading} ${body} ${intro}`,
			whole: part.trim()
		});
	}
	return docs;
}
function rank(docs, query, top) {
	const q = [...new Set(words(query))];
	if (!q.length) return [];
	const tf = docs.map((d) => {
		const m = /* @__PURE__ */ new Map();
		for (const w of words(d.text)) m.set(w, (m.get(w) ?? 0) + 1);
		return m;
	});
	const len = tf.map((m) => [...m.values()].reduce((a, b) => a + b, 0));
	const avg = len.reduce((a, b) => a + b, 0) / Math.max(docs.length, 1) || 1;
	const df = (w) => tf.filter((m) => m.has(w)).length;
	const k1 = 1.2;
	const b = .75;
	const hits = [];
	docs.forEach((doc, i) => {
		let score = 0;
		let matched = 0;
		for (const w of q) {
			const f = tf[i].get(w) ?? 0;
			if (!f) continue;
			matched++;
			const n = df(w);
			const idf = Math.log(1 + (docs.length - n + .5) / (n + .5));
			score += idf * f * 2.2 / (f + k1 * (.25 + b * len[i] / avg));
		}
		if (matched >= Math.min(2, q.length)) hits.push({
			doc,
			score,
			matched
		});
	});
	return hits.sort((x, y) => y.score - x.score).slice(0, top);
}
function cut(s, n) {
	return s.length <= n ? s : `${s.slice(0, n).replace(/\s+\S*$/, "")} ...`;
}
function parse(argv) {
	const o = {
		dir: "",
		record: "",
		kind: "all",
		top: 5,
		all: false,
		show: "",
		query: []
	};
	const rest = argv.slice();
	while (rest.length) {
		const a = rest.shift();
		if (a === "--record") o.record = rest.shift() ?? "";
		else if (a === "--kind") o.kind = rest.shift() ?? "all";
		else if (a === "--top") o.top = Math.max(1, Number(rest.shift()) || 5);
		else if (a === "--all") o.all = true;
		else if (a === "--show") o.show = rest.shift() ?? "";
		else if (!o.dir) o.dir = a;
		else o.query.push(a);
	}
	return o;
}
async function main() {
	const o = parse(process.argv.slice(2));
	if (!o.dir || !o.show && !o.query.length || ![
		"decisions",
		"measures",
		"all"
	].includes(o.kind)) {
		console.error("usage: node search-record.mjs <outDir> [--record <file>] [--kind decisions|measures|all] [--top <n>] [--all] <words...>\n       node search-record.mjs <outDir> [--record <file>] --show <D12 | file#M1>");
		process.exit(2);
	}
	const recordFile = o.record || path.join(o.dir, "DECISIONS.md");
	const read = (f) => fs.readFile(f, "utf8").catch(() => "");
	const docs = [];
	if (o.kind !== "measures" || o.show) docs.push(...decisionsOf(await read(recordFile)));
	if (o.kind !== "decisions" || o.show) {
		const names = (await fs.readdir(o.dir).catch(() => [])).filter((n) => /^measure-results-.*\.md$/.test(n)).sort();
		for (const n of names) docs.push(...measuresOf(n, await read(path.join(o.dir, n))));
	}
	if (o.show) {
		const d = docs.find((x) => x.id === o.show);
		if (!d) {
			console.error(`nothing is recorded as ${o.show}`);
			process.exit(1);
		}
		const superseded = d.superseded ? { superseded: d.superseded } : {};
		const shown = {
			id: d.id,
			kind: d.kind,
			text: d.whole,
			...superseded
		};
		console.log(JSON.stringify({
			ok: true,
			errors: [],
			...shown
		}));
		return;
	}
	const pool = docs.filter((d) => o.kind === "all" ? true : o.kind === `${d.kind}s`).filter((d) => o.all || !d.superseded && !d.sameAs);
	const hits = rank(pool, o.query.join(" "), o.top).map((h) => ({
		id: h.doc.id,
		kind: h.doc.kind,
		score: Math.round(h.score * 100) / 100,
		matched: h.matched,
		title: cut(h.doc.title, 240),
		...h.doc.kind === "decision" ? {
			from: h.doc.from,
			decision: cut(h.doc.decision ?? "", 500),
			basis: cut(h.doc.basis ?? "", 300),
			...h.doc.provisional ? { provisional: true } : {},
			...h.doc.superseded ? { supersededBy: h.doc.superseded } : {}
		} : {}
	}));
	console.log(JSON.stringify({
		query: o.query.join(" "),
		searched: pool.length,
		hits,
		next: hits.length ? "read an entry whole with --show <id>; follow a decision of the record when the case is the same and its basis holds" : "nothing in the record matches: decide or measure it"
	}));
}
await main();

export {  };