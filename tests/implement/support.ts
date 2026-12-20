// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { deciderAppends, verifyOutput } from "../support/ledger.ts";
import type { LedgerInput } from "../support/ledger.ts";
import { Runtime, withOwnCheck } from "../support/runtime.ts";
import type { Call, Reply, Rule } from "../support/runtime.ts";

/** A unit of the units table. */
export interface Unit {
  id: string;
  design: string;
  section: string;
  model: string;
  lane: string;
  needs: string[];
  after?: string[];
  kind: string;
  title: string;
  files: string[];
  checks: string[];
  measureRequests: string[];
  branch?: string;
  batch?: string;
}

/** The units table of a run. */
export interface Table {
  version: string;
  prs: Array<{ id: string; branch: string; units: string[] }>;
  units: Unit[];
}

/** The input of the implementation round, as the checks read it. */
export interface ImplementArgs {
  version: string;
  root: string;
  outDir: string;
  flowDir: string;
  toolsDir: string;
  goal: string;
  nonce?: string;
  ledger?: string;
  maxAgents?: number;
  maxExec?: number;
  maxOpus?: number;
  designs: Array<{ file: string; chapter: string }>;
  rules: { common: string[]; roles: Record<string, string[]> };
  project: {
    runDirPrefix: string;
    checkSteps: string[];
    maxOpus?: number;
    base?: string;
    maxLanes?: number;
    maxUnits?: number;
    maxHeavy?: number;
    minFreeGB?: number;
    cleanTarget?: string;
    benchAlone?: boolean;
    tools: { checks: string };
  };
  [key: string]: unknown;
}

/** The result of the implementation round, as the checks read it. */
export interface ImplementResult {
  prs: Array<{ pr: string; integrated: boolean; note?: string }>;
  unresolved: Array<{ id?: string; stage: string; reason: string }>;
  failedUnits: Array<{ unit: string; reason: string }>;
  blockedUnits: Array<{ unit: string }>;
  stoppedLanes: Array<{ lane: string; unit: string; reason: string }>;
  judgments: Array<{ kind: string; recorded: string; decision: string; quotes: string[] }>;
  reportAfterwards: Array<{
    kind: string;
    reportAfterwards: string[];
    unit?: string;
    decision?: string;
    unverified?: boolean;
  }>;
  impossible: Array<{ units: string[] }>;
  advice: { count: number; records: unknown[] };
  final?: { green: boolean } | null;
  stepWarnings?: Array<{ pr: string; step: string; lines: number }>;
  cascade: Array<{
    unit: string;
    way: string;
    by?: string;
    skipped: string;
    after?: string;
    notice?: string;
  }>;
  skippedByDecision: Array<{ unit: string }>;
  recovery: Array<{ event: string; unit?: string }>;
  planWarnings: Array<{ warning: string }>;
  planChanges?: Array<{ change: string[] }>;
  refusedRewinds?: Array<{ range: string[] }>;
  readUnconfirmed?: Array<{ label: string; reason: string }>;
  readFailures: Array<{ label: string; reasons: string[] }>;
  failures: Array<{ stage: string; what: string; test?: string }>;
  consultations: Array<{ unit: string; what: string }>;
  designDeviations: Array<{ accepted: boolean }>;
  suggestions: Array<{ state: string }>;
  rejectedWithEvidence: unknown[];
  leftOutParts: unknown[];
  leftOutTests: unknown[];
  proposedStandards: unknown[];
  suppressions: unknown[];
  refusedOperations: Array<{ errors: string[] }>;
  bench: Array<{ unit: string; tag: string; adopted?: boolean }>;
  kept: Array<{ name: string }>;
  disk: Array<{
    at: string;
    freeBefore: number;
    freeAfter: number;
    removedBytes: number;
    removed: string[];
    kept: string[];
    errors: string[];
  }>;
  commits: unknown[];
  feedbackFailures?: Array<{ key: string; reason: string }>;
  [key: string]: unknown;
}

/** A plan file that a plan runner wrote and checked. */
export interface PlanCheck {
  label: string;
  plan: Table | null;
}

