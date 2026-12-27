/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/** Finds what to watch: a table and the journal of a run, and when it started. */

import type { EngineInterface } from "claude-code";

import { isDesignTable, parseDesignTable } from "../round/design";
import { findRuns, tableOf } from "../round/find";
import type { Port, Run } from "../round/find";
import { parseJournal } from "../round/journal";
import { parseTable, sampleTable } from "../round/table";
import type { Source } from "./state";

/** The disk as the search reads it. */
function portOf($: EngineInterface): Port {
  return {
    list: (path) => $.fs.list(path),
    exists: (path) => $.fs.exists(path),
    read: (path, options) => (options ? $.fs.read(path, options) : $.fs.read(path)),
    mtime: async (path) => (await $.fs.stat(path)).mtimeMs,
  };
}

/** The directory of the sessions of the current project. */
async function projectRoot($: EngineInterface) {
  const home = await $.env.get("HOME");
  const cwd = await $.session.cwd();

  return `${home}/.claude/projects/${cwd.replace(/[^A-Za-z0-9]/g, "-")}`;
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

/** The source of a table, with its kind from what the file holds. */
function sourceOf(
  text: string,
  journal: string | null,
  startedAt: number,
  runId?: string,
  tablePath?: string,
): Source {
  const common = { journal, startedAt, ...(runId ? { runId } : {}) };
  const dir = tablePath?.slice(0, tablePath.lastIndexOf("/"));

  return isDesignTable(text)
    ? { kind: "design", designs: parseDesignTable(text), ...common }
    : { kind: "implement", table: parseTable(text), ...(dir ? { dir } : {}), ...common };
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
    kind: "implement",
    table: { ...table, done: [], donePrs: [] },
    journal: null,
    startedAt: await $.clock.now(),
  };
}

/**
 * A round that runs, from a table that is named.
 *
 * @param $ - the engine
 * @param tablePath - its units table or input object
 * @param named - its journal, or undefined for the newest run of the same kind in the directory
 * @returns the source, or null when no journal was found
 */
export async function runSource(
  $: EngineInterface,
  tablePath: string,
  named?: string,
): Promise<Source | null> {
  const text = await $.fs.read(tablePath);
  const kind = isDesignTable(text) ? "design" : "implement";
  const run = named
    ? undefined
    : (await findRuns(portOf($), await projectRoot($))).find((r) => r.kind === kind);
  const journal = named ?? run?.journal;
  if (!journal) return null;

  return sourceOf(text, journal, await startOf($, journal), run?.runId, tablePath);
}

/** What a search for a run came to. */
export type Found = { source: Source } | { error: string };

/** A round of the plugin that goes on, or the one that is named, as a source. */
export async function detectSource($: EngineInterface, runId?: string): Promise<Found> {
  const runs = await findRuns(portOf($), await projectRoot($));
  const run: Run | undefined = runId
    ? runs.find((r) => r.runId === runId)
    : runs.find((r) => r.isRunning);
  if (!run) {
    return {
      error: runId
        ? `No round of the plugin has the run ${runId} in this directory.`
        : "No round of the plugin is running in this directory.",
    };
  }
  const path = await tableOf(portOf($), run);
  if (!path) return { error: `The table of the run ${run.runId} was not found.` };

  return {
    source: sourceOf(
      await $.fs.read(path),
      run.journal,
      await startOf($, run.journal),
      run.runId,
      path,
    ),
  };
}
