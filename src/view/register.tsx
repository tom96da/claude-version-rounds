/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

import { atom, read, update } from "claude-code";
import type { EngineInterface, Register } from "claude-code";

import { demoJournal } from "./demo";
import { draw, frameOf, headline, FRESH_FRAMES, PULSE_FRAMES } from "./draw";
import type { Node, Pulse, Run, Scene } from "./draw";
import { readTail } from "./journal";
import type { Tail } from "./journal";
import { derive, parseJournal, parseTable } from "./model";
import type { Row, Table, View } from "./model";
import { registerRunners } from "./runnerHooks";
import type { Frame } from "./types/index.d.ts";

const PANE = "round";
/** The skill of the plugin whose run the mod answers, so the command has the name of its others. */
const COMMAND = "version-rounds:view";
const TICK_MS = 150;
const POLL_TICKS = 7;
const USAGE =
  "Usage: /version-rounds:view <units.json or impl-args.json> [journal.jsonl] | /version-rounds:view demo [units.json] | /version-rounds:view anim on|off | /version-rounds:view shape square|full | /version-rounds:view height <rows>|full | /version-rounds:view place band|pane | /version-rounds:view compact [off] | /version-rounds:view off";

const frameAtom = atom({ plugin: "version-rounds", key: "frame" } as const, 0 as Frame);

const sample = (): Table => {
  const u = (id: string, lane: string, needs: string[] = []) => ({
    id,
    lane,
    needs,
    title: `unit ${id}`,
  });

  return {
    version: "demo",
    units: [
      u("D-1", "WDC"),
      u("D-2", "WCL"),
      u("A-1", "WAB"),
      u("A-2", "WAB", ["A-1", "D-1"]),
      u("A-3", "WAB", ["A-2"]),
      u("C-1", "WO"),
      u("C-2", "WS"),
      u("C-3", "WCD", ["A-2", "C-1", "C-2"]),
      u("E-1", "WE"),
      u("E-2", "WE", ["D-2"]),
    ],
    prs: [
      { id: "PR1", units: ["D-1", "D-2"] },
      { id: "PR2", units: ["A-1", "A-2", "A-3"] },
      { id: "PR3", units: ["C-1", "C-2", "C-3", "E-1", "E-2"] },
    ],
    done: [],
    donePrs: [],
  };
};

type Source = { table: Table; journal: string | null; startedAt: number };

let source: Source | null = null;
/** What was read of the journal of the source. */
let tail: Tail = { offset: 0, rows: [] };
let view: View | null = null;
let ticker: { cancel: () => void } | null = null;
let ticks = 0;
let now = 0;
let isAnimated = true;
let isSquare = true;
/** Where the view is drawn: the band above the prompt, or a pane. */
let place: "band" | "pane" = "band";
/** Only the first line, above the prompt. */
let isCompact = false;
/** The rows asked for with /version-rounds:view height: null when not set, Infinity for all there are. */
let height: number | null = null;
/** The rows of the band when no height is set: off the fullscreen layout it may take the whole terminal. */
const BAND_ROWS = 36;
let pulses: Pulse[] = [];
const fresh = new Map<string, number>();
const since = new Map<string, { key: string; at: number }>();

const stop = () => {
  ticker?.cancel();
  ticker = null;
};

/** Reads the journal again and notes what moved since the last look. */
async function refresh($: EngineInterface, frame: number) {
  if (!source) return;
  let rows: Row[];
  if (source.journal) {
    const path = source.journal;
    try {
      await readTail((offset, length) => $.fs.read(path, { offset, length }), tail);
    } catch {
      return;
    }
    rows = tail.rows;
  } else rows = demoJournal(source.table, Math.floor(ticks / 4) + 3);
  const next = derive(source.table, rows);
  now = await $.clock.now();
  if (view) {
    const before = new Map(view.tokens.map((t) => [t.lane, t]));
    for (const t of next.tokens) {
      const was = before.get(t.lane);
      const from: Node = !was ? "queue" : was.unit !== t.unit ? "record" : was.stage;
      if (from !== t.stage) pulses.push({ lane: t.lane, from, to: t.stage, at: frame });
    }
    for (const id of next.done)
      if (!view.done.includes(id)) {
        fresh.set(id, frame);
        const lane = source.table.units.find((u) => u.id === id)!.lane;
        pulses.push({ lane, from: "record", to: "done", at: frame });
      }
  }
  pulses = pulses.filter((p) => frame - p.at < PULSE_FRAMES + 8);
  for (const [id, at] of fresh) if (frame - at >= FRESH_FRAMES) fresh.delete(id);
  for (const t of next.tokens) {
    const key = `${t.unit} ${t.stage} ${t.round}`;
    if (since.get(t.lane)?.key !== key) since.set(t.lane, { key, at: now });
  }
  view = next;
}

