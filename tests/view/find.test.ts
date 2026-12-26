// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { describe, expect, test } from "bun:test";

import { findRuns, tableOf } from "../../src/view/round/find.ts";
import type { Port } from "../../src/view/round/find.ts";

/** A directory of files in memory, as the mod sees the disk. */
const disk = (files: Record<string, { text: string; at: number }>): Port => ({
  list: async (path) => {
    const prefix = `${path.replace(/\/$/, "")}/`;
    const names = new Map<string, "file" | "dir">();
    for (const file of Object.keys(files)) {
      if (!file.startsWith(prefix)) continue;
      const rest = file.slice(prefix.length);
      const name = rest.split("/")[0]!;
      names.set(name, rest.includes("/") ? "dir" : "file");
    }
    if (!names.size) throw new Error(`no such directory: ${path}`);

    return [...names].map(([name, kind]) => ({ name, kind }));
  },
  exists: async (path) =>
    path in files || Object.keys(files).some((f) => f.startsWith(`${path.replace(/\/$/, "")}/`)),
  read: async (path, options) => {
    const text = files[path]?.text;
    if (text === undefined) throw new Error(`no such file: ${path}`);

    return text.slice(options?.offset ?? 0, (options?.offset ?? 0) + (options?.length ?? Infinity));
  },
  mtime: async (path) => files[path]?.at ?? 0,
});

const ROOT = "/home/u/.claude/projects/-work-repo";
const run = (
  session: string,
  id: string,
  at: number,
  extra: Record<string, { text: string; at: number }> = {},
) => ({
  [`${ROOT}/${session}/subagents/workflows/${id}/journal.jsonl`]: {
    text: `{"type":"launched"}\n{"type":"started","key":"k","agentId":"a1","label":"feedback A"}\n`,
    at,
  },
  [`${ROOT}/${session}/subagents/workflows/${id}/agent-a1.jsonl`]: {
    text: `{"message":{"content":"node /w/step.mjs copy <<'STEP_JSON'\\n{\\"from\\":\\"/work/repo/tmp/design/v1/FEEDBACK.md\\"}"}}\n`,
    at,
  },
  ...extra,
});
const script = (session: string, id: string, name: string) => ({
  [`${ROOT}/${session}/workflows/scripts/${name}-${id}.js`]: {
    text: `export const meta = {\n  name: "${name}@tom96da",\n  description: "x",\n};\n`,
    at: 1,
  },
});

describe("the workflows that a directory has run", () => {
  const files = {
    ...run("s1", "wf_old", 100),
    ...script("s1", "wf_old", "design-round"),
    [`${ROOT}/s1/workflows/wf_old.json`]: { text: "{}", at: 200 },
    ...run("s1", "wf_now", 300),
    ...script("s1", "wf_now", "implement-round"),
    ...run("s2", "wf_other", 400),
    ...script("s2", "wf_other", "probe"),
  };

  test("are told running when they have no result file, and by their name", async () => {
    const runs = await findRuns(disk(files), ROOT);
    expect(runs.map((r) => [r.runId, r.kind, r.isRunning])).toEqual([
      ["wf_now", "implement", true],
      ["wf_old", "design", false],
    ]);
  });

  test("leave out a workflow that is not a round of the plugin", async () => {
    const runs = await findRuns(disk(files), ROOT);
    expect(runs.some((r) => r.runId === "wf_other")).toBe(false);
  });

  test("have the table that their first agent names, by the feedback copy", async () => {
    const [now] = await findRuns(disk(files), ROOT);
    const withTable = {
      ...files,
      "/work/repo/tmp/design/v1/impl-args.json": { text: "{}", at: 1 },
      "/work/repo/tmp/design/v1/units.json": { text: "{}", at: 1 },
    };
    expect(await tableOf(disk(withTable), now!)).toBe("/work/repo/tmp/design/v1/impl-args.json");
    const only = { ...files, "/work/repo/tmp/design/v1/units.json": { text: "{}", at: 1 } };
    expect(await tableOf(disk(only), now!)).toBe("/work/repo/tmp/design/v1/units.json");
    expect(await tableOf(disk(files), now!)).toBeNull();
  });
});
