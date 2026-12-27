// Copyright (c) 2026 tom96da
// SPDX-License-Identifier: MIT OR Apache-2.0

import { readToken } from "../../src/core/token.ts";

/** A finding of a review. */
export interface Finding {
  id?: string;
  kind?: string;
  content?: string;
  score: number;
  design?: string;
  [key: string]: unknown;
}

/** A read that an agent reports. */
export interface Read {
  file: string;
  quote: string;
}

/** A passage that a decision cites. */
export interface Citation {
  file: string;
  line?: number;
  quote?: string;
}

/** The output of a checker run; a type alias, so that it is a Reply too. */
export type ToolOutput = {
  ok: boolean;
  errors: string[];
  items?: Array<{ file?: string; item?: string; ok: boolean; reason: string }>;
  entry?: string;
  warnings?: string[];
  token?: string;
};

/** The reply of a fake agent; each field is one that a script or a check of either round reads. */
export interface Reply {
  production?: Finding[];
  other?: Finding[];
  previous?: Array<{ id: string; state: string }>;
  resolutions?: Array<{
    id: string;
    resolution: string;
    evidence?: string;
    record?: string;
    productionChanged?: boolean;
  }>;
  openQuestions?: Array<{ title: string; recommendation?: string }>;
  asks?: Array<{ kind: string; question: string; context: string }>;
  reads?: Read[];
  readCheck?: ToolOutput;
  ledger?: ToolOutput;
  outcome?: string;
  decision?: string;
  basis?: string;
  citations?: Citation[];
  measurements?: Citation[];
  provisional?: boolean;
  questionKind?: string;
  approval?: string;
  options?: Array<{ option: string; why: string }>;
  importantKind?: string;
  designChange?: string;
  proposedStandard?: string;
  changedDecision?: boolean;
  /** The decision agent appends its provisional decision all the same. */
  appendsProvisional?: boolean;
  changed?: string[];
  answered?: number;
  notMeasured?: Array<{ id: string; why: string; handout: boolean }>;
  advice?: string;
  /** The items of a reconciler or of a checker. */
  items?: Array<{
    name?: string;
    file?: string;
    item?: string;
    ok?: boolean;
    reason?: string;
    [key: string]: unknown;
  }>;
  ok?: boolean;
  errors?: string[];
  warnings?: string[];
  questions?: Array<{ question: string; context: string }>;
  adviceRequests?: Array<{ kind: string; question: string; context: string }>;
  [key: string]: unknown;
}

/**
 * The nonce and the reading list of the reading check that a prompt asks for.
 *
 * @param prompt - the prompt of the call
 * @returns the input of the check, or undefined when the prompt asks for none
 */
