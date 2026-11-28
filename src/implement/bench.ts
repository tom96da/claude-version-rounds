// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { call } from "#core";

import { BENCH_CPUS, DIR, P, PINNED, REST_CPUS, ROOT, TOOL } from "./config.ts";
import { fixPass } from "./fix.ts";
import type { FixSite, Resolution } from "./fix.ts";
import { benchExec } from "./heavy.ts";
import { args } from "./input.ts";
import type { Unit } from "./input.ts";
import { targetOf, wtOf } from "./plan.ts";
import { readList, readingText } from "./reading.ts";
import { twoFailures } from "./recovery.ts";
import { BENCH_SCHEMA } from "./schemas.ts";
import { report } from "./state.ts";

/** What the bench of a unit measured last. */
export interface BenchState {
  /** The count of measurements after a fold. */
  n: number;
  /** The build of the last measurement. */
  dir: string | null;
  /** The results file of the last measurement. */
  file: string | null;
}

/**
 * The build outputs of the bench in the order of the project's benchOutputs, as the bench run takes
 * them.
 *
 * @param dir - the build directory
 * @param sep - the separator
 * @returns the paths of the outputs
 */
export function outs(dir: string, sep = ",") {
  return P.benchOutputs.map((f) => `${dir}/${f}`).join(sep);
}

/**
 * The command that runs the bench of a build against the build before it.
 *
 * @param dir - the build to measure
 * @param before - the build it is compared with
 * @returns the command
 */
export function benchCmd(dir: string, before: string) {
  return `bash ${TOOL.benchRun} ${PINNED ? BENCH_CPUS : "-"} 3 ${dir}/runs before=${outs(before)} after=${outs(dir)}`;
}

export function baselineText(u: Unit, lane: string) {
  return ` This unit records the baseline of the bench. Follow the design ${u.design} section ${u.section} and the bench method it names: the bench app is ${DIR}/bench${args.benchFrom ? `; when it does not exist yet, copy it from ${args.benchFrom}` : "; when it does not exist yet, make it as the design says"}, and it holds the scenarios that the design and ${DIR}/01-UNITS.md name. Run ${PINNED ? `BUILD_CPUS=${REST_CPUS} ` : ""}bash ${TOOL.benchBuild} ${wtOf(lane)} ${targetOf(lane)} ${ROOT}/bench/baseline ${DIR}/bench, then bash ${TOOL.benchRun} ${PINNED ? BENCH_CPUS : "-"} 3 ${ROOT}/bench/baseline/runs base=${outs(`${ROOT}/bench/baseline`)}. Write its "base" entry to ${ROOT}/bench/baseline/medians.json as {"<scenario>": {"median": n, "spread": n}} and the table to ${DIR}/measure-results-host.md. Keep ${outs(`${ROOT}/bench/baseline`, " and ")}: the later units are measured against them.`;
}

/**
 * The bench only measures: before the review of a commit against the baseline, and after a fix pass
 * that changed production code, against the build before the change, on the scenarios that the
 * change affects.
 */
export function benchPrompt(
  u: Unit,
  lane: string,
  dir: string,
  tag: string,
  prev: string | null | undefined,
) {
  return `Work in the worktree ${wtOf(lane)}. You measure the bench of unit ${u.id} (${tag}) of ${args.version}.
${readingText(readList("measurer", u.id), u.id)}
The bench app: ${DIR}/bench.
1. Build: ${PINNED ? `BUILD_CPUS=${REST_CPUS} ` : ""}bash ${TOOL.benchBuild} ${wtOf(lane)} ${targetOf(lane)} ${dir} ${DIR}/bench.
2. Measure against ${prev ? `the build before the change, ${prev} (its sha is in ${prev}/sha); this bench follows a fix pass` : `the baseline ${ROOT}/bench/baseline (${[...P.benchOutputs, "medians.json"].join(", ")})`}: ${benchCmd(dir, prev || `${ROOT}/bench/baseline`)}.
3. The results file: ${DIR}/measure-results-bench-${u.id}-${tag}.md.
Final reply: the schema (every scenario you kept with before, after, beforeSpread and afterSpread).`;
}

/**
 * Measures the bench of a unit and records the result.
 *
 * @param u - the unit
 * @param lane - the lane of the unit
 * @param tag - the name of the measurement
 * @param prev - the build before the change, or none to measure against the baseline
 * @returns the reply of the measurer with its build and its entry of the report, or null
 */
export async function benchMeasure(
  u: Unit,
  lane: string,
  tag: string,
  prev: string | null | undefined,
) {
  const dir = `${ROOT}/bench/${u.id}-${tag}`;
  const b = await benchExec(() =>
    call("sonnet", benchPrompt(u, lane, dir, tag, prev), {
      label: `bench ${u.id} ${tag}`,
      role: "measurer",
      schema: BENCH_SCHEMA,
      reads: readList("measurer", u.id),
      scope: u.id,
    }),
  );
  if (!b)
    await twoFailures({
      unit: u.id,
      lane,
      wt: wtOf(lane),
      phase: "Implement",
      design: u.design,
      what: `the bench ${tag} of ${u.id} gave no answer after its retry`,
    });
  if (!b || !b.ok) {
    report.bench.push({ unit: u.id, tag, note: b ? b.note : "the bench agent gave no answer" });
    return null;
  }
  const entry: {
    unit: string;
    tag: string;
    resultFile: string;
    scenarios: string[];
    adopted?: boolean;
  } = {
    unit: u.id,
    tag,
    resultFile: b.resultFile,
    scenarios: b.scenarios.map(
      (x) => `${x.name}: ${x.before} -> ${x.after} (spread ${x.beforeSpread} / ${x.afterSpread})`,
    ),
  };
  report.bench.push(entry);
  return { ...b, dir, entry };
}

/**
 * After a fold that changed production code the affected scenarios are measured again. A change
 * made for speed stays only when every affected scenario is faster than the code before the change
 * by more than its spread; otherwise the fixer restores the code before the change and the restored
 * code is measured again.
 *
 * @param u - the unit
 * @param lane - the lane of the unit
 * @param state - what the bench of the unit measured last
 * @param adopt - whether a change made for speed may stay
 * @returns the step that runs after a fold
 */
export function benchAfterFold(u: Unit, lane: string, state: BenchState, adopt: boolean) {
  return async (resolutions: Resolution[], ctx: FixSite): Promise<void> => {
    const changed = resolutions.filter((r) => r.resolution === "fixed" && r.productionChanged);
    if (!changed.length) return;
    const b = await benchMeasure(u, lane, `again${++state.n}`, state.dir);
    if (!b) return;
    state.dir = b.dir;
    state.file = b.resultFile;
    const speed = changed.filter((r) => r.speed);
    if (!adopt || !speed.length) return;
    const faster =
      b.scenarios.length > 0 && b.scenarios.every((x) => x.after < x.before - x.beforeSpread);
    b.entry.adopted = faster;
    if (faster) return;
    await fixPass(
      { ...ctx, tag: `${ctx.tag}-undo`, afterFold: benchAfterFold(u, lane, state, false) },
      speed.map((r) => ({
        id: `${r.id}/undo`,
        content: `Restore the code before the change you made for ${r.id}. It aimed at speed, and the scenarios it affects are not faster than the code before the change by more than the spread (${b.resultFile}). Keep the other fixes.`,
        evidence: b.resultFile,
        commit: "HEAD",
        score: 1,
        scoreReason: "the adoption rule of the bench",
      })),
    );
  };
}
