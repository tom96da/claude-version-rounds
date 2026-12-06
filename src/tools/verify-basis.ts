/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/**
 * Checks the basis of a decision, its citations and measurements, against the files, and with
 * --append writes the decision to the decision record.
 *
 * usage: node verify-basis.mjs [repo root, default: the working directory] [--append <record>]
 *   < {@link Basis}
 * Prints {@link Output}.
 */
import { appendFile, open, readFile, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

/** A quote of a file that a decision rests on. */
interface Citation {
  file: string;
  /** The line the quote is on. Without it the quote may be anywhere in the file. */
  line?: number;
  quote: string;
}

/** A measurement result that a decision rests on. */
interface Measurement {
  /** The id of the measurement. */
  id: string;
  /** The result file. */
  file: string;
}

/** The decision to append to the record. */
interface Entry {
  /** Who asked the question. */
  from?: string;
  question?: string;
  decision?: string;
  basis?: string;
  provisional?: boolean;
  /** The reasons to report the decision afterwards. */
  reportAfterwards?: string[];
  importantKind?: string;
  approval?: string;
  designChange?: boolean;
  options?: { option: string; why: string }[];
  proposedStandard?: unknown;
  /** Whether the decision finds a feature impossible. */
  impossible?: boolean;
  /** Whether the entry is an action of the recovery role, which cites nothing. */
  recovery?: boolean;
  /** The id of the entry this one replaces. */
  supersedes?: string;
  /**
   * The id of the entry that decides the same case. The entry is then short: the question, that it
   * is the same as that one (with the approval, if any) and no basis of its own.
   */
  sameAs?: string;
}

/** The input on stdin. */
interface Basis {
  citations?: Citation[];
  measurements?: Measurement[];
  /** The decision, which only --append reads. */
  entry?: Entry;
}

/** The verdict on one citation or measurement. */
interface Item {
  item: string;
  ok: boolean;
  /** Why the item fails, empty when it holds. */
  reason: string;
}

/** What the tool prints. */
interface Output {
  /** Whether there is at least one item and every one holds. */
  ok: boolean;
  items: Item[];
  /** The id of the appended entry, with --append. */
  entry?: string;
  /** Why the entry could not be appended, with --append. */
  errors?: string[];
}

const argv = process.argv.slice(2);
const at = argv.indexOf("--append");
const ledger = at >= 0 ? argv.splice(at, 2)[1] : null;
const root = argv[0] ?? process.cwd();
const flat = (s: string | undefined) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const read = async (f: string) => {
  try {
    return await readFile(path.resolve(root, f), "utf8");
  } catch {
    return null;
  }
};

/**
 * Checks a citation. It holds when the file exists, the line (when given) is within the file, and
 * the first line of the quote, with its spaces collapsed, is on that line, or anywhere in the file
 * when no line is given.
 *
 * @param c - the citation
 * @returns the verdict
 */
async function checkCitation(c: Citation): Promise<Item> {
  const item = `${c.file}${c.line ? ":" + c.line : ""}`;
  const text = await read(c.file);
  const first = flat(
    String(c.quote ?? "")
      .split("\n")
      .find((l) => l.trim()) ?? "",
  );
  if (text === null) return { item, ok: false, reason: "the file does not exist" };
  if (!first) return { item, ok: false, reason: "the quote is empty" };
  if (c.line) {
    const lines = text.split("\n");
    if (c.line < 1 || c.line > lines.length)
      return { item, ok: false, reason: `the file has ${lines.length} lines` };
    if (!flat(lines[c.line - 1]).includes(first))
      return { item, ok: false, reason: "the quote is not on that line" };
    return { item, ok: true, reason: "" };
  }
  if (!flat(text).includes(first))
    return { item, ok: false, reason: "the quote is not in the file" };
  return { item, ok: true, reason: "" };
}

/**
 * Checks a measurement. It holds when the result file exists and its name or its text holds the
 * id as a whole token, so I1 does not match I10.
 *
 * @param m - the measurement
 * @returns the verdict
 */
async function checkMeasurement(m: Measurement): Promise<Item> {
  const item = `${m.id} (${m.file})`;
  const text = await read(m.file);
  const token = new RegExp(`(^|[^A-Za-z0-9])${esc(String(m.id))}([^A-Za-z0-9]|$)`);
  if (text === null) return { item, ok: false, reason: "the result file does not exist" };
  if (!token.test(path.basename(m.file)) && !token.test(text))
    return { item, ok: false, reason: "the result file does not name the id" };
  return { item, ok: true, reason: "" };
}

/** A lock older than this is left by an append that died, so it is taken over. */
const STALE_MS = 120_000;

/**
 * Takes the lock of the record, so appends run at once without sharing an id.
 *
 * @param lock - the path of the lock file
 * @returns whether the lock was taken within about a minute
 */
async function takeLock(lock: string) {
  for (let i = 0; i < 1200; i++) {
    try {
      await (await open(lock, "wx")).close();
      return true;
    } catch {
      const s = await stat(lock).catch(() => null);
      if (s && Date.now() - s.mtimeMs > STALE_MS) await unlink(lock).catch(() => {});
      else await new Promise((r) => setTimeout(r, 50));
    }
  }
  return false;
}

/**
 * The text of an entry. The entry is PROVISIONAL when it is marked so or the basis does not hold,
 * except that a recovery action counts only its own mark. The reasons to report it afterwards are
 * the given ones and those of importantKind, approval "no" and designChange.
 *
 * @param basis - the input
 * @param id - the id of the entry
 * @param ok - whether the basis holds
 * @returns the lines of the entry
 */
function entryLines(basis: Basis, id: string, ok: boolean) {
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
      ...(e.provisional ? ["", "PROVISIONAL"] : []),
    ];
  }
  const provisional = !!e.provisional || (!ok && !e.recovery);
  const given = [
    ...(e.reportAfterwards ?? []),
    ...(e.importantKind ? ["important kind"] : []),
    ...(e.approval === "no" ? ["approval no"] : []),
    ...(e.designChange ? ["design change"] : []),
  ];
  const reasons = [
    ...(provisional ? ["provisional"] : []),
    ...[...new Set(given)]
      .filter((r) => r !== "provisional")
      .map((r) =>
        r === "important kind" && e.importantKind ? `important kind (${e.importantKind})` : r,
      ),
  ];
  const cites = [
    ...(basis.citations ?? []).map((c) => `${c.file}${c.line ? ":" + c.line : ""}`),
    ...(basis.measurements ?? []).map((m) => `${m.id} (${m.file})`),
  ];
  const options = e.options ?? [];
  return [
    `## ${id}`,
    "",
    `**Question** (from ${e.from ?? "?"}): ${flat(e.question)}`,
    "",
    ...(e.supersedes ? [`Supersedes ${e.supersedes}`, ""] : []),
    `**Decision:** ${flat(e.decision)}`,
    "",
    `**Basis:** ${flat(e.basis)}${cites.length ? " (" + cites.join(", ") + ")" : ""}`,
    ...(options.length
      ? [
          "",
          `**Options considered:** ${options.map((o) => `${flat(o.option)}: ${flat(o.why)}`).join("; ")}`,
        ]
      : []),
    ...(provisional ? ["", "PROVISIONAL"] : []),
    ...(e.impossible
      ? [
          "",
          ok && !e.provisional
            ? "IMPOSSIBLE FEATURE"
            : "IMPOSSIBILITY NOT VERIFIED: the feature stays",
        ]
      : []),
    ...(reasons.length ? ["", `REPORT AFTERWARDS (${reasons.join(", ")})`] : []),
    ...(e.proposedStandard ? ["", `PROPOSED STANDARD: ${JSON.stringify(e.proposedStandard)}`] : []),
  ];
}

