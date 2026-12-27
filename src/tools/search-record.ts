/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/**
 * Searches the decision record and the measure results of a round, so an agent can find what was
 * decided or measured before it asks again. Read only.
 *
 * usage: node search-record.mjs <outDir> [--record <file>] [--kind decisions|measures|all]
 *        [--top <n>] [--all] <words of the question...>
 *        node search-record.mjs <outDir> [--record <file>] --show <D12 | file#M1>
 *
 * The entries of DECISIONS.md (one per `## D<n>`) and the parts of the measure-results-*.md files
 * (one per `## ` heading, without their code blocks) are ranked by the words they share with the
 * question (BM25). A decision that a later one supersedes, and a short one that only says it is
 * the same as another (`same as D12`), are left out unless --all is given.
 * Prints one JSON object.
 */
import fs from "node:fs/promises";
import path from "node:path";

/** A part of the record that can be found. */
interface Doc {
  /** decision or measure. */
  kind: "decision" | "measure";
  /** D12, or the file name and heading (measure-results-g1-A.md#M1). */
  id: string;
  /** The question of a decision, the heading of a measure. */
  title: string;
  /** The words that are searched, counted with the title twice. */
  text: string;
  /** The whole entry, for --show. */
  whole: string;
  /** For a decision, its decision and basis. */
  decision?: string;
  basis?: string;
  /** For a decision, where it came from. */
  from?: string;
  provisional?: boolean;
  superseded?: string;
  /** For a decision that only refers to another (`same as D12`), the id of that one. */
  sameAs?: string;
}

const STOP = new Set(
  (
    "the and for are but not you all can had her was one our out has have this that with from they " +
    "will would there their what when which been into than then them these those also only must " +
    "should could does did how who why its is it of to in on at by be as an or if so we no do"
  ).split(" "),
);

/**
 * Splits a text into the words that tell one entry from another. Hashes and decision ids are left
 * out since they differ between two questions about the same thing.
 *
 * @param text - the text
 * @returns the words, lower case
 */
function words(text: string): string[] {
  return (
    text
      .toLowerCase()
      .replace(/\b[0-9a-f]{7,40}\b/g, " ")
      .replace(/\bd\d+\b/g, " ")
      .match(/[a-z0-9_]{3,}/g) ?? []
  ).filter((w) => !STOP.has(w) && !/^\d+$/.test(w));
}

/**
 * Reads the entries of a decision record.
 *
 * @param text - the content of DECISIONS.md
 * @returns one document for each `## D<n>`
 */
function decisionsOf(text: string): Doc[] {
  const docs: Doc[] = [];
  for (const part of text.split(/\n(?=## D\d+)/)) {
    const head = /^## (D\d+)(?: \(superseded by (D\d+)\))?/.exec(part);
    if (!head) continue;
    const field = (name: string) =>
      new RegExp(`\\*\\*${name}:\\*\\*\\s*([\\s\\S]*?)(?=\\n\\n|$)`).exec(part)?.[1]?.trim() ?? "";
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
      ...(head[2] ? { superseded: head[2] } : {}),
      ...(/^same as (D\d+)/.exec(decision)
        ? { sameAs: /^same as (D\d+)/.exec(decision)?.[1] }
        : {}),
    });
  }
  return docs;
}

/**
 * Reads the parts of a measure results file. The raw data in code blocks is not searched.
 *
 * @param file - the name of the file
 * @param text - its content
 * @returns one document for each `## ` heading
 */
