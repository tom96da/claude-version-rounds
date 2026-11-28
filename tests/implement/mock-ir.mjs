import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { deciderAppends, verifyOutput } from "../ledger-mock.mjs";
// every scenario; run-all.sh runs them all (the oneLane ones on the one-lane table below)
const SCENARIOS = [
  "clean",
  "after",
  "alone",
  "implLimitContinue",
  "implLimitPartial",
  "stopC3",
  "fixLimit",
  "fixLimitStop",
  "fixLimitContinue",
  "nochange",
  "nochangeDenied",
  "nochangeLoop",
  "failA1",
  "retryA1",
  "manyAsks",
  "selfCheck",
  "opusLimit",
  "guardNoJson",
  "readcheckRetry",
  "readcheckNoAnswer",
  "retryRunner",
  "noAnswerRunner",
  "skipC3",
  "advice",
  "repeat",
  "unverified",
  "important",
  "nobasis",
  "provisional",
  "measureLoop",
  "deviation",
  "deviationReject",
  "dirty",
  "speed",
  "speedok",
  "suggest",
  "suggestAdopt",
  "claim",
  "intFail",
  "redTests",
  "laneDirty",
  "slow",
  "slowalways",
  "places",
  "noPlaces",
  "oneLane",
  "oneLaneClean",
  "oneLaneNone",
  "oneLaneMinFree",
  "oneLaneAddOn",
  "oneLaneFold",
  "oneLaneWrongRecord",
  "oneLaneRerun",
  "noTools",
  "readReread",
  "readTwice",
  "readAsk",
  "noChapter",
  "badForm",
  "deviationForm",
  "impossibleOk",
  "impossibleWeak",
  "deviationNoForm",
  "consultNoAnswer",
  "stepWarnings",
  "skipCascade",
  "skipUncovered",
  "designChange",
  "deadReview",
  "deadReviewStop",
  "deadSettle",
  "deadFixup",
  "deadSpecs",
  "deadLeaveout",
  "deadDiagnose",
  "deadAudit",
  "deadBench",
  "oneLaneHistory",
  "oneLaneRefused",
  "oneLaneTruncated",
  "scriptError",
  "scriptErrorStop",
  "skipCascadeSkipped",
  "stableOrder",
  "deadReviewRewind",
  "planDefer",
  "planDeferRefused",
  "planMove",
  "planSplit",
  "planRewind",
  "planRewindRefused",
  "planCascadePlace",
  "lowDiskLanes",
  "queueLanes",
  "queueUnits",
  "queueUnitsOne",
  "queueHeavy",
  "valve",
  "badLimit",
  "planMoveEnded",
  "fork",
  "forkConflict",
  "wholeDetach",
  "planRewindLimit",
  "oneLaneFork",
  "rebaseStarted",
  "decideAdviceMeasure",
  "feedbackFails",
];
const scenario = process.argv[2] || "clean";
if (scenario === "list") {
  console.log(SCENARIOS.join("\n"));
  process.exit(0);
}
const HERE = path.dirname(new URL(import.meta.url).pathname);
// the root of the fake project: the fixtures, copies of a real input
const REPO = path.join(HERE, "fixtures");
const src = fs
  .readFileSync(path.join(HERE, "../../workflows/implement.js"), "utf8")
  .replace(/^export const meta/m, "const meta");
// the one-lane table: six units in one lane L, two to a PR
const oneLaneTable = () => ({
  version: "vmock1lane",
  prs: [1, 3, 5].map((i, k) => ({
    id: `P${k + 1}`,
    branch: `feature/m-p${k + 1}`,
    units: [`L-${i}`, `L-${i + 1}`],
  })),
  units: [1, 2, 3, 4, 5, 6].map((i) => ({
    id: `L-${i}`,
    design: "A-harness-ops.md",
    section: "10",
    model: "sonnet",
    lane: "L",
    needs: i > 1 ? [`L-${i - 1}`] : [],
    kind: "commit",
    title: `refactor(node): step ${i}`,
    files: [`mods/c${i}/src/lib.rs`, "build.cfg"],
    checks: [],
    measureRequests: [],
  })),
});
// the units of the plan tables: a unit of the fixture design, its own file and no needs unless given
const pu = (id, lane, extra = {}) => ({
  id,
  design: "A-harness-ops.md",
  section: "10",
  model: "sonnet",
  lane,
  needs: [],
  kind: "commit",
  title: `refactor(node): ${id}`,
  files: [`mods/${id}/src/lib.rs`],
  checks: [],
  measureRequests: [],
  ...extra,
});
// three lanes, and W3 waits for the last unit of W1 (planCascadePlace: P-3 needs P-2)
const planTable = () => ({
  version: "vmockplan",
  prs: [
    { id: "PR1", branch: "feature/m-1", units: ["P-1", "P-2"] },
    { id: "PR2", branch: "feature/m-2", units: ["P-3", "P-4", "Q-1", "Q-2"] },
    { id: "PR3", branch: "feature/m-3", units: ["R-1", "R-2"] },
  ],
  units: [
    pu("P-1", "W1"),
    pu("P-2", "W1"),
    pu("P-3", "W1", scenario === "planCascadePlace" ? { needs: ["P-2"] } : {}),
    pu("P-4", "W1"),
    pu("Q-1", "W2"),
    pu("Q-2", "W2", { needs: ["Q-1"] }),
    pu("R-1", "W3", { needs: ["P-4"] }),
    pu("R-2", "W3", { needs: ["R-1"] }),
  ],
});
// six lanes of 2, 3, 2, 1, 2 and 2 units, a PR each; the first unit of L6 needs the last of L3
const queueTable = () => {
  const lens = [2, 3, 2, 1, 2, 2];
  const units = lens.flatMap((n, i) =>
    Array.from({ length: n }, (_, k) =>
      pu(
        `L${i + 1}-${k + 1}`,
        `L${i + 1}`,
        k ? { needs: [`L${i + 1}-${k}`] } : i === 5 ? { needs: ["L3-2"] } : {},
      ),
    ),
  );
  return {
    version: "vmockqueue",
    prs: lens.map((_, i) => ({
      id: `PR${i + 1}`,
      branch: `feature/q-${i + 1}`,
      units: units.filter((u) => u.lane === `L${i + 1}`).map((u) => u.id),
    })),
    units,
  };
};
// W2 is waited for and longer than W1, so the run starts it first, and it waits for W1
const valveTable = () => ({
  version: "vmockvalve",
  prs: [
    { id: "PR1", branch: "feature/v-1", units: ["A-1", "A-2", "B-1", "B-2", "B-3", "C-1", "C-2"] },
  ],
  units: [
    pu("A-1", "W1"),
    pu("A-2", "W1"),
    pu("B-1", "W2", { needs: ["A-2"] }),
    pu("B-2", "W2"),
    pu("B-3", "W2"),
    pu("C-1", "W3", { needs: ["B-3"] }),
    pu("C-2", "W3"),
  ],
});
// a fork in lane W: F-2 and F-3 on the branch x beside F-4, joined by F-5; V-1 of lane V needs F-5
const forkTable = () => ({
  version: "vmockfork",
  prs: [
    { id: "PR1", branch: "feature/f-1", units: ["F-1", "F-2", "F-3", "F-4", "F-5"] },
    { id: "PR2", branch: "feature/f-2", units: ["V-1", "V-2"] },
  ],
  units: [
    pu("F-1", "W"),
    pu("F-2", "W", { branch: "x" }),
    pu("F-3", "W", { branch: "x", needs: ["F-2"] }),
    pu("F-4", "W"),
    pu("F-5", "W", { needs: ["F-3"] }),
    pu("V-1", "V", { needs: ["F-5"] }),
    pu("V-2", "V"),
  ],
});
// one lane with a fork: L-2 on the branch x, joined by L-4
const oneForkTable = () => ({
  version: "vmock1fork",
  prs: [
    { id: "P1", branch: "feature/m-p1", units: ["L-1", "L-2", "L-3", "L-4"] },
    { id: "P2", branch: "feature/m-p2", units: ["L-5", "L-6"] },
  ],
  units: [1, 2, 3, 4, 5, 6].map((i) => ({
    id: `L-${i}`,
    design: "A-harness-ops.md",
    section: "10",
    model: "sonnet",
    lane: "L",
    needs: i === 4 ? ["L-2"] : [],
    ...(i === 2 ? { branch: "x" } : {}),
    kind: "commit",
    title: `refactor(node): step ${i}`,
    files: [`mods/c${i}/src/lib.rs`],
    checks: [],
    measureRequests: [],
  })),
});
// A-2 of lane WA needs B-1 of lane WB, and the stage of PR1, which holds A-1 of lane WA, starts before B-1 is done
const startedTable = () => ({
  version: "vmockstarted",
  prs: [
    { id: "PR1", branch: "feature/s-1", units: ["A-1"] },
    { id: "PR2", branch: "feature/s-2", units: ["B-1"] },
    { id: "PR3", branch: "feature/s-3", units: ["A-2"] },
  ],
  units: [pu("B-1", "WB"), pu("A-1", "WA"), pu("A-2", "WA", { needs: ["B-1"] })],
});
const t = process.argv[3]
  ? JSON.parse(fs.readFileSync(process.argv[3], "utf8"))
  : scenario === "oneLaneFork"
    ? oneForkTable()
    : scenario === "rebaseStarted"
      ? startedTable()
      : scenario.startsWith("fork")
        ? forkTable()
        : scenario.startsWith("oneLane")
          ? oneLaneTable()
          : scenario.startsWith("plan") || scenario === "lowDiskLanes"
            ? planTable()
            : scenario.startsWith("queue")
              ? queueTable()
              : scenario === "valve"
                ? valveTable()
                : JSON.parse(fs.readFileSync(path.join(REPO, "units.json"), "utf8"));
// the after scenario turns every need on the baseline unit into an order dependency
if (scenario === "after")
  for (const u of t.units)
    if (u.needs.includes("M-0")) {
      u.needs = u.needs.filter((n) => n !== "M-0");
      u.after = ["M-0"];
    }
// the places of the run; the places scenario names a project that is not this one
const places =
  scenario === "places"
    ? {
        root: "/r/oot",
        outDir: "out/v",
        flowDir: "/r/oot/flow",
        toolsDir: "tools",
        goal: "out/v/GOAL.md",
      }
    : {
        root: REPO,
        outDir: `out/${t.version}`,
        flowDir: path.join(HERE, "../../skills/implement"),
        toolsDir: path.join(HERE, "../../tools"),
        goal: `out/${t.version}/GOAL.md`,
      };
const inRoot = (p) => (p.startsWith("/") ? p : `${places.root}/${p}`);
const DIRM = inRoot(places.outDir),
  GOALM = inRoot(places.goal),
  FLOWM = inRoot(places.flowDir);
// the units table of the fixtures may name its project in its checks: the places scenario moves those to the other project too
const table = scenario === "places" ? JSON.parse(JSON.stringify(t).replaceAll(REPO, "/r/oot")) : t;
// the rules of every role, merged as the skill does: merge-args.mjs --impl on units.json with this project's rules list
const argsFile = `/tmp/mock-ir-args-${process.pid}.json`;
fs.writeFileSync(
  argsFile,
  JSON.stringify({ ...table, root: REPO, rulesFile: "rules.json", projectFile: "project.json" }),
);
const merged = JSON.parse(
  execSync(`node ${path.join(HERE, "../../tools/merge-args.mjs")} --impl ${argsFile}`, {
    encoding: "utf8",
  }),
);
fs.unlinkSync(argsFile);
// the run directory prefix of the fixture project, and a pattern of it
const PFX = merged.project.runDirPrefix,
  PFXRE = PFX.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const args = {
  ...merged,
  ...places,
  ...(scenario === "places" ? {} : { ledger: "/tmp/none.md" }),
  ...(scenario === "alone" ? { benchAlone: true } : {}),
  ...(scenario === "oneLaneMinFree" ? { minFreeGB: 1e6 } : {}),
  ...(scenario === "oneLaneNone" ? { cleanTarget: "none" } : {}),
  ...(scenario === "stepWarnings" ? { hostFeatures: "other" } : {}),
  ...{
    queueUnits: { maxUnits: 2 },
    queueUnitsOne: { maxLanes: 6, maxUnits: 1 },
    queueHeavy: { maxHeavy: 2 },
    valve: { maxLanes: 1 },
    opusLimit: { maxOpus: 1 },
  }[scenario],
  // the scenarios of an agent that asks or departs again and again run with a limit on asking
  ...([
    "implLimitContinue",
    "implLimitPartial",
    "fixLimit",
    "fixLimitStop",
    "fixLimitContinue",
    "nochangeLoop",
    "deviationReject",
    "deviationNoForm",
  ].includes(scenario)
    ? { maxAskRounds: 4 }
    : {}),
};
const designPaths = [...new Set(table.units.map((u) => u.design))];
const designFile = (p) => {
  const r = path.relative(DIRM, inRoot(p));
  return r.startsWith("..") ? inRoot(p) : r;
};
const CHAPTER = Object.fromEntries(
  designPaths.map((p, i) => [p, `${String.fromCharCode(65 + i)}: the design ${path.basename(p)}`]),
);
args.designs = designPaths.map((p) => ({ file: designFile(p), chapter: CHAPTER[p] }));
// a design without its chapter stops the run before any agent
if (scenario === "noChapter") args.designs[args.designs.length - 1].chapter = "";
if (scenario === "noPlaces") delete args.flowDir;
if (scenario === "noTools") delete args.toolsDir;
if (scenario === "badLimit") args.maxUnits = 0;
// the steps that the checks of the fixture project print; a step the script expects beyond these turns every check red
const steps = merged.project.checkSteps;
const calls = {};
const models = [];
// the choice a consultation returns in a scenario (skip when the scenario names none)
const CHOICE = {
  implLimitContinue: "continue",
  implLimitPartial: "partial",
  stopC3: "stop",
  fixLimitStop: "stop",
  fixLimitContinue: "continue",
};
const removes = [];
// the entries appended to the decision record, by a decision agent or by a runner
let appends = 0;
const prompts = [];
// the reply of every call, in the order of the replies
const replies = [];
// the input of every ledger call (verify-basis.mjs --append)
const ledgerInputs = [];
// the runner calls that write a file, at once (one lock holds them all), and the most heavy jobs at once
let fileActive = 0,
  fileOverlap = 0,
  maxHeavyRunning = 0;
let active = 0,
  maxActive = 0,
  aloneViolations = 0,
  benchRunning = 0,
  heavyRunning = 0,
  benchOverlap = 0;
// one lane (oneLane*): a real git repository under /tmp is the lane worktree; head, commit, tip, record and point run git in it
const ONE = scenario.startsWith("oneLane");
const WT = `${PFX}${t.version.replace(/\./g, "")}/wt/${t.units[0].lane}`;
const sh = (c, cwd = WT) => execSync(c, { cwd, encoding: "utf8", shell: "/bin/bash" }).trim();
// the worktree of a unit: the child worktree of its branch, or the lane worktree
const wtFor = (id) => {
  const u = t.units.find((x) => x.id === id);
  return u && u.branch ? `${WT}+${u.branch}` : WT;
};
const shSha = (subject) =>
  sh(`git log --format=%H --grep='^${subject}$' -n1 lane/${t.version}/${t.units[0].lane}`);
