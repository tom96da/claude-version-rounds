// Mock harness of workflows/design.js: fake agents answer from a scenario, the trace and the checks go to stdout.
// usage: node mock-dr.mjs <scenario> [designs.json]   (node mock-dr.mjs list prints the scenarios)
// Label convention the checks read: "write X ...", "review X r<N> <model>", "fix X ...", "apply measure X ...",
// "whole review fable", "fix units.json <i>" (edits U). N is the round of design X.
import fs from "node:fs";
import path from "node:path";

import { deciderAppends, verifyOutput } from "../ledger-mock.mjs";
import { extraChecks } from "./mock-dr-checks.mjs";

// a decision of the decision agent with one citation that verifies (the harness fills a missing boolean with true)
const DECIDED = {
  outcome: "decided",
  decision: "decided by the rules",
  basis: "RULES.md:1",
  citations: [{ file: "RULES.md", line: 1, quote: "rule" }],
  measurements: [],
  provisional: false,
  importantKind: "",
  questionKind: "fact",
  approval: "",
  options: [],
  proposedStandard: "",
  designs: [],
};
const H = (score, content = "a heavy finding", extra = {}) => ({
  content,
  evidence: "src/a.src:10",
  score,
  scoreReason: "r",
  ...extra,
});
// A scenario is a list of rules. The first rule whose `on` matches the label (and `prompt`, when given) answers.
// `nth` (number or list) limits a rule to those occurrences among the calls it matches. `reply: null` is a failed agent;
// an object is merged over the default reply built from the schema of the call.
const SCENARIOS = {
  clean: [],
  // the places of the input name a project that is not this one, outDir, flowDir and toolsDir absolute;
  // an open question brings the decision record into a prompt
  places: [
    {
      on: "^write A ",
      reply: { openQuestions: [{ title: "Does the module wait for a frame?" }] },
    },
  ],
  heavyA: [{ on: "^review A r1 ", reply: { production: [H(7)] } }],
  heavyAlways: [{ on: "^review A ", reply: { production: [H(7)] } }],
  opusHeavy: [
    {
      on: "^review B r\\d+ opus",
      nth: 1,
      reply: { production: [H(7, "f1"), H(6, "f2"), H(8, "f3")] },
    },
  ],
  crossDesign: [
    {
      on: "^review U ",
      nth: 1,
      reply: {
        production: [
          H(7, "C-example.md lands its tests before the operation of A", { design: "C" }),
        ],
      },
    },
  ],
  lateU: [
    {
      on: "^review U ",
      nth: 1,
      reply: { production: [H(7, "a unit order that cannot be built")] },
    },
  ],
  fixerRejects: [
    {
      on: "^review A ",
      nth: [1, 2],
      reply: { production: [H(7, "the promise of the first operation is ambiguous")] },
    },
    {
      on: "^fix A r",
      reply: (prompt) => ({
        resolutions: idsIn(prompt).map((id) => ({
          id,
          resolution: "rejected",
          evidence: "src/a/b.src:42",
        })),
      }),
    },
  ],
  suggestion: [
    {
      on: "^review B r1 ",
      reply: {
        production: [H(7, "batch the fixtures to make the suite faster", { kind: "suggestion" })],
      },
    },
  ],
  // the review and its retry fail (one retry, then a decision)
  failedReviewer: [{ on: "^review B r1 ", reply: null }],
  // the first reading check of A gives no answer once (its retry answers), or neither does its retry
  readcheckRetry: [{ on: "^readcheck write A \\S+$", reply: null }],
  readcheckNoAnswer: [{ on: "^readcheck write A \\S+( retry)?$", reply: null }],
  // ids follow workflows/design.js (<letter>r<N>-<n>)
  secondOpusRejected: [
    { on: "^review B r3 opus", reply: { production: [H(7, "f1"), H(6, "f2"), H(8, "f3")] } },
    {
      on: "^fix B r3$",
      reply: {
        resolutions: ["Br3-1", "Br3-2", "Br3-3"].map((id) => ({
          id,
          resolution: "rejected",
          evidence: "x.src:1",
        })),
      },
    },
  ],
  uOpusHeavy: [
    { on: "^review U r3 opus", reply: { production: [H(7, "u1"), H(7, "u2"), H(9, "u3")] } },
  ],
  disputedRejection: [
    {
      on: "^review A r1 ",
      reply: { production: [H(7, "the promise of the first operation is ambiguous")] },
    },
    {
      on: "^fix A r1$",
      reply: { resolutions: [{ id: "Ar1-1", resolution: "rejected", evidence: "pointer.src:42" }] },
    },
    {
      on: "^review A r3 opus",
      reply: {
        previous: [{ id: "Ar1-1", state: "rejection-disputed" }],
        production: [H(7, "the promise of the first operation is ambiguous (rejection disputed)")],
      },
    },
  ],
  crossWhole: [
    {
      on: "^whole review fable$",
      reply: {
        production: [H(7, "B and C decide the order of the events differently", { design: "B" })],
      },
    },
  ],
  capLeft: [
    { on: "^review A ", reply: { production: [H(7)] } },
    { on: "^whole review fable$", reply: { production: [H(7, "whole on A", { design: "A" })] } },
  ],
  crossPastCap: [
    {
      on: "^review U r5 fable",
      reply: { production: [H(8, "C contradicts the unit order", { design: "C" })] },
    },
  ],
  failedFixer: [
    { on: "^review A r1 ", reply: { production: [H(7)] } },
    { on: "^fix A r1( retry)?$", reply: null },
  ],
  failedUnitsWriter: [{ on: "^write U( retry)?$", reply: null }],
  // the fixer leaves out one heavy id; the classify call answers it
  missingResolution: [
    { on: "^review A r1 ", reply: { production: [H(7, "m1"), H(8, "m2")] } },
    {
      on: "^fix A r1$",
      reply: { resolutions: [{ id: "Ar1-1", resolution: "fixed", evidence: "section 3" }] },
    },
  ],
  // the classify call leaves it out too: the id is unclassified and A owes a review (the other id is rejected)
  missingResolutionTwice: [
    { on: "^review A r1 ", reply: { production: [H(7, "m1"), H(8, "m2")] } },
    {
      on: "^fix A r1( classify)?$",
      reply: { resolutions: [{ id: "Ar1-1", resolution: "rejected", evidence: "pointer.src:42" }] },
    },
  ],
  // the decision agent
  openQuestion: [
    {
      on: "^write A ",
      reply: {
        openQuestions: [
          { title: "Which event comes first, focus or click?", recommendation: "focus" },
          { title: "Does the module wait for a frame?" },
        ],
      },
    },
  ],
  // the decision agent reads short; its reread changes the decision and supersedes the first entry
  rereadChangesDecision: [
    {
      on: "^write B ",
      reply: { openQuestions: [{ title: "Which module owns the reveal queue?" }] },
    },
    {
      on: "^decide B 1$",
      reply: {
        ...DECIDED,
        decision: "the document module",
        reads: [{ file: "RULES.md", linesRead: 10, totalLines: 40, quote: "a line" }],
      },
    },
    {
      on: "^decide B 1 reread$",
      reply: { ...DECIDED, decision: "the window module", changedDecision: true },
    },
  ],
  // the decision agent answers provisionally, Fable too, so it does not append: the runner does
  ledgerByRunner: [
    {
      on: "^write A ",
      reply: { openQuestions: [{ title: "Does the module wait for a frame?" }] },
    },
    { on: "^decide A 1( fable)?$", reply: { ...DECIDED, provisional: true } },
  ],
  // the decision agent gives no answer: the default is appended by the runner
  decideNoAnswer: [
    {
      on: "^write A ",
      reply: { openQuestions: [{ title: "Does the module wait for a frame?" }] },
    },
    { on: "^decide A 1", reply: null },
  ],
  repeatQuestion: [
    {
      on: "^write A ",
      reply: { openQuestions: [{ title: "Is the scroll origin the content box?" }] },
    },
    {
      on: "^write B ",
      reply: { openQuestions: [{ title: "Is the scroll  origin the content box?" }] },
    },
  ],
  impossibleOk: [
    {
      on: "^write A ",
      reply: {
        openQuestions: [{ title: "Can a test activate the window without a platform event?" }],
      },
    },
    {
      on: "^decide A 1$",
      reply: {
        ...DECIDED,
        outcome: "impossible",
        decision: "remove window activation from A; C drops its activation viewpoints",
        basis: "the test platform has no activation route",
        citations: [{ file: "lib/test/window.src", line: 40, quote: "fn activate" }],
        designs: ["A", "C"],
      },
    },
  ],
  impossibleWeak: [
    {
      on: "^write A ",
      reply: {
        openQuestions: [{ title: "Can a test activate the window without a platform event?" }],
      },
    },
    {
      on: "^decide A 1$",
      reply: {
        ...DECIDED,
        outcome: "impossible",
        decision: "remove window activation from A",
        basis: "remembered",
        citations: [{ file: "lib/test/window.src", line: 40, quote: "WEAK quote" }],
        designs: ["A", "C"],
      },
    },
  ],
  afterCapDecide: [
    { on: "^review A ", reply: { production: [H(7)] } },
    { on: "^whole review fable$", reply: { production: [H(7, "whole on A", { design: "A" })] } },
  ],
  failedWriter: [{ on: "^write B sonnet( retry)?$", reply: null }],
  importantKind: [
    {
      on: "^write B ",
      reply: { openQuestions: [{ title: "Should the Harness expose press as a public method?" }] },
    },
    {
      on: "^decide B 1$",
      reply: {
        ...DECIDED,
        importantKind: "public API",
        decision: "keep the method private as the design says",
      },
    },
  ],
  approvalNo: [
    {
      on: "^write B ",
      reply: { openQuestions: [{ title: "Do we split the unit that moves the focus plan?" }] },
    },
    {
      on: "^decide B 1$",
      reply: { ...DECIDED, questionKind: "approval", approval: "no", decision: "do not split it" },
    },
  ],
  badForm: [
    {
      on: "^write B ",
      reply: { openQuestions: [{ title: "Which module owns the reveal queue?" }] },
    },
    {
      on: "^decide B 1$",
      reply: { ...DECIDED, questionKind: "method", options: [], decision: "the document module" },
    },
    {
      on: "^decide B 1 form$",
      reply: {
        ...DECIDED,
        questionKind: "method",
        options: [
          { option: "the document module", why: "chosen: it owns the focus model" },
          { option: "the window module", why: "rejected: it adapts the document" },
        ],
        decision: "the document module",
      },
    },
  ],
  noOwnerQuestions: [
    { on: "^review A ", reply: { production: [H(7)] } },
    {
      on: "^review B r1 ",
      reply: {
        production: [
          H(7, "00-PLAN.md names the wrong P item", { design: "plan" }),
          H(4, "a light finding of B"),
        ],
      },
    },
    { on: "^review C r1 ", reply: null },
    {
      on: "^fix B r1$",
      reply: (prompt) => ({
        resolutions: idsIn(prompt).map((id) => ({
          id,
          resolution: "fixed",
          evidence: "section 2",
        })),
        openQuestions: [{ title: "Is P2 or P3 the owner of the event order?" }],
      }),
    },
  ],
  // Opus cites nothing, so Fable decides again
  noBasis: [
    {
      on: "^write C ",
      reply: { openQuestions: [{ title: "Does a modifier-only key fire keypress?" }] },
    },
    {
      on: "^decide C 1$",
      reply: {
        ...DECIDED,
        citations: [],
        basis: "memory",
      },
    },
  ],
  // adviser, decision outcomes, reading check, skip flags, warnings by file
  askServed: [
    {
      on: "^write A opus$",
      reply: {
        asks: [
          {
            kind: "test platform",
            question: "Does the test window activate on click?",
            context: "A section 2",
          },
        ],
      },
    },
  ],
  askRepeat: [
    {
      on: "^write A asked$",
      nth: 1,
      reply: {
        asks: [
          {
            kind: "test platform",
            question: "Does the test window activate on click?",
            context: "still unclear",
          },
        ],
      },
    },
    {
      on: "^write A opus$",
      reply: {
        asks: [
          {
            kind: "test platform",
            question: "Does the test window activate on click?",
            context: "A section 2",
          },
        ],
      },
    },
  ],
  // the writer asks twice, but the input allows one round of asking
  askRoundLimit: [
    {
      on: "^write A (opus|asked)$",
      reply: {
        asks: [
          {
            kind: "test platform",
            question: "Does the test window activate on click?",
            context: "A section 2",
          },
        ],
      },
    },
  ],
  // the limits come from the project file, and the input overrides them
  limitsFromProject: [],
  limitsFromInput: [],
  // a fixer asks; it continues as "fix A r1 asked" and still classifies its finding
  askFixer: [
    { on: "^review A r1 ", reply: { production: [H(7)] } },
    {
      on: "^fix A r1$",
      reply: {
        asks: [
          {
            kind: "code reading",
            question: "Where does the module set the position?",
            context: "Ar1-1",
          },
        ],
      },
    },
  ],
  decideAdvice: [
    {
      on: "^write A opus$",
      reply: { openQuestions: [{ title: "Does the platform deliver focus before click?" }] },
    },
    {
      on: "^decide A 1$",
      reply: {
        ...DECIDED,
        outcome: "advice",
        adviceRequest: "What does the test platform do on activate?",
      },
    },
  ],
  decideMeasure: [
    {
      on: "^write A opus$",
      reply: { openQuestions: [{ title: "Does the reference fire focus before click?" }] },
    },
    {
      on: "^decide A 1$",
      reply: {
        ...DECIDED,
        outcome: "measure",
        measureRequests: [
          { id: "Q1", what: "focus and click order on a button", decides: "the order" },
        ],
      },
    },
  ],
  decideMeasureSkipped: [
    {
      on: "^write A opus$",
      reply: { openQuestions: [{ title: "Does the reference fire focus before click?" }] },
    },
    {
      on: "^decide A 1$",
      reply: {
        ...DECIDED,
        outcome: "measure",
        measureRequests: [
          { id: "Q1", what: "focus and click order on a button", decides: "the order" },
        ],
      },
    },
  ],
  readsOk: [
    {
      on: "^write A opus$",
      reply: {
        reads: [{ file: "RULES.md", linesRead: 40, totalLines: 40, quote: "a line near the end" }],
      },
    },
  ],
  readsShort: [
    {
      on: "^write A opus$",
      reply: { reads: [{ file: "RULES.md", linesRead: 10, totalLines: 40, quote: "a line" }] },
    },
  ],
  // the copy of the owner's feedback for A cannot be made
  feedbackFails: [{ on: "^feedback A$", reply: { ok: false, note: "No space left on device" } }],
  // the agents run check-reads themselves and return its JSON, so no runner checks; A's writer reads short once
  selfCheck: [
    {
      on: "^write A opus$",
      reply: { reads: [{ file: "RULES.md", linesRead: 10, totalLines: 40, quote: "a line" }] },
    },
  ],
  readsTwice: [
    {
      on: "^write A opus( reread)?$",
      reply: { reads: [{ file: "RULES.md", linesRead: 40, totalLines: 40, quote: "FIRSTLINE" }] },
    },
  ],
  decideReadsShort: [
    {
      on: "^write B ",
      reply: { openQuestions: [{ title: "Which module owns the reveal queue?" }] },
    },
    {
      on: "^decide B 1$",
      reply: {
        ...DECIDED,
        reads: [{ file: "RULES.md", linesRead: 10, totalLines: 40, quote: "a line" }],
      },
    },
  ],
  measureLoop: [
    { on: "^measure A g[12]$", reply: { answered: 1, resultFile: "measure-results.md" } },
  ],
  measureMac: [
    {
      on: "^measure A g1$",
      reply: {
        answered: 0,
        notMeasured: [{ id: "R1", why: "needs a real keyboard", handout: true }],
      },
    },
  ],
  measureFailed: [
    {
      on: "^measure B g1$",
      reply: {
        answered: 0,
        notMeasured: [{ id: "R2", why: "the page did not load", handout: false }],
      },
    },
  ],
  applyMeasureFails: [{ on: "^apply measure A g1( retry)?$", reply: null }],
  specChanged: [
    { on: "^review A r1 ", reply: { production: [H(3, "a light finding of A")] } },
    { on: "^measure A g3$", reply: { answered: 1, resultFile: "measure-results.md" } },
    { on: "^apply measure A g3$", reply: { changed: ["specification"] } },
  ],
  testsChanged: [
    { on: "^review A r1 ", reply: { production: [H(3, "a light finding of A")] } },
    { on: "^measure A g3$", reply: { answered: 1, resultFile: "measure-results.md" } },
    { on: "^apply measure A g3$", reply: { changed: ["testViewpoints"] } },
  ],
  askShortReads: [
    {
      on: "^write A opus$",
      reply: {
        asks: [
          {
            kind: "code reading",
            question: "Which function runs the scroll?",
            context: "the design of A",
          },
        ],
        reads: [{ file: "RULES.md", linesRead: 10, totalLines: 40, quote: "a line" }],
      },
    },
  ],
  sharedDup: [
    {
      on: "^reconcile$",
      reply: {
        items: [
          {
            name: "scroll helper",
            definedIn: ["A", "B"],
            neededBy: ["C"],
            ownerProposal: "A",
            reason: "A owns scrolling",
          },
        ],
      },
    },
    {
      on: "^decide A 1$",
      reply: { ...DECIDED, designs: ["A", "B", "C"], decision: "A owns it; B and C cite it" },
    },
  ],
  skipWrite: [],
  skipMeasure: [],
  // the check of units.json fails once: the units writer fixes the table under its own role rules
  unitsCheckFails: [
    {
      on: "^check units.json 1$",
      reply: { ok: false, errors: ["A-2: needs B-9, which is not a unit"], warnings: [] },
    },
    { on: "^check units.json 2$", reply: { ok: true, errors: [], warnings: [] } },
  ],
  warningsGrouped: [
    {
      on: "^check units.json 1$",
      reply: {
        ok: true,
        errors: [],
        warnings: [
          ...Array.from(
            { length: 12 },
            (_, i) =>
              `A-${i + 1} and B-${i + 1} both touch the shared file ${i % 3 ? "mods/a.src" : "mods/b.src"}`,
          ),
          "a warning of another form",
        ],
      },
    },
  ],
};
// args that a scenario sets on top of designs.json
const SCENARIO_ARGS = {
  places: {
    root: "/r/oot",
    outDir: "/r/oot/out/v",
    flowDir: "/r/oot/flow",
    toolsDir: "/r/oot/tools",
    goal: "out/v/GOAL.md",
  },
  decideMeasureSkipped: { skipMeasure: true },
  skipWrite: { skipWrite: true },
  skipMeasure: { skipMeasure: true },
  askRoundLimit: { maxAskRounds: 1 },
  limitsFromProject: { project: { askKinds: { design: ["test platform"] }, maxOpus: 1 } },
  limitsFromInput: {
    project: { askKinds: { design: ["test platform"] }, maxOpus: 2 },
    maxOpus: 1,
  },
};
// answers every scenario shares: a measure pass answers one request, so the designer applies it
// and a fixer classifies every finding id of its prompt as fixed
const idsIn = (prompt) => [...new Set([...prompt.matchAll(/"id":"([^"]+)"/g)].map((m) => m[1]))];
const basisOf = (prompt) =>
  JSON.parse(/<<'BASIS_JSON'\n(.*)\nBASIS_JSON/s.exec(prompt)?.[1] || "{}");
// the reading check: the mock stands in for check-reads.mjs, which has its own unit test; a read
// fails when linesRead is short of totalLines or its quote is marked FIRSTLINE
const readsOf = (prompt) =>
  JSON.parse(/<<'READS_JSON'\n(.*)\nREADS_JSON/s.exec(prompt)?.[1] || "{}");
const gateAnswered = new Set(); // designs whose first measurement pass was answered
const checkReads = (inp) => {
  const items = (inp.reads || []).map((r) => ({
    file: r.file,
    ok: r.linesRead === r.totalLines && !String(r.quote).includes("FIRSTLINE"),
    reason: r.linesRead === r.totalLines ? "the quote is on line 1" : `linesRead ${r.linesRead}`,
  }));
  return { ok: items.every((x) => x.ok), errors: [], items };
};
// the reading list an agent's prompt asks it to check itself
const selfExpected = (prompt) =>
  JSON.parse(/\n\{"expected": (\[.*?\]), "reads": READS\}\n/.exec(prompt)?.[1] || "null");
const COMMON = [
  {
    on: "^readcheck ",
    reply: (prompt) => checkReads(readsOf(prompt)),
  },
  {
    on: "^measure ",
    reply: (prompt) => {
      const x = /a measurement pass for design (\w+)/.exec(prompt)?.[1];
      if (!x) return { answered: 1, resultFile: "measure-results.md" }; // a measurement asked by the decision agent
      if (gateAnswered.has(x)) return { answered: 0 };
      gateAnswered.add(x);
      return { answered: 1, resultFile: "measure-results.md" };
    },
  },
  // the decision agent cites one passage; the runner "runs" verify-basis.mjs: a quote with WEAK does not hold
  {
    on: "^decide ",
    reply: DECIDED,
  },
  {
    on: "^ledger ",
    reply: (prompt) => verifyOutput(basisOf(prompt), `D${++entries}`),
  },
  {
    on: "^fix [A-Z]+ r\\d+( decisions)?( classify| retry| asked)?( reread)?$",
    reply: (prompt) => ({
      resolutions: idsIn(prompt).map((id) => ({ id, resolution: "fixed", evidence: "section 1" })),
    }),
  },
];
// plan checks that each scenario reports besides the general ones
const PLAN = {
  all: [
    "schedule",
    "reReviewOnlyForAcceptedFix",
    "everyDesignFable",
    "meetingPoints",
    "feedbackRead",
  ],
  feedbackFails: ["feedbackReported"],
  heavyA: ["ownTime"],
  opusHeavy: ["secondOpus"],
  crossDesign: ["crossRouted"],
  secondOpusRejected: ["secondOpus"],
  uOpusHeavy: ["secondOpus"],
  crossWhole: ["crossRouted"],
  crossPastCap: ["crossRouted"],
  openQuestion: ["decisionsAtOnce"],
  ledgerByRunner: ["runnerAppends"],
  decideNoAnswer: ["runnerAppends"],
  rereadChangesDecision: ["supersedes"],
  askRepeat: ["askRounds", "allAnswers"],
  selfCheck: ["selfChecked"],
  askRoundLimit: ["askRounds"],
  places: ["placesFromInput"],
};

const scenario = process.argv[2] || "clean";
if (scenario === "list" || !SCENARIOS[scenario]) {
  console.log(Object.keys(SCENARIOS).join("\n"));
  process.exit(scenario === "list" ? 0 : 1);
}
const src = fs
  .readFileSync(new URL("../../workflows/design.js", import.meta.url), "utf8")
  .replace(/^export const meta/m, "const meta");
const args = JSON.parse(
  fs.readFileSync(process.argv[3] || new URL("./fixtures/designs.json", import.meta.url), "utf8"),
);
// The designs.json of a real round may say skipWrite or skipMeasure: the scenarios run with writers and
// measure passes, so their decisions happen, unless a scenario sets them.
args.skipWrite = false;
args.skipMeasure = false;
Object.assign(args, SCENARIO_ARGS[scenario] || {});
// the project rules of the decision agent (the real designs.json carries them)
args.rules ||= {
  common: ["rules/common.md"],
  roles: {
    decider: ["rules/decider.md"],
    writer: ["rules/writer.md"],
    reviewer: [
      "rules/review.md",
      "rules/reviewer.md",
      "rules/REVIEW-CRITERIA.md",
      "rules/STYLE-RULES.md",
      "rules/TEST-RULES.md",
    ],
    wholeReviewer: ["rules/review.md", "rules/whole-reviewer.md", "rules/REVIEW-CRITERIA.md"],
    measurer: ["rules/measurer.md"],
    adviser: ["rules/adviser.md"],
    unitsWriter: ["rules/units-writer.md"],
  },
};
// the input of a real round (designs.json carries it): where things are, the kinds of ask, a goal file for each design
args.root ||= process.cwd();
args.outDir ||= `design/${args.version}`;
args.flowDir ||=
  path.relative(args.root, new URL("../../skills/design", import.meta.url).pathname) || ".";
args.toolsDir ||= path.relative(args.root, new URL("../../tools", import.meta.url).pathname);
args.project ||= {
  askKinds: {
    design: ["test platform", "library source", "code reading", "browser or standard text"],
  },
};
args.goal ||= `${args.outDir}/purpose.md`;
for (const d of args.designs) d.chapter ||= `Chapter ${d.letter}`;
const U = args.units.letter;

const def = (s) => {
  if (!s) return null;
  if (s.type === "object")
    return Object.fromEntries((s.required || []).map((k) => [k, def(s.properties[k])]));
  return { string: "x", number: 0, array: [], boolean: true }[s.type] ?? null;
};
const rules = [...SCENARIOS[scenario], ...COMMON].map((r) => ({ ...r, seen: 0 }));
const answer = (label, prompt, schema) => {
  for (const r of rules) {
    if (!new RegExp(r.on).test(label) || (r.prompt && !new RegExp(r.prompt).test(prompt))) continue;
    r.seen++;
    if (r.nth !== undefined && ![r.nth].flat().includes(r.seen)) continue;
    if (r.reply === null) return null;
    return {
      ...def(schema),
      ...structuredClone(typeof r.reply === "function" ? r.reply(prompt) : r.reply),
    };
  }
  return def(schema);
};

const letterOf = (l) =>
  l.startsWith("fix units.json")
    ? U
    : (/^(?:write|review|fix|apply measure) (\S+)/.exec(l) || [])[1];
const isEditor = (l) => /^(write|fix|apply measure) /.test(l);
const calls = [],
  logs = [],
  running = {},
  maxRunning = {},
  editing = {},
  overlaps = [],
  opusDone = new Set(),
  written = new Set(args.skipWrite ? args.designs.map((d) => d.letter) : []),
  fableEarly = [];
let phaseNow = "";
// the entries of the decision record
let entries = 0;
// the entries that a later entry replaced
const superseded = new Set();
let clock = 0;
const agent = async (prompt, opts) => {
  const l = opts.label,
    model = opts.model,
    letter = letterOf(l);
  // Only a Fable REVIEW needs an Opus review before it; a Fable decision (`decide X n fable`) reviews no design.
  if (model === "fable" && /^(whole review fable|review )/.test(l)) {
    const covered = l === "whole review fable" ? [...written] : [letter];
    for (const x of covered) if (!opusDone.has(x)) fableEarly.push(`${x} before "${l}"`);
  }
  if (isEditor(l) && letter) {
    if (editing[letter]) overlaps.push(`${l} while ${editing[letter]}`);
    editing[letter] = l;
  }
  running[model] = (running[model] || 0) + 1;
  maxRunning[model] = Math.max(maxRunning[model] || 0, running[model]);
  const c = {
    i: calls.length + 1,
    label: l,
    model,
    phase: opts.phase || phaseNow,
    prompt,
    start: ++clock,
  };
  calls.push(c);
  await new Promise((r) => setTimeout(r, model === "opus" || model === "fable" ? 3 : 1));
  c.reply = answer(l, prompt, opts.schema);
  // under selfCheck the agent checks its own reading as its prompt tells it to
  const expected = selfExpected(prompt);
  if (scenario === "selfCheck" && c.reply?.reads && expected)
    c.reply = { ...c.reply, readCheck: checkReads({ expected, reads: c.reply.reads }) };
  // the decision agent appends its own decision when its prompt tells it to
  if (l.startsWith("decide ")) {
    const a = deciderAppends(prompt, c.reply, () => `D${++entries}`);
    c.reply = a.reply;
    if (a.input?.entry.supersedes) superseded.add(a.input.entry.supersedes);
  }
  c.end = ++clock;
  running[model]--;
  if (isEditor(l) && editing[letter] === l) delete editing[letter];
  if (c.reply && l.startsWith("write ")) written.add(letter);
  if (c.reply && model === "opus" && l.startsWith("review ")) opusDone.add(letter);
  return c.reply;
};

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const fn = new AsyncFunction("args", "agent", "phase", "parallel", "log", "budget", src);
// The real runtime hands the values of a parallel branch back as JSON (a Set or a Map becomes {}): the mock does the same,
// so a state object that holds one fails here as it does in a real run.
const parallel = async (thunks) =>
  (
    await Promise.all(
      thunks.map((f) => f().catch((e) => (logs.push("thunk threw: " + e.message), null))),
    )
  ).map((v) => (v === undefined ? v : JSON.parse(JSON.stringify(v))));
const timer = setTimeout(() => {
  console.log("HANG after", calls.length, "calls");
  process.exit(2);
}, 30000);
let out = null,
  crash = null;
try {
  out = await fn(
    args,
    agent,
    (p) => {
      phaseNow = p;
    },
    parallel,
    (m) => logs.push(m),
    { total: null },
  );
} catch (e) {
  crash = e;
}
clearTimeout(timer);

// per design: the reviews (the whole review counts for every design written before it) and the fixes, in call order
const heavyOf = (f, x) => f.score >= 6 && (f.design ?? x) === x;
const ev = {};
const push = (x, e) => (ev[x] ||= []).push(e);
// under skipWrite the designs A to C exist before the first call (no write call)
const preWritten = args.skipWrite ? args.designs.map((d) => d.letter) : [];
const writtenBy = (i) =>
  new Set([
    ...preWritten,
    ...calls
      .filter((c) => c.i < i && c.reply && c.label.startsWith("write "))
      .map((c) => letterOf(c.label)),
  ]);
// the reviews of a design are the history in the script's result; each is paired with the last call that answered it
const baseLabel = (l) => l.replace(/( retry| reread)+$/, "");
for (const d of out?.designs || [])
  for (const h of d.history) {
    const own = `review ${d.letter} r${h.round} ${h.model}`;
    const whole = h.model === "fable" && h.round === 5;
    const c = calls.findLast(
      (k) =>
        k.reply &&
        (baseLabel(k.label) === own ||
          (whole && baseLabel(k.label) === "whole review fable" && writtenBy(k.i).has(d.letter))),
    );
    if (!c) continue;
    if (baseLabel(c.label) === "whole review fable")
      push(d.letter, {
        kind: "review",
        round: "whole",
        model: "fable",
        c,
        heavy: (c.reply.production || []).filter((f) => f.design === d.letter && f.score >= 6),
        cross: [],
      });
    else {
      const p = c.reply.production || [];
      push(d.letter, {
        kind: "review",
        round: h.round,
        model: h.model,
        c,
        heavy: p.filter((f) => heavyOf(f, d.letter)),
        cross: p.filter((f) => f.design && f.design !== d.letter),
      });
    }
  }
for (const c of calls)
  if (c.label.startsWith("fix ") && letterOf(c.label))
    push(letterOf(c.label), { kind: "fix", c, rejected: c.reply?.rejected?.length || 0 });
for (const x of Object.keys(ev)) ev[x].sort((a, b) => a.c.i - b.c.i);
const reviews = (x) => ev[x].filter((e) => e.kind === "review");
const tag = (e) =>
  `${e.round === "whole" ? "whole" : "r" + e.round}:${e.model}${e.c.reply ? (e.heavy.length ? `(heavy ${e.heavy.length}${e.heavy.some((f) => f.kind === "suggestion") ? " suggestion" : ""})` : "") : "(null)"}`;

const results = [];
const check = (plan, name, ok, detail) =>
  results.push(
    `${plan ? "PLAN-" : ""}${ok ? "PASS" : "FAIL"} ${name}${detail ? ": " + detail : ""}`,
  );
// the limits of the input, else of the project file, else 2 Opus and 1 Fable
const maxOpus = args.maxOpus ?? args.project.maxOpus ?? 2;
const maxFable = args.maxFable ?? args.project.maxFable ?? 1;
check(
  false,
  `at most ${maxOpus} Opus and ${maxFable} Fable at once`,
  (maxRunning.opus || 0) <= maxOpus && (maxRunning.fable || 0) <= maxFable,
  `opus ${maxRunning.opus || 0}, fable ${maxRunning.fable || 0}`,
);
check(
  false,
  "every design has an Opus review before a Fable review of it",
  !fableEarly.length,
  fableEarly.join("; "),
);
const capBad = Object.keys(ev).filter(
  (x) => reviews(x).length > 8 || reviews(x).some((e) => e.round !== "whole" && e.round > 8),
);
check(
  false,
  "cap of 8 reviews per design",
  !capBad.length,
  Object.keys(ev)
    .map((x) => `${x} ${reviews(x).length}`)
    .join(", "),
);
check(
  false,
  "a null agent result does not crash the script or a branch of parallel",
  !crash && out && !logs.some((m) => m.startsWith("thunk threw")),
  crash
    ? crash.stack.split("\n").slice(0, 2).join(" | ")
    : logs.filter((m) => m.startsWith("thunk threw")).join("; "),
);
check(false, "no two fixers edit one design at once", !overlaps.length, overlaps.join("; "));

const SCHEDULE = ["sonnet", "sonnet", "opus", "sonnet", "fable", "sonnet", "sonnet", "sonnet"];
const planChecks = {
  // every agent of a design names its feedback copy, and the copy is made at the start of each round of the design
  feedbackRead: () => {
    const bad = [];
    for (const c of calls) {
      const m = /^(?:write|review|fix|apply measure|measure|decide|ask) ([A-Z])\b/.exec(c.label);
      const key = m ? m[1] : /^(reconcile|whole review fable)\b/.test(c.label) ? "whole" : null;
      if (key && !c.prompt.includes(`/feedback/${key}.md`))
        bad.push(`${c.label} reads no feedback/${key}.md`);
      const r = /^review ([A-Z]) r\d+ \S+$/.exec(c.label);
      if (!r) continue;
      const before = calls.filter((k) => k.i < c.i);
      const lastReview = before
        .filter((k) => new RegExp(`^review ${r[1]} r\\d+ \\S+$`).test(k.label))
        .at(-1);
      if (!before.some((k) => k.label === `feedback ${r[1]}` && k.i > (lastReview?.i || 0)))
        bad.push(`${c.label} without a feedback copy of its round`);
    }
    return [!bad.length, bad.slice(0, 4).join(", ")];
  },
  // a feedback copy that was not made is reported
  feedbackReported: () => [
    (out?.feedbackFailures || []).some((f) => f.key === "A" && /No space/.test(f.reason)),
    JSON.stringify(out?.feedbackFailures),
  ],
  // an agent that returns the JSON of its own reading check needs no runner, and a failed one is reread
  selfChecked: () => {
    const runners = calls.filter((c) => c.label.startsWith("readcheck ")).length;
    const reread = calls.some((c) => c.label === "write A opus reread");
    return [!runners && reread, `${runners} runner checks, reread ${reread}`];
  },
  // the designer continues with every answer so far, so its second continuation carries both
  allAnswers: () => {
    const last = calls.filter((c) => c.label === "write A asked").at(-1);
    const m = /The adviser answered your asks[^:]*: (\[.*\])\nContinue/.exec(last?.prompt || "");
    const n = m ? JSON.parse(m[1]).length : 0;
    return [n === 2, `${n} answers in the last continuation`];
  },
  // the designs written first meet for the whole review, after every review of their rounds before
  // it, and again before the units writer, after every fix of their round 5
  meetingPoints: () => {
    const bad = [];
    const whole = calls.find((c) => c.label === "whole review fable");
    const writeU = calls.find((c) => c.label === `write ${U}`);
    for (const c of calls) {
      const m = /^(review|fix) ([A-Z]) r(\d+)/.exec(c.label);
      if (!m || m[2] === U) continue;
      if (whole && m[1] === "review" && +m[3] < 5 && c.end > whole.start)
        bad.push(`${c.label} ends after the whole review starts`);
      if (writeU && m[1] === "fix" && +m[3] === 5 && c.end > writeU.start)
        bad.push(`${c.label} ends after write ${U} starts`);
    }
    return [!bad.length, bad.join(", ")];
  },
  // a design reviews in its own time: B's Opus round starts while A is still in its round 2
  ownTime: () => {
    const b3 = calls.find((c) => c.label === "review B r3 opus");
    const a2 = calls.find((c) => c.label === "review A r2 sonnet");
    return [!!b3 && !!a2 && b3.start < a2.end, `B r3 at ${b3?.start}, A r2 ends ${a2?.end}`];
  },
  // the writer of A asks again after the advice: two rounds without a limit, one with maxAskRounds 1
  askRounds: () => {
    const asks = calls.filter((c) => /^ask A \d+$/.test(c.label)).length;
    const want = args.maxAskRounds ?? 2;
    return [asks === want, `${asks} ask rounds, want ${want}`];
  },
  // a reread that changes the decision appends a new entry that supersedes the first, and the decision names it
  supersedes: () => {
    const [first, again] = ["decide B 1", "decide B 1 reread"].map(
      (l) => calls.find((c) => c.label === l)?.reply?.ledger?.entry,
    );
    const d = out?.decisions?.find((x) => x.design === "B");
    return [
      !!first &&
        !!again &&
        first !== again &&
        superseded.has(first) &&
        !!d?.ledger?.endsWith(` ${again}`) &&
        d.decision === "the window module",
      `first ${first}, reread ${again}, superseded ${[...superseded].join()}, decision ${d?.ledger}`,
    ];
  },
  // every prompt takes its places from the input, so no prompt names this project and each tool runs from toolsDir
  placesFromInput: () => {
    const bad = [];
    for (const c of calls) {
      const p = String(c.prompt || "");
      if (p.includes(process.cwd())) bad.push(`${c.label}: names ${process.cwd()}`);
      if (p.includes("check-reads.mjs") && !p.includes("node /r/oot/tools/check-reads.mjs /r/oot "))
        bad.push(`${c.label}: check-reads.mjs not from toolsDir`);
    }
    const units = calls.find((c) => c.label === "check units.json 1");
    if (!units?.prompt.includes("node /r/oot/tools/check-units.mjs /r/oot/out/v/units.json /r/oot"))
      bad.push("check units.json 1: check-units.mjs not from toolsDir");
    const all = calls.map((c) => String(c.prompt || "")).join("\n");
    for (const f of ["/r/oot/out/v/DECISIONS.md", "/r/oot/out/v/GOAL.md", "/r/oot/flow/roles/"])
      if (!all.includes(f)) bad.push(`no prompt names ${f}`);
    return [!bad.length, bad.join(", ")];
  },
  // two questions of one moment are decided at once
  decisionsAtOnce: () => {
    const [a, b] = calls.filter((c) => /^decide A [12]$/.test(c.label));
    return [
      !!a && !!b && b.start < a.end,
      `${a?.label} ${a?.start}-${a?.end}, ${b?.label} ${b?.start}`,
    ];
  },
  // a decision that the agent did not append is appended by the runner, and the decision names its entry
  runnerAppends: () => {
    const lg = calls.filter((c) => c.label === "ledger A 1");
    const d = out?.decisions?.find((x) => x.design === "A");
    return [
      lg.length === 1 && !!d?.ledger && d.provisional,
      `${lg.length} runner appends, ledger ${d?.ledger}, provisional ${d?.provisional}`,
    ];
  },
  // the model of a labelled review is the schedule of its round, or Opus after an Opus review with 3 or more heavy findings
  schedule: () => {
    const bad = [];
    for (const x of Object.keys(ev))
      reviews(x).forEach((e, k, rs) => {
        if (e.round === "whole") return;
        const prev = rs[k - 1];
        if (
          e.model !== SCHEDULE[e.round - 1] &&
          !(e.model === "opus" && prev?.model === "opus" && prev.heavy.length >= 3)
        )
          bad.push(`${x} r${e.round} ${e.model}`);
      });
    // the whole review: round 5 (the script's result names its round), never before the design's own round 1
    for (const x of Object.keys(ev))
      for (const e of reviews(x).filter((e) => e.round === "whole")) {
        if (!reviews(x).some((r) => r.round !== "whole" && r.c.i < e.c.i))
          bad.push(`${x} whole fable before its round 1`);
        else if (out?.wholeReview?.round !== undefined && out.wholeReview.round !== 5)
          bad.push(`${x} whole fable in round ${out.wholeReview.round}`);
      }
    return [!bad.length, bad.join(", ")];
  },
  // a Sonnet review after the first needs a heavy, non-suggestion finding of the previous review that the fixer did not reject
  reReviewOnlyForAcceptedFix: () => {
    const bad = [];
    for (const x of Object.keys(ev)) {
      let prev = null;
      for (const e of ev[x]) {
        if (e.kind === "fix" && prev) prev.rejected = (prev.rejected || 0) + e.rejected;
        if (e.kind !== "review") continue;
        // A finding of ANOTHER design's review that names x also owes x a review.
        const crossOwed = Object.keys(ev)
          .flatMap((y) => reviews(y))
          .some(
            (r) =>
              r.c.i < e.c.i &&
              r.cross.some((f) => f.design === x && f.score >= 6 && f.kind !== "suggestion"),
          );
        // a measured result that changed the specification or the approach owes the design a review (owner, 2026-11-23)
        const measureOwed =
          prev &&
          calls.some(
            (k) =>
              k.i > prev.e.c.i &&
              k.i < e.c.i &&
              new RegExp(`^apply measure ${x} g\\d+$`).test(k.label) &&
              (k.reply?.changed || []).some((y) => y === "specification" || y === "approach"),
          );
        if (
          prev &&
          e.model === "sonnet" &&
          !crossOwed &&
          !measureOwed &&
          prev.heavy.filter((f) => f.kind !== "suggestion").length - (prev.rejected || 0) <= 0
        )
          bad.push(`${x} ${e.c.label} after ${tag(prev.e)}${prev.rejected ? " (rejected)" : ""}`);
        prev = { heavy: e.heavy, e };
      }
    }
    return [!bad.length, bad.join(", ")];
  },
  everyDesignFable: () => {
    const miss = Object.keys(ev).filter(
      (x) => !reviews(x).some((e) => e.model === "fable" && e.c.reply),
    );
    return [!miss.length, miss.length ? "no Fable review: " + miss.join(", ") : ""];
  },
  secondOpus: () => {
    const bad = [];
    for (const x of Object.keys(ev))
      reviews(x).forEach((e, k, rs) => {
        if (e.model === "opus" && e.heavy.length >= 3 && rs[k + 1]?.model !== "opus")
          bad.push(`${x}: ${tag(e)} then ${rs[k + 1] ? tag(rs[k + 1]) : "nothing"}`);
      });
    return [!bad.length, bad.join(", ")];
  },
  // a finding that names another design is followed by a fix call of that design
  crossRouted: () => {
    const bad = [];
    for (const x of Object.keys(ev))
      for (const e of reviews(x))
        for (const f of e.cross)
          if (
            !calls.some(
              (c) => c.i > e.c.i && c.label.startsWith("fix ") && letterOf(c.label) === f.design,
            )
          )
            bad.push(
              `${f.design} named in ${e.c.label}, fixed by ${calls.filter((c) => c.i > e.c.i && c.label.startsWith("fix ")).map((c) => c.label)[0] || "nobody"}`,
            );
    return [!bad.length, bad.join(", ")];
  },
};
for (const name of [...PLAN.all, ...(PLAN[scenario] || [])])
  check(true, name, ...planChecks[name]());
// extra checks kept in their own file (mock-dr-checks.mjs), printed as EXTRA-PASS / EXTRA-FAIL
const declaredPhases = [...src.matchAll(/\{ title: "([^"]+)" \}/g)].map((x) => x[1]); // meta.phases of the script
for (const [name, ok, detail] of extraChecks({
  calls,
  out,
  U,
  letterOf,
  args,
  declaredPhases,
  superseded,
}))
  results.push(`EXTRA-${ok ? "PASS" : "FAIL"} ${name}${detail ? ": " + detail : ""}`);

const brief = (c) => {
  if (c.reply === null) return "null";
  const r = c.reply;
  if (r.production)
    return `production ${r.production.length} (heavy ${r.production.filter((f) => f.score >= 6).length}), other ${r.other.length}${r.production.some((f) => f.design) ? ", names " + r.production.map((f) => f.design).join("") : ""}`;
  if (r.rejected?.length) return `rejected ${r.rejected.length}`;
  return "";
};
console.log(`# scenario ${scenario} (${process.argv[3] || "fixtures/designs.json"})`);
console.log("## agent calls (start order)");
for (const c of calls)
  console.log(
    `${String(c.i).padStart(3)} ${c.model.padEnd(6)} [${c.phase}] ${c.label}${brief(c) ? " -> " + brief(c) : ""}`,
  );
if (logs.length) console.log("## log\n" + logs.join("\n"));
console.log("## review sequence per design");
for (const x of Object.keys(ev)) console.log(`${x}: ${reviews(x).map(tag).join(" ") || "(none)"}`);
console.log(
  "## most at once: " +
    Object.entries(maxRunning)
      .map(([m, n]) => `${m} ${n}`)
      .join(", "),
);
console.log("## result");
if (crash) console.log("CRASH " + crash.message);
else
  for (const [k, v] of Object.entries(out))
    for (const item of k === "designs" ? v : [v]) console.log(`${k}: ${JSON.stringify(item)}`);
console.log("## checks");
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
