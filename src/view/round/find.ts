/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** Finds the workflows of the plugin that a directory has run, and the table that each was given. */

import { parseJournal } from "./journal";

/** The part of the disk that the search reads. */
export type Port = {
  list: (path: string) => Promise<{ name: string; kind: string }[]>;
  exists: (path: string) => Promise<boolean>;
  read: (path: string, options?: { offset?: number; length?: number }) => Promise<string>;
  mtime: (path: string) => Promise<number>;
};

export type RunKind = "design" | "implement";

export type Run = {
  runId: string;
  /** The directory of its journal and of its agents. */
  dir: string;
  journal: string;
  kind: RunKind;
  /** No file of results was written yet: the run goes on. */
  isRunning: boolean;
  /** When its journal was written last. */
  at: number;
};

/** The bytes that are read of a file whose head is enough. */
const HEAD = 65536;

const KIND_OF_NAME: [string, RunKind][] = [
  ["design-round", "design"],
  ["implement-round", "implement"],
];

/** The kind of a round from the name in the head of its script, or null for another workflow. */
async function kindOf(port: Port, scripts: string, runId: string) {
  const files = await port.list(scripts).catch(() => []);
  const script = files.find((f) => f.name.endsWith(`-${runId}.js`));
  if (!script) return null;
  const head = await port.read(`${scripts}/${script.name}`, { length: 600 }).catch(() => "");
  const name = /name:\s*["']([^"']+)["']/.exec(head)?.[1] ?? "";

  return KIND_OF_NAME.find(([word]) => name.includes(word))?.[1] ?? null;
}

/**
 * The rounds of the plugin that the sessions of a project directory ran, those that go on first
 * and then the newest.
 *
 * @param port - the disk
 * @param root - the directory of the project in `~/.claude/projects`
 */
export async function findRuns(port: Port, root: string): Promise<Run[]> {
  const runs: Run[] = [];
  for (const session of await port.list(root).catch(() => [])) {
    if (session.kind !== "dir") continue;
    const base = `${root}/${session.name}`;
    const dirs = await port.list(`${base}/subagents/workflows`).catch(() => []);
    for (const entry of dirs) {
      const journal = `${base}/subagents/workflows/${entry.name}/journal.jsonl`;
      if (!entry.name.startsWith("wf_") || !(await port.exists(journal))) continue;
      const kind = await kindOf(port, `${base}/workflows/scripts`, entry.name);
      if (!kind) continue;
      runs.push({
        runId: entry.name,
        dir: `${base}/subagents/workflows/${entry.name}`,
        journal,
        kind,
        isRunning: !(await port.exists(`${base}/workflows/${entry.name}.json`)),
        at: await port.mtime(journal),
      });
    }
  }

  return runs.sort((a, b) => Number(b.isRunning) - Number(a.isRunning) || b.at - a.at);
}

/** The directories that a run names in its first agents: where its feedback is copied from. */
const PLACES = [
  /(\/[^\s"'\\]+)\/FEEDBACK\.md/,
  /check-units\.mjs (\/[^\s"'\\]+)\/units\.json/,
  /(\/[^\s"'\\]+)\/designs\.json/,
];

/**
 * The file that holds the table of a run, found from what its first agents were told.
 *
 * @param port - the disk
 * @param run - the run
 * @returns the path of the input object or the units table, or null when none is found
 */
export async function tableOf(port: Port, run: Run) {
  const head = parseJournal(await port.read(run.journal, { length: HEAD }).catch(() => ""));
  const agents = head.filter((r) => r.agentId).slice(0, 8);
  for (const agent of agents) {
    const text = await port
      .read(`${run.dir}/agent-${agent.agentId}.jsonl`, { length: HEAD })
      .catch(() => "");
    for (const place of PLACES) {
      const dir = place.exec(text)?.[1];
      if (!dir) continue;
      const names = run.kind === "design" ? ["designs.json"] : ["impl-args.json", "units.json"];
      for (const name of names) if (await port.exists(`${dir}/${name}`)) return `${dir}/${name}`;
    }
  }

  return null;
}