if (ONE) {
  execSync(`rm -rf ${PFX}${t.version.replace(/\./g, "")} && mkdir -p ${WT}`);
  sh(
    `git init -q -b main && git config user.email m@x && git config user.name m && echo base > base.txt && git add . && git commit -qm base && git switch -qc lane/${t.version}/${t.units[0].lane}`,
  );
}
// a fake lane target (one-lane clean scenarios): what the regenerable clean removes and what it keeps
const ROOTD = `${PFX}${t.version.replace(/\./g, "")}`;
const OUTSIDE = `${PFX}outside`;
const FAKE = {
  gone: [
    "debug/deps/app_main-1a2b",
    "debug/examples/click_counter",
    "debug/incremental/app_main-x/s-1/dep-graph.bin",
  ],
  stay: [
    "debug/deps/libapp_core-1a2b.lib",
    "debug/deps/app_main-1a2b.d",
    "debug/examples/click_counter.d",
    "debug/build/foo-1/out/tool",
    "debug/app",
    "debug/deps/notes",
  ],
};
if (ONE && ["oneLaneClean", "oneLaneNone", "oneLaneMinFree"].includes(scenario)) {
  execSync(
    `rm -rf ${OUTSIDE} && mkdir -p ${OUTSIDE}/inc && echo x > ${OUTSIDE}/keep && chmod +x ${OUTSIDE}/keep`,
  );
  for (const f of [...FAKE.gone, ...FAKE.stay])
    execSync(`mkdir -p $(dirname ${ROOTD}/target-L/${f}) && echo bin > ${ROOTD}/target-L/${f}`);
  execSync(
    `cd ${ROOTD}/target-L/debug && chmod +x deps/app_main-1a2b examples/click_counter build/foo-1/out/tool app && chmod -x deps/notes`,
  );
  // hostile entries: a link to an outside executable in deps/, and an incremental directory that links outside
  execSync(
    `ln -s ${OUTSIDE}/keep ${ROOTD}/target-L/debug/deps/evil && mkdir -p ${ROOTD}/target-L/release && ln -s ${OUTSIDE}/inc ${ROOTD}/target-L/release/incremental`,
  );
}
let pass = 0;
const oneLane = (l, prompt) => {
  const id = l.split(" ")[1];
  const u = t.units.find((x) => x.id === id);
  // the child worktree of a fork branch is a real worktree at the base the script names
  if (l.startsWith("worktree L+")) {
    const m = /mkwt\.sh \S+ \S+ \S+ \S+ (\S+) (\S+)`/.exec(prompt);
    sh(`git worktree add -q -b lane/${t.version}/${m[1]} ${ROOTD}/wt/${m[1]} ${m[2]}`);
    execSync(`mkdir -p ${ROOTD}/target-${m[1]}/debug && echo b > ${ROOTD}/target-${m[1]}/debug/x`);
    return { ok: true, note: "" };
  }
  // the integrator of a join cherry-picks the commits it is given, in order
  if (l.startsWith("integrate ") && l.endsWith(" join")) {
    const picks = JSON.parse(/in the order of the units table: (\[.*?\])\./.exec(prompt)[1]);
    globalThis.__picks = picks;
    return {
      ok: true,
      commits: picks.map((p) => {
        sh(`git cherry-pick ${p.sha}`);
        return { unit: p.unit, old: p.sha, new: sh("git rev-parse HEAD") };
      }),
      conflicts: [],
      unsolved: "",
      note: "",
    };
  }
  if (l.startsWith("head ")) return { ok: true, note: sh("git rev-parse HEAD", wtFor(id)) };
  if (l.startsWith("commit ") && u) {
    for (const f of u.files)
      sh(`mkdir -p $(dirname ${f}) && echo '${id} ${pass}' >> ${f}`, wtFor(id));
    // a commit made from a truncated index: L-3 loses three files that nobody deleted
    sh(
      `git add -A${scenario === "oneLaneTruncated" && id === "L-3" ? " && git rm -q base.txt mods/c1/src/lib.rs mods/c2/src/lib.rs" : ""} && git commit -qm '${u.title}'`,
      wtFor(id),
    );
    // an add-on: one more commit at the tip of the lane after the unit's own commit
    if (scenario === "oneLaneAddOn" && id === "L-4")
      sh(`echo addon >> ${u.files[0]} && git commit -qam 'test(host): an add-on at the tip'`);
    return {
      ok: true,
      sha: sh("git rev-parse HEAD", wtFor(id)),
      message: u.title,
      headMoved: false,
      deviations: [],
      undeclared: [],
    };
  }
  if (l.startsWith("tip "))
    return { ok: true, note: sh("git log -1 --format=%H", wtFor(id)), detail: [] };
  // a finding of the PR review whose fold rewrites the last commit of P1
  if (scenario === "oneLaneFold" && l === "review P1 opus 1")
    return {
      report: "",
      production: [
        {
          id: "F1",
          kind: "finding",
          content: "bug",
          evidence: "e",
          commit: "HEAD",
          score: 3,
          scoreReason: "r",
        },
      ],
      other: [],
      previous: [],
      unmeasured: [],
    };
  if (scenario === "oneLaneFold" && l.startsWith("fixup P1")) {
    globalThis.__preFold = sh("git rev-parse HEAD");
    sh(`echo fix >> mods/c2/src/lib.rs && git commit -qa --amend --no-edit`);
    return { ok: true, note: "" };
  }
  // a wrong record: the boundary unit L-4 is recorded with the commit of L-3
  if (scenario === "oneLaneWrongRecord" && l === "record L-4")
    return {
      ok: true,
      sha: sh("git rev-parse HEAD^"),
      subject: u.title,
      files: u.files,
      errors: [],
    };
  // a no-change claim on L-1 and L-2: the audit makes its worktree and target, the one of L-2 is left dirty
  if (
    scenario === "oneLaneClean" &&
    ["impl L-1", "impl L-2"].includes(l) &&
    !globalThis["__nc" + l] &&
    (globalThis["__nc" + l] = 1)
  )
    return {
      report: "",
      changedPaths: [],
      outsideFiles: [],
      questions: [],
      commands: [],
      noChange: true,
      noChangeReason: "r",
    };
  if (scenario === "oneLaneClean" && l.startsWith("audit ")) {
    const n = `audit-${id}-${l.split(" ")[2]}`;
    sh(
      `git worktree add -q -b lane/${t.version}/${n} ${ROOTD}/wt/${n} lane/${t.version}/L && mkdir -p ${ROOTD}/target-${n}/debug && echo b > ${ROOTD}/target-${n}/debug/x`,
    );
    if (id === "L-2") sh(`echo dirty > ${ROOTD}/wt/${n}/scratch.txt`);
    return { confirmed: false, summary: "s", evidence: "e", change: "build it", resultFile: "f" };
  }
  // the recovery agent: it takes the stray commit out (oneLaneRefused also moves main), or rebuilds the truncated commit
  if (
    ["oneLaneHistory", "oneLaneRefused"].includes(scenario) &&
    l === "recover L-2 unexpected-git-history"
  ) {
    sh(
      `git branch -f backup-L-2 HEAD && git reset -q --hard HEAD^${scenario === "oneLaneRefused" ? " && git branch -f main HEAD" : ""}`,
    );
    return {
      ok: true,
      actions: [
        {
          what: "reset the lane to the recorded sha",
          why: "a stray commit",
          check: "git diff backup-L-2 HEAD names stray.txt only",
        },
      ],
      consult: "",
      note: "",
    };
  }
  if (scenario === "oneLaneTruncated" && l === "recover L-3 truncated-tree") {
    sh(
      `git branch -f backup-L-3 HEAD && git checkout HEAD^ -- base.txt mods/c1 mods/c2 && git commit -q --amend --no-edit`,
    );
    return {
      ok: true,
      actions: [
        {
          what: "rebuilt the commit with the full tree",
          why: "truncated",
          check: "the file count",
        },
      ],
      consult: "",
      note: "",
    };
  }
  if (/^(record|point|clean|history|guard|remap) /.test(l)) {
    // the repository of the run is the temporary one: no git command reaches the main checkout
    const cmd = prompt
      .slice(prompt.indexOf("\nnode ") + 1)
      .replace(`"repo":"${args.root}"`, `"repo":"${WT}"`)
      .replace(` guard ${args.root} <<`, ` guard ${WT} <<`);
    let note;
    try {
      note = execSync(cmd, { encoding: "utf8", shell: "/bin/bash" });
    } catch (e) {
      note = e.stdout;
    }
    // a stray commit on the lane after the clean of L-1
    if (["oneLaneHistory", "oneLaneRefused"].includes(scenario) && l === "clean L-1")
      sh(`echo s > stray.txt && git add stray.txt && git commit -qm 'chore: a stray commit'`);
    return toolReply(note);
  }
};
// a tool runner replies with the JSON of the last line of the output, or ok false with the output
const toolReply = (note) => {
  try {
    const v = JSON.parse(note.trim().split("\n").pop());
    return { ...v, errors: v.errors || [] };
  } catch {
    return { ok: false, notRun: true, errors: [note] };
  }
};
const isHeavy = (l) => /^(impl|fix|checks|measure|bench) /.test(l) || l.startsWith("measure");
// the order of starts and replies, for the check that an asking reply is served before any reading check
const events = [];
const readChecks = [];
const readsOf = (prompt) =>
  JSON.parse(/<<'READS_JSON'\n(.*)\nREADS_JSON/s.exec(prompt)?.[1] || "{}");
const SHORT = [{ file: args.rules.common[0], linesRead: 3, totalLines: 58, quote: "a line" }];
const WHOLE = [{ file: args.rules.common[0], linesRead: 58, totalLines: 58, quote: "a line" }];
// the output of verify-basis.mjs on an input; every basis of the scenario unverified fails
const verifyOf = (inp, entry) => {
  const v = verifyOutput(inp, entry);
  return scenario === "unverified" ? { ...v, ok: false } : v;
};
// the Opus agents at once
let opusRunning = 0,
  maxOpusRunning = 0;
const agent = async (prompt, opts) => {
  events.push({ start: opts.label });
  if (opts.model === "opus") maxOpusRunning = Math.max(maxOpusRunning, ++opusRunning);
  let r;
  try {
    r = await agent0(prompt, opts);
  } finally {
    if (opts.model === "opus") opusRunning--;
  }
  // under selfCheck an agent checks its own reading as its prompt tells it to
  if (scenario === "selfCheck" && r && /\n\{"expected": \[.*\], "reads": READS\}\n/.test(prompt)) {
    const items = (r.reads || []).map((x) => ({
      file: x.file,
      ok: x.linesRead === x.totalLines,
      reason: x.linesRead === x.totalLines ? "" : `linesRead ${x.linesRead}`,
    }));
    r = { ...r, readCheck: { ok: items.every((x) => x.ok), errors: [], items } };
  }
  // the decision agent appends its own decision when its prompt tells it to
  if (opts.label.startsWith("decide ")) {
    const a = deciderAppends(prompt, r, () => `D${++appends}`);
    r = a.reply;
    if (a.input) {
      ledgerInputs.push({ l: opts.label, inp: a.input });
      r = { ...r, ledger: verifyOf(a.input, r.ledger.entry) };
    }
  }
  replies.push({ l: opts.label, r });
  events.push({
    reply: opts.label,
    asked:
      !!r &&
      ((r.questions || []).length > 0 ||
        (r.adviceRequests || []).length > 0 ||
        r.outcome === "advice"),
  });
  return r;
};
// a decided answer of the fact form; the scenarios change what they test
const DECIDED = {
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
// a call that gives no answer, retry included, at a place with no consultation
const DEAD = {
  deadReview: /^review D-1 sonnet 1( retry)?$/,
  deadReviewStop: /^review D-1 sonnet 1( retry)?$/,
  deadSettle: /^settle D-1( retry)?$/,
  deadFixup: /^fixup D-1 sonnet1( retry)?$/,
  deadSpecs: /^specs D-1( retry)?$/,
  deadLeaveout: /^leaveout D-1 tests( retry)?$/,
  deadDiagnose: /^diagnose D-1-c1( retry)?$/,
  deadAudit: /^audit A-1 0( retry)?$/,
  deadBench: /^bench B-1 pre( retry)?$/,
};
const RED = ["redTests", "deadLeaveout", "deadDiagnose"];
// the ways a skip answer gives its dependents: skipCascade first gives a refused continue, then a full answer
const depsOf = (prompt) =>
  JSON.parse(
    (/through needs \("direct": their needs name \S+\): (\[.*?\])\.\n/.exec(prompt) || [])[1] ||
      "[]",
  );
const WAYS_OF = (l, deps) => {
  // skipUncovered: no way at first, then a refused continue for C-4 again; both end deferred by the script
  // skipCascadeSkipped: B-1 continues although M-0, which it needs, is skipped in the same answer, twice
  if (scenario === "skipCascadeSkipped")
    return deps.map((d) => ({
      unit: d.unit,
      way: ["C-4", "M-0"].includes(d.unit) ? "skip" : "continue",
      missing: "m",
      instead: "i",
      after: "",
    }));
  if (scenario === "planCascadePlace")
    return deps.map((d) => ({
      unit: d.unit,
      way: "defer",
      missing: "the edits of P-2",
      instead: "the helper of P-1",
      after: "P-4",
    }));
  if (scenario === "skipUncovered")
    return l.endsWith(" again")
      ? [{ unit: "C-4", way: "continue", missing: "m", instead: "i" }]
      : [];
  if (scenario === "skipCascade" && !l.endsWith(" again"))
    return [{ unit: "C-4", way: "continue", missing: "m", instead: "i" }];
  if (scenario === "skipCascade")
    return deps.map((d) => ({
      unit: d.unit,
      way: ["C-4", "M-0"].includes(d.unit) ? "skip" : d.unit === "B-1" ? "defer" : "continue",
      missing: "the edits of C-3 in mods/c3",
      instead: "the helper of C-2",
    }));
  return deps.map((d) => ({ unit: d.unit, way: "skip", missing: "", instead: "" }));
};
const recovers = [];
// the plan checks of the run and the directory that holds units.run.json of the mock
const planChecks = [];
const PLANDIR = `/tmp/mock-ir-plan-${process.pid}`;
fs.rmSync(PLANDIR, { recursive: true, force: true });
fs.mkdirSync(PLANDIR, { recursive: true });
const agent0 = async (prompt, opts) => {
  const l = opts.label;
  if (l === "review D-1 sonnet 2") globalThis.__rev2 = 1;
  // no prompt calls the rules or the record a binding
  if (/\bbinding\b/i.test(prompt)) {
    console.log("BAD READING", l);
    process.exit(1);
  }
  calls[l.split(" ")[0]] = (calls[l.split(" ")[0]] || 0) + 1;
  prompts.push({ l, prompt, opts });
  const isBench = l.startsWith("bench ");
  const hv = isHeavy(l);
  if (isBench) {
    if (benchRunning > 0) benchOverlap++;
    if (heavyRunning > 0) aloneViolations++;
    benchRunning++;
  } else if (hv && benchRunning > 0) aloneViolations++;
  if (hv) heavyRunning++;
  maxHeavyRunning = Math.max(maxHeavyRunning, heavyRunning);
  const writes = /^(feedback|notice|advicelog|plan) /.test(l);
  if (writes) {
    if (fileActive) fileOverlap++;
    fileActive++;
  }
  active++;
  maxActive = Math.max(maxActive, active);
  // the queue scenarios give a heavy job time, so that the jobs of the lanes overlap
  await new Promise((r) => setTimeout(r, scenario.startsWith("queue") && hv ? 20 : 1));
  try {
    if (l === "check units.json") return { ok: true, errors: [], warnings: [] };
    // planMoveEnded: P-2 fails only once W2 is in its end clean, which waits until the consultation of P-2 has answered
    const poll = (f) =>
      new Promise((r) => {
        const i = setInterval(() => {
          if (f()) {
            clearInterval(i);
            r();
          }
        }, 1);
      });
    if (scenario === "planMoveEnded" && l === "impl P-2" && !globalThis["__fimpl P-2"])
      await poll(() => globalThis.__w2end);
    if (scenario === "planMoveEnded" && l === "clean W2 end") {
      globalThis.__w2end = 1;
      await poll(() => globalThis.__p2asked);
    }
    if (scenario === "planMoveEnded" && l === "consult P-2 again") globalThis.__p2asked = 1;
    if (scenario === "rebaseStarted" && l === "impl B-1")
      await poll(() => prompts.some((p) => p.l === "integrate PR1"));
    // feedbackFails: the feedback copy of A-1 is not made
    if (scenario === "feedbackFails" && l === "feedback A-1")
      return { ok: false, note: "No space left on device" };
    if (l.startsWith("feedback ")) return { ok: true, note: "" };
    // the mock stands in for check-reads.mjs (it has its own test): a read is short when linesRead is not totalLines
    // the reading check of the implementer of A-1 gives no answer once, or neither does its retry
    if (scenario === "readcheckRetry" && l === "readcheck impl A-1") return null;
    if (scenario === "readcheckNoAnswer" && /^readcheck impl A-1( retry)?$/.test(l)) return null;
    if (l.startsWith("readcheck ")) {
      const inp = readsOf(prompt);
      readChecks.push({
        target: l.slice(10).replace(/ retry$/, ""),
        expected: inp.expected.map((e) => e.file),
      });
      const items = (inp.reads || []).map((x) => ({
        file: x.file,
        ok: x.linesRead === x.totalLines,
        reason: x.linesRead === x.totalLines ? "" : `linesRead ${x.linesRead}`,
      }));
      return { ok: items.every((x) => x.ok), errors: [], items };
    }
    // a short read of the implementer of A-1: reread once (readReread), twice (readTwice), or after an advice request that is served first (readAsk)
    if (scenario === "readReread" && l === "impl A-1")
      return {
        report: "",
        changedPaths: ["a"],
        outsideFiles: [],
        questions: [],
        commands: [],
        reads: SHORT,
      };
    if (scenario === "readTwice" && l.startsWith("impl A-1"))
      return {
        report: "",
        changedPaths: ["a"],
        outsideFiles: [],
        questions: [],
        commands: [],
        reads: SHORT,
      };
    if (scenario.startsWith("read") && l.startsWith("impl A-1")) {
      const first = scenario === "readAsk" && !globalThis.__ra && (globalThis.__ra = 1);
      return {
        report: "",
        changedPaths: ["a"],
        outsideFiles: [],
        questions: [],
        commands: [],
        ...(first
          ? {
              adviceRequests: [{ kind: "failure", question: "TS2322 stays", context: "log" }],
              reads: SHORT,
            }
          : { reads: WHOLE }),
      };
    }
    if (l.startsWith("worktree") && !(ONE && l.startsWith("worktree L+")))
      return { ok: true, note: "" };
    if (DEAD[scenario] && DEAD[scenario].test(l)) return null;
    // an error of the script inside the unit C-4: the lane stopped there
    if (scenario.startsWith("scriptError") && l === "tip C-4") throw new Error("a script error");
    if (ONE) {
      const r = oneLane(l, prompt);
      if (r) return r;
    }
    if (scenario === "wholeDetach" && l === "head whole")
      return { ok: false, note: "the worktree is in use" };
    if (l.startsWith("head ")) return { ok: true, note: "head0" };
    if (l === "guard start")
      return {
        ok: true,
        snapshot: { branches: { main: "m0" }, worktrees: [], remote: "r" },
        errors: [],
      };
    // the first guard after the start prints no JSON: the comparison did not run, nothing is refused
    if (
      scenario === "guardNoJson" &&
      l.startsWith("guard ") &&
      !globalThis.__gnj &&
      (globalThis.__gnj = 1)
    )
      return { ok: false, notRun: true, errors: ["node: not found"] };
    if (l.startsWith("guard ") || l.startsWith("history ")) return { ok: true, errors: [] };
    if (l.startsWith("record "))
      return {
        ok: true,
        sha: "sha-" + l.split(" ")[1],
        subject: "msg " + l.split(" ")[1],
        files: [],
        errors: [],
      };
    if (l.startsWith("notice ")) return { ok: true, note: "" };
    // several lanes: the clean after a unit and at the end of a lane frees nothing (lowDiskLanes: the first clean of Q-1 is low)
    if (l.startsWith("clean ")) {
      const low = scenario === "lowDiskLanes" && l === "clean Q-1";
      return {
        ok: true,
        stop: low,
        message: low ? "free 1 GB is below minFreeGB 5" : "",
        freeBefore: 1,
        freeAfter: 1,
        removedBytes: 0,
        removed: [],
        kept: [],
        errors: [],
      };
    }
    // the check of the live plan runs for real, on a copy of the plan file in a directory of the mock
    if (l.startsWith("plan ")) {
      const cmd = prompt
        .slice(prompt.indexOf("\ncat > ") + 1)
        .replaceAll(`${DIRM}/units.run`, `${PLANDIR}/units.run`);
      let note;
      try {
        note = execSync(cmd, { encoding: "utf8", shell: "/bin/bash" });
      } catch (e) {
        note = e.stdout;
      }
      planChecks.push({
        l,
        note,
        plan: fs.existsSync(`${PLANDIR}/units.run.json`)
          ? JSON.parse(fs.readFileSync(`${PLANDIR}/units.run.json`, "utf8"))
          : null,
      });
      return toolReply(note);
    }
    if (scenario === "nochangeLoop" && l === "impl A-1")
      return {
        report: "not reproduced",
        changedPaths: [],
        outsideFiles: [],
        questions: [],
        commands: [],
        noChange: true,
        noChangeReason: "r",
      };
    if (
      l === "impl A-1" &&
      (scenario === "nochange" || scenario === "nochangeDenied") &&
      !globalThis.__a1
    ) {
      globalThis.__a1 = 1;
      return {
        report: "not reproduced",
        changedPaths: [],
        outsideFiles: [],
        questions: [],
        commands: [],
        noChange: true,
        noChangeReason: "test passes before the fix",
      };
    }
    if (["failA1", "after"].includes(scenario) && l.startsWith("impl A-1")) return null;
    // the implementer asks six questions, one after the other: more restarts than the old limit of four
    if (
      scenario === "manyAsks" &&
      l === "impl A-1" &&
      (globalThis.__asks = (globalThis.__asks || 0) + 1) <= 6
    )
      return {
        report: "",
        changedPaths: [],
        outsideFiles: [],
        questions: [{ question: `Question ${globalThis.__asks} of A-1?`, context: "c" }],
        commands: [],
      };
    // no answer once: the retry answers
    if (scenario === "retryA1" && l === "impl A-1") return null;
    // a runner and the decision agent give no answer once (retryRunner), or neither does their retry
    // (noAnswerRunner)
    if (
      ((scenario === "retryRunner" && (l === "tip A-1" || /^decide \S+ \d+$/.test(l))) ||
        (scenario === "noAnswerRunner" && /^(tip A-1|decide \S+ \d+)( retry)?$/.test(l))) &&
      !globalThis["__nr" + l] &&
      (globalThis["__nr" + l] = 1)
    )
      return null;
    if (
      ["retryRunner", "noAnswerRunner"].includes(scenario) &&
      l === "impl A-1" &&
      !globalThis.__nrq &&
      (globalThis.__nrq = 1)
    )
      return {
        report: "",
        changedPaths: [],
        outsideFiles: [],
        questions: [{ question: "q?", context: "c" }],
        commands: [],
      };
    if (
      [
        "skipC3",
        "stopC3",
        "consultNoAnswer",
        "skipCascade",
        "skipUncovered",
        "skipCascadeSkipped",
      ].includes(scenario) &&
      l.startsWith("impl C-3")
    )
      return null;
    // the implementer of the unit gives no answer, its retry neither, once; the consultation changes the plan
    const FAILS = {
      planRewindLimit: "Q-2",
      planMoveEnded: "P-2",
      planDefer: "P-2",
      planDeferRefused: "P-2",
      planMove: "P-2",
      planSplit: "P-2",
      planCascadePlace: "P-2",
      planRewind: "Q-2",
      planRewindRefused: "P-3",
    };
    if (
      FAILS[scenario] &&
      new RegExp(`^impl ${FAILS[scenario]}( retry)?$`).test(l) &&
      (scenario === "planRewindLimit" || (!globalThis["__f" + l] && (globalThis["__f" + l] = 1)))
    )
      return null;
    if (
      scenario === "deadReviewRewind" &&
      /^review E-3 sonnet 1( retry)?$/.test(l) &&
      !globalThis.__rewound
    )
      return null;
    if (scenario === "deadReviewRewind" && l === "recover E-3 rewind") globalThis.__rewound = 1;
    const NONE = { target: "", after: "", lane: "", pr: "", parts: [] };
    const PLAN_ANSWER = {
      planDefer: { "consult P-2": { choice: "defer", after: "P-3" } },
      planDeferRefused: {
        "consult P-2": { choice: "defer", after: "R-2" },
        "consult P-2 again": { choice: "skip" },
      },
      planMove: { "consult P-2": { choice: "move", lane: "W3", pr: "PR3" } },
      planMoveEnded: {
        "consult P-2": { choice: "move", lane: "W2", pr: "PR2" },
        "consult P-2 again": { choice: "skip" },
      },
      planSplit: {
        "consult P-2": {
          choice: "split",
          designChange: "A: the specification of P-2 comes in two parts",
          parts: [
            { title: "refactor(node): P-2 one", files: ["mods/P-2/src/a.rs"], needs: [] },
            { title: "refactor(node): P-2 two", files: ["mods/P-2/src/b.rs"], needs: ["P-2-1"] },
          ],
        },
      },
      planRewind: { "consult Q-2": { choice: "rewind", target: "Q-1" } },
      planRewindLimit: { "consult Q-2": { choice: "rewind", target: "Q-1" } },
      planRewindRefused: {
        "consult P-3": { choice: "rewind", target: "P-1" },
        "consult P-3 again": { choice: "skip" },
      },
      deadReviewRewind: { "consult E-3": { choice: "rewind", target: "E-2" } },
    }[scenario]?.[l];
    if (PLAN_ANSWER)
      return {
        reason: "r",
        basis: "b",
        leaveOut: "",
        citations: [],
        designChange: "",
        ...NONE,
        ...PLAN_ANSWER,
        ...(opts.schema.properties.dependents ? { dependents: WAYS_OF(l, depsOf(prompt)) } : {}),
      };
    // stableOrder: A-1 asks three questions one after another, then A-1 and C-1 depart from the design
    if (
      scenario === "stableOrder" &&
      l === "impl A-1" &&
      (globalThis.__so = (globalThis.__so || 0) + 1) <= 3
    )
      return {
        report: "",
        changedPaths: [],
        outsideFiles: [],
        questions: [{ question: ["zeta?", "alpha?", "mid?"][globalThis.__so - 1], context: "c" }],
        commands: [],
      };
    if (scenario === "stableOrder" && ["impl A-1", "impl C-1"].includes(l))
      return {
        report: "",
        changedPaths: ["a"],
        outsideFiles: [],
        questions: [],
        commands: [],
        designDeviations: [
          {
            what: `a departure of ${l.slice(5)}`,
            section: "4",
            reason: "simpler",
            evidence: "test t1",
          },
        ],
      };
    if (scenario === "stableOrder" && l.startsWith("decide "))
      return { ...DECIDED, questionKind: "approval", approval: "yes" };
    if (scenario === "consultNoAnswer" && /^consult C-3( retry)?$/.test(l)) return null;
    if (scenario === "skipCascade" && l === "consult B-1")
      return {
        choice: "continue",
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
        dependents: [],
      };
    if (scenario.startsWith("implLimit") && l === "impl A-1")
      return {
        report: "r",
        changedPaths: [],
        outsideFiles: [],
        questions: [{ question: "q " + (calls.impl || 0), context: "c" }],
        commands: [],
      };
    // an advice request, then the same one again: Opus first, Fable the second time
    if (
      scenario === "advice" &&
      l === "impl A-1" &&
      (globalThis.__adv = (globalThis.__adv || 0) + 1) <= 2
    )
      return {
        report: "",
        changedPaths: [],
        outsideFiles: [],
        questions: [],
        commands: [],
        adviceRequests: [{ kind: "failure", question: "TS2322 stays", context: "log" }],
        suppressions: globalThis.__adv === 2 ? [{ place: "a.mts:3", reason: "r" }] : [],
      };
    if (l.startsWith("consult ")) {
      models.push(l);
      const en = opts.schema.properties.choice.enum;
      const want = CHOICE[scenario] || "skip";
      return {
        choice: en.includes(want) ? want : en[0],
        reason: "r",
        basis: "b",
        leaveOut: want === "partial" ? "a.rs" : "",
        citations: [],
        designChange: "",
        ...(opts.schema.properties.dependents ? { dependents: WAYS_OF(l, depsOf(prompt)) } : {}),
      };
    }
    if (l.startsWith("recover ")) {
      recovers.push(l);
      if (scenario === "scriptErrorStop" && l === "recover C-4 stopped-lane")
        return { ok: false, actions: [], consult: "", note: "the worktree is broken" };
      if (scenario === "deadReviewStop" && l.startsWith("recover D-1 "))
        return { ok: false, actions: [], consult: "", note: "the lane cannot go on" };
      return {
        ok: true,
        actions: [
          {
            what: "checked the worktree and the head",
            why: "the event",
            check: "clean, at the recorded sha",
          },
        ],
        consult:
          scenario === "deadReview"
            ? "defer D-2 behind D-3"
            : scenario === "deadReviewRewind" && l === "recover E-3 two-failures-of-one-agent"
              ? "go back to E-2"
              : "",
        note: "",
      };
    }
    if (l.startsWith("advise ")) {
      models.push(opts.model + ":" + l);
      return { advice: "do x", basis: "f:1" };
    }
    if (l.startsWith("leaveout "))
      return {
        ok: true,
        note: "n",
        patch: l.endsWith("tests") ? "p.patch" : "",
        leftOut: l.endsWith("tests") ? [{ test: "t1", cause: "c" }] : [],
        existing: l.endsWith("tests") ? [{ test: "t0", step: "6" }] : [],
      };
    if (l.startsWith("diagnose "))
      return { report: "", production: [], other: [], previous: [], unmeasured: [] };
    // the same question twice: the second one is answered without a new decision agent
    if (
      ["badForm", "impossibleOk", "impossibleWeak"].includes(scenario) &&
      l === "impl A-1" &&
      !globalThis.__q1 &&
      (globalThis.__q1 = 1)
    )
      return {
        report: "",
        changedPaths: [],
        outsideFiles: [],
        questions: [
          {
            question:
              scenario === "badForm"
                ? "Which module owns the reveal queue?"
                : "Can a test activate the window without a platform event?",
            context: "c",
          },
        ],
        commands: [],
      };
    if (scenario === "badForm" && l === "decide A-1 0")
      return { ...DECIDED, questionKind: "method", options: [], decision: "the document module" };
    if (scenario === "badForm" && l === "decide A-1 0 form")
      return {
        ...DECIDED,
        questionKind: "method",
        options: [
          { option: "the document module", why: "chosen: it owns the focus model" },
          { option: "the window module", why: "rejected: it adapts the document" },
        ],
        decision: "the document module",
      };
    if (scenario.startsWith("impossible") && l === "decide A-1 0")
      return {
        ...DECIDED,
        outcome: "impossible",
        decision: "drop window activation",
        units: ["B-1"],
        citations: [
          {
            file: "lib/test/window.src",
            line: 40,
            quote: scenario === "impossibleOk" ? "fn activate" : "WEAK quote",
          },
        ],
      };
    // a departure answered twice without yes or no: it is not accepted
    if (scenario === "deviationNoForm" && /^decide A-1 0( form)?$/.test(l))
      return { ...DECIDED, decision: "kept: same behaviour" };
    if (scenario === "deviationForm" && l === "decide A-1 0")
      return { ...DECIDED, decision: "kept: same behaviour" };
    if (scenario === "deviationForm" && l === "decide A-1 0 form")
      return {
        ...DECIDED,
        questionKind: "approval",
        approval: "yes",
        decision: "kept: same behaviour",
      };
    if (
      [
        "repeat",
        "unverified",
        "important",
        "nobasis",
        "provisional",
        "measureLoop",
        "designChange",
        "decideAdviceMeasure",
      ].includes(scenario) &&
      l === "impl A-1" &&
      (globalThis.__q = (globalThis.__q || 0) + 1) <= 2
    )
      return {
        report: "",
        changedPaths: [],
        outsideFiles: [],
        questions: [{ question: "Same  question?", context: "c" }],
        commands: [],
      };
    if (scenario.startsWith("deviation") && l === "impl A-1")
      return {
        report: "",
        changedPaths: ["a"],
        outsideFiles: [],
        questions: [],
        commands: [],
        designDeviations: [
          {
            what: "one native instead of two",
            section: "4",
            reason: "simpler",
            evidence: "test t1",
          },
        ],
      };
    if (scenario === "deadSpecs" && l === "impl D-1")
      return {
        report: "",
        changedPaths: ["a"],
        outsideFiles: [],
        questions: [],
        commands: [],
        neededSpecs: [{ path: "std/x", url: "u", reason: "r" }],
      };
    if (scenario === "deadAudit" && l === "impl A-1" && !globalThis.__da && (globalThis.__da = 1))
      return {
        report: "",
        changedPaths: [],
        outsideFiles: [],
        questions: [],
        commands: [],
        noChange: true,
        noChangeReason: "r",
      };
    if (l.startsWith("impl "))
      return { report: "", changedPaths: ["a"], outsideFiles: [], questions: [], commands: [] };
    if (l.startsWith("commit list"))
      return { prs: [{ branch: "b", commits: [{ sha: "s", message: "m" }] }] };
    if (l.startsWith("commit "))
      return {
        ok: true,
        sha: "sha-" + l.slice(7),
        message: "msg " + l,
        headMoved: false,
        deviations: [],
        undeclared: [],
      };
    if (l.startsWith("tip "))
      return {
        ok: true,
        note: "tip-" + l.slice(4),
        detail: scenario === "dirty" && !l.includes("again") ? ["a.rs"] : [],
      };
    // remap: the new shas the script gives, or the old ones when it reads them; a missing new sha is an error
    if (l.startsWith("remap ")) {
      const inp = JSON.parse(/<<'UNIT_JSON'\n(.*)\nUNIT_JSON/s.exec(prompt)[1]);
      const miss = inp.units.filter((u) => u.new === "");
      return {
        ok: !miss.length,
        units: inp.units.map((u) => ({
          unit: u.unit,
          old: u.old,
          new: u.new === undefined ? u.old : u.new,
        })),
        below: inp.below,
        errors: miss.map((u) => `${u.unit}: no new sha`),
      };
    }
    if (l.startsWith("point ")) return { ok: true, sha: "sha-point", errors: [] };
    if (scenario === "deadFixup" && l === "review D-1 sonnet 1")
      return {
        report: "",
        production: [
          {
            id: "F1",
            kind: "finding",
            content: "bug",
            evidence: "e",
            commit: "x",
            score: 3,
            scoreReason: "r",
          },
        ],
        other: [],
        previous: [],
        unmeasured: [],
      };
    if (scenario.startsWith("speed") && l === "review B-1 sonnet 1")
      return {
        report: "",
        production: [
          {
            id: "F1",
            content: "a faster way",
            evidence: "e",
            commit: "x",
            score: 7,
            scoreReason: "r",
          },
        ],
        other: [],
        previous: [],
        unmeasured: [],
      };
    if (scenario.startsWith("fixLimit") && l === "review D-1 sonnet 1")
      return {
        report: "",
        production: [
          { id: "F1", content: "bug", evidence: "e", commit: "x", score: 7, scoreReason: "r" },
        ],
        other: [],
        previous: [],
        unmeasured: [],
      };
    if (scenario.startsWith("fixLimit") && l.startsWith("fix D-1"))
      return {
        resolutions: [],
        changesByCommit: [],
        outsideFiles: [],
        questions: [{ question: "fq", context: "c" }],
      };
    // a suggestion of score 9: it starts no round, and declining it leaves nothing unresolved
    if (scenario.startsWith("suggest") && l === "review D-1 sonnet 1")
      return {
        report: "",
        production: [
          {
            id: "S1",
            kind: "suggestion",
            effect: "faster create",
            content: "batch it",
            evidence: "bench",
            commit: "x",
            score: 9,
            scoreReason: "r",
          },
        ],
        other: [],
        previous: [],
        unmeasured: [],
      };
    if (scenario.startsWith("suggest") && l.startsWith("fix D-1")) {
      const ids = [...prompt.matchAll(/"id":"([^"]+)"/g)].map((m) => m[1]);
      return {
        resolutions: [...new Set(ids)].map((id) => ({
          id,
          resolution: scenario === "suggestAdopt" ? "fixed" : "declined",
          productionChanged: scenario === "suggestAdopt",
          evidence: "measured",
        })),
        changesByCommit: scenario === "suggestAdopt" ? [{ commit: "x", paths: ["p"] }] : [],
        outsideFiles: [],
        questions: [],
      };
    }
    if (
      scenario === "deviation" &&
      l === "review A-1 sonnet 1" &&
      !prompt.includes('accepted (never ask to undo them): [{"unit":"A-1"') &&
      (globalThis.__noDev = 1)
    )
      return {
        report: "no deviation given",
        production: [
          {
            id: "X",
            kind: "finding",
            content: "no deviation",
            evidence: "e",
            commit: "x",
            score: 1,
            scoreReason: "r",
          },
        ],
        other: [],
        previous: [],
        unmeasured: [],
      };
    if (l.startsWith("review "))
      return {
        report: "",
        production: [],
        other: [],
        previous: [],
        unmeasured:
          scenario === "claim" && l.endsWith("review D-1 sonnet 1") ? ["the reference does X"] : [],
      };
    if (l.startsWith("fix ")) {
      const ids = [...prompt.matchAll(/"id":"([^"]+)"/g)].map((m) => m[1]);
      return {
        resolutions: [...new Set(ids)].map((id) => ({
          id,
          resolution: "fixed",
          productionChanged: true,
          speed: scenario.startsWith("speed") && !id.endsWith("/undo"),
          evidence: "ok",
        })),
        changesByCommit: [{ commit: "x", paths: ["p"] }],
        outsideFiles: [],
        questions: [],
      };
    }
    if (l.startsWith("fixup ")) return { ok: true, note: "" };
    if (scenario === "intFail" && l === "integrate " + t.prs[0].id)
      return { ok: false, branch: "b", commits: [], conflicts: ["x.rs"], note: "conflict" };
    // forkConflict: Sonnet cannot keep both behaviours, Opus resolves beyond the markers
    if (scenario === "forkConflict" && l === "integrate F-5 join")
      return {
        ok: false,
        commits: [],
        conflicts: [],
        unsolved: "F-2 and F-4 both change the reveal queue",
        note: "",
      };
    if (l.startsWith("integrate ")) {
      const commits = [...prompt.matchAll(/\{"unit":"([^"]+)","sha":"([^"]+)"\}/g)].map((m) => ({
        unit: m[1],
        old: m[2],
        new: `${m[2]}'`,
      }));
      return {
        ok: true,
        commits,
        conflicts:
          scenario === "forkConflict" && l === "integrate F-5 join opus"
            ? [
                {
                  file: "mods/F-4/src/lib.rs",
                  resolution: "kept both queues",
                  beyondMarkers: true,
                  paths: ["mods/F-4/src/mod.rs"],
                },
              ]
            : [],
        unsolved: "",
        note: "",
      };
    }
    if (RED.includes(scenario) && l.startsWith("checks D-1-c"))
      return {
        summary:
          steps.map((s) => `step ${s} exit=${s === "6" ? 1 : 0} warnings=0 : c`).join("\n") +
          "\nDONE",
      };
    // the final check: step 9 fails once and passes in the rerun with warnings, step 14 passes with warnings
    if (scenario === "stepWarnings" && l === "checks final-c1")
      return {
        summary:
          steps
            .map((s) => `step ${s} exit=${s === "9" ? 1 : 0} warnings=${s === "14" ? 3 : 0} : c`)
            .join("\n") + "\nDONE",
      };
    if (scenario === "stepWarnings" && l === "checks final-c1-rerun")
      return { summary: "step 9 exit=0 warnings=2 : c\nDONE" };
    if (l.startsWith("checks ")) {
      const want = l.includes("rerun") ? [] : steps;
      return { summary: want.map((s) => `step ${s} exit=0 warnings=0 : c`).join("\n") + "\nDONE" };
    }
    if (l.startsWith("settle ")) return { ok: true, note: "", detail: [] };
    if (l.startsWith("cleanup evidence")) {
      const names = JSON.parse(prompt.match(/in (\[.*?\]) \(worktree/)[1]);
      return {
        lanes: names.map((n) => ({
          name: n,
          status: scenario === "laneDirty" && n === "WD" ? " M a.rs" : "",
          cherry: "- c1",
        })),
      };
    }
    if (l.startsWith("cleanup remove")) {
      removes.push(prompt);
      return { removed: [], kept: [], evidence: [] };
    }
    if (l.startsWith("bench ")) {
      const slow = scenario === "slowalways" || (scenario === "slow" && l.endsWith(" pre"));
      return {
        ok: true,
        resultFile: "f",
        scenarios: [
          {
            name: "list-create",
            before: 10,
            after: slow ? 12 : scenario === "speedok" && l.includes("again") ? 9 : 10,
            beforeSpread: 0.1,
            afterSpread: 0.1,
          },
        ],
        note: "",
      };
    }
    if (l.startsWith("discard ")) return { ok: true, note: "/tmp/x.patch" };
    if (l.startsWith("wait "))
      return { summary: steps.map((s) => `step ${s} exit=0 warnings=0 : c`).join("\n") + "\nDONE" };
    if (l.startsWith("audit "))
      return {
        confirmed: scenario === "nochange",
        summary: "audit summary",
        evidence: "e",
        change: "add request_animation_frame",
        resultFile: "f",
      };
    if (l.startsWith("baseline check")) return { ok: true, note: "" };
    if (l.startsWith("measure")) return { resultFile: "f", answered: 1, failed: [], needsMac: [] };
    // a decision that asks for advice, then for a measurement, then decides
    if (scenario === "decideAdviceMeasure" && /^decide A-1 [01]$/.test(l))
      return {
        ...DECIDED,
        outcome: l.endsWith("0") ? "advice" : "measure",
        adviceRequest: "which path",
        measureRequests: [{ id: "I1", what: "w", decides: "d" }],
      };
    if (scenario === "measureLoop" && l.startsWith("decide")) {
      const en = opts.schema.properties.outcome.enum;
      return {
        ...DECIDED,
        outcome: en.includes("measure") ? "measure" : "decided",
        citations: [{ file: "f", line: 1, quote: "q" }],
        measureRequests: [{ id: "I1", what: "w", decides: "d" }],
      };
    }
    if (l.startsWith("decide"))
      return {
        ...DECIDED,
        ...(scenario.startsWith("deviation")
          ? { questionKind: "approval", approval: scenario === "deviation" ? "yes" : "no" }
          : {}),
        decision:
          scenario === "deviation"
            ? "kept: same behaviour"
            : scenario === "deviationReject"
              ? "the specification needs two"
              : "d",
        citations: scenario === "nobasis" && !l.endsWith("fable") ? [] : DECIDED.citations,
        provisional: scenario === "provisional" && !l.endsWith("fable"),
        importantKind: scenario === "important" ? "public API" : "",
        designChange:
          scenario === "designChange" ? "A: the specification drops the second native" : "",
        proposedStandard: scenario === "important" ? "a 1 ms floor" : "",
        codeChange: scenario === "claim" ? "change the code" : "",
      };
    // the runner returns the output of verify-basis.mjs, run on the basis in its prompt
    if (l.startsWith("ledger")) {
      const m =
        /\nnode \S+\/verify-basis\.mjs \S+ --append \S+ <<'BASIS_JSON'\n(.*)\nBASIS_JSON/s.exec(
          prompt,
        );
      if (!m) globalThis.__noCheck = 1;
      const inp = m ? JSON.parse(m[1]) : {};
      ledgerInputs.push({ l, inp });
      // a basis without items holds here, so the scenarios of the runner need no citation
      const v = verifyOf(inp, `D${++appends}`);
      return v.items.length ? v : { ...v, ok: scenario !== "unverified" };
    }
    if (l.startsWith("advicelog ")) return { ok: true, note: "" };
    throw new Error("unmocked label " + l);
  } finally {
    if (writes) fileActive--;
    active--;
    if (hv) heavyRunning--;
    if (isBench) benchRunning--;
  }
};
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const fn = new AsyncFunction("args", "agent", "phase", "parallel", "log", "budget", src);
const parallel = async (thunks) => Promise.all(thunks.map((f) => f().catch(() => null)));
const timer = setTimeout(() => {
  console.log("HANG", JSON.stringify(calls));
  process.exit(2);
}, 30000);
// a run without a place stops before any agent
if (
  scenario === "noPlaces" ||
  scenario === "noTools" ||
  scenario === "noChapter" ||
  scenario === "badLimit"
) {
  const e = await fn(
    args,
    agent,
    () => {},
    parallel,
    () => {},
    { total: null },
  ).then(
    () => null,
    (x) => x,
  );
  const want =
    scenario === "noChapter"
      ? /has no chapter in args\.designs/
      : scenario === "badLimit"
        ? /args\.maxUnits is a whole number of at least 1/
        : new RegExp(`args\\.${scenario === "noTools" ? "toolsDir" : "flowDir"} is required`);
  if (!e || !want.test(e.message) || prompts.length) {
    console.log("NO PLACE ACCEPTED", e && e.message, prompts.length);
    process.exit(1);
  }
  console.log("PASS", scenario);
  process.exit(0);
}
let out = await fn(
  args,
  agent,
  () => {},
  parallel,
  () => {},
  { total: null },
);
// a run that is started again on the same lane without the journal (a resume from another directory)
const ref = (b) => {
  try {
    return sh(`git rev-parse --verify -q refs/heads/${b}`);
  } catch {
    return "";
  }
};
let firstRun = null;
if (scenario === "oneLaneRerun") {
  firstRun = { out, p1: ref("feature/m-p1") };
  pass = 1;
  out = await fn(
    args,
    agent,
    () => {},
    parallel,
    () => {},
    { total: null },
  );
}
clearTimeout(timer);
// the commands of the cleanup are literal paths, and a dirty integration worktree is not removed
const cmds = removes.flatMap((p) =>
  JSON.parse(p.match(/as written, and go on after a command that fails: (\[.*?\])\. Run no/)[1]),
);
if (
  cmds.some(
    (c) =>
      /[*?]|<|\$/.test(c) ||
      (c.startsWith("rm ") && !new RegExp(`^rm -rf ${PFXRE}[^ ]+$`).test(c)) ||
      (/worktree remove/.test(c) && !c.includes(`--force ${PFX}`)),
  )
) {
  console.log("BAD CLEANUP", cmds);
  process.exit(1);
}
if (
  scenario === "laneDirty" &&
  (cmds.some((c) => c.endsWith("/wt/WD")) ||
    !out.kept.some((k) => k.name === "WD") ||
    !cmds.some((c) => c.endsWith("/wt/WC")))
) {
  console.log("DIRTY LANE REMOVED", cmds);
  process.exit(1);
}
// the bench only measures: no finding, no fix from it; one bench at a time; the machine alone only in the alone option
if (
  benchOverlap ||
  (scenario === "alone" && aloneViolations) ||
  out.unresolved.some((u) => /bench/.test(u.stage))
) {
  console.log("BAD BENCH", benchOverlap, aloneViolations);
  process.exit(1);
}
if (["slow", "slowalways", "clean"].includes(scenario) && calls.fix) {
  console.log("BENCH FIXED", calls);
  process.exit(1);
}
if (
  scenario === "speed" &&
  out.bench
    .filter((b) => b.unit === "B-1")
    .map((b) => b.tag + (b.adopted === undefined ? "" : ":" + b.adopted))
    .join() !== "pre,again1:false,again2"
) {
  console.log("NO UNDO", out.bench);
  process.exit(1);
}
if (
  scenario === "speedok" &&
  out.bench
    .filter((b) => b.unit === "B-1")
    .map((b) => b.tag + (b.adopted === undefined ? "" : ":" + b.adopted))
    .join() !== "pre,again1:true"
) {
  console.log("NOT ADOPTED", out.bench);
  process.exit(1);
}
if (scenario === "repeat" && calls.decide !== 1) {
  console.log("ASKED AGAIN", calls);
  process.exit(1);
}
if (scenario === "nobasis" && !(calls.decide === 2)) {
  console.log("NO FABLE", calls);
  process.exit(1);
}
const asked = (k) =>
  out.reportAfterwards
    .filter((x) => x.kind === k)
    .map((x) => x.reportAfterwards.join("+") + (x.unverified ? ":unverified" : ""))
    .join();
