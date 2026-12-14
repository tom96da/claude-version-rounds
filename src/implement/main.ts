/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

import {
  UNITS_TOOL_SCHEMA,
  copyFor,
  feedbackFailures,
  readFailures,
  readUnconfirmed,
  run,
  runTool,
  UsageStop,
  startUsageWatch,
  usageStop,
} from "#core";

import { checkLoop, nextCheckSeq } from "./checks.ts";
import { cleanupLanes } from "./cleanup.ts";
import { BASE, DIR, P, REPO, ROOT, TOOLS } from "./config.ts";
import { args } from "./input.ts";
import {
  STAGE_WT,
  adoptPr,
  cleaned,
  coveredOf,
  held,
  sureIntegrate,
  prOutcome,
  stageOf,
} from "./integrate.ts";
import { laneRuns, refusedRewinds, schedule } from "./lanes.ts";
import { ONE_LANE, lanes, lineOf, plan, planWarnings } from "./plan.ts";
import { MOVING, errText, guardAtStart, recover, repairStage } from "./recovery.ts";
import { reviewStage } from "./review.ts";
import type { UnitToolOutput } from "./runner.ts";
import { unitCommit } from "./runner.ts";
import { GIT_SCHEMA, LOG_SCHEMA } from "./schemas.ts";
import {
  baseOf,
  bump,
  joined,
  madeLines,
  prStarted,
  records,
  report,
  runBase,
  until,
} from "./state.ts";
import type { Report } from "./state.ts";

/**
 * Takes the unit trailers out of the PR branches once the round is complete: every PR was built and
 * no lane stopped, so no later run has to find the units by them.
 *
 * @param integrated - the PRs that were built
 * @param head - the branch of the last of them
 * @param reviewed - whether the whole review ran on that branch and every PR branch passed after it
 */
async function removeMarks(integrated: Report["prs"], head: string | undefined, reviewed: boolean) {
  // the command for the user runs in the repository: the cleanup removes the stage worktree
  const command = `node ${TOOLS}/unit-commit.mjs strip ${REPO} ${head ?? ""}`;
  const input = { below: runBase(), branches: MOVING };
  const keep = (why: string) => {
    report.marks = {
      removed: false,
      note: head
        ? `the PR branches keep the Round-Unit trailers: ${why}. To remove them before a push: ${command} <<< '${JSON.stringify(input)}'`
        : `no PR branch was built, so there are no Round-Unit trailers to remove: ${why}`,
    };
  };
  if (!reviewed || integrated.length < plan.prs.length || report.stoppedLanes.length)
    return keep("the round is not complete");
  const v = await unitCommit("strip marks", "Whole review", `strip ${stageOf().wt} ${head}`, input);
  if (!v.ok) return keep(v.errors.join("; "));
  for (const p of integrated)
    if (p.integrated === true) for (const c of p.commits) c.sha = v.moved?.[c.sha!] ?? c.sha;
  report.marks = {
    removed: true,
    note: "the Round-Unit trailers were removed from the PR branches",
  };
}

/** Runs the round and returns its report; a week at its usage threshold ends it early, resumable. */
export async function main() {
  startUsageWatch();
  try {
    return await round();
  } catch (e) {
    if (e instanceof UsageStop) return { stopped: e.message, ...result() };
    throw e;
  }
}

