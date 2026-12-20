/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/**
 * The small steps of a round that need no judgement: a runner runs one mode with its input on stdin,
 * and the mode prints the reply of the runner as one JSON line.
 *
 *   node step.mjs <mode>
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { appendFile, copyFile, mkdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";

/** The input on stdin, with the fields of every mode. */
interface Input {
  from: string;
  to: string;
  file: string;
  text: string;
  entry: Record<string, unknown>;
  fields: string[];
  wt: string;
  repo: string;
  sha: string;
  name: string;
  branch: string;
  base: string;
  branches: string[];
  files: string[];
  command: string[];
  commands: string[];
  root: string;
  version: string;
  into: string;
  lanes: string[];
  start: string;
  waitSeconds: number;
  delaySeconds: number;
}

/** The fields between two records of a log. */
const END = "\x1e";

const mode = process.argv[2] ?? "";
let text = "";
for await (const chunk of process.stdin) text += chunk;

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const run = (cmd: string, args: string[], cwd?: string) => {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

  return {
    ok: r.status === 0,
    out: (r.stdout ?? "").trimEnd(),
    all: `${r.stdout ?? ""}${r.stderr ?? ""}${r.error?.message ?? ""}`.trim(),
  };
};
const git = (dir: string, ...args: string[]) => run("git", ["-C", dir, ...args]);
/** The output of a git command that must succeed. */
const read = (dir: string, ...args: string[]) => {
  const r = git(dir, ...args);
  if (!r.ok) throw new Error(`git ${args.join(" ")}: ${r.all}`);

  return r.out;
};
const lines = (s: string) => s.split("\n").filter(Boolean);
const done = (ok: boolean, note = "") => ({ ok, note });
const dirty = (wt: string) => read(wt, "status", "--porcelain", "--untracked-files=all");

/** The next free entry of an adviser log, A1 for a new one. */
async function advice({ file, entry, fields }: Input) {
  await mkdir(path.dirname(file), { recursive: true });
  const before = existsSync(file) ? await readFile(file, "utf8") : "";
  const last = Math.max(0, ...[...before.matchAll(/^## A(\d+)$/gm)].map((m) => Number(m[1])));
  const said = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v ?? ""));
  const body = fields.map((f) => `${f}: ${said(entry[f])}`);
  await appendFile(file, `## A${last + 1}\n${body.join("\n")}\n\n`);

  return done(true);
}

/** Waits for the line DONE of a check run and returns what the file holds. */
async function summaryOf(file: string, waitSeconds: number) {
  const until = Date.now() + waitSeconds * 1000;
  for (;;) {
    const summary = existsSync(file) ? await readFile(file, "utf8") : "";
    const isDone = /^DONE\s*$/m.test(summary);
    if (isDone || Date.now() >= until) return { ok: true, done: isDone, summary };
    await sleep(Math.min(2000, Math.max(100, until - Date.now())));
  }
}

const MODES: Record<string, (a: Input) => unknown> = {
  async copy({ from, to }) {
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(from, to);

    return done(true);
  },
  async append({ file, text: added }) {
    await mkdir(path.dirname(file), { recursive: true });
    await appendFile(file, `${added}\n`);

    return done(true);
  },
  advice,
  worktree({ repo, wt, branch, command }) {
    if (existsSync(wt) && git(wt, "branch", "--show-current").out === branch) return done(true);
    const [cmd = "", ...args] = command;
    const r = run(cmd, args, repo);

    return done(r.out.split("\n").at(-1) === `worktree ${wt}`, r.all.slice(-2000));
  },
  head: ({ wt }) => ({ ok: true, sha: read(wt, "rev-parse", "HEAD"), note: "" }),
  resume({ wt, sha }) {
    const head = read(wt, "rev-parse", "HEAD");
    const detail = lines(read(wt, "show", "--name-only", "--format=", "HEAD"));
    const note = head === sha ? "" : `the head is ${head}`;

    return { ok: head === sha, sha: read(wt, "rev-parse", "HEAD^"), detail, note };
  },
  tip({ wt }) {
    const note = read(wt, "log", "-1", "--format=%H%n%s");
    const isFixup = /^(fixup|squash)! /.test(note.split("\n")[1] ?? "");

    return { ok: !isFixup, note, detail: lines(dirty(wt)) };
  },
  ref({ wt, name }) {
    const r = git(wt, "update-ref", name, "HEAD");

    return done(r.ok, r.all);
  },
  switch({ wt, branch }) {
    const left = dirty(wt);
    if (left) return done(false, left);
    const r = git(wt, "switch", branch);

    return done(r.ok, r.ok ? "" : r.all);
  },
  detach({ wt, branch }) {
    const r = git(wt, "switch", "--detach", branch);

    return done(r.ok, r.ok ? "" : r.all);
  },
  async exists({ files }) {
    const missing: string[] = [];
    for (const f of files) {
      const found = await stat(f).catch(() => null);
      if (!found || !found.size) missing.push(f);
    }

    return done(!missing.length, missing.join(", "));
  },
  log: ({ repo, base, branches }) => ({
    ok: true,
    prs: branches.map((branch, i) => ({
      branch,
      commits: read(
        repo,
        "log",
        "--reverse",
        `--format=%H%x00%B${END}`,
        `${branches[i - 1] ?? base}..${branch}`,
      )
        .split(END)
        .map((c) => c.trim())
        .filter(Boolean)
        .map((c) => {
          const [sha = "", message = ""] = c.split("\0");

          return { sha, message: message.trim() };
        }),
    })),
  }),
  gather: ({ repo, root, version, into, lanes }) => ({
    ok: true,
    lanes: lanes.map((name) => {
      const wt = path.join(root, "wt", name);
      const status = existsSync(wt) ? dirty(wt) : "";
      const cherry = git(repo, "cherry", into, `lane/${version}/${name}`).out;
      const plus = lines(cherry)
        .filter((l) => l.startsWith("+ "))
        .map((l) => l.slice(2))
        .map((sha) => ({
          sha,
          unit: git(repo, "log", "-1", "--format=%(trailers:key=Round-Unit,valueonly)", sha).out,
        }));

      return { name, status, cherry, plus };
    }),
  }),
  // each command is one that the script wrote with literal paths
  remove: ({ repo, commands }) => ({
    ok: true,
    removed: [] as string[],
    evidence: [] as string[],
    kept: commands.flatMap((command) => {
      const r = run("bash", ["-c", command], repo);

      return r.ok ? [] : [{ name: command, place: repo, reason: r.all }];
    }),
  }),
  async checks({ repo, file, start, waitSeconds, delaySeconds }) {
    await rm(file, { force: true });
    await sleep(delaySeconds * 1000);
    spawn("bash", ["-c", start], { cwd: repo, detached: true, stdio: "ignore" }).unref();

    return summaryOf(file, waitSeconds);
  },
  wait: ({ file, waitSeconds }) => summaryOf(file, waitSeconds),
};

/** Prints the reply and ends; a mode that throws says why. */
async function main() {
  const of = MODES[mode];
  if (!of) throw new Error(`usage: step.mjs ${Object.keys(MODES).join("|")}`);

  return of(JSON.parse(text) as Input);
}

try {
  console.log(JSON.stringify(await main()));
} catch (e) {
  console.log(JSON.stringify({ ok: false, note: (e as Error).message }));
  process.exitCode = 1;
}