if (scenario === "unverified" && asked("question") !== "provisional:unverified") {
  console.log("NOT PROVISIONAL", out.reportAfterwards);
  process.exit(1);
}
if (
  scenario === "important" &&
  (asked("question") !== "important kind" ||
    out.proposedStandards.length !== 1 ||
    !ledgerInputs.some((x) => x.inp.entry.importantKind === "public API"))
) {
  console.log("NOT LISTED", out.reportAfterwards);
  process.exit(1);
}
// no integration worktree and no cherry-pick copy into a lane; a lane whose commits the PR branches hold is removed
if (
  prompts.some((p) => /^(sync |worktree integration)/.test(p.l) || /wt\/integration/.test(p.prompt))
) {
  console.log(
    "INTEGRATION WORKTREE OR SYNC",
    prompts.filter((p) => p.l.startsWith("sync ")).map((p) => p.l),
  );
  process.exit(1);
}
if (
  scenario === "clean" &&
  !["WD", "WC", "WB", "WA", "WE"].every((l) =>
    cmds.some((c) => c === `git worktree remove --force ${ROOTD}/wt/${l}`),
  )
) {
  console.log("LANE KEPT", cmds);
  process.exit(1);
}
// failures go to a consultation, only the lane of a stop stops, the edits are kept or saved
const failedIds = out.failedUnits.map((f) => f.unit),
  blockedIds = out.blockedUnits.map((b) => b.unit);
