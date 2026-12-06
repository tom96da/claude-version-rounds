// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { afterAll, expect, test } from "bun:test";

import { expectEveryImplementCheck } from "./checks.ts";
import { removeTemps, runImplement } from "./support.ts";

afterAll(removeTemps);

/** The first watch finds the session at its limit, the next ones fail, so the watch stops. */
const watch = [
  {
    on: /^usage$/,
    nth: 1,
    reply: { state: "limit", used: 91, resetAt: "2026-12-05T11:09:00.000Z" },
  },
  { on: /^usage$/, reply: { state: "error", note: "no output" } },
  { on: /^usage wait$/, reply: { state: "reached" } },
];

test("no agent of the round starts while the session is at its limit", async () => {
  const run = await runImplement({ args: { usageThreshold: 90 }, rules: watch });
  expectEveryImplementCheck(run);
  const wait = run.calls.find((c) => c.label === "usage wait");
  expect(wait?.phase).toBe("Monitor");
  expect(wait?.prompt).toContain("usage-watch.mjs wait 2026-12-05T11:09:00.000Z --below 90");
  const held = run.calls.filter(
    (c) =>
      !c.label.startsWith("usage") &&
      c.start > (run.calls.find((x) => x.label === "usage")?.end ?? 0),
  );
  expect(held.length).toBeGreaterThan(0);
  for (const c of held) expect(c.start).toBeGreaterThan(wait?.end ?? Infinity);
});

test("the watch stops after three failed calls and the round goes on", async () => {
  const run = await runImplement({
    args: { usageThreshold: 90 },
    rules: [{ on: /^usage$/, reply: { state: "error", note: "no output" } }],
  });
  expectEveryImplementCheck(run);
  expect(run.calls.filter((c) => c.label === "usage")).toHaveLength(3);
});

test("a threshold of 0 starts no watch", async () => {
  const run = await runImplement({});
  expect(run.calls.some((c) => c.label.startsWith("usage"))).toBe(false);
});

test("a week at its threshold ends the round early with the report, and starts no agent after it", async () => {
  const run = await runImplement({
    args: { usageThreshold: 0, usageWeekThreshold: 95 },
    rules: [
      {
        on: /^usage$/,
        reply: { state: "week", used: 96, resetAt: "2026-12-08T00:00:00.000Z" },
      },
    ],
  });
  expect(run.out?.["stopped"]).toContain("the weekly usage is at 96%");
  expect(run.out?.["stopped"]).toContain("2026-12-08T00:00:00.000Z");
  const watch = run.calls.find((c) => c.label === "usage");
  expect(run.calls.filter((c) => c.start > (watch?.end ?? 0))).toEqual([]);
  expect(run.calls.some((c) => c.label === "head whole" || c.phase === "Cleanup")).toBe(false);
});