async function round() {
  // 1. check the table
  phase("Setup");
  const tableCheck = await runTool(
    "check units.json",
    `node ${TOOLS}/check-units.mjs ${DIR}/units.json ${REPO}`,
    UNITS_TOOL_SCHEMA,
    "Setup",
  );
  if (!tableCheck || !tableCheck.ok) {
    return {
      started: false,
      reason: "units.json does not pass its check",
      errors: tableCheck ? tableCheck.errors : ["the check did not run"],
    };
  }

  // 2. worktrees
  phase("Setup");
  // the state that every recovery and integrator call is compared with
  await guardAtStart();

  // 3. the units, one chain per lane
  // a unit that is done (or resumes at a later step) has its commit on the lane, so the fork
  // branches it needs were joined by an earlier run: the join does not run again for it
  for (const u of plan.units) {
    if (!args.done?.[u.id]) continue;
    for (const n of u.needs) {
      const v = plan.units.find((x) => x.id === n);
      if (v && v.lane === u.lane && v.branch !== undefined) joined.add(lineOf(v));
    }
  }
  // a join may have run although the unit that joins did not finish: the input reads it from git
  for (const line of args.joined || []) joined.add(line);
  // the lines hold the commits of other lanes that an earlier run brought in (the input reads them
  // from git), so the first unit of a line does not integrate them again
  for (const [line, ids] of Object.entries(args.covered || {}))
    for (const id of ids) coveredOf(line).add(id);
  // the fork lines that an earlier run made are removed by the last cleanup like the others, and a
  // lane that was rebased starts its history from the commit it sits on
  for (const line of args.madeLines || []) madeLines.add(line);
  Object.assign(baseOf, args.baseOf || {});
  for (const [id, rec] of Object.entries(args.done || {})) {
    // a unit with a resume point is run again from that step, so it has no record yet
    if (rec.at) continue;
    records[id] = {
      unit: id,
      lane: rec.lane,
      sha: rec.sha,
      extra: rec.extra || "",
      ...(rec.subject ? { subject: rec.subject } : {}),
    };
  }
  phase("Implement");
  // with several lanes the PRs are integrated one after another, each when all of its units (in
  // the live plan) are done
  const chain = ONE_LANE
    ? null
    : (async () => {
        for (let i = 0; i < plan.prs.length; i++) {
          await until(() => plan.prs[i].units.every((id) => records[id]));
          const pr = plan.prs[i];
          const dp = args.donePrs?.[pr.id];
          if (dp && i < plan.prs.length - 1) {
            adoptPr(pr, i, dp.commits);
            bump();
            continue;
          }
          prStarted.add(pr.id);
          let ok: Awaited<ReturnType<typeof sureIntegrate>> = false;
          try {
            ok = await sureIntegrate(pr, i);
          } catch (e) {
            report.prs.push({
              pr: pr.id,
              branch: pr.branch,
              integrated: false,
              note: errText(e),
            });
          } finally {
            held.clear();
          }
          // a unit that waits for this PR branch goes on, or to the decision agent when the branch
          // was not built
          prOutcome[i] = ok === true ? "built" : "failed";
          bump();
          if (!ok) {
            // a PR is built on the one below it, so the PRs above a failed one are not built
            for (const [k, later] of plan.prs.slice(i + 1).entries()) {
              prOutcome[i + 1 + k] = "failed";
              report.prs.push({
                pr: later.id,
                branch: later.branch,
                integrated: false,
                note: `not built: ${pr.id} below it failed to integrate`,
              });
            }
            bump();
            break;
          }
        }
      })();
  await schedule();
  await Promise.all([...laneRuns, chain]);
  // the lanes ended on their own errors, and the worktrees stay as the resume needs them
  const stop = usageStop();
  if (stop) throw new UsageStop(stop);
  // with one lane, a PR that the lane did not reach is not built
  if (ONE_LANE)
    for (const pr of plan.prs)
      if (!report.prs.some((p) => p.pr === pr.id))
        report.prs.push({
          pr: pr.id,
          branch: pr.branch,
          integrated: false,
          note: "not built: the lane stopped before the last unit of this PR",
        });

  // 4. the whole version
  phase("Whole review");
  const integrated = report.prs.filter((p) => p.integrated === true);
  const chainNote = () =>
    `The PR branches form a chain: ${integrated.map((p) => `${p.branch} (${p.commits.map((c) => c.unit).join(", ")})`).join(" > ")}. After the fold put every PR branch back on the last commit of its own units.`;
  const lastPr = integrated.slice(-1)[0];
  // The whole stage works in the stage worktree of the last PR, so it runs only when its head is
  // the last PR branch (with one lane, a lane that stopped after it may hold commits that are in no
  // PR branch; its worktree stays as it is). With several lanes that worktree is detached at the
  // last PR branch first.
  let headCheck: UnitToolOutput = { ok: true, errors: [] };
  // the recovery role reads the feedback copy of the whole stage
  if (lastPr) await copyFor("whole", "Whole review");
  // a check of the whole stage that fails goes to the recovery role, and is made again
  let refusedAt = "";
  const sure = async <T extends { ok: boolean; errors: string[] }>(
    what: string,
    accepts: string,
    check: (tag: string) => Promise<T>,
  ) => {
    const first = await check("");
    // with one lane, a lane that stopped keeps commits that are in no PR branch: nobody is asked to
    // move its head. After a refused operation nobody is asked again.
    if (first.ok || refusedAt || (ONE_LANE && integrated.length < plan.prs.length)) return first;
    return repairStage(
      (errors) => ({
        event: "whole stage check",
        unit: "whole",
        lane: stageOf().lane,
        wt: stageOf().wt,
        phase: "Whole review",
        what: `${what}: ${errors.join("; ")}`,
        accepts,
      }),
      (again) => check(` ${again}`),
      first,
    ).catch((e: unknown) => {
      if (usageStop() || !errText(e).startsWith("refused:")) throw e;
      refusedAt = errText(e);
      return { ...first, errors: [...first.errors, refusedAt] };
    });
  };
  if (lastPr && !ONE_LANE) {
    const detached = await sure(
      `${STAGE_WT} could not be detached at ${lastPr.branch}`,
      `git switch --detach ${lastPr.branch} succeeds in this worktree.`,
      async (tag) => {
        const d = await run(
          "haiku",
          `Work in the worktree ${STAGE_WT}. Run git switch --detach ${lastPr.branch} and return ok true when it exits 0, otherwise ok false with its output as "note".`,
          { label: `head whole${tag}`, role: "runner", phase: "Whole review", schema: GIT_SCHEMA },
        );
        return { ok: !!d?.ok, errors: d?.ok ? [] : [d ? d.note : "no answer"] };
      },
    );
    if (!detached.ok) {
      headCheck = {
        ok: false,
        errors: [
          `${STAGE_WT} could not be detached at ${lastPr.branch}: ${detached.errors.join("; ")}`,
        ],
      };
      report.unresolved.push({
        stage: "whole",
        id: "(whole review)",
        content: "",
        reason: `the whole review and the final checks did not run: ${headCheck.errors.join("; ")}`,
      });
    }
  }
  if (lastPr && headCheck.ok) {
    const under = integrated.length > 1 ? integrated[integrated.length - 2].branch : BASE;
    const units = lastPr.commits.map((c) => ({ unit: c.unit, subject: c.message }));
    headCheck = await sure(
      `the head of the whole stage is not ${lastPr.branch}`,
      `HEAD of this worktree is ${lastPr.branch}, and ${under}..HEAD are exactly the commits of ${JSON.stringify(units)} in order.`,
      (tag) =>
        unitCommit(
          `point ${lastPr.pr} head${tag}`,
          "Whole review",
          `point ${STAGE_WT} ${lastPr.branch}`,
          {
            sha: lastPr.branch,
            below: under,
            atHead: true,
            units,
            standardsPaths: P.standardsCommitPaths,
          },
        ),
    );
    if (!headCheck.ok)
      report.unresolved.push({
        stage: "whole",
        id: "(whole review)",
        content: "",
        reason: `the whole review and the final checks did not run: ${headCheck.errors.join("; ")}`,
      });
  }
  // whether the whole review ran to its end and every PR branch passed its check after it
  let reviewed = true;
  if (lastPr && headCheck.ok) {
    const stage = stageOf();
    const review = async () => {
      await reviewStage({
        checkAfter: async () =>
          (
            await checkLoop(
              {
                foldNote: chainNote(),
                fb: "whole",
                id: `whole-o${nextCheckSeq()}`,
                branch: lastPr.branch,
                wt: stage.wt,
                target: stage.target,
                base: BASE,
                kind: "pr",
                phase: "Whole review",
              },
              [],
              "diagnose",
            )
          ).diagnosed,
        kind: "whole",
        fb: "whole",
        first: "fable",
        label: "whole",
        phase: "Whole review",
        design: [...new Set(plan.units.map((u) => u.design))].join(", "),
        wt: stage.wt,
        target: stage.target,
        base: BASE,
        diff: `the whole version: git diff ${BASE}..HEAD of this worktree, the PR branches ${integrated.map((p) => p.branch).join(" > ")}`,
        where: `The head is ${lastPr.branch}. A fixup may belong to a commit of an earlier PR.`,
        foldNote: `The PR branches form a chain: ${integrated.map((p) => `${p.branch} (${p.commits.map((c) => c.unit).join(", ")})`).join(" > ")}. After the fold put every PR branch back on the last commit of its own units.`,
      });
    };
    try {
      try {
        await review();
      } catch (e) {
        const msg = errText(e);
        if (usageStop() || msg.startsWith("refused:")) throw e;
        const asked = {
          event: "whole review error",
          unit: "whole",
          lane: stage.lane,
          wt: stage.wt,
          phase: "Whole review",
          what: `the whole review ended with: ${msg}. The script runs it again when you answer ok true`,
        };
        let r = await recover(asked);
        if (r && !r.ok) r = await recover(asked);
        if (!r?.ok) throw e;
        await review();
      }
    } catch (e) {
      reviewed = false;
      report.unresolved.push({
        stage: "whole",
        id: "(whole review)",
        content: "",
        reason: errText(e),
      });
    }
    // after the fold every PR branch still holds exactly the commits of its PR on the branch below
    {
      let below = BASE;
      for (const [i, p] of integrated.entries()) {
        const units = p.commits.map((c) => ({ unit: c.unit, old: c.sha, subject: c.message }));
        const under = below;
        const k = await sure(
          `after the whole review ${p.branch} does not hold the commits of ${p.pr}`,
          `${under}..${p.branch} are exactly the commits of ${JSON.stringify(units)} in order${i === integrated.length - 1 ? `, and HEAD is ${p.branch}` : ""}.`,
          (tag) =>
            unitCommit(
              `point ${p.pr} whole${tag}`,
              "Whole review",
              `point ${STAGE_WT} ${p.branch}`,
              {
                sha: p.branch,
                below: under,
                atHead: i === integrated.length - 1,
                folded: true,
                branches: MOVING,
                units,
                standardsPaths: P.standardsCommitPaths,
              },
            ),
        );
        for (const x of (k.ok && k.units) || []) {
          const c = p.commits.find((y) => y.unit === x.unit);
          if (c) Object.assign(c, { sha: x.new, message: x.subject || c.message });
        }
        if (!k.ok) reviewed = false;
        if (!k.ok)
          report.unresolved.push({
            stage: "chain",
            id: p.branch,
            content: "",
            reason: `after the whole review ${p.branch} does not hold exactly the commits of ${p.pr} on ${below}: ${k.errors.join("; ")}`,
          });
        below = p.branch;
      }
    }
    // the checks run once more over the whole version and fix nothing
    try {
      const fin = await checkLoop(
        {
          id: "final",
          fb: "whole",
          branch: lastPr.branch,
          wt: stage.wt,
          target: stage.target,
          base: BASE,
          kind: "pr",
          phase: "Whole review",
        },
        [],
        "none",
      );
      report.final = { branch: lastPr.branch, red: fin.red, green: fin.red.length === 0 };
    } catch (e) {
      report.final = {
        branch: lastPr.branch,
        red: [{ step: "final", exit: 1, command: errText(e) }],
        green: false,
      };
    }
    await removeMarks(integrated, lastPr.branch, reviewed);
    // the commits as they are on the PR branches now, after every fold
    try {
      const log = await run(
        "haiku",
        `Work in ${REPO}. Read only. For each branch of this chain, in order, run git log --reverse --format=%H%x09%B%x1e <below>..<branch> (<below> is main for the first branch, then the branch before it) and return the commits of every branch (sha, full message): ${JSON.stringify(integrated.map((p) => p.branch))}.`,
        { label: "commit list", role: "runner", phase: "Whole review", schema: LOG_SCHEMA },
      );
      if (log) report.finalCommits = log.prs;
    } catch (e) {
      report.unresolved.push({
        stage: "commit list",
        id: "(list)",
        content: "",
        reason: errText(e),
      });
    }
  }

  // a round that ends short of the whole review keeps the trailers, and says so
  if (!report.marks) await removeMarks(integrated, lastPr?.branch, false);

  // 5. cleanup
  phase("Cleanup");
  try {
    await cleanupLanes(
      [...lanes, ...madeLines].filter((l) => !cleaned.has(l)),
      lastPr ? lastPr.branch : "main",
      true,
      new Set(integrated.flatMap((p) => p.commits.map((c) => c.unit))),
    );
  } catch (e) {
    report.kept.push({
      name: "cleanup",
      place: ROOT,
      reason: errText(e),
    });
  }

  return result();
}