function measuresOf(file: string, text: string): Doc[] {
  const prose = (t: string) => t.replace(/```[\s\S]*?```/g, " ");
  const docs: Doc[] = [];
  const parts = text.split(/\n(?=## )/);
  const intro = prose(parts[0] ?? "")
    .replace(/\s+/g, " ")
    .trim();
  for (const part of parts.slice(1)) {
    const heading = /^## (.*)/.exec(part)?.[1]?.trim() ?? "";
    const body = prose(part.replace(/^## .*\n?/, ""))
      .replace(/\s+/g, " ")
      .trim();
    docs.push({
      kind: "measure",
      id: `${file}#${heading}`,
      title: heading,
      text: `${heading} ${heading} ${body} ${intro}`,
      whole: part.trim(),
    });
  }
  return docs;
}

/** One ranked document. */
interface Hit {
  doc: Doc;
  score: number;
  matched: number;
}

/**
 * Ranks documents by the words they share with a query (BM25). A document that shares fewer than
 * two words with a query of two or more words is not a hit, since one common word is no match.
 *
 * @param docs - the documents
 * @param query - the question
 * @param top - how many to return
 * @returns the best documents, the best first
 */
function rank(docs: Doc[], query: string, top: number): Hit[] {
  const q = [...new Set(words(query))];
  if (!q.length) return [];
  const tf = docs.map((d) => {
    const m = new Map<string, number>();
    for (const w of words(d.text)) m.set(w, (m.get(w) ?? 0) + 1);
    return m;
  });
  const len = tf.map((m) => [...m.values()].reduce((a, b) => a + b, 0));
  const avg = len.reduce((a, b) => a + b, 0) / Math.max(docs.length, 1) || 1;
  const df = (w: string) => tf.filter((m) => m.has(w)).length;
  const k1 = 1.2;
  const b = 0.75;
  const hits: Hit[] = [];
  docs.forEach((doc, i) => {
    let score = 0;
    let matched = 0;
    for (const w of q) {
      const f = tf[i].get(w) ?? 0;
      if (!f) continue;
      matched++;
      const n = df(w);
      const idf = Math.log(1 + (docs.length - n + 0.5) / (n + 0.5));
      score += (idf * f * (k1 + 1)) / (f + k1 * (1 - b + (b * len[i]) / avg));
    }
    if (matched >= Math.min(2, q.length)) hits.push({ doc, score, matched });
  });
  return hits.sort((x, y) => y.score - x.score).slice(0, top);
}

/**
 * Cuts a text at a word, with an ellipsis.
 *
 * @param s - the text
 * @param n - the most characters
 * @returns the text, cut when it was longer
 */
function cut(s: string, n: number): string {
  return s.length <= n ? s : `${s.slice(0, n).replace(/\s+\S*$/, "")} ...`;
}

/** The arguments of the command line. */
function parse(argv: string[]) {
  const o = {
    dir: "",
    record: "",
    kind: "all",
    top: 5,
    all: false,
    show: "",
    query: [] as string[],
  };
  const rest = argv.slice();
  while (rest.length) {
    const a = rest.shift() as string;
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

/** Runs the command line. */
async function main() {
  const o = parse(process.argv.slice(2));
  if (
    !o.dir ||
    (!o.show && !o.query.length) ||
    !["decisions", "measures", "all"].includes(o.kind)
  ) {
    console.error(
      "usage: node search-record.mjs <outDir> [--record <file>] [--kind decisions|measures|all] [--top <n>] [--all] <words...>\n       node search-record.mjs <outDir> [--record <file>] --show <D12 | file#M1>",
    );
    process.exit(2);
  }
  const recordFile = o.record || path.join(o.dir, "DECISIONS.md");
  const read = (f: string) => fs.readFile(f, "utf8").catch(() => "");
  const docs: Doc[] = [];
  if (o.kind !== "measures" || o.show) docs.push(...decisionsOf(await read(recordFile)));
  if (o.kind !== "decisions" || o.show) {
    const names = (await fs.readdir(o.dir).catch(() => [] as string[]))
      .filter((n) => /^measure-results-.*\.md$/.test(n))
      .sort();
    for (const n of names) docs.push(...measuresOf(n, await read(path.join(o.dir, n))));
  }
  if (o.show) {
    const d = docs.find((x) => x.id === o.show);
    if (!d) {
      console.error(`nothing is recorded as ${o.show}`);
      process.exit(1);
    }
    const superseded = d.superseded ? { superseded: d.superseded } : {};
    const shown = { id: d.id, kind: d.kind, text: d.whole, ...superseded };
    console.log(JSON.stringify({ ok: true, errors: [], ...shown }));
    return;
  }
  const pool = docs
    .filter((d) => (o.kind === "all" ? true : o.kind === `${d.kind}s`))
    .filter((d) => o.all || (!d.superseded && !d.sameAs));
  const hits = rank(pool, o.query.join(" "), o.top).map((h) => ({
    id: h.doc.id,
    kind: h.doc.kind,
    score: Math.round(h.score * 100) / 100,
    matched: h.matched,
    title: cut(h.doc.title, 240),
    ...(h.doc.kind === "decision"
      ? {
          from: h.doc.from,
          decision: cut(h.doc.decision ?? "", 500),
          basis: cut(h.doc.basis ?? "", 300),
          ...(h.doc.provisional ? { provisional: true } : {}),
          ...(h.doc.superseded ? { supersededBy: h.doc.superseded } : {}),
        }
      : {}),
  }));
  console.log(
    JSON.stringify({
      query: o.query.join(" "),
      searched: pool.length,
      hits,
      next: hits.length
        ? "read an entry whole with --show <id>; follow a decision of the record when the case is the same and its basis holds"
        : "nothing in the record matches: decide or measure it",
    }),
  );
}

await main();