/**
 * Appends the entry to the record as the next `## D<n>`. An entry that supersedes another gets a
 * `Supersedes <id>` line, the heading of the replaced entry gets `(superseded by <new id>)`, and
 * nothing is deleted.
 *
 * @param record - the path of the decision record
 * @param basis - the input
 * @param ok - whether the basis holds
 * @returns the id of the entry
 */
async function appendEntry(record: string, basis: Basis, ok: boolean) {
  const e = basis.entry ?? {};
  const old = (await read(record)) ?? "";
  const id = `D${Math.max(0, ...[...old.matchAll(/^#+\s*D(\d+)\b/gm)].map((m) => Number(m[1]))) + 1}`;
  const lines = entryLines(basis, id, ok);
  const heading = e.supersedes
    ? new RegExp(`^(#+\\s*${esc(String(e.supersedes))})[ \\t]*$`, "m")
    : null;
  if (heading && heading.test(old))
    await writeFile(
      path.resolve(root, record),
      `${old.replace(heading, `$1 (superseded by ${id})`).replace(/\n*$/, "\n")}\n${lines.join("\n")}\n`,
    );
  else
    await appendFile(
      path.resolve(root, record),
      `${old && !old.endsWith("\n") ? "\n" : ""}\n${lines.join("\n")}\n`,
    );
  return id;
}

