// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { call, run } from "#core";

import { advise } from "./advice.ts";
import { CHECK_ROUNDS, EXPECTED_STEPS, OUT, P, PINNED, REPO, REST_CPUS, TOOL } from "./config.ts";
import { fixPass, settle } from "./fix.ts";
import type { ReviewFinding } from "./fix.ts";
import { heavy } from "./heavy.ts";
import { readList, readingText } from "./reading.ts";
import { twoFailures } from "./recovery.ts";
import { askClaim } from "./review.ts";
import { REVIEW_SCHEMA, STEPS_SCHEMA } from "./schemas.ts";
import { report } from "./state.ts";

/** One step of the whole-repo checks. */
export interface Step {
  /** The name of the step. */
  step: string;
  /** Its exit code. */
  exit: number;
  /** The warnings it printed. */
  warnings?: number;
  /** Its command. */
  command: string;
}

/** A branch whose whole-repo checks run. */
export interface CheckSite {
  /** The id of the PR or the stage. */
  id: string;
  /** The branch. */
  branch: string;
  /** The worktree. */
  wt: string;
  /** The build directory. */
  target: string;
  /** The commit the branch starts from. */
  base: string;
  /** A commit, a PR or the whole version. */
  kind?: string;
  /** The phase of the calls. */
  phase?: string;
  /** The design of the place. */
  design?: string;
  /** The rounds of check and fix. */
  rounds?: number;
  /** The key of the feedback copy. */
  fb: string;
  /** The lane, none for the whole version. */
  lane?: string;
  /** What a fold also has to keep. */
  foldNote?: string;
}

/** The number of the last checks run that a review started. */
export let checkSeq = 0;

/** The number of the next checks run. */
export function nextCheckSeq() {
  return ++checkSeq;
}

/**
 * Has a runner run the whole-repo checks of a site and reads the steps from their summary. A step
 * that the summary lacks counts as failed.
 *
 * @param label - the name of the run
 * @param only - the steps of a rerun, or null for all
 * @param site - the branch whose checks run
 * @returns the steps, or null when the runner gave no answer
 */
export async function checkSteps(label: string, only: string[] | null, site: CheckSite) {
  // the checks of a unit run the steps that the project names for a unit, a rerun only its failed
  // ones; a PR and the whole version run them all
  const scope =
    only ?? (site.kind === "commit" && P.unitCheckSteps?.length ? P.unitCheckSteps : null);
  const env = `BASE_REF=${site.base} ` + (scope ? `ONLY="${scope.join(" ")}" ` : "");
  const prompt = `Work in ${REPO}. First delete ${OUT}/${label}.out (rm -f), so that no old DONE line is left. Run the whole-repo checks of the worktree ${site.wt}${only ? " (only the steps " + only.join(", ") + ", a rerun; first wait 60 seconds with sleep 60, a failure may come from the machine)" : ""}: start \`${env}${PINNED ? `taskset -c ${REST_CPUS} ` : ""}bash ${TOOL.checks} ${site.wt} ${site.target} ${OUT} ${label}\` as a detached process that survives the end of your own turn (\`setsid nohup <the command> >/dev/null 2>&1 &\`). Then wait with \`for i in $(seq 1 27); do grep -q '^DONE' ${OUT}/${label}.out && break; sleep 20; done\`. When the line DONE has not come after the wait, return what the file holds. Return the whole text of ${OUT}/${label}.out, unchanged, as "summary". You judge nothing and edit nothing.`;
  const r = await heavy(() =>
    run("haiku", prompt, {
      label: `checks ${label}`,
      role: "runner",
      exec: true,
      phase: "Check",
      schema: STEPS_SCHEMA,
    }),
  );
  if (!r) return null;
  let text = String(r.summary || "");
  // a run that has no DONE line yet is waited for by another agent (a wait is about 9 minutes), at
  // most six times
  for (let i = 0; i < 6 && !/^DONE\s*$/m.test(text); i++) {
    const w = await run(
      "haiku",
      `Work in ${REPO}. A check run writes ${OUT}/${label}.out and ends it with the line DONE. Wait for that line with \`for i in $(seq 1 27); do grep -q '^DONE' ${OUT}/${label}.out && break; sleep 20; done\` and return the whole text of the file, unchanged, as "summary". Edit nothing.`,
      { label: `wait ${label} ${i + 1}`, role: "runner", phase: "Check", schema: STEPS_SCHEMA },
    );
    if (w && w.summary) text = String(w.summary);
  }
  const parsed: Required<Step>[] = [];
  for (const line of text.split("\n")) {
    const m = line.match(/^step\s+(\S+)\s+exit=(\d+)\s+warnings=(\d+)\s*:\s*(.*)$/);
    if (m) parsed.push({ step: m[1], exit: Number(m[2]), warnings: Number(m[3]), command: m[4] });
  }
  // a step with warnings passes and is reported, in a rerun too
  for (const x of parsed)
    if (x.exit === 0 && x.warnings > 0)
      report.stepWarnings.push({ pr: site.id, step: x.step, lines: x.warnings });
  const want = scope || EXPECTED_STEPS;
  const have = new Set(parsed.map((x) => x.step));
  const missing = want
    .filter((x) => !have.has(x))
    .map((x) => ({ step: x, exit: 1, warnings: 0, command: "(missing from the summary)" }));
  return { steps: parsed.concat(missing) };
}

/**
 * Runs the whole-repo checks of a site in one of three modes. "fix" settles the formatting, checks,
 * diagnoses and fixes (at most site.rounds rounds); "diagnose" does the same once and returns the
 * findings without fixing them; "none" only checks, with the rerun of a failed step.
 *
 * @param site - the branch whose checks run
 * @param inherited - the steps that already failed in the PR below, or null
 * @param mode - "fix", "diagnose" or "none"
 * @returns the steps that stay red and the findings of the diagnoser
 */
