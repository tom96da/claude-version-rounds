/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/**
 * Checks that an agent read the files it was told to read, from what it reports of each. A pass
 * prints a token that only a pass can produce, which the agent hands back with its reply.
 *
 * usage: node check-reads.mjs [repo root, default: the working directory] < {@link Input}
 * Prints one JSON line {@link Output}.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";

import { readToken } from "../core/token.ts";

/** A file the agent was told to read. */
interface Expected {
  /** The path, relative to the repo root. */
  file: string;
  /**
   * The lines to read, when only a part is named, as one range `start-end` or several joined by
   * commas.
   */
  part?: string;
}

/**
 * A file the agent says it read. A file name with a trailing `(start-end)`, or several ranges in
 * the parentheses, is read as that part when no part is given.
 */
interface Read extends Expected {
  /** A line from the second half of the lines read. */
  quote: string;
}

/** The input on stdin. */
interface Input {
  /** The nonce of the call, which the token is computed from. */
  nonce?: string;
  expected?: Expected[];
  reads?: Read[];
}

/** The verdict on one expected file that the reads do not cover, or on one read. */
interface Item {
  /** The file, with its part in parentheses when it has one. */
  file: string;
  ok: boolean;
  /** Why the file failed, empty when it holds. A failure names its unread lines first. */
  reason: string;
  /** The lines of an expected file to read again, in the form of a part. */
  unread?: string;
}

/** What the tool prints. */
interface Output {
  /** Whether the reads cover every expected file and every read holds, with at least one item. */
  ok: boolean;
  items: Item[];
  /** The token of the nonce and the expected files, only when `ok` holds and a nonce is given. */
  token?: string;
}

const root = process.argv[2] ?? process.cwd();
const flat = (s: string | undefined) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim();
const where = (f: string | undefined) => path.resolve(root, String(f ?? ""));
const nameOf = (e: Expected) => `${e.file}${e.part ? ` (${e.part})` : ""}`;
const bad = (items: Item[], file: string, reason: string, unread?: string) =>
  items.push({
    file,
    ok: false,
    reason: unread ? `lines ${unread} not read (${reason})` : reason,
    ...(unread ? { unread } : {}),
  });

/** The lines of a file, without a last empty line. */
const linesOf = async (f: string | undefined) => {
  const text = await readFile(where(f), "utf8");
  const lines = text.split("\n");
  if (text.endsWith("\n")) lines.pop();
  return lines;
};

/**
 * The line numbers a part names, in order and each once. A range may end up to 2 lines after the
 * file, and the lines past its end are left out.
 *
 * @param part - the part, or undefined for the whole file
 * @param size - the number of lines of the file
 * @returns the line numbers, or null when the part is no range of the file
 */