const labels0 = () => prompts.map((p) => p.l);
const bad = (m) => {
  console.log(
    m,
    JSON.stringify({
      failed: out.failedUnits,
      blocked: out.blockedUnits,
      stopped: out.stoppedLanes,
      calls,
    }),
  );
  process.exit(1);
};
if (scenario === "failA1" && !models.some((m) => m.startsWith("consult A-1"))) bad("NO CONSULT");
// a skip names a way for every dependent; the default answer of the mock skips them all
// the way of the first skip that named the unit (a later consultation of a deferred one may add its own)
const way = (u) =>
  out.cascade
    .filter((c) => c.unit === u)
    .slice(0, 1)
    .map((c) => c.way + (c.by ? ":" + c.by : ""))
    .join();
const C3DEPS = ["C-4", "M-0", "B-1", "B-2", "B-3", "B-4", "A-2", "A-3", "A-4"];
if (
  scenario === "skipC3" &&
  (!C3DEPS.every((u) => way(u) === "skip") ||
    out.cascade.length !== C3DEPS.length ||
    labels0().some((x) => /^impl (C-4|B-[1-4]|A-[234])/.test(x)) ||
    blockedIds.includes("A-1") ||
    out.stoppedLanes.length ||
    !calls.discard)
)
  bad("LANE NOT GOING ON " + JSON.stringify(out.cascade));
if (
  scenario === "stopC3" &&
  (!blockedIds.includes("A-1") ||
    !out.stoppedLanes.some((x) => x.lane === "WC") ||
    blockedIds.some((b) => b.startsWith("E-")))
)
  bad("STOP NOT LANE ONLY");
if (
  scenario === "implLimitContinue" &&
  (failedIds.includes("A-1") || !calls.consult || !out.failures.some((f) => f.stage === "A-1"))
)
  bad("EDITS NOT KEPT");
if (scenario === "implLimitPartial" && (failedIds.includes("A-1") || out.leftOutParts.length !== 1))
  bad("NOT PARTIAL");
if (
  scenario === "fixLimit" &&
  (!calls.discard ||
    !out.unresolved.some((u) => /fixer stopped/.test(u.reason)) ||
    out.stoppedLanes.length)
)
  bad("FIX LIMIT");