/** A finished run of the implementation round. */
export interface ImplementRun {
  rt: Runtime;
  calls: Call[];
  out: ImplementResult | null;
  error: Error | null;
  /** The result of the first run when the scenario runs twice. */
  first: ImplementResult | null;
  args: ImplementArgs;
  table: Table;
  src: string;
  /** The output directory, the goal file and the flow directory, resolved against the root. */
  dir: string;
  goal: string;
  flow: string;
  /** The run directory of the version. */
  runDir: string;
  /** The chapter of the goal file for each design path. */
  chapters: Record<string, string>;
  /** The inputs of the appends to the decision record, by the label that made them. */
  ledgerInputs: Array<{ label: string; input: LedgerInput }>;
  /** The appends to the decision record. */
  appends: number;
  planChecks: PlanCheck[];
}

/** The places of a run, relative to its root where they are not absolute. */
export interface Places {
  root: string;
  outDir: string;
  flowDir: string;
  toolsDir: string;
  goal: string;
}

/** What the rules and hooks of a scenario can reach before and during the run. */
export interface ImplementContext {
  args: ImplementArgs;
  table: Table;
  /** The run directory of the version, inside the temporary directory of the test. */
  runDir: string;
  calls: Call[];
  /** Holds a reply until a condition of the run holds. */
  until: (holds: () => boolean) => Promise<void>;
}

/** A scenario: its table, its fake replies and what it sets on the input. */
export interface ImplementScenario {
  table?: Table;
  rules?: Rule[] | ((ctx: ImplementContext) => Rule[]);
  args?: Partial<ImplementArgs>;
  places?: Places;
  /** Changes the input after it is built. */
  edit?: (args: ImplementArgs) => void;
  /** Every basis that verify-basis.mjs checks fails. */
  unverified?: boolean;
  delay?: (call: Call) => number;
  /** Keys of the project file that the scenario sets. */
  project?: Record<string, unknown>;
  /** Runs before the first run. */
  before?: (ctx: ImplementContext) => Promise<void>;
  /** Runs between a first and a second run on the same runtime; without it the run is one. */
  between?: (ctx: ImplementContext, first: ImplementResult | null) => Promise<void>;
}

const exec = promisify(execFile);
const ROOT = path.resolve(import.meta.dir, "../..");
/** The root of the fake project. */
export const REPO = path.join(import.meta.dir, "fixtures");
const SRC = await readFile(path.join(ROOT, "plugin/workflows/implement.js"), "utf8");
const UNITS = await readFile(path.join(REPO, "units.json"), "utf8");

/**
 * Runs a bash command.
 *
 * @param cmd - the command
 * @param cwd - the directory it runs in
 * @returns its output without the trailing newline; it throws when the command fails
 */
export async function sh(cmd: string, cwd?: string): Promise<string> {
  return (await exec("bash", ["-c", cmd], { cwd })).stdout.trim();
}

/**
 * Runs a bash command and gives its output, also when it fails.
 *
 * @param cmd - the command
 * @returns its output
 */
export async function output(cmd: string): Promise<string> {
  try {
    return (await exec("bash", ["-c", cmd])).stdout;
  } catch (e) {
    return (e as { stdout?: string }).stdout ?? "";
  }
}

/** The temporary directories of the runs, removed by removeTemps. */
const temps: string[] = [];

/** Removes the temporary directories of the runs; each test file runs it after its tests. */
export async function removeTemps(): Promise<void> {
  await Promise.all(temps.splice(0).map((d) => rm(d, { recursive: true, force: true })));
}

/** A tool runner replies with the JSON of the last output line, or ok false with the output. */
export function toolReply(note: string): Reply {
  try {
    const v = JSON.parse(note.trim().split("\n").pop() ?? "") as Reply;
    return { ...v, errors: v.errors ?? [] };
  } catch {
    return { ok: false, notRun: true, errors: [note] };
  }
}

const heredoc = (prompt: string, tag: string): unknown =>
  JSON.parse(new RegExp(`<<'${tag}'\\n(.*)\\n${tag}`, "s").exec(prompt)?.[1] ?? "{}");