function numbersOf(part: string | undefined, size: number): number[] | null {
  if (!part) return Array.from({ length: size }, (_, i) => i + 1);
  const out = new Set<number>();
  for (const range of String(part).split(/\s*,\s*/)) {
    const m = /^(\d+)-(\d+)$/.exec(range);
    const start = Number(m?.[1]);
    const end = Number(m?.[2]);
    if (!m || start < 1 || end > size + 2 || start > end) return null;
    for (let i = start; i <= Math.min(end, size); i++) out.add(i);
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * Writes line numbers as a part.
 *
 * @param numbers - the line numbers, in order
 * @returns the ranges `start-end`, joined by commas
 */
function partOf(numbers: number[]) {
  const ranges: string[] = [];
  for (let i = 0; i < numbers.length; i++) {
    const start = numbers[i];
    while (numbers[i + 1] === numbers[i]! + 1) i++;
    ranges.push(`${start}-${numbers[i]}`);
  }
  return ranges.join(",");
}

/**
 * Takes the part of a read from the ranges in parentheses at the end of its file name.
 *
 * @param r - the read as the agent reported it
 * @returns the read with its file and part
 */
function withPart(r: Read): Read {
  const m = /^(.*?)\s*\((?:lines?\s*)?(\d+\s*-\s*\d+(?:\s*,\s*\d+\s*-\s*\d+)*)\)$/.exec(
    String(r.file ?? ""),
  );
  return m && !r.part ? { ...r, file: m[1] ?? "", part: (m[2] ?? "").replace(/\s+/g, "") } : r;
}

/**
 * Checks one read and finds the lines it covers, the lines of its part. The first line of its quote
 * must be on a line of the second half of those lines, by its position among them.
 *
 * @param r - the read
 * @param items - the verdicts, which get the one on this read
 * @returns the line numbers the read covers, none when it fails
 */
async function checkRead(r: Read, items: Item[]): Promise<number[]> {
  const name = nameOf(r);
  let lines: string[];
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
  const first = flat(
    String(r.quote ?? "")
      .split("\n")
      .find((l) => l.trim()) ?? "",
  );
  // a file with no text (an empty feedback copy) has no line to quote: reading it is listing it
  if (!first && !numbers.some((n) => flat(lines[n - 1]))) {
    items.push({ file: name, ok: true, reason: "" });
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
    bad(
      items,
      name,
      `the quote is on line ${numbers[at]}, in the first half of ${partOf(numbers)}`,
    );
    return [];
  }
  items.push({ file: name, ok: true, reason: "" });
  return numbers;
}

/**
 * Checks that the reads cover an expected file, its part or all its lines. The lines they do not
 * cover are named as unread.
 *
 * @param e - the expected file
 * @param reads - the reads
 * @param covered - the line numbers the reads cover, by the path of their file
 * @param items - the verdicts, which get a failure when the file is not covered
 */
async function checkExpected(
  e: Expected,
  reads: Read[],
  covered: Map<string, Set<number>>,
  items: Item[],
) {
  const size = await linesOf(e.file).then(
    (l) => l.length,
    () => 0,
  );
  if (!reads.some((r) => where(r.file) === where(e.file))) {
    bad(
      items,
      e.file,
      `not in reads${e.part ? ` (part ${e.part})` : ""}`,
      e.part || (size ? `1-${size}` : undefined),
    );
    return;
  }
  const numbers = numbersOf(e.part, size);
  if (!numbers) {
    bad(items, nameOf(e), `part ${e.part} is not a range of the file`);
    return;
  }
  const have = covered.get(where(e.file)) ?? new Set<number>();
  const unread = numbers.filter((n) => !have.has(n));
  if (!unread.length) return;
  const read = numbers.filter((n) => have.has(n));
  const what = e.part ? `part ${e.part}` : "the file";
  bad(
    items,
    nameOf(e),
    read.length ? `the reads cover ${partOf(read)} of ${what}` : "no read of it holds",
    partOf(unread),
  );
}

let input = "";
for await (const chunk of process.stdin) input += chunk;
let data: Input;
try {
  data = JSON.parse(input);
} catch (e) {
  console.log(
    JSON.stringify({
      ok: false,
      items: [{ file: "input", ok: false, reason: `not JSON: ${(e as Error).message}` }],
    } satisfies Output),
  );
  process.exit(1);
}
const reads = (Array.isArray(data.reads) ? data.reads : []).map((r) => withPart(r));
const readItems: Item[] = [];
const covered = new Map<string, Set<number>>();
for (const r of reads) {
  const have = covered.get(where(r.file)) ?? new Set<number>();
  for (const n of await checkRead(r, readItems)) have.add(n);
  covered.set(where(r.file), have);
}
const items: Item[] = [];
for (const e of data.expected ?? []) await checkExpected(e, reads, covered, items);
items.push(...readItems);
const ok = items.length > 0 && items.every((x) => x.ok);
const token = ok && data.nonce ? readToken(String(data.nonce), data.expected ?? []) : undefined;
console.log(JSON.stringify({ ok, items, ...(token ? { token } : {}) } satisfies Output));
