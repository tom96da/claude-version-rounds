/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/**
 * Checks that an agent read the files it was told to read, from what it reports of each.
 *
 * usage: node check-reads.mjs [repo root, default: the working directory] < {@link Input}
 * Prints one JSON line {@link Output}.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";

/** A file the agent was told to read. */
interface Expected {
  /** The path, relative to the repo root. */
  file: string;
  /** The range `start-end` to read, when only a part is named. */
  part?: string;
}

/**
 * A file the agent says it read. A file name with a trailing `(start-end)` is read as that part
 * when no part is given.
 */
interface Read extends Expected {
  /** The number of lines the agent read. */
  linesRead: number;
  /**
   * The number of lines the agent saw in the file. It is not compared, since an off-by-one count or
   * an edit made while the agent read says nothing about whether it read to the end.
   */
  totalLines: number;
  /** A line from the second half of the file or part. */
  quote: string;
}

/** The input on stdin. */
interface Input {
  expected?: Expected[];
  reads?: Read[];
}

/** The verdict on one file. */
interface Item {
  /** The file, with its part in parentheses when it has one. */
  file: string;
  ok: boolean;
  /** Why the file failed, empty when it holds. A failure names its unread lines first. */
  reason: string;
  /** The lines to read again, as `start-end`, when the check can name them. */
  unread?: string;
}

/** What the tool prints. */
interface Output {
  /** Whether every expected file is in reads and every read holds, with at least one item. */
  ok: boolean;
  items: Item[];
}

const root = process.argv[2] ?? process.cwd();
const flat = (s: string | undefined) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim();
const key = (f: string | undefined, part: string | undefined) =>
  `${path.resolve(root, String(f ?? ""))}|${part ?? ""}`;
const items: Item[] = [];
const bad = (file: string, reason: string, unread?: string) =>
  items.push({
    file,
    ok: false,
    reason: unread ? `lines ${unread} not read (${reason})` : reason,
    ...(unread ? { unread } : {}),
  });

/** The lines of a file, without a last empty line. */
const linesOf = async (f: string | undefined) => {
  const text = await readFile(path.resolve(root, String(f ?? "")), "utf8");
  const lines = text.split("\n");
  if (text.endsWith("\n")) lines.pop();
  return lines;
};

/**
 * Takes the part of a read from a trailing `(start-end)` of its file name.
 *
 * @param r - the read as the agent reported it
 * @returns the read with its file and part
 */
function withPart(r: Read): Read {
  const m = /^(.*?)\s*\((?:lines?\s*)?(\d+)\s*-\s*(\d+)\)$/.exec(String(r.file ?? ""));
  return m && !r.part ? { ...r, file: m[1] ?? "", part: `${m[2]}-${m[3]}` } : r;
}

/**
 * Fails an expected file that no read names. Its unread lines are the part, or the whole file.
 *
 * @param e - the expected file
 * @param reads - the reads
 */
async function checkExpected(e: Expected, reads: Read[]) {
  if (reads.some((r) => key(r.file, r.part) === key(e.file, e.part))) return;
  const n = await linesOf(e.file).then(
    (l) => l.length,
    () => 0,
  );
  bad(
    e.file,
    `not in reads${e.part ? ` (part ${e.part})` : ""}`,
    e.part || (n ? `1-${n}` : undefined),
  );
}

/**
 * Checks one read. It holds when linesRead covers the whole file, or the whole part, within 2
 * lines, and the first line of the quote is on a line of the second half of that range. A short
 * read names the lines after linesRead as unread. An empty quote, or one outside the second half,
 * names the whole range.
 *
 * @param r - the read
 */
async function checkRead(r: Read) {
  const name = `${r.file}${r.part ? ` (${r.part})` : ""}`;
  let lines: string[];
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
    bad(
      name,
      `linesRead ${r.linesRead}, the ${r.part ? "part" : "file"} has ${size}`,
      from <= end ? `${from}-${end}` : undefined,
    );
    return;
  }
  const first = flat(
    String(r.quote ?? "")
      .split("\n")
      .find((l) => l.trim()) ?? "",
  );
  if (!first) {
    bad(name, "the quote is empty", whole);
    return;
  }
  let at = 0;
  for (let i = start; i <= end; i++) if (flat(lines[i - 1]).includes(first)) at = i;
  if (!at) bad(name, "the quote is not in the range", whole);
  else if (at - start + 1 <= size / 2)
    bad(name, `the quote is on line ${at}, in the first half of ${whole}`, whole);
  else items.push({ file: name, ok: true, reason: "" });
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
for (const e of data.expected ?? []) await checkExpected(e, reads);
for (const r of reads) await checkRead(r);
const ok = items.length > 0 && items.every((x) => x.ok);
console.log(JSON.stringify({ ok, items } satisfies Output));