/** A decided answer of the fact form. */
/** The sha of the head before a unit, and of the parent of a resumed unit. */
export const HEAD0 = "a".repeat(40);
export const PARENT0 = "b".repeat(40);

export const DECIDED: Reply = {
  outcome: "decided",
  decision: "d",
  basis: "b",
  citations: [{ file: "std/dom.txt", line: 1, quote: "q" }],
  measurements: [],
  provisional: false,
  needsMac: false,
  importantKind: "",
  designChange: "",
  questionKind: "fact",
  approval: "",
  options: [],
  units: [],
  proposedStandard: "",
  measureRequests: [],
  codeChange: "",
};

const IMPL: Reply = {
  report: "",
  message: "feat: the unit",
  changedPaths: ["a"],
  outsideFiles: [],
  questions: [],
  commands: [],
};

/**
 * The dependents of a skip that a consultation lists.
 *
 * @param prompt - the prompt of the consultation
 * @returns the dependents
 */
export const dependentsOf = (prompt: string): Array<{ unit: string; direct?: boolean }> =>
  JSON.parse(
    /through needs \("direct": their needs name \S+\): (\[.*?\])\.\n/.exec(prompt)?.[1] ?? "[]",
  );

/**
 * The answer of a consultation: the fields of the scenario, and a way for every dependent when the
 * schema asks for them, skip by default.
 *
 * @param c - the call
 * @param fields - the answer of the scenario
 * @returns the reply
 */
export const consultAnswer = (c: Call, fields: Reply): Reply => ({
  reason: "r",
  basis: "b",
  leaveOut: "",
  citations: [],
  designChange: "",
  target: "",
  after: "",
  lane: "",
  pr: "",
  parts: [],
  addNeeds: [],
  repair: "",
  contains: [],
  ...fields,
  ...(c.opts.schema?.properties?.["dependents"]
    ? {
        dependents: dependentsOf(c.prompt).map((d) => ({
          unit: d.unit,
          way: "skip",
          missing: "",
          instead: "",
        })),
      }
    : {}),
});

/**
 * The replies of every call that a scenario does not answer.
 *
 * @param run - the state of the run that the replies write
 * @param run.dir - the output directory of the run
 * @param run.planDir - where the plan runner writes in place of the output directory
 * @param run.steps - the steps the checks of the project print
 * @param run.nextEntry - gives the id of the next entry of the decision record
 * @param run.ledgerInputs - the inputs of the appends
 * @param run.planChecks - the plan files written
 * @returns the rules
 */