export function readCheckInput(prompt: string) {
  const m = /\n\{"nonce": ("[^"]*"), "expected": (\[.*?\]), "reads": READS\}\n/.exec(prompt);
  if (!m) return undefined;
  return {
    nonce: JSON.parse(m[1] ?? "") as string,
    expected: JSON.parse(m[2] ?? "") as { file: string; part?: string }[],
  };
}

/**
 * The token that a passing reading check of a prompt prints.
 *
 * @param prompt - the prompt of the call
 * @returns the token, or undefined when the prompt asks for no check
 */
export function tokenOf(prompt: string) {
  const input = readCheckInput(prompt);
  return input && readToken(input.nonce, input.expected);
}

/**
 * The reply of an agent told to check its own reading, with the output of that check as
 * `readCheck`, which holds the token when the check passes. A read whose quote says FIRSTLINE
 * fails. A reply that sets `readCheck`, even to undefined, keeps it, and a prompt without the check
 * leaves the reply as it is.
 *
 * @param prompt - the prompt of the call
 * @param reply - the reply of the agent
 * @returns the reply with its reading check
 */
export function withOwnCheck(prompt: string, reply: Reply | null): Reply | null {
  const token = tokenOf(prompt);
  if (!reply || "readCheck" in reply || !token) return reply;
  const items = (reply.reads ?? []).map((r) => ({
    file: r.file,
    ok: !r.quote.includes("FIRSTLINE"),
    reason: r.quote.includes("FIRSTLINE") ? "the quote is on line 1" : "",
  }));
  const ok = items.every((x) => x.ok);
  return { ...reply, readCheck: { ok, errors: [], items, ...(ok ? { token } : {}) } };
}

/** A JSON Schema as the scripts pass it to an agent. */
export interface Schema {
  type?: string;
  properties?: Record<string, Schema>;
  required?: string[];
  enum?: string[];
}

/** The options of one agent call. */
export interface AgentOptions {
  label?: string;
  phase?: string;
  schema?: Schema;
  model?: string;
  effort?: string;
  /** The role of the agent, which the scripts pass on. */
  role?: string;
}

/** One agent call as the fake runtime records it. */
export interface Call {
  /** The place of the call in start order, from 1. */
  i: number;
  label: string;
  model: string;
  /** The phase of the options, else the phase of the last `phase()` call. */
  phase: string;
  prompt: string;
  opts: AgentOptions;
  /** The tick of the start; start and end ticks come from one counter. */
  start: number;
  /** The tick of the reply, or Infinity while the call runs. */
  end: number;
  reply: Reply | null;
  /** The message of the error that the call threw into the script, in place of a reply. */
  threw?: string;
}

/** The answer of a rule: a reply, null for an agent that gave none, or a function of the call. */
export type Answer = Reply | null | ((call: Call) => Reply | null | Promise<Reply | null>);

/** A fake reply. The first rule whose `on` matches the label (and `prompt` the prompt) answers. */
export interface Rule {
  on: RegExp;
  prompt?: RegExp;
  /** The matches, counted from 1, that this rule answers; the other matches go to the next rule. */
  nth?: number | number[];
  /** The rule answers only the calls for which this holds; the others go to the next rule. */
  when?: (call: Call) => boolean;
  reply: Answer;
}

/** How a round shapes the fake agents. */
export interface RuntimeOptions {
  /** The scenario's rules first, then the round's defaults. */
  rules: Rule[];
  /** The virtual milliseconds a call takes before it replies. */
  delay?: (call: Call) => number;
  /** The array the calls are recorded in, when the rules read it during the run. */
  calls?: Call[];
  /** Turns the answer of a rule into the reply of the call. */
  finish?: (reply: Reply | null, call: Call) => Reply | null;
}

/** The end of a run: the result of the script or the error it threw. */
export interface Outcome<R> {
  out: R | null;
  error: Error | null;
}

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (
  ...params: string[]
) => (...values: unknown[]) => Promise<unknown>;

/**
 * A fake Workflow runtime for one run, on virtual time. A call sleeps until the scheduler wakes it,
 * and the scheduler wakes the earliest sleeper only once every reply in progress has settled, so
 * the order of the calls does not depend on the load of the machine.
 */
export class Runtime {
  readonly calls: Call[];
  readonly logs: string[] = [];
  /** The messages of the parallel branches that threw. */
  readonly thunkErrors: string[] = [];
  /** The labels that no rule answered. */
  readonly unmocked: string[] = [];
  private readonly seen = new Map<Rule, number>();
  private readonly sleepers: Array<{ due: number; seq: number; wake: () => void }> = [];
  private readonly waiters: Array<{ holds: () => boolean; wake: () => void }> = [];
  private now = 0;
  private seq = 0;
  private tick = 0;
  private busy = 0;
  private pumping = false;
  private settled = false;
  private hang: ((e: Error) => void) | null = null;
  private phaseNow = "";

  constructor(private readonly options: RuntimeOptions) {
    this.calls = options.calls ?? [];
  }

  /**
   * Evaluates a bundle as the body of an async function, with this runtime's hooks as its free
   * variables. A second run on the same runtime keeps the calls and the counts of the rules.
   *
   * @param src - the bundled script
   * @param args - the input of the Workflow call
   * @returns the result of the script, or the error it threw
   */
  async run<R>(src: string, args: unknown): Promise<Outcome<R>> {
    const body = src.replace(/^export const meta/m, "const meta");
    const fn = new AsyncFunction("args", "agent", "phase", "parallel", "log", "budget", body);
    const budget = { total: null, spent: () => 0, remaining: () => Infinity };
    this.settled = false;
    const hung = new Promise<never>((_, reject) => (this.hang = reject));
    const script = fn(
      args,
      (prompt: string, opts: AgentOptions = {}) => this.agent(prompt, opts),
      (title: string) => (this.phaseNow = title),
      <T>(thunks: Array<() => Promise<T>>) => this.parallel(thunks),
      (message: string) => this.logs.push(message),
      budget,
    );
    try {
      return { out: (await Promise.race([script, hung])) as R, error: null };
    } catch (e) {
      return { out: null, error: e instanceof Error ? e : new Error(String(e)) };
    } finally {
      this.settled = true;
    }
  }

  /**
   * Holds a reply until a condition of the run holds; time goes on while it waits.
   *
   * @param holds - the condition, read on every turn of the scheduler
   */
  async until(holds: () => boolean): Promise<void> {
    if (holds()) return;
    this.busy--;
    this.schedule();
    await new Promise<void>((wake) => this.waiters.push({ holds, wake }));
    this.busy++;
  }

  private async agent(prompt: string, opts: AgentOptions): Promise<Reply | null> {
    const call: Call = {
      i: this.calls.length + 1,
      label: opts.label ?? "",
      model: opts.model ?? "",
      phase: opts.phase ?? this.phaseNow,
      prompt,
      opts,
      start: ++this.tick,
      end: Infinity,
      reply: null,
    };
    this.calls.push(call);
    await this.sleep(this.options.delay?.(call) ?? 1);
    this.busy++;
    try {
      const rule = this.match(call);
      if (!rule) {
        this.unmocked.push(call.label);
        throw new Error(`unmocked label ${call.label}`);
      }
      const r = typeof rule.reply === "function" ? await rule.reply(call) : rule.reply;
      const reply = r === null ? null : structuredClone(r);
      call.reply = this.options.finish ? this.options.finish(reply, call) : reply;
      return call.reply;
    } catch (e) {
      call.threw = e instanceof Error ? e.message : String(e);
      throw e;
    } finally {
      call.end = ++this.tick;
      this.busy--;
      this.schedule();
    }
  }

  private match(call: Call): Rule | undefined {
    for (const rule of this.options.rules) {
      if (!rule.on.test(call.label) || (rule.prompt && !rule.prompt.test(call.prompt))) continue;
      if (rule.when && !rule.when(call)) continue;
      const n = (this.seen.get(rule) ?? 0) + 1;
      this.seen.set(rule, n);
      if (rule.nth === undefined || [rule.nth].flat().includes(n)) return rule;
    }
    return undefined;
  }

  /** The real runtime hands each value back as JSON, so a Set or a Map comes back as {}. */
  private async parallel<T>(thunks: Array<() => Promise<T>>): Promise<Array<T | null>> {
    const values = await Promise.all(
      thunks.map((f) =>
        f().catch((e: unknown) => {
          this.thunkErrors.push(e instanceof Error ? e.message : String(e));
          return null;
        }),
      ),
    );
    return values.map((v) => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T)));
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((wake) => {
      this.sleepers.push({ due: this.now + ms, seq: ++this.seq, wake });
      this.sleepers.sort((a, b) => a.due - b.due || a.seq - b.seq);
      this.schedule();
    });
  }

  private schedule(): void {
    if (this.pumping) return;
    this.pumping = true;
    setImmediate(() => this.pump());
  }

  /** Runs after the microtasks have drained, so every reply in progress has had its turn. */
  private pump(): void {
    this.pumping = false;
    if (this.settled || this.busy) return;
    const ready = this.waiters.findIndex((w) => w.holds());
    if (ready >= 0) {
      this.waiters.splice(ready, 1)[0]?.wake();
      this.schedule();
      return;
    }
    const next = this.sleepers.shift();
    if (!next) {
      this.hang?.(new Error(`HANG after ${this.calls.length} calls`));
      return;
    }
    this.now = next.due;
    next.wake();
    this.schedule();
  }
}
