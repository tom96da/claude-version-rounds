// usage: node verify-basis.mjs [repo root, default: the working directory] [--append <decision record>]
//   < {"citations": [{file, line?, quote}], "measurements": [{id, file}], "entry"?: {...}}
// Prints {"ok": bool, "items": [{item, ok, reason}]}. ok is true only when there is at least one item and every one holds.
// With --append it also appends "entry" (from, question, decision, basis, provisional, reportAfterwards, importantKind,
// options, proposedStandard, impossible, recovery) to the decision record as the next "## D<n>", marked PROVISIONAL when
// the entry is provisional or the basis does not hold, and prints the id as "entry". An action of the recovery role
// (recovery true) cites nothing, so only its own provisional mark counts.
// A citation holds when the file exists, the line (when given) is within the file, and the first line of the quote
// (spaces collapsed) is on that line, or anywhere in the file when no line is given. A measurement holds when the
// result file exists and its name or its text holds the id as a whole token (I1 does not match I10).
import { appendFile, readFile } from "node:fs/promises";
import path from "node:path";

const argv = process.argv.slice(2);
const at = argv.indexOf("--append");
const ledger = at >= 0 ? argv.splice(at, 2)[1] : null;
const root = argv[0] ?? process.cwd();
const flat = (s) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const read = async (f) => {
  try {
    return await readFile(path.resolve(root, f), "utf8");
  } catch {
    return null;
  }
};

let input = "";
for await (const chunk of process.stdin) input += chunk;
let basis;
try {
  basis = JSON.parse(input);
} catch (e) {
  console.log(
    JSON.stringify({
      ok: false,
      items: [{ item: "input", ok: false, reason: `not JSON: ${e.message}` }],
    }),
  );
  process.exit(1);
}

const items = [];
for (const c of basis.citations ?? []) {
  const item = `${c.file}${c.line ? ":" + c.line : ""}`;
  const text = await read(c.file);
  const first = flat(
    String(c.quote ?? "")
      .split("\n")
      .find((l) => l.trim()) ?? "",
  );
  if (text === null) items.push({ item, ok: false, reason: "the file does not exist" });
  else if (!first) items.push({ item, ok: false, reason: "the quote is empty" });
  else if (c.line) {
    const lines = text.split("\n");
    if (c.line < 1 || c.line > lines.length)
      items.push({ item, ok: false, reason: `the file has ${lines.length} lines` });
    else if (!flat(lines[c.line - 1]).includes(first))
      items.push({ item, ok: false, reason: "the quote is not on that line" });
    else items.push({ item, ok: true, reason: "" });
  } else if (!flat(text).includes(first))
    items.push({ item, ok: false, reason: "the quote is not in the file" });
  else items.push({ item, ok: true, reason: "" });
}
for (const m of basis.measurements ?? []) {
  const item = `${m.id} (${m.file})`;
  const text = await read(m.file);
  const token = new RegExp(`(^|[^A-Za-z0-9])${esc(String(m.id))}([^A-Za-z0-9]|$)`);
  if (text === null) items.push({ item, ok: false, reason: "the result file does not exist" });
  else if (!token.test(path.basename(m.file)) && !token.test(text))
    items.push({ item, ok: false, reason: "the result file does not name the id" });
  else items.push({ item, ok: true, reason: "" });
}
const ok = items.length > 0 && items.every((x) => x.ok);
if (!ledger) {
  console.log(JSON.stringify({ ok, items }));
  process.exit(0);
}
const e = basis.entry ?? {};
const old = (await read(ledger)) ?? "";
const id = `D${Math.max(0, ...[...old.matchAll(/^#+\s*D(\d+)\b/gm)].map((m) => Number(m[1]))) + 1}`;
const provisional = !!e.provisional || (!ok && !e.recovery);
const reasons = [
  ...(provisional ? ["provisional"] : []),
  ...(e.reportAfterwards ?? [])
    .filter((r) => r !== "provisional")
    .map((r) =>
      r === "important kind" && e.importantKind ? `important kind (${e.importantKind})` : r,
    ),
];
const cites = [
  ...(basis.citations ?? []).map((c) => `${c.file}${c.line ? ":" + c.line : ""}`),
  ...(basis.measurements ?? []).map((m) => `${m.id} (${m.file})`),
];
const lines = [
  `## ${id}`,
  "",
  `**Question** (from ${e.from ?? "?"}): ${flat(e.question)}`,
  "",
  `**Decision:** ${flat(e.decision)}`,
  "",
  `**Basis:** ${flat(e.basis)}${cites.length ? " (" + cites.join(", ") + ")" : ""}`,
  ...((e.options ?? []).length
    ? [
        "",
        `**Options considered:** ${e.options.map((o) => `${flat(o.option)}: ${flat(o.why)}`).join("; ")}`,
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
await appendFile(
  path.resolve(root, ledger),
  `${old && !old.endsWith("\n") ? "\n" : ""}\n${lines.join("\n")}\n`,
);
console.log(JSON.stringify({ ok, items, entry: id }));