function defaults(run: {
  dir: string;
  planDir: string;
  steps: string[];
  nextEntry: () => string;
  ledgerInputs: ImplementRun["ledgerInputs"];
  planChecks: PlanCheck[];
  unverified: boolean;
}): Rule[] {
  const id = (c: Call) => c.label.split(" ")[1] ?? "";
  const summary = (steps: string[]) => ({
    summary: `${steps.map((s) => `step ${s} exit=0 warnings=0 : c`).join("\n")}\nDONE`,
  });
  return [
    { on: /^check units\.json$/, reply: { ok: true, errors: [], warnings: [] } },
    { on: /^(feedback|notice|advicelog|baseline check|worktree)/, reply: { ok: true, note: "" } },
    { on: /^head /, reply: { ok: true, sha: HEAD0, note: "" } },
    { on: /^resume /, reply: { ok: true, sha: PARENT0, note: "", detail: ["a.rs"] } },
    {
      on: /^guard start$/,
      reply: {
        ok: true,
        snapshot: { branches: { main: "m0" }, worktrees: [], remote: "r" },
        errors: [],
      },
    },
    { on: /^(guard|history) /, reply: { ok: true, errors: [] } },
    {
      on: /^record /,
      reply: (c) => ({
        ok: true,
        sha: `sha-${id(c)}`,
        subject: `msg ${id(c)}`,
        files: [],
        errors: [],
      }),
    },
    {
      on: /^clean /,
      reply: {
        ok: true,
        stop: false,
        message: "",
        freeBefore: 1,
        freeAfter: 1,
        removedBytes: 0,
        removed: [],
        kept: [],
        errors: [],
      },
    },
    {
      // the check of the live plan runs for real, on a plan file in a directory of the test
      on: /^plan /,
      reply: async (c) => {
        const cmd = c.prompt
          .slice(c.prompt.indexOf("\ncat > ") + 1)
          .replaceAll(`${run.dir}/units.run`, `${run.planDir}/units.run`);
        const note = await output(cmd);
        const plan = await readFile(`${run.planDir}/units.run.json`, "utf8").then(
          (t) => JSON.parse(t) as Table,
          () => null,
        );
        run.planChecks.push({ label: c.label, plan });
        return toolReply(note);
      },
    },
    {
      on: /^consult /,
      reply: (c) => {
        const en = c.opts.schema?.properties?.["choice"]?.enum ?? [];
        return consultAnswer(c, { choice: en.includes("skip") ? "skip" : en[0] });
      },
    },
    // a stop stays a stop unless a test says that the recovery role finds a way
    {
      on: /^recover \S+ last-chance$/,
      reply: { ok: false, actions: [], consult: "", note: "no way" },
    },
    {
      on: /^recover /,
      reply: {
        ok: true,
        actions: [
          {
            what: "checked the worktree and the head",
            why: "the event",
            check: "clean, at the recorded sha",
          },
        ],
        consult: "",
        note: "",
      },
    },
    { on: /^advise /, reply: { advice: "do x", basis: "f:1" } },
    {
      on: /^leaveout /,
      reply: (c) => {
        const tests = c.label.endsWith("tests");
        return {
          ok: true,
          note: "n",
          patch: tests ? "p.patch" : "",
          leftOut: tests ? [{ test: "t1", cause: "c" }] : [],
          existing: tests ? [{ test: "t0", step: "6" }] : [],
        };
      },
    },
    {
      on: /^diagnose /,
      reply: { report: "", production: [], other: [], previous: [], unmeasured: [] },
    },
    { on: /^impl /, reply: IMPL },
    {
      on: /^commit list/,
      reply: { prs: [{ branch: "b", commits: [{ sha: "s", message: "m" }] }] },
    },
    {
      on: /^commit /,
      reply: (c) => ({
        ok: true,
        sha: `sha-${c.label.slice(7).replace(/ by agent.*/, "")}`,
        message: `msg ${c.label}`,
        headMoved: false,
        deviations: [],
        undeclared: [],
      }),
    },
    { on: /^tip /, reply: (c) => ({ ok: true, note: `tip-${c.label.slice(4)}`, detail: [] }) },
    {
      // the new shas the script gives, or the old ones when it reads them; a missing new sha fails
      on: /^remap /,
      reply: (c) => {
        const inp = heredoc(c.prompt, "UNIT_JSON") as {
          units: Array<{ unit: string; old: string; new?: string }>;
          below: unknown;
        };
        const miss = inp.units.filter((u) => u.new === "");
        return {
          ok: !miss.length,
          units: inp.units.map((u) => ({ unit: u.unit, old: u.old, new: u.new ?? u.old })),
          below: inp.below,
          errors: miss.map((u) => `${u.unit}: no new sha`),
        };
      },
    },
    { on: /^point /, reply: { ok: true, sha: "sha-point", errors: [] } },
    { on: /^strip /, reply: { ok: true, moved: {}, errors: [] } },
    { on: /^keep /, reply: { ok: true, note: "" } },
    {
      // the commits of a batch as the implementer made them: one for each unit, in order
      on: /^batch /,
      reply: (c) => {
        const inp = heredoc(c.prompt, "UNIT_JSON") as { batch: Array<{ unit: string }> };
        return {
          ok: true,
          sha: `sha-${inp.batch.at(-1)?.unit}`,
          units: inp.batch.map((b) => ({
            unit: b.unit,
            new: `sha-${b.unit}`,
            subject: `msg ${b.unit}`,
          })),
          errors: [],
        };
      },
    },
    { on: /^format /, reply: { ok: true, note: "" } },
    {
      // an ok verify names the commit of every unit of the line, as the tool does
      on: /^verify /,
      reply: (c) => {
        const inp = heredoc(c.prompt, "UNIT_JSON") as { units?: { unit: string; old: string }[] };
        return {
          ok: true,
          units: (inp.units ?? []).map((u) => ({ unit: u.unit, new: u.old })),
          holds: [],
          errors: [],
        };
      },
    },
    {
      on: /^review /,
      reply: { report: "", production: [], other: [], previous: [], unmeasured: [] },
    },
    {
      on: /^fix /,
      reply: (c) => ({
        resolutions: [
          ...new Set([...c.prompt.matchAll(/"id":"([^"]+)"/g)].map((m) => m[1] ?? "")),
        ].map((x) => ({
          id: x,
          resolution: "fixed",
          productionChanged: true,
          speed: false,
          evidence: "ok",
        })),
        changesByCommit: [{ commit: "x", paths: ["p"] }],
        outsideFiles: [],
        questions: [],
      }),
    },
    { on: /^fixup /, reply: { ok: true, note: "" } },
    {
      on: /^integrate /,
      reply: (c) => ({
        ok: true,
        commits: [...c.prompt.matchAll(/\{"unit":"([^"]+)","sha":"([^"]+)"\}/g)].map((m) => ({
          unit: m[1],
          old: m[2],
          new: `${m[2]}'`,
        })),
        conflicts: [],
        unsolved: "",
        note: "",
      }),
    },
    { on: /^checks /, reply: (c) => summary(c.label.includes("rerun") ? [] : run.steps) },
    { on: /^settle /, reply: { ok: true, note: "", detail: [] } },
    {
      on: /^cleanup evidence/,
      reply: (c) => ({
        lanes: (JSON.parse(/in (\[.*?\]) \(worktree/.exec(c.prompt)?.[1] ?? "[]") as string[]).map(
          (name) => ({
            name,
            status: "",
            cherry: "- c1",
          }),
        ),
      }),
    },
    { on: /^cleanup remove/, reply: { removed: [], kept: [], evidence: [] } },
    {
      on: /^bench /,
      reply: {
        ok: true,
        resultFile: "f",
        scenarios: [
          { name: "list-create", before: 10, after: 10, beforeSpread: 0.1, afterSpread: 0.1 },
        ],
        note: "",
      },
    },
    { on: /^discard /, reply: { ok: true, note: "/tmp/x.patch" } },
    { on: /^restore /, reply: { ok: true, note: "", detail: [] } },
    { on: /^wait /, reply: () => summary(run.steps) },
    {
      on: /^audit /,
      reply: {
        confirmed: false,
        summary: "audit summary",
        evidence: "e",
        change: "add request_animation_frame",
        resultFile: "f",
      },
    },
    { on: /^measure/, reply: { resultFile: "f", answered: 1, failed: [], needsMac: [] } },
    { on: /^decide/, reply: DECIDED },
    {
      // the runner returns the output of verify-basis.mjs on the basis in its prompt; a basis
      // without items holds here, so a runner needs no citation
      on: /^ledger/,
      reply: (c) => {
        const input = heredoc(c.prompt, "BASIS_JSON") as LedgerInput;
        run.ledgerInputs.push({ label: c.label, input });
        const v = verifyOutput(
          { citations: input.citations ?? [], measurements: input.measurements ?? [] },
          run.nextEntry(),
        );
        if (run.unverified) return { ...v, ok: false };
        return v.items?.length ? v : { ...v, ok: true };
      },
    },
  ];
}

/**
 * Runs the implementation round on a units table of the fixture project, with a temporary
 * directory of its own for the run directory and the files the runners write.
 *
 * @param scenario - the table, fake replies and input of the scenario
 * @returns the run
 */
export async function runImplement(scenario: ImplementScenario = {}): Promise<ImplementRun> {
  const table = scenario.table ?? (JSON.parse(UNITS) as Table);
  const tmp = await mkdtemp(path.join(tmpdir(), "rounds-implement-"));
  temps.push(tmp);
  // the rules of every role, merged as the skill does
  const argsFile = path.join(tmp, "args.json");
  await writeFile(
    argsFile,
    JSON.stringify({ ...table, root: REPO, rulesFile: "rules.json", projectFile: "project.json" }),
  );
  const merged = JSON.parse(
    (await exec("node", [path.join(ROOT, "plugin/tools/merge-args.mjs"), "--impl", argsFile]))
      .stdout,
  ) as ImplementArgs;
  merged.project.runDirPrefix = `${tmp}/run-`;
  Object.assign(merged.project, scenario.project);
  const places = scenario.places ?? {
    root: REPO,
    outDir: `out/${table.version}`,
    flowDir: path.join(ROOT, "plugin/skills/implement"),
    toolsDir: path.join(ROOT, "plugin/tools"),
    goal: `out/${table.version}/GOAL.md`,
  };
  const inRoot = (p: string) => (p.startsWith("/") ? p : `${places.root}/${p}`);
  const dir = inRoot(places.outDir);
  const designPaths = [...new Set(table.units.map((u) => u.design))];
  const chapters = Object.fromEntries(
    designPaths.map((p, i) => [
      p,
      `${String.fromCharCode(65 + i)}: the design ${path.basename(p)}`,
    ]),
  );
  const designFile = (p: string) => {
    const r = path.relative(dir, inRoot(p));
    return r.startsWith("..") ? inRoot(p) : r;
  };
  const args: ImplementArgs = {
    ...merged,
    ...places,
    ...(scenario.places ? {} : { ledger: "/tmp/none.md" }),
    nonce: "run nonce",
    // the usage watch runs in the tests of its own
    usageThreshold: 0,
    usageWeekThreshold: 0,
    designs: designPaths.map((p) => ({ file: designFile(p), chapter: chapters[p] ?? "" })),
    ...scenario.args,
  };
  scenario.edit?.(args);
  let appends = 0;
  const ledgerInputs: ImplementRun["ledgerInputs"] = [];
  const planChecks: PlanCheck[] = [];
  const nextEntry = () => `D${++appends}`;
  const unverified = !!scenario.unverified;
  const calls: Call[] = [];
  const ctx: ImplementContext = {
    args,
    table,
    runDir: `${merged.project.runDirPrefix}${table.version.replace(/\./g, "")}`,
    calls,
    until: (holds) => rt.until(holds),
  };
  const own = typeof scenario.rules === "function" ? scenario.rules(ctx) : (scenario.rules ?? []);
  const rt: Runtime = new Runtime({
    rules: [
      ...own,
      ...defaults({
        dir,
        planDir: tmp,
        steps: merged.project.checkSteps,
        nextEntry,
        ledgerInputs,
        planChecks,
        unverified,
      }),
    ],
    calls,
    delay: scenario.delay,
    finish: (r, c) => {
      const reply = withOwnCheck(c.prompt, r);
      // the decision agent appends its own decision when its prompt tells it to
      if (!c.label.startsWith("decide ")) return reply;
      const a = deciderAppends(c.prompt, reply, nextEntry);
      if (!a.input || !a.reply) return a.reply;
      ledgerInputs.push({ label: c.label, input: a.input });
      return unverified
        ? { ...a.reply, ledger: { ...a.reply.ledger, ok: false, errors: [] } }
        : a.reply;
    },
  });
  await scenario.before?.(ctx);
  let first: ImplementResult | null = null;
  let result = await rt.run<ImplementResult>(SRC, args);
  if (scenario.between) {
    first = result.out;
    await scenario.between(ctx, first);
    result = await rt.run<ImplementResult>(SRC, args);
  }
  return {
    rt,
    calls: rt.calls,
    out: result.out,
    error: result.error,
    first,
    args,
    table,
    src: SRC,
    dir,
    goal: inRoot(places.goal),
    flow: inRoot(places.flowDir),
    runDir: ctx.runDir,
    chapters,
    ledgerInputs,
    appends,
    planChecks,
  };
}
