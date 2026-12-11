/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */
import { readFile } from "node:fs/promises";
import path from "node:path";

// src/core/token.ts
function hash(text) {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
	return (h >>> 0).toString(16).padStart(8, "0");
}
function readToken(nonce, expected) {
	return hash([nonce, ...expected.map((e) => e.part ? `${e.file} (${e.part})` : e.file).sort()].join("\n"));
}

// src/tools/check-reads.ts
const root = process.argv[2] ?? process.cwd();
const flat = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const where = (f) => path.resolve(root, String(f ?? ""));
const nameOf = (e) => `${e.file}${e.part ? ` (${e.part})` : ""}`;
const bad = (items, file, reason, unread) => items.push({
	file,
	ok: false,
	reason: unread ? `lines ${unread} not read (${reason})` : reason,
	...unread ? { unread } : {}
});
const linesOf = async (f) => {
	const text = await readFile(where(f), "utf8");
	const lines = text.split("\n");
	if (text.endsWith("\n")) lines.pop();
	return lines;
};
function numbersOf(part, size) {
	if (!part) return Array.from({ length: size }, (_, i) => i + 1);
	const out = /* @__PURE__ */ new Set();
	for (const range of String(part).split(/\s*,\s*/)) {
		const m = /^(\d+)-(\d+)$/.exec(range);
		const start = Number(m?.[1]);
		const end = Number(m?.[2]);
		if (!m || start < 1 || end > size + 2 || start > end) return null;
		for (let i = start; i <= Math.min(end, size); i++) out.add(i);
	}
	return [...out].sort((a, b) => a - b);
}
function partOf(numbers) {
	const ranges = [];
	for (let i = 0; i < numbers.length; i++) {
		const start = numbers[i];
		while (numbers[i + 1] === numbers[i] + 1) i++;
		ranges.push(`${start}-${numbers[i]}`);
	}
	return ranges.join(",");
}
function withPart(r) {
	const m = /^(.*?)\s*\((?:lines?\s*)?(\d+\s*-\s*\d+(?:\s*,\s*\d+\s*-\s*\d+)*)\)$/.exec(String(r.file ?? ""));
	return m && !r.part ? {
		...r,
		file: m[1] ?? "",
		part: (m[2] ?? "").replace(/\s+/g, "")
	} : r;
}
async function checkRead(r, items) {
	const name = nameOf(r);
	let lines;
	try {
		lines = await linesOf(r.file);
	} catch {
		bad(items, name, "the file does not exist");
		return [];
	}
	const numbers = numbersOf(r.part, lines.length);
	if (!numbers) {
		bad(items, name, `part ${r.part} is not a range of the file`);
		return [];
	}
	const first = flat(String(r.quote ?? "").split("\n").find((l) => l.trim()) ?? "");
	if (!first && !numbers.some((n) => flat(lines[n - 1]))) {
		items.push({
			file: name,
			ok: true,
			reason: ""
		});
		return numbers;
	}
	if (!first) {
		bad(items, name, "the quote is empty");
		return [];
	}
	let at = -1;
	numbers.forEach((n, i) => {
		if (flat(lines[n - 1]).includes(first)) at = i;
	});
	if (at < 0) {
		bad(items, name, "the quote is not in the range");
		return [];
	}
	if (at + 1 <= numbers.length / 2) {
		bad(items, name, `the quote is on line ${numbers[at]}, in the first half of ${partOf(numbers)}`);
		return [];
	}
	items.push({
		file: name,
		ok: true,
		reason: ""
	});
	return numbers;
}
async function checkExpected(e, reads, covered, items) {
	const size = await linesOf(e.file).then((l) => l.length, () => 0);
	if (!reads.some((r) => where(r.file) === where(e.file))) {
		bad(items, e.file, `not in reads${e.part ? ` (part ${e.part})` : ""}`, e.part || (size ? `1-${size}` : void 0));
		return;
	}
	const numbers = numbersOf(e.part, size);
	if (!numbers) {
		bad(items, nameOf(e), `part ${e.part} is not a range of the file`);
		return;
	}
	const have = covered.get(where(e.file)) ?? /* @__PURE__ */ new Set();
	const unread = numbers.filter((n) => !have.has(n));
	if (!unread.length) return;
	const read = numbers.filter((n) => have.has(n));
	const what = e.part ? `part ${e.part}` : "the file";
	bad(items, nameOf(e), read.length ? `the reads cover ${partOf(read)} of ${what}` : "no read of it holds", partOf(unread));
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
const readItems = [];
const covered = /* @__PURE__ */ new Map();
for (const r of reads) {
	const have = covered.get(where(r.file)) ?? /* @__PURE__ */ new Set();
	for (const n of await checkRead(r, readItems)) have.add(n);
	covered.set(where(r.file), have);
}
const items = [];
for (const e of data.expected ?? []) await checkExpected(e, reads, covered, items);
items.push(...readItems);
const ok = items.length > 0 && items.every((x) => x.ok);
const token = ok && data.nonce ? readToken(String(data.nonce), data.expected ?? []) : void 0;
console.log(JSON.stringify({
	ok,
	items,
	...token ? { token } : {}
}));

export {  };