if (
  scenario === "fixLimitContinue" &&
  (calls.discard || !calls.settle || out.unresolved.some((u) => /fixer stopped \(/.test(u.reason)))
)
  bad("FIX EDITS NOT KEPT");
if (
  scenario === "fixLimitStop" &&
  (!out.stoppedLanes.some((x) => x.lane === "WD") || blockedIds.includes("C-1"))
)
  bad("FIX STOP");
if (
  scenario === "advice" &&
  (models.filter((m) => m.includes("advise")).join() !==
    "opus:advise A-1 failure,fable:advise A-1 failure" ||
    out.advice.count !== 2 ||
    out.advice.records.length !== 2 ||
    out.suppressions.length !== 1)
)
  bad("ADVICE " + models.join());
if (
  scenario === "redTests" &&
  (out.leftOutTests.length !== 1 ||
    !out.failures.some((f) => f.test === "t0") ||
    !models.some((m) => m.includes("advise D-1 checks diagnosis")))
)
  bad("RED TESTS");
if (scenario === "intFail" && !(out.prs[0].integrated === false && out.prs[1].integrated === true))
  bad("INT NOT SKIPPED");
if (
  scenario === "after" &&
  (way("M-0") !== "skip" ||
    labels0().includes("impl M-0") ||
    blockedIds.includes("B-1") ||
    failedIds.includes("B-1"))
)
  bad("AFTER NOT RUN");
// the suggestions of the reviewers and the declared departures from the design
if (
  scenario === "suggest" &&
  (out.unresolved.length ||
    out.rejectedWithEvidence.length ||
    out.suggestions.map((x) => x.state).join() !== "declined" ||
    globalThis.__rev2)
)
  bad("SUGGESTION");
if (
  scenario === "suggestAdopt" &&
  (out.suggestions.map((x) => x.state).join() !== "adopted" || globalThis.__rev2)
)
  bad("SUGGESTION ADOPT");
if (
  ["deviation", "deviationForm"].includes(scenario) &&
  (out.designDeviations.map((d) => d.accepted).join() !== "true" || globalThis.__noDev)
)
  bad("DEVIATION");
if (
  scenario === "deviationReject" &&
  (!out.designDeviations.length ||
    out.designDeviations.some((d) => d.accepted) ||
    !calls.consult ||
    asked("deviation") !== "approval no")
)
  bad("DEVIATION REJECT");
// review fixes
if (globalThis.__noCheck) bad("NO MECHANICAL CHECK");
if (scenario === "nochangeLoop" && (calls.audit > 5 || !calls.consult))
  bad("AUDIT LOOP " + calls.audit);
if (
  scenario === "provisional" &&
  !prompts.some((p) => p.l.endsWith("fable") && p.prompt.includes("provisionally"))
)
  bad("NO FABLE ON PROVISIONAL");
// the last round of a decision still carries the advice given before a measurement
if (
  scenario === "decideAdviceMeasure" &&
  !/Advice of the adviser[\s\S]*Measurement results/.test(
    prompts.find((p) => p.l === "decide A-1 2")?.prompt || "",
  )
)
  bad("ADVICE LOST AFTER MEASUREMENT");
if (
  scenario === "measureLoop" &&
  (!prompts.some(
    (p) =>
      p.l === "decide A-1 2" &&
      p.opts.schema.properties.outcome.enum.join() === "decided,impossible",
  ) ||
    out.judgments.length < 1)
)
  bad("LAST ROUND NOT DECIDED");
// one lane
if (ONE) {
  const at = (label) => prompts.findIndex((p) => p.l === label);
  const prs = out.prs.map((p) => p.pr + ":" + p.integrated).join();
  const anc = (a, b) => {
    try {
      sh(`git merge-base --is-ancestor ${a} ${b}`);
      return true;
    } catch {
      return false;
    }
  };
  if (
    prompts.some(
      (p) =>
        p.l.startsWith("integrate ") &&
        !(scenario === "oneLaneFork" && p.l === "integrate L-4 join"),
    )
  )
    bad("AN INTEGRATOR CALL WITHOUT A JOIN");
  if (scenario === "oneLane") {
    if (prs !== "P1:true,P2:true,P3:true") bad("PRS " + prs);
    if (
      ref("feature/m-p1") !== shSha("refactor(node): step 2") ||
      ref("feature/m-p2") !== shSha("refactor(node): step 4") ||
      ref("feature/m-p3") !== shSha("refactor(node): step 6") ||
      ref("feature/m-p3") !== sh("git rev-parse HEAD")
    )
      bad("BRANCH NOT AT ITS LAST UNIT");
    if (
      !anc("main", "feature/m-p1") ||
      !anc("feature/m-p1", "feature/m-p2") ||
      !anc("feature/m-p2", "feature/m-p3")
    )
      bad("NOT STACKED");
    if (
      !(
        at("impl L-3") > at("point P1 after") &&
        at("point P1 after") > at("review P1 opus 1") &&
        at("impl L-5") > at("point P2 after")
      )
    )
      bad("NEXT UNIT BEFORE THE PR STAGE");
    if (!prompts.find((p) => p.l === "review P2 opus 1").prompt.includes("feature/m-p1..HEAD"))
      bad("PR DIFF");
    if (
      !["P1", "P2", "P3"].every((p) => at(`point ${p} whole`) >= 0) ||
      out.unresolved.some((u) => u.stage === "chain")
    )
      bad("CHAIN NOT VERIFIED");
    if (out.commits.length < 1 || out.stoppedLanes.length) bad("STOPPED");
  }
  if (
    scenario === "oneLaneWrongRecord" &&
    (prs !== "P1:true,P2:false,P3:false" ||
      !/was not made: .*is not the commits|but the head of the lane is/.test(out.prs[1].note) ||
      ref("feature/m-p2") ||
      ref("feature/m-p3") ||
      !out.stoppedLanes.some((x) => x.unit === "L-4") ||
      at("impl L-5") >= 0)
  )
    bad("WRONG RECORD NOT STOPPED " + JSON.stringify(out.prs));
  // a unit that stops still cleans
  if (
    ["oneLaneAddOn", "oneLaneWrongRecord"].includes(scenario) &&
    !out.disk.some((d) => d.at === "L-4")
  )
    bad("NO CLEAN AFTER A STOPPED UNIT " + out.disk.map((d) => d.at));
  if (
    scenario === "oneLaneAddOn" &&
    (prs !== "P1:true,P2:false,P3:false" ||
      !out.failedUnits.some(
        (f) =>
          f.unit === "L-4" &&
          /could not be recorded.*not one commit on the head before the unit/.test(f.reason),
      ) ||
      ref("feature/m-p2") ||
      at("impl L-5") >= 0)
  )
    bad("ADD-ON NOT STOPPED " + JSON.stringify(out.failedUnits));
  if (
    ["oneLaneWrongRecord", "oneLaneAddOn"].includes(scenario) &&
    (at("review whole fable 1") >= 0 ||
      out.final ||
      !out.unresolved.some(
        (u) => u.stage === "whole" && /did not run: .*but the head of the lane is/.test(u.reason),
      ) ||
      out.unresolved.some((u) => u.stage === "chain"))
  )
    bad("WHOLE STAGE ON A STOPPED LANE " + JSON.stringify(out.unresolved));
  if (
    scenario === "oneLaneFold" &&
    (prs !== "P1:true,P2:true,P3:true" ||
      !globalThis.__preFold ||
      ref("feature/m-p1") === globalThis.__preFold ||
      ref("feature/m-p1") !== shSha("refactor(node): step 2") ||
      !anc("feature/m-p1", "feature/m-p2"))
  )
    bad("FOLD NOT FOLLOWED " + JSON.stringify(out.prs));
  const tgt = (f) => fs.existsSync(`${ROOTD}/target-L/${f}`);
  const outsideOk = () => fs.existsSync(`${OUTSIDE}/keep`) && fs.existsSync(`${OUTSIDE}/inc`);
  if (
    !out.disk ||
    (scenario.startsWith("oneLane") &&
      !out.disk.every((d) => typeof d.freeBefore === "number" && typeof d.freeAfter === "number"))
  )
    bad("NO DISK LOG " + JSON.stringify(out.disk));
  if (
    scenario === "oneLane" &&
    out.disk.map((d) => d.at).join() !== "L-1,L-2,P1,L-3,L-4,P2,L-5,L-6,P3"
  )
    bad("CLEAN NOT AFTER EACH UNIT AND PR " + out.disk.map((d) => d.at));
  if (scenario === "oneLaneClean") {
    if (
      FAKE.gone.some(tgt) ||
      !FAKE.stay.every(tgt) ||
      !outsideOk() ||
      !fs.existsSync(`${ROOTD}/target-L/debug/deps/evil`)
    )
      bad("TARGET SET " + JSON.stringify(out.disk[0]));
    const d1 = out.disk.find((d) => d.at === "L-1"),
      d2 = out.disk.find((d) => d.at === "L-2");
    if (
      fs.existsSync(`${ROOTD}/wt/audit-L-1-0`) ||
      fs.existsSync(`${ROOTD}/target-audit-L-1-0`) ||
      ref("lane/vmock1lane/audit-L-1-0") ||
      !d1.removed.some((x) => x.startsWith(`${ROOTD}/wt/audit-L-1-0 and`))
    )
      bad("AUDIT NOT REMOVED " + JSON.stringify(d1));
    if (
      !fs.existsSync(`${ROOTD}/wt/audit-L-2-0`) ||
      fs.existsSync(`${ROOTD}/target-audit-L-2-0`) ||
      !d2.kept.some((x) => /uncommitted/.test(x))
    )
      bad("DIRTY AUDIT " + JSON.stringify(d2));
    if (
      !(d1.removedBytes > 0) ||
      prs !== "P1:true,P2:true,P3:true" ||
      out.disk.some((d) => d.errors.length)
    )
      bad("CLEAN RUN " + prs + JSON.stringify(out.disk.map((d) => d.errors)));
    // hostile input given straight to clean-unit.mjs: nothing outside the run directory is touched
    const hostile = (o) => {
      try {
        return JSON.parse(
          execSync(`node ${path.join(HERE, "../../skills/implement/clean-unit.mjs")}`, {
            input: JSON.stringify(o),
            encoding: "utf8",
          }),
        );
      } catch (e) {
        return JSON.parse(e.stdout);
      }
    };
    const h1 = hostile({
      root: ROOTD,
      runPrefix: PFX,
      repo: WT,
      mode: "all",
      laneTarget: `${ROOTD}/../${path.basename(OUTSIDE)}`,
      laneBranch: "x",
      audits: [
        { wt: OUTSIDE, target: `${OUTSIDE}/inc`, branch: "main" },
        { wt: `${ROOTD}/wt/../../${path.basename(OUTSIDE)}`, target: ROOTD, branch: "main" },
      ],
    });
    const h2 = hostile({ root: `${ROOTD}/..`, runPrefix: PFX, mode: "all", laneTarget: OUTSIDE });
    // a run directory without the prefix of the run is refused
    const h4 = hostile({
      root: ROOTD,
      runPrefix: "/tmp/other-",
      mode: "all",
      laneTarget: `${ROOTD}/target-L`,
    });
    const h3 = hostile({
      root: ROOTD,
      runPrefix: PFX,
      mode: "all",
      laneTarget: `${ROOTD}/target-L/release/incremental`,
    });
    if (
      h1.ok ||
      h1.errors.filter((e) => e.startsWith("refused")).length !== 5 ||
      h1.removed.length ||
      h2.ok ||
      h3.ok ||
      h4.ok ||
      !/is not a real directory \/tmp\/other-<version>/.test(h4.errors.join()) ||
      !fs.existsSync(`${ROOTD}/target-L`) ||
      !outsideOk() ||
      !fs.existsSync(`${ROOTD}/wt/L`)
    )
      bad("HOSTILE " + JSON.stringify([h1, h2, h3]));
  }
  if (
    scenario === "oneLaneNone" &&
    (![...FAKE.gone, ...FAKE.stay].every(tgt) ||
      out.disk.some((d) => d.removed.length || d.removedBytes) ||
      prs !== "P1:true,P2:true,P3:true")
  )
    bad("NONE REMOVED " + JSON.stringify(out.disk));
  if (
    scenario === "oneLaneMinFree" &&
    (prs !== "P1:false,P2:false,P3:false" ||
      !out.stoppedLanes.some((x) => x.unit === "L-1" && /below minFreeGB 1000000/.test(x.reason)) ||
      at("impl L-2") >= 0 ||
      out.disk.length !== 2 ||
      FAKE.gone.some(tgt))
  )
    bad("NO STOP AT MINFREE " + JSON.stringify(out.stoppedLanes));
  // the second run finds the lane at a head that no record of its own names, and stops before the first unit
  if (
    scenario === "oneLaneRerun" &&
    (firstRun.out.prs.map((p) => p.integrated).join() !== "true,true,true" ||
      out.prs[0].integrated ||
      !out.failedUnits.some(
        (f) => f.unit === "L-1" && /not the recorded one after the recovery/.test(f.reason),
      ) ||
      ref("feature/m-p1") !== firstRun.p1)
  )
    bad("RERUN BUILT A BRANCH " + JSON.stringify(out.prs));
}
const saves = prompts
  .filter(
    (p) => p.l.startsWith("discard ") || (p.l.startsWith("leaveout ") && !p.l.endsWith("tests")),
  )
  .map((p) => (p.prompt.match(/(rescued|left-out)\/([^ .]+)/) || [])[2]);
if (
  new Set(saves).size !== saves.length ||
  prompts.some((p) => p.l.startsWith("discard ") && !/rescued\/\S+\.patch/.test(p.prompt))
)
  bad("SAVE NAMES " + saves);
if (scenario === "deviationReject" && out.designDeviations.length !== 1)
  bad("DEVIATION REPEATED " + out.designDeviations.length);
if (/\bthe owner\b/.test(prompts.map((p) => p.prompt).join("\n"))) bad("OWNER IN A PROMPT");
// every decision is in the judgment list with its quote and its entry; the lists of the report exist
for (const k of [
  "impossible",
  "judgments",
  "failures",
  "leftOutTests",
  "suppressions",
  "proposedStandards",
  "reportAfterwards",
  "bench",
  "skippedUnits",
  "skippedByDecision",
  "suggestions",
])
  if (!Array.isArray(out[k])) bad("NO LIST " + k);
if (
  typeof out.advice.count !== "number" ||
  "deviationsByClass" in out ||
  "importantToConfirm" in out ||
  "provisionalDecisions" in out
)
  bad("NO GROUPS");
// the refused operations and the recovery actions head the end report, then "impossible", which asks the owner to act
if (Object.keys(out).slice(1, 4).join() !== "refusedOperations,recovery,impossible")
  bad("RECOVERY NOT FIRST " + Object.keys(out).slice(0, 4));
if (
  out.judgments.length !== appends ||
  out.judgments.some((j) => !/DECISIONS|none\.md D\d+$/.test(j.recorded))
)
  bad("JUDGMENTS " + JSON.stringify(out.judgments.slice(0, 2)));
if (
  scenario === "important" &&
  !out.judgments.some((j) => j.kind === "question" && j.quotes[0] === 'std/dom.txt:1 "q"')
)
  bad("NO QUOTE");
if (
  scenario === "deviation" &&
  (!out.judgments.some((j) => j.kind === "deviation") || out.reportAfterwards.length)
)
  bad("DEVIATION LISTED");
if (
  scenario === "skipC3" &&
  (out.skippedByDecision.length !== 1 || !out.judgments.some((j) => j.kind === "consultation"))
)
  bad("NO SKIP LIST");
// one retry, then the decision agent
const labels = prompts.map((p) => p.l);
if (
  scenario === "failA1" &&
  !(
    labels.indexOf("impl A-1 retry") > labels.indexOf("impl A-1") &&
    labels.indexOf("consult A-1") > labels.indexOf("impl A-1 retry") &&
    out.consultations.some((c) => c.unit === "A-1" && /no answer after one retry/.test(c.what))
  )
)
  bad("NO RETRY BEFORE THE DECISION " + labels.filter((x) => x.includes("A-1")));
if (
  scenario === "retryA1" &&
  (!labels.includes("impl A-1 retry") ||
    labels.includes("consult A-1") ||
    failedIds.includes("A-1") ||
    !labels.includes("commit A-1"))
)
  bad("RETRY NOT USED " + labels.filter((x) => x.includes("A-1")));
if (
  scenario === "guardNoJson" &&
  (out.refusedOperations?.length ||
    !out.unresolved.some((x) => x.id === "(guard)" && /node: not found/.test(x.reason)))
)
  bad("GUARD WITHOUT JSON TAKEN FOR A REFUSAL " + JSON.stringify(out.unresolved));
// without a limit on asking, the implementer is restarted after every answer until it builds the unit
if (
  scenario === "manyAsks" &&
  (labels.filter((x) => x === "impl A-1").length !== 7 ||
    !labels.includes("record A-1") ||
    out.failedUnits.some((x) => x.unit === "A-1"))
)
  bad("ASKING LIMITED " + labels.filter((x) => x.includes("A-1")));
// at most the Opus agents the input or the project file allows, 2 by default
if (maxOpusRunning > (args.maxOpus ?? args.project.maxOpus ?? 2))
  bad(`${maxOpusRunning} OPUS AGENTS AT ONCE`);
if (scenario === "opusLimit" && maxOpusRunning !== 1) bad(`OPUS LIMIT NOT USED ${maxOpusRunning}`);
// an agent that returns the JSON of its own reading check needs no runner
if (scenario === "selfCheck" && labels.some((x) => x.startsWith("readcheck ")))
  bad(
    "RUNNER CHECKS A SELF CHECKED REPLY " +
      labels.filter((x) => x.startsWith("readcheck ")).slice(0, 3),
  );
// every call that gives no answer is run once more as "<label> retry", and a retry is not run again
const nullsOf = (l) => replies.filter((x) => x.l === l && x.r === null).length;
const notRetried = [
  ...new Set(replies.filter((x) => x.r === null && !x.l.endsWith(" retry")).map((x) => x.l)),
].filter((l) => replies.filter((y) => y.l === `${l} retry`).length !== nullsOf(l));
if (notRetried.length || labels.some((x) => x.endsWith(" retry retry")))
  bad("NULL NOT RETRIED ONCE " + notRetried.slice(0, 5));
// a reading check whose retry gives no answer either is reported, and the reply is used without a reread
if (
  scenario === "readcheckRetry" &&
  (!labels.includes("readcheck impl A-1 retry") || out.readUnchecked.length)
)
  bad("READ CHECK RETRY NOT USED " + JSON.stringify(out.readUnchecked));
if (
  scenario === "readcheckNoAnswer" &&
  (out.readUnchecked.join() !== "impl A-1" || labels.includes("impl A-1 reread"))
)
  bad("UNCHECKED READ NOT REPORTED " + JSON.stringify(out.readUnchecked));
if (scenario !== "readcheckNoAnswer" && out.readUnchecked?.length)
  bad("READ UNCHECKED " + JSON.stringify(out.readUnchecked));
// the decision agent appends its own decision; a runner appends only the default of a decision agent without an answer
if (
  scenario === "important" &&
  (labels.includes("ledger A-1") || !ledgerInputs.some((x) => x.l.startsWith("decide A-1 ")))
)
  bad("DECISION NOT APPENDED BY ITS AGENT " + labels.filter((x) => x.includes("A-1")));
if (
  scenario === "noAnswerRunner" &&
  !ledgerInputs.some((x) => x.l === "ledger A-1" && x.inp.entry.provisional)
)
  bad("DEFAULT NOT APPENDED BY THE RUNNER " + labels.filter((x) => x.includes("A-1")));
// a runner and the decision agent that give no answer are run once more; the answer of the retry is used
if (
  scenario === "retryRunner" &&
  (!labels.includes("tip A-1 retry") ||
    !labels.includes("decide A-1 0 retry") ||
    labels.includes("consult A-1") ||
    !labels.includes("record A-1"))
)
  bad("RUNNER OR DECIDER NOT RETRIED " + labels.filter((x) => x.includes("A-1")));
// when the retry gives no answer either, the decision is provisional and the runner goes to the decision agent
if (
  scenario === "noAnswerRunner" &&
  (!labels.includes("tip A-1 retry") ||
    !labels.includes("decide A-1 0 retry") ||
    !labels.includes("consult A-1") ||
    !out.reportAfterwards.some(
      (d) => d.unit === "A-1" && d.reportAfterwards.includes("provisional"),
    ))
)
  bad("NO ANSWER AFTER THE RETRY NOT HANDLED " + labels.filter((x) => x.includes("A-1")));
// a feedback copy that was not made is reported in feedbackFailures, and nowhere else
if (
  scenario === "feedbackFails" &&
  (!(out.feedbackFailures || []).some((f) => f.key === "A-1" && /No space/.test(f.reason)) ||
    out.unresolved.some((u) => u.id === "(feedback)"))
)
  bad("FEEDBACK FAILURE NOT REPORTED " + JSON.stringify(out.feedbackFailures));
// the places come from the input: no prompt names another project path
if (scenario === "places") {
  const all = prompts.map((p) => p.prompt).join("\n");
  if (
    !prompts.some(
      (p) =>
        p.l.startsWith("readcheck ") &&
        p.prompt.includes("node /r/oot/tools/check-reads.mjs /r/oot <<'READS_JSON'"),
    )
  )
    bad("TOOLS NOT FROM THE INPUT");
  if (
    all.includes(REPO) ||
    !prompts
      .find((p) => p.l === "check units.json")
      .prompt.includes("node /r/oot/tools/check-units.mjs /r/oot/out/v/units.json /r/oot") ||
    !prompts
      .filter((p) => p.l.startsWith("worktree "))
      .every((p) =>
        p.prompt.includes(
          `bash /r/oot/flow/mkwt.sh /r/oot ${ROOTD} /r/oot/tools/setup.sh ${t.version} `,
        ),
      ) ||
    !all.includes("/r/oot/out/v/DECISIONS.md")
  )
    bad("PLACES NOT FROM THE INPUT");
}
// the reading of every agent but the runner: its role files and the project rules of its role, the goal file and
// the feedback copy of its unit or stage, copied by a runner before the first agent of it
const ROLE_OF = {
  recover: "recovery",
  impl: "implementer",
  review: "reviewer",
  audit: "reviewer",
  fix: "fixer",
  decide: "decider",
  consult: "decider",
  advise: "adviser",
  diagnose: "diagnoser",
  measure: "measurer",
  bench: "measurer",
  sync: "integrator",
  integrate: "integrator",
  discard: "recovery",
  leaveout: "recovery",
  commit: "committer",
  settle: "committer",
  fixup: "committer",
  specs: "committer",
};
const OWN = {
  implementer: ["implementer", "implementer"],
  reviewer: ["reviewer", "reviewer"],
  wholeReviewer: ["whole-reviewer", "whole-reviewer"],
  fixer: ["fixer", "fixer"],
  decider: ["decider", "decider"],
  adviser: ["adviser", "adviser"],
  diagnoser: ["diagnoser", "review"],
  measurer: ["measurer", "measurer"],
  integrator: ["integrator", "integrator"],
  recovery: ["recovery", "recovery"],
  committer: ["committer", "committer"],
};
const BEFORE = { fixer: "implementer", wholeReviewer: "reviewer" };
const keys = new Set([...t.units.map((u) => u.id), ...t.prs.map((p) => p.id), "whole"]);
const keyOf = (w) => {
  let k = w;
  for (let p; p !== k;) {
    p = k;
    k = k.replace(/-(o\d+|after-opus|c\d+|cend)$/, "");
  }
  return keys.has(k) ? k : null;
};
const ruleRoot = path.dirname(inRoot(args.rules.common[0]));
for (const [i, p] of prompts.entries()) {
  const [w0, w1] = p.l.split(" ");
  const runner = !ROLE_OF[w0] || p.l === "commit list";
  const checked = !!(p.opts.schema && p.opts.schema.properties && p.opts.schema.properties.reads);
  if (runner === checked) bad("READS ON THE WRONG AGENT " + p.l);
  if (!checked) continue;
  const role =
    w0 === "review" && / fable /.test(p.l) && w1 === "whole" ? "wholeReviewer" : ROLE_OF[w0];
  const need = [
    `${FLOWM}/roles/common.md`,
    `${FLOWM}/roles/${OWN[role][0]}.md`,
    `${ruleRoot}/${OWN[role][1]}.md`,
    `${ruleRoot}/common.md`,
    GOALM,
    `${DIRM}/feedback/`,
    ...(BEFORE[role] ? [`${FLOWM}/roles/${BEFORE[role]}.md`] : []),
    ...(role === "decider" ? [args.ledger ? inRoot(args.ledger) : `${DIRM}/DECISIONS.md`] : []),
  ];
  // the list the prompt tells to read, the list it asks "reads" to hold, and the list the reading check expects
  const told =
    (
      /Read these files whole first, in this order: (.*?)\. The decision record is/.exec(
        p.prompt,
      ) || []
    )[1] || "";
  const held =
    (
      /It holds at least the reading list of this prompt: (.*?)\. A script checks/.exec(p.prompt) ||
      []
    )[1] || "";
  const expected = readChecks.filter((x) => x.target === p.l).map((x) => x.expected.join(", "));
  for (const [what, list] of [
    ["told", told],
    ["held", held],
    ...expected.map((e) => ["expected", e]),
  ]) {
    const missing = need.filter((x) => !list.includes(x));
    if (missing.length || list.includes("<outDir>"))
      bad("READING OF " + p.l + " (" + what + "): " + missing.join(", "));
  }
  // the chapter of the goal file: of the unit's design, of the designs of a PR's units, every one for the whole review
  const fbKey = (new RegExp(`${DIRM}/feedback/([^ ,]+)\\.md`).exec(p.prompt) || [])[1];
  const units = t.units.filter((u) =>
    (t.prs.find((x) => x.id === fbKey)?.units || [fbKey]).includes(u.id),
  );
  const want = [...new Set((units.length ? units : t.units).map((u) => CHAPTER[u.design]))];
  const named =
    (
      /The chapters? of the goal file for this work: ((?:"(?:[^"\\]|\\.)*"(?:, )?)+)\./.exec(
        p.prompt,
      ) || []
    )[1] || "";
  if (named !== want.map((c) => JSON.stringify(c)).join(", "))
    bad("CHAPTER OF " + p.l + ": " + named + " want " + want.join(" | "));
  const key = keyOf(w1);
  if (key) {
    if (!p.prompt.includes(`${DIRM}/feedback/${key}.md`))
      bad("NOT THE FEEDBACK COPY OF " + key + ": " + p.l);
    const cp = prompts.findIndex((x) => x.l === `feedback ${key}`);
    if (
      cp < 0 ||
      cp > i ||
      !prompts[cp].prompt.includes(`cp ${DIRM}/FEEDBACK.md ${DIRM}/feedback/${key}.md`)
    )
      bad("NO FEEDBACK COPY BEFORE " + p.l);
  }
}
// a reply that asks is served first: no reading check follows it, only the reply that continues
for (const [i, e] of events.entries()) {
  if (!e.start || !e.start.startsWith("readcheck ")) continue;
  const target = e.start.slice(10).replace(/ retry$/, "");
  const last = events
    .slice(0, i)
    .reverse()
    .find((x) => x.reply === target);
  if (!last || last.asked) bad("READ CHECK OF AN ASKING REPLY " + target);
}
// the prompts carry task data only: no rule text of a role file is in any prompt
const RULE_TEXTS = [
  "You decide nothing, edit no file",
  "a suppression (@ts-expect-error",
  "go on with the edits as they are",
  "leave the failing part out",
  "only for a fatal failure",
  "You always choose",
  "Quote the files and lines you rely on",
  "Write no file and run no git write command",
  "one agent answers every open question",
  "Set deviationClass",
  "positive only when",
  'Set "accepted"',
  "Skip a request that a",
  "A request that needs a real keyboard",
  "Change no other file",
  "You only measure",
  "Never stop a process that it did not start",
  "Keep only the scenarios that the change affects",
  "or medians.json is missing",
  "Do not take the claim on trust",
  "may pass for the wrong reason",
  "Never edit the lane worktree",
  "Return confirmed true only when",
  'Fill "change" in every case',
  "A PRODUCTION finding is one whose fix",
  "Anchors, used as written",
  'Give findings and suggestions apart in "kind"',
  "boundary needs a check",
  "A suppression (@ts-expect-error",
  "Look for the basis in this order",
  "Decide provisionally (provisional true",
  "You always decide. A decision that changes",
  "Make no new standard",
  "Design policy: standards and",
  "only the units that need its code are skipped",
  "Git rules: stage explicit paths",
  "Resolve every finding with exactly one resolution",
  '"Minor" is never a reason',
  "FIX means fix it, BACKLOG means",
  "Do not review commit messages",
  "Prove each new test is not vacuous",
  "IMPL-RULES",
  "no one's further word is needed",
  "do not hold the restore or the reset back",
  "or specs paths",
  "Change nothing else, make no commit",
  "This is the last resort",
  "A test that exists before the commit is not touched",
  "A failing step that is not a test",
  "Follow the NOTICE rule",
  "pinned at the head of the default branch",
  "For every cause make one finding",
  "make a finding only of a new failure",
  "a check that fails is 7 or 8",
  "It must equal",
  "set headMoved true",
  "A path outside them never blocks the commit",
  "keep it unless GIT.md requires another",
  "A conflict is resolved to the final text",
  "text wins where they differ in meaning",
  "Resolve a conflict to the final text",
  "put the result into the commit that you are picking",
  "stay in id order",
  "pick each from its own lane only",
  "staging only the paths of that entry",
  "cannot be folded: aim its fixup",
  "Fold procedure",
  "keep the backup branch and return ok false",
  "find the commit of the range",
  "When nothing is changed after the formatters",
  "git cherry-pick",
];
const ruleText = RULE_TEXTS.filter((x) => prompts.some((p) => p.prompt.includes(x)));
if (ruleText.length) bad("RULE TEXT IN A PROMPT: " + ruleText.join(" | "));
const rc = readChecks
  .filter((x) => x.target.startsWith("impl A-1"))
  .map((x) => x.target)
  .join();
