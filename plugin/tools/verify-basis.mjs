/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */
import { appendFile, open, readFile, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

// src/tools/verify-basis.ts
const argv = process.argv.slice(2);
const at = argv.indexOf("--append");
const ledger = at >= 0 ? argv.splice(at, 2)[1] : null;
const root = argv[0] ?? process.cwd();
const flat = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const read = async (f) => {
	try {
		return await readFile(path.resolve(root, f), "utf8");
	} catch {
		return null;
	}
};
async function checkCitation(c) {
	const item = `${c.file}${c.line ? ":" + c.line : ""}`;
	const text = await read(c.file);
	const first = flat(String(c.quote ?? "").split("\n").find((l) => l.trim()) ?? "");
	if (text === null) return {
		item,
		ok: false,
		reason: "the file does not exist"
	};
	if (!first) return {
		item,
		ok: false,
		reason: "the quote is empty"
	};
	if (c.line) {
		const lines = text.split("\n");
		if (c.line < 1 || c.line > lines.length) return {
			item,
			ok: false,
			reason: `the file has ${lines.length} lines`
		};
		if (!flat(lines[c.line - 1]).includes(first)) return {
			item,
			ok: false,
			reason: "the quote is not on that line"
		};
		return {
			item,
			ok: true,
			reason: ""
		};
	}
	if (!flat(text).includes(first)) return {
		item,
		ok: false,
		reason: "the quote is not in the file"
	};
	return {
		item,
		ok: true,
		reason: ""
	};
}
async function checkMeasurement(m) {
	const item = `${m.id} (${m.file})`;
	const text = await read(m.file);
	const token = new RegExp(`(^|[^A-Za-z0-9])${esc(String(m.id))}([^A-Za-z0-9]|$)`);
	if (text === null) return {
		item,
		ok: false,
		reason: "the result file does not exist"
	};
	if (!token.test(path.basename(m.file)) && !token.test(text)) return {
		item,
		ok: false,
		reason: "the result file does not name the id"
	};
	return {
		item,
		ok: true,
		reason: ""
	};
}
const STALE_MS = 12e4;
async function takeLock(lock) {
	for (let i = 0; i < 1200; i++) try {
		await (await open(lock, "wx")).close();
		return true;
	} catch {
		const s = await stat(lock).catch(() => null);
		if (s && Date.now() - s.mtimeMs > STALE_MS) await unlink(lock).catch(() => {});
		else await new Promise((r) => setTimeout(r, 50));
	}
	return false;
}
function entryLines(basis, id, ok) {
	const e = basis.entry ?? {};
	if (e.sameAs) {
		const question = flat(e.question);
		return [
			`## ${id}`,
			"",
			`**Question** (from ${e.from ?? "?"}): ${question.length > 300 ? `${question.slice(0, 300).replace(/\s+\S*$/, "")} ...` : question}`,
			"",
			`**Decision:** same as ${e.sameAs}${e.approval === "yes" || e.approval === "no" ? `: ${e.approval}` : ""}`,
			"",
			`**Basis:** ${e.sameAs} (the same case; its basis holds)`,
			...e.provisional ? ["", "PROVISIONAL"] : []
		];
	}
	const provisional = !!e.provisional || !ok && !e.recovery;
	const given = [
		...e.reportAfterwards ?? [],
		...e.importantKind ? ["important kind"] : [],
		...e.approval === "no" ? ["approval no"] : [],
		...e.designChange ? ["design change"] : []
	];
	const reasons = [...provisional ? ["provisional"] : [], ...[...new Set(given)].filter((r) => r !== "provisional").map((r) => r === "important kind" && e.importantKind ? `important kind (${e.importantKind})` : r)];
	const cites = [...(basis.citations ?? []).map((c) => `${c.file}${c.line ? ":" + c.line : ""}`), ...(basis.measurements ?? []).map((m) => `${m.id} (${m.file})`)];
	const options = e.options ?? [];
	return [
		`## ${id}`,
		"",
		`**Question** (from ${e.from ?? "?"}): ${flat(e.question)}`,
		"",
		...e.supersedes ? [`Supersedes ${e.supersedes}`, ""] : [],
		`**Decision:** ${flat(e.decision)}`,
		"",
		`**Basis:** ${flat(e.basis)}${cites.length ? " (" + cites.join(", ") + ")" : ""}`,
		...options.length ? ["", `**Options considered:** ${options.map((o) => `${flat(o.option)}: ${flat(o.why)}`).join("; ")}`] : [],
		...provisional ? ["", "PROVISIONAL"] : [],
		...e.impossible ? ["", ok && !e.provisional ? "IMPOSSIBLE FEATURE" : "IMPOSSIBILITY NOT VERIFIED: the feature stays"] : [],
		...reasons.length ? ["", `REPORT AFTERWARDS (${reasons.join(", ")})`] : [],
		...e.proposedStandard ? ["", `PROPOSED STANDARD: ${JSON.stringify(e.proposedStandard)}`] : []
	];
}
async function appendEntry(record, basis, ok) {
	const e = basis.entry ?? {};
	const old = await read(record) ?? "";
	const id = `D${Math.max(0, ...[...old.matchAll(/^#+\s*D(\d+)\b/gm)].map((m) => Number(m[1]))) + 1}`;
	const lines = entryLines(basis, id, ok);
	const heading = e.supersedes ? new RegExp(`^(#+\\s*${esc(String(e.supersedes))})[ \\t]*$`, "m") : null;
	if (heading && heading.test(old)) await writeFile(path.resolve(root, record), `${old.replace(heading, `$1 (superseded by ${id})`).replace(/\n*$/, "\n")}\n${lines.join("\n")}\n`);
	else await appendFile(path.resolve(root, record), `${old && !old.endsWith("\n") ? "\n" : ""}\n${lines.join("\n")}\n`);
	return id;
}
let input = "";
for await (const chunk of process.stdin) input += chunk;
let basis;
try {
	basis = JSON.parse(input);
} catch (e) {
	console.log(JSON.stringify({
		ok: false,
		items: [{
			item: "input",
			ok: false,
			reason: `not JSON: ${e.message}`
		}]
	}));
	process.exit(1);
}
async function checkSameAs(record, id) {
	const text = await read(record) ?? "";
	const head = new RegExp(`^## ${esc(id)}(?: \\(superseded by (D\\d+)\\))?[ \\t]*$`, "m").exec(text);
	const item = `sameAs ${id}`;
	if (!head) return { verdict: {
		item,
		ok: false,
		reason: `the record has no ${id}`
	} };
	if (head[1]) return { verdict: {
		item,
		ok: false,
		reason: `${id} is superseded by ${head[1]}: name ${head[1]}`
	} };
	const rest = text.slice(head.index + head[0].length);
	const section = rest.slice(0, rest.search(/\n## D\d+/) < 0 ? void 0 : rest.search(/\n## D\d+/));
	const short = /\*\*Decision:\*\* same as (D\d+)/.exec(section);
	if (short) return { verdict: {
		item,
		ok: false,
		reason: `${id} only refers to ${short[1]}: name ${short[1]}`
	} };
	return {
		verdict: {
			item,
			ok: true,
			reason: ""
		},
		provisional: /\nPROVISIONAL\b/.test(section)
	};
}
const items = [];
const sameAs = basis.entry?.sameAs?.trim();
if (ledger && sameAs) {
	const same = await checkSameAs(ledger, sameAs);
	if (!same.verdict.ok) {
		console.log(JSON.stringify({
			ok: false,
			items: [same.verdict],
			errors: [same.verdict.reason]
		}));
		process.exit(1);
	}
	items.push(same.verdict);
	basis.entry = {
		...basis.entry,
		sameAs,
		provisional: !!basis.entry?.provisional || same.provisional
	};
} else {
	for (const c of basis.citations ?? []) items.push(await checkCitation(c));
	for (const m of basis.measurements ?? []) items.push(await checkMeasurement(m));
}
const ok = items.length > 0 && items.every((x) => x.ok);
if (!ledger) {
	console.log(JSON.stringify({
		ok,
		items
	}));
	process.exit(0);
}
const lock = `${path.resolve(root, ledger)}.lock`;
if (!await takeLock(lock)) {
	console.log(JSON.stringify({
		ok,
		items,
		errors: [`the record is locked by ${lock}`]
	}));
	process.exit(1);
}
let id;
try {
	id = await appendEntry(ledger, basis, ok);
} finally {
	await unlink(lock);
}
console.log(JSON.stringify({
	ok,
	items,
	entry: id,
	errors: []
}));

export {  };