let input = "";
for await (const chunk of process.stdin) input += chunk;
let basis: Basis;
try {
  basis = JSON.parse(input);
} catch (e) {
  console.log(
    JSON.stringify({
      ok: false,
      items: [{ item: "input", ok: false, reason: `not JSON: ${(e as Error).message}` }],
    } satisfies Output),
  );
  process.exit(1);
}

/**
 * Checks the entry that a `sameAs` names: it is in the record and no later entry replaced it. A
 * provisional entry passes its mark on.
 *
 * @param record - the path of the decision record
 * @param id - the id of the entry
 * @returns the verdict, and whether the entry is provisional
 */
async function checkSameAs(record: string, id: string) {
  const text = (await read(record)) ?? "";
  const head = new RegExp(`^## ${esc(id)}(?: \\(superseded by (D\\d+)\\))?[ \\t]*$`, "m").exec(
    text,
  );
  const item = `sameAs ${id}`;
  if (!head) return { verdict: { item, ok: false, reason: `the record has no ${id}` } };
  if (head[1])
    return {
      verdict: { item, ok: false, reason: `${id} is superseded by ${head[1]}: name ${head[1]}` },
    };
  const rest = text.slice(head.index + head[0].length);
  const section = rest.slice(
    0,
    rest.search(/\n## D\d+/) < 0 ? undefined : rest.search(/\n## D\d+/),
  );
  const short = /\*\*Decision:\*\* same as (D\d+)/.exec(section);
  if (short)
    return {
      verdict: { item, ok: false, reason: `${id} only refers to ${short[1]}: name ${short[1]}` },
    };
  return {
    verdict: { item, ok: true, reason: "" },
    provisional: /\nPROVISIONAL\b/.test(section),
  };
}

const items: Item[] = [];
const sameAs = basis.entry?.sameAs?.trim();
if (ledger && sameAs) {
  const same = await checkSameAs(ledger, sameAs);
  if (!same.verdict.ok) {
    console.log(
      JSON.stringify({
        ok: false,
        items: [same.verdict],
        errors: [same.verdict.reason],
      } satisfies Output),
    );
    process.exit(1);
  }
  items.push(same.verdict);
  basis.entry = {
    ...basis.entry,
    sameAs,
    provisional: !!basis.entry?.provisional || same.provisional,
  };
} else {
  for (const c of basis.citations ?? []) items.push(await checkCitation(c));
  for (const m of basis.measurements ?? []) items.push(await checkMeasurement(m));
}
const ok = items.length > 0 && items.every((x) => x.ok);
if (!ledger) {
  console.log(JSON.stringify({ ok, items } satisfies Output));
  process.exit(0);
}
const lock = `${path.resolve(root, ledger)}.lock`;
if (!(await takeLock(lock))) {
  console.log(
    JSON.stringify({ ok, items, errors: [`the record is locked by ${lock}`] } satisfies Output),
  );
  process.exit(1);
}
let id: string;
try {
  id = await appendEntry(ledger, basis, ok);
} finally {
  await unlink(lock);
}
console.log(JSON.stringify({ ok, items, entry: id, errors: [] } satisfies Output));