if (
  scenario === "readReread" &&
  (rc !== "impl A-1,impl A-1 reread" || out.readFailures.length || !labels.includes("commit A-1"))
)
  bad("NO REREAD " + rc);
if (
  scenario === "readTwice" &&
  (rc !== "impl A-1,impl A-1 reread" ||
    out.readFailures.map((x) => x.label).join() !== "impl A-1" ||
    !/linesRead 3/.test(out.readFailures[0].reasons[0]) ||
    !labels.includes("commit A-1"))
)
  bad("READ FAILURE NOT RECORDED " + JSON.stringify(out.readFailures));
if (
  scenario === "readAsk" &&
  (rc !== "impl A-1" ||
    labels.indexOf("advise A-1 failure") < 0 ||
    labels.indexOf("advise A-1 failure") > labels.indexOf("readcheck impl A-1") ||
    labels.filter((x) => x === "impl A-1").length !== 2)
)
  bad("ASK NOT SERVED FIRST " + rc);
// the answer forms. A decision reply of the wrong form (an approval or a departure without yes or no, a method with fewer
// than two options) is asked once more as "decide <unit> <round> form"; a reply of the right form is not
const badForm = (x, kind) =>
  !!x &&
  ["decided", "impossible"].includes(x.outcome) &&
  (((x.questionKind === "approval" || kind === "deviation") &&
    !["yes", "no"].includes(x.approval)) ||
    (x.questionKind === "method" && (x.options || []).length < 2));
const kindOf = (l) =>
  (/^Question from \S+ \(([^)]+)\):/m.exec(prompts.find((p) => p.l === l)?.prompt || "") || [])[1];
for (const [i, x] of replies.entries()) {
  const m = /^decide (\S+) (\d)$/.exec(x.l);
  if (!m) continue;
  const fable = replies
    .slice(i + 1)
    .find(
      (y) =>
        y.l === `decide ${m[1]} ${m[2]} fable` &&
        replies.slice(i + 1, replies.indexOf(y)).every((z) => !z.l.startsWith("decide ")),
    );
  const judged = fable && fable.r ? fable : x;
  const has = replies.some((y) => y.l === `${x.l} form`);
  if (badForm(judged.r, kindOf(x.l)) !== has)
    bad(`FORM ${x.l}: bad ${badForm(judged.r, kindOf(x.l))}, retried ${has}`);
}
if (
  scenario === "badForm" &&
  (!labels.includes("decide A-1 0 form") ||
    !ledgerInputs.some((x) => x.inp.entry.options.length === 2))
)
  bad("NO FORM RETRY");
if (scenario === "deviationForm" && !labels.includes("decide A-1 0 form"))
  bad("NO FORM RETRY ON A DEPARTURE");
if (
  scenario === "deviationNoForm" &&
  (!labels.includes("decide A-1 0 form") ||
    !out.designDeviations.length ||
    out.designDeviations.some((d) => d.accepted))
)
  bad("DEPARTURE ACCEPTED WITHOUT YES " + JSON.stringify(out.designDeviations));
// impossible: listed only on a verified basis; otherwise the feature stays, decided provisionally
if (
  scenario === "impossibleOk" &&
  (out.impossible.length !== 1 ||
    out.impossible[0].units.join() !== "B-1" ||
    !ledgerInputs.some((x) => x.inp.entry.impossible))
)
  bad("IMPOSSIBLE NOT LISTED " + JSON.stringify(out.impossible));
if (
  scenario === "impossibleWeak" &&
  (out.impossible.length ||
    !out.reportAfterwards.some(
      (x) =>
        x.kind === "question" &&
        x.decision.startsWith("Keep the feature") &&
        x.reportAfterwards.includes("provisional"),
    ))
)
  bad("UNVERIFIED IMPOSSIBILITY " + JSON.stringify(out.reportAfterwards));
if (!["impossibleOk"].includes(scenario) && out.impossible.length)
  bad("IMPOSSIBLE WITHOUT A CLAIM");
// a consultation without an answer, or whose basis does not hold, is reported afterwards as provisional; no other is
const consults = replies
  .filter((x) => x.l.startsWith("consult ") && !x.l.endsWith(" retry"))
  .map(
    (x) => (!x.r && !replies.find((y) => y.l === `${x.l} retry`)?.r) || scenario === "unverified",
  );
if (
  out.reportAfterwards.filter(
    (x) => x.kind === "consultation" && x.reportAfterwards.join() === "provisional",
  ).length !== consults.filter(Boolean).length
)
  bad("CONSULTATION NOT REPORTED " + JSON.stringify(out.reportAfterwards));
if (scenario === "consultNoAnswer" && !consults.some(Boolean))
  bad("NO CONSULTATION WITHOUT AN ANSWER");
// every call of the adviser is appended to ADVICE.md by a runner, after it
const advs = labels.filter((x) => x.startsWith("advise ")),
  logs = prompts.filter((p) => p.l.startsWith("advicelog "));
if (
  logs.length !== advs.length ||
  logs.some((p) => !p.prompt.includes(`${DIRM}/ADVICE.md`)) ||
  advs.some((a, k) => labels.indexOf(a) > labels.indexOf(logs[k]?.l))
)
  bad("ADVICE NOT LOGGED " + advs + " / " + logs.map((p) => p.l));
if (scenario === "advice" && logs.map((p) => p.l).join() !== "advicelog A-1 1,advicelog A-1 2")
  bad("ADVICE LOG LABELS " + logs.map((p) => p.l));