/** The report of the round, as it stands. */
function result() {
  return {
    version: args.version,
    // the operations of the refused list that the guard found, then every call of the recovery role
    // with its actions
    refusedOperations: report.refused,
    recovery: report.recovery,
    // the features that the decision agent found technically impossible, on a verified basis
    impossible: report.impossible,
    // the changes of the live plan, and the warnings of their checks and of the lane queue
    planChanges: report.planChanges,
    planWarnings,
    // the rewinds refused because their range was rewound twice already; each stopped its lane
    refusedRewinds,
    final: report.final,
    prs: report.prs,
    commits: report.finalCommits.length ? report.finalCommits : report.commits,
    // decisions
    judgments: report.judgments,
    // every decision the user reads afterwards, with its reasons (provisional, important kind,
    // approval no)
    reportAfterwards: report.reportAfterwards,
    proposedStandards: report.proposedStandards,
    escalatedDecisions: report.decisions.filter((d) => d.id !== "(claim)"),
    claimDecisions: report.decisions.filter((d) => d.id === "(claim)"),
    consultations: report.consultations,
    needsMac: report.needsMac,
    needsSpecs: report.needsSpecs,
    designDeviations: report.designDeviations,
    suggestions: report.suggestions,
    // failures the run went on from
    failures: report.failures,
    leftOutTests: report.leftOutTests,
    leftOutParts: report.leftOutParts,
    suppressions: report.suppressions,
    advice: { count: report.advice.length, records: report.advice },
    stoppedLanes: report.stoppedLanes,
    // whether the unit trailers are still on the PR branches
    marks: report.marks,
    disk: report.disk,
    bench: report.bench,
    skippedUnits: report.skipped,
    skippedByDecision: report.consultations.filter((c) => c.choice === "skip"),
    // how the dependents of a skipped unit went on (continue with a skip notice, defer, skip too)
    cascade: report.cascade,
    unresolved: report.unresolved,
    rejectedWithEvidence: report.rejected,
    failedUnits: report.failedUnits,
    blockedUnits: report.blocked,
    deviations: report.deviations,
    undeclaredDeviations: report.undeclared,
    unstableSteps: report.unstable,
    stepWarnings: report.stepWarnings,
    kept: report.kept,
    // the feedback copies that were not made; their agents read an older copy or none
    feedbackFailures,
    readFailures: readFailures.map((x) => ({ label: x.label, reasons: x.reasons })),
    readUnconfirmed: readUnconfirmed.map((x) => ({ label: x.label, reason: x.reason })),
  };
}
