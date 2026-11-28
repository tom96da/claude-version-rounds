import assert from "node:assert/strict";
// node --test check-reads.test.mjs   (the checker reads its own source as the file under test)
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

const here = new URL("../../tools/", import.meta.url).pathname;
const file = "check-reads.mjs";
const lines = readFileSync(here + file, "utf8")
  .replace(/\n$/, "")
  .split("\n");
const check = (input) =>
  JSON.parse(
    execFileSync("node", [here + file, here], { input: JSON.stringify(input) }).toString(),
  );
const last = lines.at(-1);

test("a whole read with a quote from the end holds", () => {
  const r = check({
    expected: [{ file }],
    reads: [{ file, linesRead: lines.length, totalLines: lines.length, quote: last }],
  });
  assert.equal(r.ok, true, JSON.stringify(r));
});

test("short linesRead fails", () => {
  const r = check({
    expected: [{ file }],
    reads: [{ file, linesRead: 10, totalLines: lines.length, quote: last }],
  });
  assert.equal(r.ok, false);
  assert.match(r.items[0].reason, /linesRead 10/);
});

test("a quote from the first line fails", () => {
  const r = check({
    expected: [{ file }],
    reads: [{ file, linesRead: lines.length, totalLines: lines.length, quote: lines[0] }],
  });
  assert.equal(r.ok, false);
  assert.match(r.items[0].reason, /first half/);
});

test("a missing expected file fails, and a part is checked against its range", () => {
  assert.equal(check({ expected: [{ file }], reads: [] }).ok, false);
  const part = `1-${lines.length}`;
  const r = check({
    expected: [{ file, part }],
    reads: [{ file, part, linesRead: lines.length, totalLines: lines.length, quote: last }],
  });
  assert.equal(r.ok, true, JSON.stringify(r));
});

test("a total that differs by one line from the file does not fail a whole read", () => {
  const r = check({
    expected: [{ file }],
    reads: [{ file, linesRead: lines.length + 1, totalLines: lines.length + 1, quote: last }],
  });
  assert.equal(r.ok, true, JSON.stringify(r));
});

test("a wrong reported total is not compared", () => {
  const r = check({
    expected: [{ file }],
    reads: [{ file, linesRead: lines.length, totalLines: 7, quote: last }],
  });
  assert.equal(r.ok, true, JSON.stringify(r));
});

test("linesRead that is 3 lines short fails", () => {
  const r = check({
    expected: [{ file }],
    reads: [{ file, linesRead: lines.length - 3, totalLines: lines.length, quote: last }],
  });
  assert.equal(r.ok, false);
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
  assert.equal(r.ok, true, JSON.stringify(r));
});

test("without a root the files are read from the working directory", () => {
  const r = JSON.parse(
    execFileSync("node", [here + file], {
      cwd: here,
      input: JSON.stringify({
        expected: [{ file }],
        reads: [{ file, linesRead: lines.length, totalLines: lines.length, quote: last }],
      }),
    }).toString(),
  );
  assert.equal(r.ok, true, JSON.stringify(r));
});

test("a short read names the lines after it as unread", () => {
  const r = check({
    expected: [{ file }],
    reads: [{ file, linesRead: 10, totalLines: lines.length, quote: last }],
  });
  assert.equal(r.items[0].unread, `11-${lines.length}`);
  assert.match(r.items[0].reason, new RegExp(`^lines 11-${lines.length} not read`));
});

test("a quote in the first half names the whole part as unread", () => {
  const part = `1-${lines.length}`;
  const r = check({
    expected: [{ file, part }],
    reads: [{ file, part, linesRead: lines.length, totalLines: lines.length, quote: lines[0] }],
  });
  assert.equal(r.items[0].unread, part);
});

test("a file missing from reads names all its lines as unread", () => {
  const r = check({ expected: [{ file }], reads: [] });
  assert.equal(r.items[0].unread, `1-${lines.length}`);
  assert.match(r.items[0].reason, /not in reads/);
});

test("a read that counts more lines than the file has names nothing unread", () => {
  const r = check({
    expected: [{ file }],
    reads: [{ file, linesRead: lines.length + 10, totalLines: lines.length, quote: last }],
  });
  assert.equal(r.ok, false);
  assert.equal(r.items[0].unread, undefined);
});