// the checks of the project get exactly their four arguments, and a step with warnings passes and is reported
if (
  prompts.some(
    (p) =>
      p.l.startsWith("checks ") &&
      (!p.prompt.includes(`bash ${inRoot(merged.project.tools.checks)} `) ||
        !/checks\.sh \S+ \S+ \S+ \S+`/.test(p.prompt)),
  )
)
  bad("NOT THE CHECKS OF THE PROJECT, OR ANOTHER ARGUMENT");
if (out.final && !out.final.green) bad("FINAL RED " + JSON.stringify(out.final));
const warned = (out.stepWarnings || [])
  .filter((w) => w.pr === "final")
  .map((w) => w.step + ":" + w.lines)
  .join();
if (
  scenario === "stepWarnings" &&
  (warned !== "14:3,9:2" || !out.final.green || calls.diagnose || calls.fix)
)
  bad("WARNINGS NOT PASSED AND REPORTED " + warned + JSON.stringify(out.final));
if (scenario !== "stepWarnings" && (out.stepWarnings || []).length)
  bad("WARNINGS " + JSON.stringify(out.stepWarnings));
// the consultation of a skip lists the dependents; a refused or missing way is asked once more, then deferred
const consultC3 = prompts.find((p) => p.l === "consult C-3");
if (
  consultC3 &&
  (!consultC3.opts.schema.properties.dependents ||
    depsOf(consultC3.prompt)
      .map((d) => d.unit + (d.direct ? "!" : ""))
      .join() !== "C-4!,M-0,B-1,B-2,B-3,B-4,A-2,A-3,A-4")
)
  bad("NO DEPENDENTS IN THE TICKET " + (consultC3 && consultC3.prompt.slice(-400)));
if (scenario === "skipCascade") {
  const again = prompts.find((p) => p.l === "consult C-3 again");
  if (
    !again ||
    !/continue is refused for C-4, whose needs name the skipped unit/.test(again.prompt) ||
    !/no way is given for M-0, B-1/.test(again.prompt)
  )
    bad("REFUSAL NOT RETURNED " + (again && again.prompt.slice(-300)));
  if (
    ["C-4", "M-0"].some((u) => way(u) !== "skip") ||
    way("B-1") !== "defer" ||
    ["B-2", "B-3", "B-4", "A-2", "A-3", "A-4"].some((u) => way(u) !== "continue")
  )
    bad("WAYS " + JSON.stringify(out.cascade));
  // B-1, deferred with no unit to go behind, goes to the decision agent when its lane reaches it, which lets it continue
  const cb = prompts.find((p) => p.l === "consult B-1");
  if (
    !cb ||
    !/B-1 was deferred after the skip of C-3 with no unit to go behind, and its lane has reached it/.test(
      cb.prompt,
    ) ||
    !cb.opts.schema.properties.choice.enum.includes("continue") ||
    !(labels.indexOf("impl B-1") > labels.indexOf("consult B-1")) ||
    !prompts.find((p) => p.l === "impl B-1").prompt.includes(`${DIRM}/rescued/B-1-notice.md`)
  )
    bad("DEFERRED NOT CONSULTED " + (cb && cb.prompt.slice(0, 300)));
  if (
    labels.some((x) => /^impl (C-4|M-0)( |$)/.test(x)) ||
    !labels.includes("impl B-2") ||
    !labels.includes("commit A-4")
  )
    bad("CASCADE NOT FOLLOWED " + labels.filter((x) => x.startsWith("impl ")));
  const notice = `${DIRM}/rescued/B-2-notice.md`,
    np = prompts.find((p) => p.l === "notice B-2"),
    ib = prompts.find((p) => p.l === "impl B-2");
  if (
    !np ||
    !np.prompt.includes(`cat >> ${notice}`) ||
    !/Where they are saved: \/tmp\/x\.patch/.test(np.prompt) ||
    !/How to go on: the helper of C-2/.test(np.prompt) ||
    labels.indexOf("notice B-2") > labels.indexOf("impl B-2")
  )
    bad("NO NOTICE BEFORE THE DEPENDENT " + (np && np.prompt));
  if (
    !ib.prompt.includes(notice) ||
    !readChecks.some((x) => x.target === "impl B-2" && x.expected.includes(notice)) ||
    prompts.some((p) => p.l === "impl C-1" && p.prompt.includes("notice.md"))
  )
    bad("NOTICE NOT READ " + ib.prompt.slice(0, 300));
  if (
    !ledgerInputs.some((x) =>
      x.inp.entry.decision.startsWith(
        "skip: r; the dependents: C-4: skip, M-0: skip, B-1: defer, B-2: continue (missing: the edits of C-3 in mods/c3; instead: the helper of C-2)",
      ),
    )
  )
    bad("DEPENDENTS NOT RECORDED");
  if (
    !out.recovery.some(
      (r) => r.event === "a skip whose edits another unit needs" && r.unit === "C-3",
    )
  )
    bad("SKIP NOT A RECOVERY EVENT " + JSON.stringify(out.recovery));
}
if (
  scenario === "skipUncovered" &&
  (!labels.includes("consult C-3 again") ||
    !C3DEPS.every((u) => way(u) === "defer:script") ||
    labels.some((x) => /^impl (C-4|B-[1-4]|A-[234])/.test(x)))
)
  bad("UNCOVERED NOT DEFERRED " + JSON.stringify(out.cascade));
if (
  scenario === "consultNoAnswer" &&
  (labels.includes("consult C-3 again") || !C3DEPS.every((u) => way(u) === "defer:script"))
)
  bad("NO ANSWER NOT DEFERRED " + JSON.stringify(out.cascade));
if (out.cascade.some((c) => !out.skippedByDecision.some((x) => x.unit === c.skipped)))
  bad("CASCADE WITHOUT A SKIP " + JSON.stringify(out.cascade));
// the fourth reason of "report afterwards": a decision that changes the purpose or the specification of a design
if (
  scenario === "designChange" &&
  (asked("question") !== "design change" || !ledgerInputs.some((x) => x.inp.entry.designChange))
)
  bad("DESIGN CHANGE NOT REPORTED " + JSON.stringify(out.reportAfterwards));
// two failures of one agent: after the retry the recovery role is called; when it finds the work cannot go on, the lane stops
if (DEAD[scenario]) {
  const dead = labels.filter((x) => DEAD[scenario].test(x));
  const at = labels.indexOf(dead.find((x) => x.endsWith(" retry")));
  const rec = labels.findIndex(
    (x, i) => i > at && /^recover \S+ two-failures-of-one-agent$/.test(x),
  );
  if (at < 0 || rec < 0 || !out.recovery.some((r) => r.event === "two failures of one agent"))
    bad("NO RECOVERY AFTER TWO FAILURES " + dead + " " + recovers);
}
if (
  scenario === "deadReview" &&
  (!out.consultations.some(
    (c) =>
      c.unit === "D-1" &&
      /asks for a plan change after the event "two failures of one agent": defer D-2 behind D-3/.test(
        c.what,
      ),
  ) ||
    out.stoppedLanes.length)
)
  bad("NO PLAN CONSULTATION " + JSON.stringify(out.consultations));
if (
  scenario === "deadReviewStop" &&
  (!out.stoppedLanes.some((x) => x.lane === "WD" && x.unit === "D-1") ||
    labels.includes("impl D-2") ||
    !labels.includes("impl C-1"))
)
  bad("NOT STOPPED BY THE RECOVERY " + JSON.stringify(out.stoppedLanes));
// a stopped lane: the recovery role repairs it and the lane goes on with A-1, or it cannot and the lane stays stopped
if (
  scenario === "scriptError" &&
  (!(
    labels.indexOf("recover C-4 stopped-lane") >= 0 &&
    labels.indexOf("impl A-1") > labels.indexOf("recover C-4 stopped-lane")
  ) ||
    out.stoppedLanes.length ||
    !out.failures.some((f) => f.stage === "C-4" && /recovery agent repaired it/.test(f.what)))
)
  bad("STOPPED LANE NOT REPAIRED " + JSON.stringify(out.stoppedLanes));
if (
  scenario === "scriptErrorStop" &&
  (!out.stoppedLanes.some((x) => x.lane === "WC" && x.unit === "C-4") ||
    labels.includes("impl A-1") ||
    !blockedIds.includes("A-1"))
)
  bad("STOPPED LANE GOES ON " + JSON.stringify(out.stoppedLanes));
// every call of the recovery role and of the integrator is followed by the guard, and every recovery call is recorded
const base = (x) => x.replace(/ (retry|reread)$/, "");
const guarded = [
  ...new Set(labels.filter((x) => /^(recover|discard|leaveout|sync|integrate) /.test(x)).map(base)),
];
const unguarded = guarded.filter(
  (x) => !labels.some((y, i) => y === `guard ${x}` && i > labels.indexOf(x)),
);
if (unguarded.length) bad("NO GUARD AFTER " + unguarded);
// every call, also a label that comes twice (a range rewound twice)
const recCalls = labels.filter(
  (x) => /^(recover|discard|leaveout) /.test(x) && !/ (retry|reread)$/.test(x),
);
if (
  out.recovery.length !== recCalls.length ||
  out.judgments.filter((j) => j.kind === "recovery").length !== recCalls.length ||
  !labels.includes("guard start") ||
  labels.indexOf("guard start") > labels.findIndex((x) => x.startsWith("worktree "))
)
  bad("RECOVERY NOT RECORDED " + recCalls.length + " " + out.recovery.length);
// one lane: the history check, the refused operation, the truncated tree, low disk
if (ONE) {
  const at = (label) => labels.indexOf(label);
  const prs = out.prs.map((p) => p.pr + ":" + p.integrated).join();
  if (
    scenario === "oneLaneHistory" &&
    (prs !== "P1:true,P2:true,P3:true" ||
      !(
        at("history L-2") < at("recover L-2 unexpected-git-history") &&
        at("recover L-2 unexpected-git-history") < at("history L-2 again") &&
        at("history L-2 again") < at("impl L-2")
      ) ||
      !/no unit record names: \[".{8}: chore: a stray commit"\]/.test(
        prompts[at("recover L-2 unexpected-git-history")].prompt,
      ) ||
      out.refusedOperations.length)
  )
    bad("HISTORY NOT REPAIRED " + prs);
  if (
    scenario === "oneLaneRefused" &&
    (out.refusedOperations.length !== 1 ||
      !/the branch main moved/.test(out.refusedOperations[0].errors.join()) ||
      !out.stoppedLanes.some((x) => x.unit === "L-2" && x.reason.startsWith("refused:")) ||
      at("impl L-2") >= 0 ||
      recovers.some((x) => /stopped-lane/.test(x)) ||
      !out.recovery.some((r) => r.event === "unexpected git history"))
  )
    bad("REFUSED NOT STOPPED " + JSON.stringify(out.refusedOperations));
  if (
    scenario === "oneLaneTruncated" &&
    (prs !== "P1:true,P2:true,P3:true" ||
      !(
        at("record L-3") < at("recover L-3 truncated-tree") &&
        at("recover L-3 truncated-tree") < at("record L-3 again")
      ) ||
      !/deletes 3 paths outside the unit.s files and the reported paths: \["base.txt","mods\/c1\/src\/lib.rs","mods\/c2\/src\/lib.rs"\]/.test(
        prompts[at("recover L-3 truncated-tree")].prompt,
      ) ||
      !sh("git ls-tree -r --name-only feature/m-p2").includes("mods/c1/src/lib.rs"))
  )
    bad("TRUNCATED NOT REPAIRED " + prs);
  if (
    scenario === "oneLaneMinFree" &&
    (out.disk.map((d) => d.at).join() !== "L-1,L-1 again" ||
      !(
        at("recover L-1 low-disk") > at("clean L-1") &&
        at("recover L-1 low-disk") < at("clean L-1 again")
      ))
  )
    bad("LOW DISK NOT RECOVERED " + out.disk.map((d) => d.at));
  if (
    scenario === "oneLaneAddOn" &&
    !(
      at("recover L-4 failed-unit-record-check") > at("record L-4") &&
      at("record L-4 again") > at("recover L-4 failed-unit-record-check")
    )
  )
    bad("RECORD NOT RECOVERED");
}
// every scenario: the phase of a call is the phase of its role, and is one of meta.phases
const PHASES = [...src.matchAll(/\{ title: "([^"]+)" \}/g)].map((x) => x[1]);
const PHASE_WANT = {
  impl: "Implement",
  review: "Review",
  audit: "Review",
  fix: "Fix",
  checks: "Check",
  wait: "Check",
  diagnose: "Check",
  commit: "Commit",
  settle: "Commit",
  fixup: "Commit",
  specs: "Commit",
  consult: "Decide",
  decide: "Decide",
  measure: "Measure",
  advise: "Advise",
  advicelog: "Advise",
  recover: "Recover",
  discard: "Recover",
  leaveout: "Recover",
  sync: "Integrate",
  integrate: "Integrate",
  bench: "Measure",
  worktree: "Setup",
};
// the Fable review of the whole version is a whole reviewer, the Opus review of it a reviewer
const phaseWant = (l) =>
  l.startsWith("review whole fable ") ? "Whole review" : PHASE_WANT[l.split(" ")[0]];
const badPhase = prompts
  .filter(
    (p) =>
      !PHASES.includes(p.opts.phase) ||
      (p.l !== "commit list" && phaseWant(p.l) && phaseWant(p.l) !== p.opts.phase),
  )
  .map((p) => `${p.l}:${p.opts.phase}`);
if (badPhase.length) bad("PHASE " + badPhase.slice(0, 5));
// one lock holds every file a runner writes
if (fileOverlap) bad("FILES WRITTEN AT ONCE " + fileOverlap);
// the clean runs after every unit of every lane
const recorded = labels.filter((x) => /^record \S+$/.test(x)).map((x) => x.split(" ")[1]);
if (recorded.some((u) => labels.lastIndexOf(`clean ${u}`) < labels.indexOf(`record ${u}`)))
  bad("NO CLEAN AFTER A UNIT " + recorded.filter((u) => !labels.includes(`clean ${u}`)));
// the lists that enter a prompt from the state of the run are sorted: the earlier decisions, the accepted departures,
// the recorded subjects of the history check
const sorted = (xs) => xs.every((x, i) => i === 0 || xs[i - 1] <= x);
for (const p of prompts) {
  const e =
    /Decisions already taken in this run for \S+ \(when the question is the same one, give the same answer\): (\[.*?\])\n/.exec(
      p.prompt,
    );
  if (e && !sorted(JSON.parse(e[1]).map((x) => x.question))) bad("EARLIER NOT SORTED " + e[1]);
  const a = /accepted \(never ask to undo them\): (\[.*?\])\n/.exec(p.prompt);
  if (a && !sorted(JSON.parse(a[1]).map((x) => `${x.unit}\u0000${x.what}`)))
    bad("DEPARTURES NOT SORTED " + a[1]);
  const h =
    p.l.startsWith("history ") &&
    JSON.parse(/<<'UNIT_JSON'\n(.*)\nUNIT_JSON/s.exec(p.prompt)[1]).subjects;
  if (h && !sorted(h)) bad("SUBJECTS NOT SORTED " + h);
}
if (
  scenario === "stableOrder" &&
  (!prompts.some(
    (p) =>
      p.l === "decide A-1 0" &&
      p.prompt.includes(
        '[{"question":"alpha?","decision":"d"},{"question":"zeta?","decision":"d"}]',
      ),
  ) ||
    !prompts.some(
      (p) =>
        p.prompt.includes('accepted (never ask to undo them): [{"unit":"A-1"') &&
        p.prompt.includes('{"unit":"C-1"'),
    ))
)
  bad("NOT BOTH SORTED LISTS SEEN");
// continue is refused for a dependent that needs a unit skipped in the same answer
if (
  scenario === "skipCascadeSkipped" &&
  (!/continue is refused for B-1, whose needs name the skipped unit or a unit skipped in this answer/.test(
    (prompts.find((p) => p.l === "consult C-3 again") || {}).prompt,
  ) ||
    way("B-1") !== "defer:script" ||
    way("B-2") !== "continue" ||
    labels.includes("impl B-1"))
)
  bad("CONTINUE AFTER A SKIP IN THE SAME ANSWER " + JSON.stringify(out.cascade));
// the plan changes: each is written and checked on the live plan before it holds, and goes to the record and the report
const lastPlan = planChecks.length ? planChecks[planChecks.length - 1].plan : null;
const pr = (id) => lastPlan && lastPlan.prs.find((p) => p.id === id).units.join();
const integ = (id) => (prompts.find((p) => p.l === `integrate ${id}`) || { prompt: "" }).prompt;
const nth = (label, n) => labels.reduce((a, x, i) => (x === label ? [...a, i] : a), [])[n] ?? -1;
const changes = (out.planChanges || []).map((c) => c.change.join("; ")).join(" | ");
if (
  scenario.startsWith("plan") &&
  ![
    "planDeferRefused",
    "planRewind",
    "planRewindRefused",
    "planMoveEnded",
    "planRewindLimit",
  ].includes(scenario) &&
  (!planChecks.length || !out.judgments.some((j) => j.kind === "plan change"))
)
  bad("PLAN CHANGE NOT CHECKED OR RECORDED " + JSON.stringify(planChecks.map((x) => x.note)));
if (
  scenario === "planDefer" &&
  (pr("PR1") !== "P-1" ||
    pr("PR2") !== "P-3,P-2,P-4,Q-1,Q-2" ||
    !(nth("impl P-2", 1) > labels.indexOf("record P-3")) ||
    /"P-2"/.test(integ("PR1")) ||
    !/"P-2"/.test(integ("PR2")) ||
    !/P-2 goes behind P-3; P-2 moves from PR1 to PR2/.test(changes) ||
    !out.planWarnings.some(
      (w) =>
        w.warning === "R-1 (lane W3) needs P-4 of lane W1: the lane is rebased onto its commit",
    ) ||
    !ledgerInputs.some((x) =>
      x.inp.entry.decision.startsWith(
        "P-2 goes behind P-3; P-2 moves from PR1 to PR2; warnings of the check: R-1 (lane W3) needs P-4",
      ),
    ))
)
  bad("NOT DEFERRED " + changes + " " + JSON.stringify(lastPlan && lastPlan.prs));
if (
  scenario === "planDeferRefused" &&
  (!/the check of the live plan refused it: P-2 \(lane W1\) waits for R-2 of lane W3, which starts after it/.test(
    (prompts.find((p) => p.l === "consult P-2 again") || {}).prompt,
  ) ||
    lastPlan ||
    out.planChanges.length ||
    !out.skippedByDecision.some((c) => c.unit === "P-2"))
)
  bad("REFUSAL NOT RETURNED " + JSON.stringify(planChecks.map((x) => x.note)));
if (
  scenario === "planMoveEnded" &&
  (!/Your answer was refused: the lane W2 has ended/.test(
    (prompts.find((p) => p.l === "consult P-2 again") || {}).prompt,
  ) ||
    planChecks.length ||
    !out.skippedByDecision.some((c) => c.unit === "P-2") ||
    out.stoppedLanes.length)
)
  bad("MOVE INTO AN ENDED LANE " + JSON.stringify(out.stoppedLanes));
if (
  scenario === "planMove" &&
  (pr("PR3") !== "R-1,R-2,P-2" ||
    lastPlan.units.find((u) => u.id === "P-2").lane !== "W3" ||
    !prompts
      .filter((p) => p.l === "impl P-2")
      .pop()
      .prompt.includes("/wt/W3 ") ||
    !/"P-2"/.test(integ("PR3")))
)
  bad("NOT MOVED " + changes);
if (
  scenario === "planSplit" &&
  (pr("PR1") !== "P-1,P-2-1,P-2-2" ||
    lastPlan.units.find((u) => u.id === "P-2-2").needs.join() !== "P-2-1" ||
    !["impl P-2-1", "impl P-2-2", "record P-2-1", "record P-2-2"].every((x) =>
      labels.includes(x),
    ) ||
    !/"P-2-2"/.test(integ("PR1")) ||
    !(labels.indexOf("recover P-2 design-change") > labels.indexOf("consult P-2")) ||
    !/changed a design: A: the specification of P-2 comes in two parts/.test(
      prompts[labels.indexOf("recover P-2 design-change")].prompt,
    ) ||
    !out.reportAfterwards.some(
      (x) => x.kind === "consultation" && x.reportAfterwards.includes("design change"),
    ))
)
  bad("NOT SPLIT " + changes);
if (
  scenario === "planCascadePlace" &&
  (way("P-3") !== "defer" ||
    !out.cascade.some((c) => c.unit === "P-3" && c.after === "P-4" && c.notice) ||
    !(labels.indexOf("impl P-3") > labels.indexOf("record P-4")) ||
    !(labels.indexOf("notice P-3") < labels.indexOf("impl P-3")) ||
    !lastPlan ||
    lastPlan.units.map((u) => u.id).join() !== "P-1,P-2,P-4,P-3,Q-1,Q-2,R-1,R-2")
)
  bad("DEPENDENT NOT PLACED " + JSON.stringify(out.cascade));
if (
  scenario === "planRewind" &&
  (!(nth("impl Q-1", 1) > labels.indexOf("recover Q-2 rewind")) ||
    !prompts[nth("impl Q-1", 1)].prompt.includes("This unit is done again after a rewind: r.") ||
    prompts[nth("impl Q-1", 0)].prompt.includes("after a rewind") ||
    !/back to Q-1: Q-1, Q-2 are done again from sha-P-|back to Q-1: Q-1, Q-2 are done again from m0/.test(
      changes,
    ) ||
    !labels.includes("record Q-2") ||
    out.stoppedLanes.length ||
    /msg Q-1/.test(prompts[nth("history Q-1", 1)].prompt))
)
  bad("NOT REWOUND " + changes);
if (
  scenario === "planRewindRefused" &&
  (!/units of other lanes depend on the range P-1, P-2, P-3, P-4: R-1, R-2/.test(
    (prompts.find((p) => p.l === "consult P-3 again") || {}).prompt,
  ) ||
    labels.some((x) => x.endsWith(" rewind")) ||
    nth("impl P-1", 1) >= 0)
)
  bad("REWIND NOT REFUSED");
if (
  scenario === "deadReviewRewind" &&
  (!labels.includes("recover E-3 rewind") ||
    !(nth("impl E-2", 1) > labels.indexOf("recover E-3 rewind")) ||
    !prompts[nth("impl E-2", 1)].prompt.includes("done again after a rewind") ||
    out.stoppedLanes.length)
)
  bad("RECOVERY REWIND NOT CARRIED OUT " + JSON.stringify(out.stoppedLanes));
if (
  scenario === "deadReview" &&
  ["defer", "move", "split", "rewind"].some(
    (c) =>
      !prompts.find((p) => p.l === "consult D-1").opts.schema.properties.choice.enum.includes(c),
  )
)
  bad("NO PLAN CHOICES IN THE PLAN CONSULTATION");
if (
  scenario === "lowDiskLanes" &&
  !(
    labels.indexOf("clean Q-1") < labels.indexOf("recover Q-1 low-disk") &&
    labels.indexOf("recover Q-1 low-disk") < labels.indexOf("clean Q-1 again")
  )
)
  bad("LOW DISK NOT RECOVERED ON A LANE");
// the queues: lanes in progress (from the start of their worktree to the start of their end clean), units at once (from the
// feedback copy to the record), heavy jobs at once
const inProgress = () => {
  let n = 0,
    max = 0;
  for (const e of events) {
    if (e.start && /^worktree L|^worktree W/.test(e.start)) max = Math.max(max, ++n);
    if (e.start && e.start.endsWith(" end") && e.start.startsWith("clean ")) n--;
  }
  return max;
};
const unitsAtOnce = () => {
  let n = 0,
    max = 0;
  for (const e of events) {
    if (e.start && /^feedback [A-Z]/.test(e.start) && !e.start.startsWith("feedback PR"))
      max = Math.max(max, ++n);
    if (e.reply && /^record \S+$/.test(e.reply)) n--;
  }
  return max;
};
const starts = labels
  .filter((x) => x.startsWith("worktree L"))
  .map((x) => x.split(" ")[1])
  .join();
if (
  scenario === "queueLanes" &&
  (starts !== "L3,L2,L1,L5,L6,L4" ||
    inProgress() !== 4 ||
    labels.indexOf("worktree L6") < labels.findIndex((x) => x.endsWith(" end")) ||
    maxHeavyRunning !== 4 ||
    unitsAtOnce() !== 4 ||
    !["L1", "L2", "L3", "L4", "L5", "L6"].every(
      (x) =>
        labels.includes(`clean ${x} end`) &&
        JSON.parse(
          /<<'UNIT_JSON'\n(.*)\nUNIT_JSON/s.exec(
            prompts.find((p) => p.l === `clean ${x} end`).prompt,
          )[1],
        ).mode === "all",
    ))
)
  bad(
    `LANE QUEUE starts ${starts} lanes ${inProgress()} heavy ${maxHeavyRunning} units ${unitsAtOnce()}`,
  );
if (scenario === "queueUnits" && unitsAtOnce() !== 2) bad("UNIT QUEUE " + unitsAtOnce());
if (scenario === "queueUnitsOne" && (unitsAtOnce() !== 1 || inProgress() !== 6))
  bad("ONE UNIT " + unitsAtOnce() + " " + inProgress());
if (scenario === "queueHeavy" && maxHeavyRunning !== 2) bad("HEAVY LIMIT " + maxHeavyRunning);
if (scenario.startsWith("queue") && out.prs.some((p) => !p.integrated))
  bad("PRS " + JSON.stringify(out.prs));
if (
  scenario === "valve" &&
  (!out.planWarnings.some((w) =>
    /waited for the lane W1, which had not started, so it started over the limit of 1 lanes/.test(
      w.warning,
    ),
  ) ||
    labels.filter((x) => x.startsWith("worktree W")).join() !==
      "worktree W2,worktree W1,worktree W3" ||
    !out.prs[0].integrated)
)
  bad("NO VALVE " + JSON.stringify(out.planWarnings));
if (scenario !== "valve" && out.planWarnings.some((w) => /over the limit/.test(w.warning)))
  bad("VALVE WITHOUT A NEED");
// one range is rewound at most twice; the third rewind is refused, the lane stops and the end report lists it
if (
  scenario === "planRewindLimit" &&
  (labels.filter((x) => x === "recover Q-2 rewind").length !== 2 ||
    out.refusedRewinds.length !== 1 ||
    out.refusedRewinds[0].range.join() !== "Q-1,Q-2" ||
    !out.stoppedLanes.some((x) => x.lane === "W2" && /was rewound twice already/.test(x.reason)) ||
    !labels.includes("impl R-1"))
)
  bad("REWIND NOT LIMITED " + JSON.stringify(out.refusedRewinds));
if (scenario !== "planRewindLimit" && (out.refusedRewinds || []).length)
  bad("REWIND REFUSED " + JSON.stringify(out.refusedRewinds));
const unitJson = (l) =>
  JSON.parse(/<<'UNIT_JSON'\n(.*)\nUNIT_JSON/s.exec(prompts.find((p) => p.l === l).prompt)[1]);
// a fork branch runs in its child worktree at the head of its lane beside the lane; its join cherry-picks the branch
// commits in table order, records them with remap, runs the unit checks on the merged commits and removes the child's build
if (scenario.startsWith("fork")) {
  const at = (x) => labels.indexOf(x);
  const wk = prompts.find((p) => p.l === "worktree W+x");
  if (
    !wk ||
    !wk.prompt.includes(
      `mkwt.sh ${REPO} ${ROOTD} ${REPO}/tools/setup.sh vmockfork W+x sha-F-1\``,
    ) ||
    !(at("worktree W+x") > at("record F-1"))
  )
    bad("NO CHILD WORKTREE AT THE LANE HEAD " + (wk && wk.prompt));
  if (
    !["impl F-2", "impl F-3"].every((x) =>
      prompts.find((p) => p.l === x).prompt.includes(`${ROOTD}/wt/W+x `),
    ) ||
    !prompts.find((p) => p.l === "impl F-4").prompt.includes(`${ROOTD}/wt/W `)
  )
    bad("BRANCH NOT IN ITS CHILD WORKTREE");
  if (!(at("impl F-4") < at("record F-2"))) bad("BRANCH NOT BESIDE THE LANE");
  const jp = prompts.find((p) => p.l === "integrate F-5 join");
  if (
    !jp ||
    !jp.prompt.includes('[{"unit":"F-2","sha":"sha-F-2"},{"unit":"F-3","sha":"sha-F-3"}]') ||
    !(at("integrate F-5 join") > at("record F-4")) ||
    !(at("integrate F-5 join") > at("record F-3"))
  )
    bad("JOIN " + (jp && jp.prompt.slice(-300)));
  const order = [
    "integrate F-5 join",
    "remap F-5 join",
    "checks F-5-join-c1",
    "remap F-5-join read",
    "clean W+x join",
    "impl F-5",
  ].map(at);
  if (
    order.some((x, i) => x < 0 || (i && x < order[i - 1])) ||
    unitJson("clean W+x join").mode !== "all" ||
    unitJson("remap F-5 join")
      .units.map((u) => u.new)
      .join() !== "sha-F-2',sha-F-3'"
  )
    bad("JOIN STEPS " + order);
  // the PR order is the order of the commits after the join, and the dependent lane is rebased onto the commit it needs
  if (
    unitJson("point PR1 before")
      .units.map((u) => u.unit)
      .join() !== "F-1,F-4,F-2,F-3,F-5"
  )
    bad("PR ORDER " + JSON.stringify(unitJson("point PR1 before").units));
  const rb = prompts.find((p) => p.l === "integrate V-1 rebase");
  if (
    !rb ||
    !/The new base: the commit of F-5, sha-F-5'*\. The old base: m0\./.test(rb.prompt) ||
    prompts.some((p) => p.l === "integrate V-2 rebase")
  )
    bad("NO REBASE " + (rb && rb.prompt.slice(-300)));
  if (
    !/onto the final tip of the PR below, feature\/f-1\./.test(
      prompts.find((p) => p.l === "integrate PR2").prompt,
    ) ||
    out.prs.some((p) => !p.integrated)
  )
    bad("CHAIN " + JSON.stringify(out.prs));
  if (!cmds.some((c) => c === `rm -rf ${ROOTD}/target-W+x`)) bad("CHILD TARGET KEPT " + cmds);
  // the chain moves the lane with the joined branch commits at their new shas, in the order of the commits
  if (
    !prompts
      .find((p) => p.l === "integrate PR1")
      .prompt.includes(
        `"commits":[{"unit":"F-1","sha":"sha-F-1"},{"unit":"F-4","sha":"sha-F-4"},{"unit":"F-2","sha":"sha-F-2'"},{"unit":"F-3","sha":"sha-F-3'"},{"unit":"F-5","sha":"sha-F-5"}]`,
      )
  )
    bad("CHAIN COMMITS " + prompts.find((p) => p.l === "integrate PR1").prompt.slice(-500));
}
// the rebase of WA replays none of the commits of the started PR1 (A-1), and its new base holds them: the PR branch of B-1
if (scenario === "rebaseStarted") {
  const rb = prompts.find((p) => p.l === "integrate A-2 rebase");
  if (
    !rb ||
    !/The new base: the PR branch feature\/s-2, feature\/s-2\. The old base: sha-A-1'*\. The commits of the line that are already there, in their order: \[\]\./.test(
      rb.prompt,
    ) ||
    !(labels.indexOf("integrate A-2 rebase") > labels.indexOf("point PR2 after")) ||
    labels.includes("consult A-2") ||
    out.prs.some((p) => !p.integrated)
  )
    bad("STARTED PR REPLAYED " + (rb && rb.prompt.slice(-300)) + JSON.stringify(out.prs));
}
if (
  scenario === "wholeDetach" &&
  (labels.some((x) => x.startsWith("review whole ")) ||
    out.final ||
    !out.unresolved.some(
      (u) =>
        u.stage === "whole" &&
        /could not be detached at feature\/node-semantics: the worktree is in use/.test(u.reason),
    ))
)
  bad("WHOLE STAGE WITHOUT ITS WORKTREE " + JSON.stringify(out.unresolved));