function startTicker($: EngineInterface) {
  stop();
  ticker = $.clock.every(TICK_MS, () => {
    ticks++;
    void (async () => {
      if (ticks % POLL_TICKS === 0) await refresh($, ticks);
      if (isAnimated || ticks % POLL_TICKS === 0) await update($, frameAtom, () => ticks);
    })();
  });
}

/** Columns that the buttons at the right of the first line take. */
const BUTTON_ROOM = 34;

function toggleCompact($: EngineInterface) {
  return (async () => {
    isCompact = !isCompact;
    if (isCompact) {
      // the place is set before the pane closes, so the closing does not stop the clock
      place = "band";
      await $.ui.close({ id: PANE });
    }
    startTicker($);
    await update($, frameAtom, (frame) => frame + 1);
  })();
}

async function closeView($: EngineInterface) {
  stop();
  source = null;
  await $.ui.close({ id: PANE });
  await update($, frameAtom, (frame) => frame + 1);
}

async function toggleAnimation($: EngineInterface) {
  isAnimated = !isAnimated;
  await update($, frameAtom, (frame) => frame + 1);
}

/** The first line of the view, cut short of the buttons that stand at its right end. */
function topRow(
  $: EngineInterface,
  ui: { Box: any; Text: any; Button: any },
  runs: Run[],
  cols: number,
) {
  const { Box, Text, Button } = ui;
  let room = cols - BUTTON_ROOM;
  const shown = runs.flatMap((run) => {
    const text = Array.from(run.text).slice(0, Math.max(0, room)).join("");
    room -= text.length;

    return text ? [{ ...run, text }] : [];
  });

  return (
    <Box gap={1}>
      <Box>
        {shown.map((run) => (
          <Text color={run.color} bold={run.bold} wrap="clip">
            {run.text}
          </Text>
        ))}
      </Box>
      <Button
        key="compact"
        hotkey="c"
        label={isCompact ? "expand" : "compact"}
        onPress={() => toggleCompact($)}
      />
      <Button key="anim" hotkey="a" label="anim" onPress={() => toggleAnimation($)} />
      <Button key="close" hotkey="x" label="close" onPress={() => closeView($)} />
    </Box>
  );
}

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

