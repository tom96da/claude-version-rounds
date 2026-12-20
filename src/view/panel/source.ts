/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** Finds what to watch: the journal of a run and when it started. */

import type { EngineInterface } from "claude-code";

import { parseJournal } from "../round/journal";
import { parseTable, sampleTable } from "../round/table";
import type { Source } from "./state";

/** The newest journal of a workflow of this directory. */
async function newestJournal($: EngineInterface) {
  const home = await $.env.get("HOME");
  const cwd = await $.session.cwd();
  const root = `${home}/.claude/projects/${cwd.replace(/[^A-Za-z0-9]/g, "-")}`;
  let best: { path: string; at: number } | null = null;
  for (const session of await $.fs.list(root)) {
    const runs = `${root}/${session.name}/subagents/workflows`;
    if (session.kind !== "dir" || !(await $.fs.exists(runs))) continue;
    for (const run of await $.fs.list(runs)) {
      const path = `${runs}/${run.name}/journal.jsonl`;
      if (!(await $.fs.exists(path))) continue;
      const at = (await $.fs.stat(path)).mtimeMs;
      if (!best || at > best.at) best = { path, at };
    }
  }

  return best?.path ?? null;
}

/** When the first agent of the run started, from its transcript. */
async function startOf($: EngineInterface, journal: string) {
  try {
    const head = { offset: 0, length: 65536 };
    const first = parseJournal(await $.fs.read(journal, head)).find((r) => r.agentId)!;
    const transcript = await $.fs.read(
      journal.replace("journal.jsonl", `agent-${first.agentId}.jsonl`),
      head,
    );
    const at = /"timestamp":"([^"]+)"/.exec(transcript)?.[1];

    return at ? Date.parse(at) : await $.clock.now();
  } catch {
    return await $.clock.now();
  }
}

/**
 * A made-up round of a units table.
 *
 * @param $ - the engine
 * @param tablePath - the table, or undefined for the sample one
 */
export async function demoSource($: EngineInterface, tablePath?: string): Promise<Source> {
  const table = tablePath ? parseTable(await $.fs.read(tablePath)) : sampleTable();

  return {
    table: { ...table, done: [], donePrs: [] },
    journal: null,
    startedAt: await $.clock.now(),
  };
}

/**
 * A round that runs.
 *
 * @param $ - the engine
 * @param tablePath - its units table or input object
 * @param named - its journal, or undefined for the newest one of the directory
 * @returns the source, or null when no journal was found
 */
export async function runSource(
  $: EngineInterface,
  tablePath: string,
  named?: string,
): Promise<Source | null> {
  const journal = named ?? (await newestJournal($));
  if (!journal) return null;

  return {
    table: parseTable(await $.fs.read(tablePath)),
    journal,
    startedAt: await startOf($, journal),
  };
}
