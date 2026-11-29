/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */
import { readFile } from "node:fs/promises";
import path from "node:path";

// src/tools/check-reads.ts
const root = process.argv[2] ?? process.cwd();
const flat = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const key = (f, part) => `${path.resolve(root, String(f ?? ""))}|${part ?? ""}`;
const items = [];
const bad = (file, reason, unread) => items.push({
	file,
	ok: false,
	reason: unread ? `lines ${unread} not read (${reason})` : reason,
	...unread ? { unread } : {}
});
const linesOf = async (f) => {
	const text = await readFile(path.resolve(root, String(f ?? "")), "utf8");
	const lines = text.split("\n");
	if (text.endsWith("\n")) lines.pop();
	return lines;
};
function withPart(r) {
	const m = /^(.*?)\s*\((?:lines?\s*)?(\d+)\s*-\s*(\d+)\)$/.exec(String(r.file ?? ""));
	return m && !r.part ? {
		...r,
		file: m[1] ?? "",
		part: `${m[2]}-${m[3]}`
	} : r;
}
async function checkExpected(e, reads) {
	if (reads.some((r) => key(r.file, r.part) === key(e.file, e.part))) return;
	const n = await linesOf(e.file).then((l) => l.length, () => 0);
	bad(e.file, `not in reads${e.part ? ` (part ${e.part})` : ""}`, e.part || (n ? `1-${n}` : void 0));
}
async function checkRead(r) {
	const name = `${r.file}${r.part ? ` (${r.part})` : ""}`;
	let lines;
	try {
		lines = await linesOf(r.file);
	} catch {
		bad(name, "the file does not exist");
		return;
	}
	let start = 1;
	let end = lines.length;
	if (r.part) {
		const m = /^(\d+)-(\d+)$/.exec(String(r.part));
		if (!m || Number(m[1]) < 1 || Number(m[2]) > lines.length + 2 || Number(m[1]) > Number(m[2])) {
			bad(name, `part ${r.part} is not a range of the file`);
			return;
		}
		start = Number(m[1]);
		end = Math.min(Number(m[2]), lines.length);
	}
	const size = end - start + 1;
	const whole = `${start}-${end}`;
	if (!(Math.abs(r.linesRead - size) <= 2)) {
		const from = start + Math.max(0, Number(r.linesRead) || 0);
		bad(name, `linesRead ${r.linesRead}, the ${r.part ? "part" : "file"} has ${size}`, from <= end ? `${from}-${end}` : void 0);
		return;
	}
	const first = flat(String(r.quote ?? "").split("\n").find((l) => l.trim()) ?? "");
	if (!first) {
		bad(name, "the quote is empty", whole);
		return;
	}
	let at = 0;
	for (let i = start; i <= end; i++) if (flat(lines[i - 1]).includes(first)) at = i;
	if (!at) bad(name, "the quote is not in the range", whole);
	else if (at - start + 1 <= size / 2) bad(name, `the quote is on line ${at}, in the first half of ${whole}`, whole);
	else items.push({
		file: name,
		ok: true,
		reason: ""
	});
}
let input = "";
for await (const chunk of process.stdin) input += chunk;
let data;
try {
	data = JSON.parse(input);
} catch (e) {
	console.log(JSON.stringify({
		ok: false,
		items: [{
			file: "input",
			ok: false,
			reason: `not JSON: ${e.message}`
		}]
	}));
	process.exit(1);
}
const reads = (Array.isArray(data.reads) ? data.reads : []).map((r) => withPart(r));
for (const e of data.expected ?? []) await checkExpected(e, reads);
for (const r of reads) await checkRead(r);
const ok = items.length > 0 && items.every((x) => x.ok);
console.log(JSON.stringify({
	ok,
	items
}));

export {  };