if (
  scenario === "fork" &&
  (labels.includes("integrate F-5 join opus") ||
    labels.some((x) => x.startsWith("review F-5-join ")))
)
  bad("OPUS OR REVIEW WITHOUT A CONFLICT");
// an unsolved conflict brings Opus; its resolution beyond the markers goes to the decision record and is reviewed again
if (
  scenario === "forkConflict" &&
  (!(labels.indexOf("integrate F-5 join opus") > labels.indexOf("guard integrate F-5 join")) ||
    !out.judgments.some(
      (j) =>
        j.kind === "integration" &&
        /kept both queues \(beyond the conflict markers: mods\/F-4\/src\/mod\.rs\)/.test(
          j.decision,
        ),
    ) ||
    !(labels.indexOf("review F-5-join sonnet 1") > labels.indexOf("remap F-5 join")) ||
    labels.includes("consult F-5"))
)
  bad("CONFLICT NOT CARRIED " + labels.filter((x) => /F-5/.test(x)));
// one lane with a fork, on real git: the join's cherry-picks are the lane's commits, and the PR branch holds them in that order
if (scenario === "oneLaneFork") {
  const subj = sh("git log --reverse --format=%s main..feature/m-p1").split("\n").join();
  if (
    subj !==
      "refactor(node): step 1,refactor(node): step 3,refactor(node): step 2,refactor(node): step 4" ||
    out.prs.some((p) => !p.integrated) ||
    recovers.length
  )
    bad("FORK ON ONE LANE " + subj + JSON.stringify(out.prs) + recovers);
  if (
    sh(`git rev-parse lane/vmock1fork/L+x`) === shSha("refactor(node): step 2") ||
    !globalThis.__picks ||
    fs.existsSync(`${ROOTD}/target-L+x`)
  )
    bad("NOT A CHERRY-PICK, OR THE CHILD TARGET STAYED");
}

console.log("PASS", scenario);
console.log(
  JSON.stringify({
    skipped: (out.skippedUnits || []).map((x) => x.unit),
    scenario,
    prs: out.prs.map(
      (p) => p.pr + ":" + p.integrated + (p.note ? "(" + p.note.slice(0, 30) + ")" : ""),
    ),
    final: out.final,
    failed: out.failedUnits,
    unresolved: out.unresolved.map((u) => u.stage + ":" + u.reason.slice(0, 40)),
    bench: out.bench.map(
      (b) => `${b.unit}#${b.tag}${b.adopted === undefined ? "" : ":" + b.adopted}`,
    ),
    aloneViolations,
    benchOverlap,
    calls,
    reportAfterwards: out.reportAfterwards.length,
    impossible: out.impossible.length,
    standards: out.proposedStandards.length,
  }),
);
