// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

// `claude` is a script in a temporary directory that prints what a test says `/usage` prints.

import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { expect, test } from "vitest";

const TOOL = path.resolve(import.meta.dirname, "../../plugin/tools/usage-watch.mjs");
const bin = await fs.mkdtemp(path.join(os.tmpdir(), "usage-watch-"));
const output = path.join(bin, "usage.txt");
await fs.writeFile(path.join(bin, "claude"), `#!/bin/sh\ncat ${output}\n`, { mode: 0o755 });

type Out = { state: string; used?: number; resetAt?: string; note?: string };
const tool = (...a: string[]): Out =>
  JSON.parse(
    execFileSync("node", [TOOL, ...a], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}:${process.env["PATH"]}` },
    }),
  );
const usage = async (session: string) => {
  await fs.writeFile(output, `Current session: ${session}\nCurrent week (all models): 13% used\n`);
  return tool("watch", "90", "--interval", "1", "--max", "1");
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Dec 6, 7:59pm" of a UTC instant, as /usage prints a reset. */
const text = (t: Date) => {
  const h = t.getUTCHours();
  const min = String(t.getUTCMinutes()).padStart(2, "0");
  return `${MONTHS[t.getUTCMonth()]} ${t.getUTCDate()}, ${h % 12 || 12}:${min}${h < 12 ? "am" : "pm"}`;
};
const inHours = (n: number) => {
  const t = new Date(Math.ceil((Date.now() + n * 3_600_000) / 60_000) * 60_000);
  return t;
};

test("a session at the threshold gives the time it resets, in its time zone", async () => {
  const t = inHours(3);
  const r = await usage(`91% used · resets ${text(t)} (UTC)`);
  expect(r).toEqual({ state: "limit", used: 91, resetAt: t.toISOString() });
  const tokyo = new Date(t.getTime() + 9 * 3_600_000);
  expect((await usage(`95% used · resets ${text(tokyo)} (Asia/Tokyo)`)).resetAt).toBe(
    t.toISOString(),
  );
});

test("a reset without a date is the next time of that clock", async () => {
  const t = inHours(2);
  const clock = text(t).split(", ")[1];
  expect((await usage(`92% used · resets ${clock} (UTC)`)).resetAt).toBe(t.toISOString());
});

test("a session below the threshold is ok", async () => {
  expect(await usage(`40% used · resets ${text(inHours(3))} (UTC)`)).toEqual({
    state: "ok",
    used: 40,
  });
});

test("an output that cannot be read is an error", async () => {
  expect((await usage("soon")).state).toBe("error");
  expect((await usage("91% used · resets someday (UTC)")).state).toBe("error");
  expect((await usage("91% used · resets Dec 5, 11:09am (No/Such_Zone)")).state).toBe("error");
});

test("wait is reached for a time that has passed and waiting for one that has not", () => {
  expect(tool("wait", "2020-01-01T00:00:00Z").state).toBe("reached");
  expect(tool("wait", new Date(Date.now() + 3_600_000).toISOString(), "--max", "1").state).toBe(
    "waiting",
  );
  expect(tool("wait", "tomorrow").state).toBe("error");
});

test("a week at its threshold is reported with the reset of the week", async () => {
  const t = inHours(30);
  await fs.writeFile(
    output,
    `Current session: 10% used · resets ${text(inHours(2))} (UTC)\nCurrent week (all models): 96% used · resets ${text(t)} (UTC)\n`,
  );
  const args = ["watch", "90", "--week", "95", "--interval", "1", "--max", "1"];
  expect(tool(...args)).toEqual({ state: "week", used: 96, resetAt: t.toISOString() });
  expect(tool("watch", "90", "--interval", "1", "--max", "1").state).toBe("ok");
});

test("a wait that reads the usage ends at once when the session is below the threshold", async () => {
  const later = new Date(Date.now() + 3 * 3_600_000).toISOString();
  await fs.writeFile(output, `Current session: 40% used · resets ${text(inHours(3))} (UTC)\n`);
  expect(tool("wait", later, "--below", "90", "--max", "1")).toEqual({
    state: "reached",
    used: 40,
    note: "the session is below the threshold",
  });
});

test("a wait goes on while the session is at the threshold or the usage cannot be read", async () => {
  const later = new Date(Date.now() + 3 * 3_600_000).toISOString();
  await fs.writeFile(output, `Current session: 91% used · resets ${text(inHours(3))} (UTC)\n`);
  expect(tool("wait", later, "--below", "90", "--max", "1").state).toBe("waiting");
  await fs.writeFile(output, "soon\n");
  expect(tool("wait", later, "--below", "90", "--max", "1").state).toBe("waiting");
  // without --below the usage is not read at all
  await fs.writeFile(output, `Current session: 10% used · resets ${text(inHours(3))} (UTC)\n`);
  expect(tool("wait", later, "--max", "1").state).toBe("waiting");
});