/** What there is to draw now. */
function sceneOf(source: Source, view: View, cols: number, rows: number, frame: number): Scene {
  const words = (ms: number) => {
    const all = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(all / 60);
    const sec = String(all % 60).padStart(2, "0");

    return m >= 60
      ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}:${sec}`
      : `${m}:${sec}`;
  };

  return {
    view,
    cols,
    rows,
    frame,
    isAnimated,
    elapsed: words(now - source.startedAt),
    pulses,
    fresh,
    age: new Map([...since].map(([lane, v]) => [lane, words(now - v.at)])),
    titles: new Map(source.table.units.map((u) => [u.id, u.title])),
  };
}

export const register: Register = (on) => {
  registerRunners(on);

  on("command.run", { command: COMMAND }, async ($, e) => {
    const [first, second] = e.args.trim().split(/\s+/).filter(Boolean);
    if (first === "anim") {
      isAnimated = second !== "off";

      return { text: `Animation ${isAnimated ? "on" : "off"}.` };
    }
    if (first === "compact") {
      isCompact = second !== "off";
      if (!source) return { text: `Run /version-rounds:view first. ${USAGE}` };
      // the place is set before the pane closes, so the closing does not stop the clock
      if (isCompact) {
        place = "band";
        await $.ui.close({ id: PANE });
      }
      startTicker($);
      await update($, frameAtom, (frame) => frame + 1);

      return {
        text: isCompact
          ? "Only the first line shows, above the prompt."
          : "The whole view shows above the prompt.",
      };
    }
    if (first === "place") {
      place = second === "pane" ? "pane" : "band";
      isCompact = false;
      await $.ui.close({ id: PANE });

      return {
        text: `The view opens ${place === "band" ? "above the prompt" : "in a pane"}. Run /version-rounds:view again.`,
      };
    }
    if (first === "off") {
      await closeView($);

      return { text: "The view is closed." };
    }
    if (first === "height") {
      const rows = Number(second);
      height = rows > 0 ? Math.floor(rows) : second === "full" ? Infinity : null;
      await $.ui.close({ id: PANE });

      const said =
        height === null
          ? "the default height"
          : height === Infinity
            ? "all the rows there are"
            : `${height} rows`;

      return { text: `The view takes ${said}. Run /version-rounds:view again.` };
    }
    if (first === "shape") {
      isSquare = second !== "full";
      await update($, frameAtom, (frame) => frame + 1);

      return { text: `The view is ${isSquare ? "square" : "as large as the pane"}.` };
    }
    try {
      if (first === "demo") {
        const table = second ? parseTable(await $.fs.read(second)) : sample();
        source = {
          table: { ...table, done: [], donePrs: [] },
          journal: null,
          startedAt: await $.clock.now(),
        };
      } else if (first) {
        const journal = second ?? (await newestJournal($));
        if (!journal) return { text: `No workflow journal was found for this directory. ${USAGE}` };
        source = {
          table: parseTable(await $.fs.read(first)),
          journal,
          startedAt: await startOf($, journal),
        };
      } else if (!source) return { text: USAGE };
    } catch (error) {
      return {
        text: `Could not read the round: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    view = null;
    tail = { offset: 0, rows: [] };
    ticks = 0;
    pulses = [];
    fresh.clear();
    since.clear();
    await refresh($, 0);
    await update($, frameAtom, () => 0);
    if (place === "pane" && !isCompact)
      await $.ui.open({
        id: PANE,
        title: "Round",
        focus: true,
        closeOnEscape: true,
        ...(height !== null && height !== Infinity
          ? { rows: height, columns: height * 2 }
          : { placement: "full" as const }),
      });
    startTicker($);

    return { text: source!.journal ? `Watching ${source!.journal}` : "Demo of a made-up round." };
  });

  on("ui.close", async ($, e, next) => {
    if (e.id === PANE && place === "pane") stop();

    return next(e);
  });

  on("ui.render", { component: "Pane", requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e);
    const frame = await read($, frameAtom);
    if (!source || !view) return <Text dimColor>{USAGE}</Text>;

    const room = height !== null && height !== Infinity ? height : e.props.scroll.bodyRows;
    const size = frameOf(e.props.bodyColumns, Math.max(20, room), isSquare);

    const [first, ...others] = draw({
      ...sceneOf(source, view, size.cols, size.rows, frame),
      reserved: BUTTON_ROOM,
      note: `${e.props.bodyColumns}x${e.props.scroll.bodyRows}`,
    });

    return (
      <Box flexDirection="column" paddingLeft={Math.floor((e.props.bodyColumns - size.cols) / 2)}>
        {topRow($, { Box, Text, Button }, first!, size.cols)}
        {others.map((runs) => (
          <Box>
            {runs.map((run) => (
              <Text color={run.color} bold={run.bold} wrap="clip">
                {run.text}
              </Text>
            ))}
          </Box>
        ))}
      </Box>
    );
  });

  on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
    const frame = await read($, frameAtom);
    if (place !== "band" || !source || !view || e.props.hasSurvey) return next(e);

    const { Box, Text, Button } = $.ui.resolve(e);
    if (isCompact)
      return topRow(
        $,
        { Box, Text, Button },
        headline({
          ...sceneOf(source, view, e.props.bodyColumns, 1, frame),
          reserved: BUTTON_ROOM,
        }),
        e.props.bodyColumns,
      );
    // the band is shared: leave rows for the other plugins and for the info line
    const rows = Math.max(8, Math.min(height ?? BAND_ROWS, e.props.maxRows - 3));

    const [first, ...others] = draw({
      ...sceneOf(source, view, e.props.bodyColumns, rows, frame),
      reserved: BUTTON_ROOM,
      note: `${e.props.bodyColumns}x${e.props.maxRows}`,
    });

    return (
      <Box flexDirection="column">
        {topRow($, { Box, Text, Button }, first!, e.props.bodyColumns)}
        {others.map((runs) => (
          <Box>
            {runs.map((run) => (
              <Text color={run.color} bold={run.bold} wrap="clip">
                {run.text}
              </Text>
            ))}
          </Box>
        ))}
      </Box>
    );
  });
};
