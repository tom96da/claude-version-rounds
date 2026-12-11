// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

// Each test checks reads of a made-up file of 20 lines in a temporary directory.

import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { expect, test } from "vitest";

import { readToken } from "../../src/core/token.ts";

const tool = path.resolve(import.meta.dirname, "../../plugin/tools/check-reads.mjs");
const here = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "check-reads-")));
const file = "fixture.txt";
/** The text of line n of the fixture. */
const line = (n: number) => `line ${n} ends here`;
await fs.writeFile(
  path.join(here, file),
  `${Array.from({ length: 20 }, (_, i) => line(i + 1)).join("\n")}\n`,
);

/** The JSON that the tool prints. */
interface Report {
  ok: boolean;
  token?: string;
  items: { file: string; ok: boolean; reason: string; unread?: string }[];
}
const check = (input: unknown): Report =>
  JSON.parse(execFileSync("node", [tool, here], { input: JSON.stringify(input) }).toString());
/** A read of the fixture with a quote of line `quote`. */
const read = (quote: number, part?: string) => ({
  file,
  ...(part ? { part } : {}),
  quote: line(quote),
});

test("a whole read with a quote from its second half holds", () => {
  const r = check({ expected: [{ file }], reads: [read(20)] });
  expect(r.ok, JSON.stringify(r)).toBe(true);
});

test("a quote from the first half names the whole file as unread", () => {
  const r = check({ expected: [{ file }], reads: [read(10)] });
  expect(r.ok).toBe(false);
  expect(r.items[0]).toMatchObject({
    unread: "1-20",
    reason: "lines 1-20 not read (no read of it holds)",
  });
  expect(r.items[1]?.reason).toBe("the quote is on line 10, in the first half of 1-20");
});

test("a read with an empty quote fails", () => {
  const r = check({ expected: [], reads: [{ ...read(20), quote: " \n " }] });
  expect(r.items[0]?.reason).toBe("the quote is empty");
});

test("a file with no text holds with an empty quote, since it has no line to quote", async () => {
  await fs.writeFile(path.join(here, "empty.md"), "");
  await fs.writeFile(path.join(here, "blank.md"), "\n \n\n");
  for (const f of ["empty.md", "blank.md"]) {
    const r = check({ nonce: "n", expected: [{ file: f }], reads: [{ file: f, quote: "" }] });
    expect(r.ok, `${f}: ${JSON.stringify(r)}`).toBe(true);
    expect(r.token).toBe(readToken("n", [{ file: f }]));
  }
  // a file with no text still has to be listed in reads
  const missing = check({ expected: [{ file: "empty.md" }], reads: [read(20)] });
  expect(missing.ok).toBe(false);
});

test("a read of a file with no text is not a way round a quote that is wrong for a file with text", () => {
  const r = check({ expected: [{ file }], reads: [{ file, quote: "" }] });
  expect(r.ok).toBe(false);
  expect(r.items.map((x) => x.reason).join()).toContain("the quote is empty");
});

test("a quote outside the part fails", () => {
  const r = check({ expected: [], reads: [read(15, "1-10")] });
  expect(r.items[0]?.reason).toBe("the quote is not in the range");
});

test("a read of a file that does not exist fails", () => {
  const r = check({ expected: [], reads: [{ ...read(20), file: "missing.txt" }] });
  expect(r.items[0]?.reason).toBe("the file does not exist");
});

test("a file missing from reads names all its lines as unread", () => {
  const r = check({ expected: [{ file }], reads: [] });
  expect(r.items[0]).toMatchObject({
    unread: "1-20",
    reason: "lines 1-20 not read (not in reads)",
  });
});

test("a part missing from reads names the part as unread", () => {
  const r = check({ expected: [{ file, part: "5-9" }], reads: [] });
  expect(r.items[0]?.reason).toBe("lines 5-9 not read (not in reads (part 5-9))");
});

test("reads of parts of one file together cover it", () => {
  const r = check({ expected: [{ file }], reads: [read(9, "1-10"), read(20, "11-20")] });
  expect(r.ok, JSON.stringify(r)).toBe(true);
});

test("lines that no read covers are named with what the reads cover", () => {
  const r = check({ expected: [{ file }], reads: [read(9, "1-10")] });
  expect(r.items[0]).toMatchObject({
    unread: "11-20",
    reason: "lines 11-20 not read (the reads cover 1-10 of the file)",
  });
});

test("a part of several ranges is read as their lines", () => {
  const r = check({
    expected: [{ file, part: "1-5,11-20" }],
    reads: [read(20, "1-5, 11-20")],
  });
  expect(r.ok, JSON.stringify(r)).toBe(true);
});

test("the gap between the ranges of a read is named as unread", () => {
  const r = check({ expected: [{ file }], reads: [read(20, "1-5,11-20")] });
  expect(r.items[0]?.unread).toBe("6-10");
});

test("the unread lines of several ranges are joined by commas", () => {
  const r = check({ expected: [{ file }], reads: [read(13, "8-14")] });
  expect(r.items[0]?.unread).toBe("1-7,15-20");
});

test("a quote is placed by its position among the lines of a part of several ranges", () => {
  const r = check({ expected: [], reads: [read(12, "1-5,11-20")] });
  expect(r.items[0]?.reason).toBe("the quote is on line 12, in the first half of 1-5,11-20");
});

test.each(["0-3", "5-3", "1-23", "1-5,9"])("a part %s is no range of the file", (part) => {
  const r = check({ expected: [], reads: [read(3, part)] });
  expect(r.items[0]?.reason).toBe(`part ${part} is not a range of the file`);
});

test.each([
  ["fixture.txt (11-20)", "11-20"],
  ["fixture.txt (lines 11 - 20)", "11-20"],
  ["fixture.txt (1-5, 11-20)", "1-5,11-20"],
])("a file name %s is read as the part %s", (name, part) => {
  const r = check({ expected: [{ file, part }], reads: [{ ...read(20), file: name }] });
  expect(r.items[0]?.file).toBe(`${file} (${part})`);
});

test("without a root the files are read from the working directory", () => {
  const r = JSON.parse(
    execFileSync("node", [tool], {
      cwd: here,
      input: JSON.stringify({ expected: [{ file }], reads: [read(20)] }),
    }).toString(),
  );
  expect(r.ok, JSON.stringify(r)).toBe(true);
});

test("a pass prints the token that the script computes", () => {
  const expected = [{ file, part: "11-20" }, { file }];
  const r = check({ nonce: "n", expected, reads: [read(20)] });
  expect(r.token).toBe(readToken("n", expected));
});

test("a failed check prints no token", () => {
  const r = check({ nonce: "n", expected: [{ file }], reads: [read(10)] });
  expect(r.token).toBeUndefined();
});

test("a check without a nonce prints no token", () => {
  const r = check({ expected: [{ file }], reads: [read(20)] });
  expect(r.token).toBeUndefined();
});
