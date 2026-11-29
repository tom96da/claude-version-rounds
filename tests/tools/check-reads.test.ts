// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

/// <reference types="vite/client" />

// The checker reads its own source as the file under test.

import { execFileSync } from "node:child_process";
import path from "node:path";

import { expect, test } from "vitest";

import source from "../../tools/check-reads.mjs?raw";

const here = path.resolve(import.meta.dirname, "../../tools");
const file = "check-reads.mjs";
const tool = path.join(here, file);
const lines = source.replace(/\n$/, "").split("\n");
const check = (input: unknown) =>
  JSON.parse(execFileSync("node", [tool, here], { input: JSON.stringify(input) }).toString());
const last = lines.at(-1);

test("a whole read with a quote from the end holds", () => {
  const r = check({
    expected: [{ file }],
    reads: [{ file, linesRead: lines.length, totalLines: lines.length, quote: last }],
  });
  expect(r.ok, JSON.stringify(r)).toBe(true);
});

test("short linesRead fails", () => {
  const r = check({
    expected: [{ file }],
    reads: [{ file, linesRead: 10, totalLines: lines.length, quote: last }],
  });
  expect(r.ok).toBe(false);
  expect(r.items[0].reason).toMatch(/linesRead 10/);
});

test("a quote from the first line fails", () => {
  const r = check({
    expected: [{ file }],
    reads: [{ file, linesRead: lines.length, totalLines: lines.length, quote: lines[0] }],
  });
  expect(r.ok).toBe(false);
  expect(r.items[0].reason).toMatch(/first half/);
});

test("a missing expected file fails, and a part is checked against its range", () => {
  expect(check({ expected: [{ file }], reads: [] }).ok).toBe(false);
  const part = `1-${lines.length}`;
  const r = check({
    expected: [{ file, part }],
    reads: [{ file, part, linesRead: lines.length, totalLines: lines.length, quote: last }],
  });
  expect(r.ok, JSON.stringify(r)).toBe(true);
});

test("a total that differs by one line from the file does not fail a whole read", () => {
  const r = check({
    expected: [{ file }],
    reads: [{ file, linesRead: lines.length + 1, totalLines: lines.length + 1, quote: last }],
  });
  expect(r.ok, JSON.stringify(r)).toBe(true);
});

test("a wrong reported total is not compared", () => {
  const r = check({
    expected: [{ file }],
    reads: [{ file, linesRead: lines.length, totalLines: 7, quote: last }],
  });
  expect(r.ok, JSON.stringify(r)).toBe(true);
});

test("linesRead that is 3 lines short fails", () => {
  const r = check({
    expected: [{ file }],
    reads: [{ file, linesRead: lines.length - 3, totalLines: lines.length, quote: last }],
  });
  expect(r.ok).toBe(false);
});

test("a file name with a trailing (start-end) is read as that part", () => {
  const start = Math.floor(lines.length / 2);
  const part = `${start}-${lines.length}`;
  const r = check({
    expected: [{ file, part }],
    reads: [
      {
        file: `${file} (${part})`,
        linesRead: lines.length - start + 1,
        totalLines: 0,
        quote: last,
      },
    ],
  });
  expect(r.ok, JSON.stringify(r)).toBe(true);
});

test("without a root the files are read from the working directory", () => {
  const r = JSON.parse(
    execFileSync("node", [tool], {
      cwd: here,
      input: JSON.stringify({
        expected: [{ file }],
        reads: [{ file, linesRead: lines.length, totalLines: lines.length, quote: last }],
      }),
    }).toString(),
  );
  expect(r.ok, JSON.stringify(r)).toBe(true);
});

test("a short read names the lines after it as unread", () => {
  const r = check({
    expected: [{ file }],
    reads: [{ file, linesRead: 10, totalLines: lines.length, quote: last }],
  });
  expect(r.items[0].unread).toBe(`11-${lines.length}`);
  expect(r.items[0].reason).toMatch(new RegExp(`^lines 11-${lines.length} not read`));
});

test("a quote in the first half names the whole part as unread", () => {
  const part = `1-${lines.length}`;
  const r = check({
    expected: [{ file, part }],
    reads: [{ file, part, linesRead: lines.length, totalLines: lines.length, quote: lines[0] }],
  });
  expect(r.items[0].unread).toBe(part);
});

test("a file missing from reads names all its lines as unread", () => {
  const r = check({ expected: [{ file }], reads: [] });
  expect(r.items[0].unread).toBe(`1-${lines.length}`);
  expect(r.items[0].reason).toMatch(/not in reads/);
});

test("a read that counts more lines than the file has names nothing unread", () => {
  const r = check({
    expected: [{ file }],
    reads: [{ file, linesRead: lines.length + 10, totalLines: lines.length, quote: last }],
  });
  expect(r.ok).toBe(false);
  expect(r.items[0].unread).toBeUndefined();
});