export async function checkLoop(site: CheckSite, inherited: Step[] | null, mode = "fix") {
  const rounds = site.rounds || CHECK_ROUNDS;
  let red: Step[] = [];
  let diagnosed: ReviewFinding[] = [];
  for (let round = 1; round <= rounds; round++) {
    const label = `${site.id}-c${round}`;
    if (mode !== "none") {
      const st = await settle(
        {
          wt: site.wt,
          base: site.base,
          label: site.id,
          phase: site.phase,
          tag: `r${round}`,
          foldNote: site.foldNote,
          target: site.target,
          fb: site.fb,
          lane: site.lane,
        },
        true,
      );
      if (!st || !st.ok)
        report.unresolved.push({
          stage: `${site.id} checks`,
          id: "(settle)",
          content: "",
          reason: `the settling of the formatting left paths: ${st ? (st.detail || []).join(", ") : "no answer"}`,
        });
    }
    const first = await checkSteps(label, null, site);
    if (!first)
      return {
        red: [{ step: "checks", exit: 1, command: "the checker gave no answer" }],
        diagnosed,
      };
    let failed = first.steps.filter((x) => x.exit !== 0);
    if (!failed.length) return { red: [], diagnosed };
    const again = await checkSteps(
      `${label}-rerun`,
      failed.map((x) => x.step),
      site,
    );
    const stillFailing = again ? again.steps.filter((x) => x.exit !== 0) : failed;
    for (const x of failed)
      if (!stillFailing.find((y) => y.step === x.step))
        report.unstable.push({ pr: site.id, step: x.step, command: x.command });
    failed = stillFailing;
    if (!failed.length) return { red: [], diagnosed };
    red = failed;
    if (mode === "none") return { red, diagnosed };
    const diag = await call(
      "sonnet",
      `Work in the worktree ${site.wt}. You diagnose a failed check of the branch ${site.branch}. Failed steps (they failed twice): ${JSON.stringify(failed)}. The logs are ${OUT}/${label}-<step>.log (a step that is missing from the summary has no log: its summary file is ${OUT}/${label}.out). ${inherited && inherited.length ? "These steps already failed in the PR below, for their own reason: " + JSON.stringify(inherited) + "." : ""}
${readingText(readList("diagnoser", site.fb), site.fb)}
The commits of this branch: git log ${site.base}..HEAD.
Final reply: the schema.`,
      {
        label: `diagnose ${label}`,
        role: "diagnoser",
        schema: REVIEW_SCHEMA,
        agentType: "Explore",
        reads: readList("diagnoser", site.fb),
        scope: site.fb,
      },
    );
    if (!diag) {
      await twoFailures({
        unit: site.fb,
        lane: site.lane,
        wt: site.wt,
        phase: site.phase,
        design: site.design,
        what: `the diagnoser of ${label} gave no answer after its retry`,
      });
      return { red, diagnosed };
    }
    const claimFindings: ReviewFinding[] = [];
    for (const [i, claim] of diag.unmeasured.entries()) {
      const f = await askClaim(
        { label: `${site.id} checks`, design: site.design, fb: site.fb },
        claim,
        `${site.id}/check${round}/claim${i + 1}`,
      );
      if (f) claimFindings.push(f);
    }
    const findings: ReviewFinding[] = [
      ...[...diag.production, ...diag.other].map((f) => ({
        ...f,
        id: `${site.id}/check${round}/${f.id}`,
      })),
      ...claimFindings,
    ];
    if (!findings.length) {
      // the diagnoser found no cause, so the adviser reads the logs and its advice goes to the
      // fixer as a finding
      const a = await advise(
        `${site.id} checks`,
        site.wt,
        "diagnosis",
        `The steps ${failed.map((x) => x.step).join(", ")} of the branch ${site.branch} fail twice and the diagnoser found no cause. What is the cause and how is it fixed?`,
        `The logs: ${OUT}/${label}-<step>.log and ${OUT}/${label}.out. The steps: ${JSON.stringify(failed)}.`,
        site.fb,
      );
      if (!a) return { red, diagnosed };
      findings.push({
        id: `${site.id}/check${round}/advice`,
        kind: "finding",
        content: `The steps ${failed.map((x) => x.step).join(", ")} fail and the diagnoser found no cause. The adviser advises: ${a.advice}`,
        evidence: a.basis,
        commit: "HEAD",
        score: 7,
        scoreReason: "a check that fails (anchor 7-8)",
      });
    }
    diagnosed = diagnosed.concat(findings);
    if (mode === "diagnose") return { red, diagnosed };
    await fixPass(
      {
        kind: site.kind || "pr",
        fb: site.fb,
        lane: site.lane,
        label: `${site.id} checks`,
        tag: `check${round}`,
        phase: site.phase || "Integrate",
        wt: site.wt,
        target: site.target,
        base: site.base,
        design: site.design,
        where: `You fix failures of the whole-repo checks on branch ${site.branch}.`,
      },
      findings,
    );
  }
  if (mode === "fix" && diagnosed.length) {
    // the fix of the last round is checked once more, with the rerun of a failed step
    const label = `${site.id}-cend`;
    const last = await checkSteps(label, null, site);
    if (last) {
      let failed = last.steps.filter((x) => x.exit !== 0);
      if (failed.length) {
        const again = await checkSteps(
          `${label}-rerun`,
          failed.map((x) => x.step),
          site,
        );
        failed = again ? again.steps.filter((x) => x.exit !== 0) : failed;
      }
      red = failed;
    }
  }
  return { red, diagnosed };
}
