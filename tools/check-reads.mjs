// usage: node check-reads.mjs [repo root, default: the working directory] < {"expected": [{file, part?}], "reads": [{file, linesRead, totalLines, quote, part?}]}
// Prints one JSON line {"ok": bool, "items": [{file, ok, reason, unread?}]}. ok is true only when every expected file is in reads
// and every entry of reads holds: linesRead covers the whole file (or the whole part "start-end") within 2 lines, and the
// first line of the quote is on a line of the second half of that range. The reported totalLines is not compared (an
// off-by-one count or an edit made while the agent read says nothing about whether it read to the end). A file name with
// a trailing "(start-end)" is read as that part (owner, 2026-11-19: agents report
// counts off by one line and use that notation).
// A failed item names the lines to read again as "unread" ("start-end") and in its reason. For a short read these are the
// lines after linesRead, and the whole file or part when it is missing from reads or the quote is not in its second half.
import { readFile } from "node:fs/promises";
import path from "node:path";

const root = process.argv[2] ?? process.cwd();
const flat = (s) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim();
const key = (f, part) => `${path.resolve(root, String(f ?? ""))}|${part ?? ""}`;

let input = "";
for await (const chunk of process.stdin) input += chunk;
let data;
try {
  data = JSON.parse(input);
} catch (e) {
  console.log(
    JSON.stringify({
      ok: false,
      items: [{ file: "input", ok: false, reason: `not JSON: ${e.message}` }],
    }),
  );
  process.exit(1);
}
const reads = (Array.isArray(data.reads) ? data.reads : []).map((r) => {
  const m = /^(.*?)\s*\((?:lines?\s*)?(\d+)\s*-\s*(\d+)\)$/.exec(String(r.file ?? ""));
  return m && !r.part ? { ...r, file: m[1], part: `${m[2]}-${m[3]}` } : r;
});
const items = [];
const bad = (file, reason, unread) =>
  items.push({
    file,
    ok: false,
    reason: unread ? `lines ${unread} not read (${reason})` : reason,
    ...(unread ? { unread } : {}),
  });
/** The lines of a file, without a last empty line. */
const linesOf = async (f) => {
  const text = await readFile(path.resolve(root, String(f ?? "")), "utf8");
  const lines = text.split("\n");
  if (text.endsWith("\n")) lines.pop();
  return lines;
};

for (const e of data.expected ?? [])
  if (!reads.some((r) => key(r.file, r.part) === key(e.file, e.part))) {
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

for (const r of reads) {
  const name = `${r.file}${r.part ? ` (${r.part})` : ""}`;
  let lines;
  try {
    lines = await linesOf(r.file);
  } catch {
    bad(name, "the file does not exist");
    continue;
  }
  let start = 1;
  let end = lines.length;
  if (r.part) {
    const m = /^(\d+)-(\d+)$/.exec(String(r.part));
    if (!m || +m[1] < 1 || +m[2] > lines.length + 2 || +m[1] > +m[2]) {
      bad(name, `part ${r.part} is not a range of the file`);
      continue;
    }
    start = +m[1];
    end = Math.min(+m[2], lines.length);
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
    continue;
  }
  const first = flat(
    String(r.quote ?? "")
      .split("\n")
      .find((l) => l.trim()) ?? "",
  );
  if (!first) {
    bad(name, "the quote is empty", whole);
    continue;
  }
  let at = 0;
  for (let i = start; i <= end; i++) if (flat(lines[i - 1]).includes(first)) at = i;
  if (!at) bad(name, "the quote is not in the range", whole);
  else if (at - start + 1 <= size / 2)
    bad(name, `the quote is on line ${at}, in the first half of ${whole}`, whole);
  else items.push({ file: name, ok: true, reason: "" });
}
const ok = items.length > 0 && items.every((x) => x.ok);
console.log(JSON.stringify({ ok, items }));
