export const meta = {
  name: "implement-round@tom96da",
  description:
    "Started by the skill /version-rounds:implement <version>, which builds the input object; do not run this directly. Implementation round of one version: units in parallel lanes with a Sonnet review loop per commit, a PR chain with whole-repo checks, an Opus review per PR, one Fable whole review, a decision agent for open questions, cleanup. Pushes nothing.",
  phases: [
    { title: "Setup" },
    { title: "Prepare" },
    { title: "Implement" },
    { title: "Review" },
    { title: "Fix" },
    { title: "Check" },
    { title: "Commit" },
    { title: "Record" },
    { title: "Integrate" },
    { title: "Measure" },
    { title: "Decide" },
    { title: "Advise" },
    { title: "Recover" },
    { title: "Whole review" },
    { title: "Cleanup" },
    { title: "Monitor" },
  ],
};
/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */
// src/core/advice.ts
const ADVICE_SCHEMA = {
	type: "object",
	properties: {
		advice: { type: "string" },
		basis: { type: "string" }
	},
	required: ["advice", "basis"]
};
const advised = /* @__PURE__ */ new Set();
async function advise$1(request) {
	const key = `${request.asker}|${String(request.question).trim().replace(/\s+/g, " ").toLowerCase()}`;
	const model = advised.has(key) ? "fable" : "opus";
	advised.add(key);
	const a = await request.ask(model);
	await request.record(model, {
		advice: a ? a.advice : "the adviser gave no answer",
		basis: a ? a.basis : ""
	});
	return a;
}

// src/core/asks.ts
async function askLoop(loop) {
	const answers = [];
	let last = null;
	for (let round = 0;; round++) {
		const out = await loop.ask(answers, round);
		if (out === null) return {
			out: null,
			last,
			answers,
			limited: false
		};
		last = out;
		const stopped = loop.halt?.();
		if (stopped) return {
			out: null,
			last,
			answers,
			limited: false,
			halted: stopped
		};
		if (!loop.asks(out)) return {
			out,
			last,
			answers,
			limited: false
		};
		if (round >= loop.max) return {
			out: null,
			last,
			answers,
			limited: true
		};
		const more = await loop.serve(out);
		answers.push(...more);
		const after = loop.halt?.();
		if (after) return {
			out: null,
			last,
			answers,
			limited: false,
			halted: after
		};
		if (!more.length) return {
			out,
			last,
			answers,
			limited: false
		};
	}
}

// src/core/schema.ts
const STR = { type: "string" };
const STRS = {
	type: "array",
	items: STR
};
function field(out, key) {
	return typeof out === "object" && out !== null ? Object.getOwnPropertyDescriptor(out, key)?.value : void 0;
}
function count(out, key) {
	return list(out, key).length;
}
function list(out, key) {
	const v = field(out, key);
	return Array.isArray(v) ? v : [];
}

// src/core/limit.ts
function limit(n) {
	let active = 0;
	const queue = [];
	return async (fn) => {
		if (active >= n) await new Promise((resolve) => queue.push(resolve));
		else active++;
		try {
			return await fn();
		} finally {
			const next = queue.shift();
			if (next) next();
			else active--;
		}
	};
}
const DEFAULTS = {
	maxAgents: 4,
	maxExec: 2,
	maxOpus: 2,
	maxFable: 1,
	maxMeasure: 3,
	maxAskRounds: 1e400
};
const caps = {
	agents: DEFAULTS.maxAgents,
	exec: DEFAULTS.maxExec,
	opus: DEFAULTS.maxOpus,
	fable: DEFAULTS.maxFable,
	measure: DEFAULTS.maxMeasure
};
const used = {};
const waiting = [];
function pump() {
	for (let i = 0; i < waiting.length;) {
		const w = waiting[i];
		if (!w.needs.every((k) => (used[k] ?? 0) < caps[k])) {
			i++;
			continue;
		}
		waiting.splice(i, 1);
		for (const k of w.needs) used[k] = (used[k] ?? 0) + 1;
		w.go();
	}
}
async function admit(model, exec, fn) {
	const needs = [
		"agents",
		...exec ? ["exec"] : [],
		...model in caps ? [model] : []
	];
	await new Promise((go) => {
		waiting.push({
			needs,
			go
		});
		pump();
	});
	try {
		return await fn();
	} finally {
		for (const k of needs) used[k]--;
		pump();
	}
}
function readLimits(input, project) {
	const out = { ...DEFAULTS };
	for (const k of Object.keys(DEFAULTS)) {
		const v = field(input, k) ?? field(project, k) ?? DEFAULTS[k];
		if (v !== 1e400 && (!Number.isInteger(v) || v < 1)) throw new Error(`${k} is a whole number of at least 1 (the input or the project file sets it)`);
		out[k] = v;
	}
	if (!((field(input, "maxExec") ?? field(project, "maxExec")) !== void 0)) out.maxExec = Math.min(out.maxExec, out.maxAgents);
	else if (out.maxExec > out.maxAgents) throw new Error(`maxExec (${out.maxExec}) is above maxAgents (${out.maxAgents})`);
	return out;
}
function setLimits(l) {
	caps.agents = l.maxAgents;
	caps.exec = l.maxExec;
	caps.opus = l.maxOpus;
	caps.fable = l.maxFable;
	caps.measure = l.maxMeasure;
}
const oneFile = limit(1);

// src/core/usage.ts
const USAGE_SCHEMA = {
	type: "object",
	properties: {
		state: {
			type: "string",
			enum: [
				"ok",
				"limit",
				"week",
				"error",
				"reached",
				"waiting"
			]
		},
		used: { type: "integer" },
		resetAt: STR,
		note: STR
	},
	required: ["state"]
};
const PHASE = "Monitor";
const GIVE_UP = 3;
let tool = null;
let threshold = 0;
let weekThreshold = 0;
let weekStop = null;
var UsageStop = class extends Error {
	info;
	constructor(info) {
		super(`stop: the weekly usage is at ${info.used}%, so no agent starts (it resets at ${info.resetAt})`);
		this.info = info;
	}
};
function usageStop() {
	return weekStop;
}
let closed = null;
function readUsageThreshold(input, project, key = "usageThreshold") {
	const v = field(input, key) ?? field(project, key) ?? (key === "usageThreshold" ? 90 : 95);
	if (typeof v !== "number" || v < 0 || v > 100) throw new Error(`${key} is a number from 0 to 100 (0 turns the watch off)`);
	return v;
}
function setUsageWatch(path, percent, week) {
	tool = path;
	threshold = percent;
	weekThreshold = week;
}
async function usageOpen() {
	while (closed) await closed;
	if (weekStop) throw new UsageStop(weekStop);
}
function ask(label, command) {
	return agent(`Run this command with a Bash timeout of 600000 ms, exactly as written, and run no other command. Its last line is one JSON object: reply with that object. When it prints none, reply with state "error" and its output as "note".
${command}`, {
		label,
		phase: PHASE,
		model: "haiku",
		schema: USAGE_SCHEMA
	});
}
async function pause(resetAt) {
	let open = () => {};
	closed = new Promise((r) => open = r);
	let bad = 0;
	while (resetAt && bad < GIVE_UP) {
		const w = await ask("usage wait", `node ${tool} wait ${resetAt}${threshold > 0 ? ` --below ${threshold}` : ""}`);
		if (w && w.state === "reached") break;
		bad = !w || w.state === "error" ? bad + 1 : 0;
	}
	closed = null;
	open();
}
function startUsageWatch() {
	if (!tool || threshold <= 0 && weekThreshold <= 0) return;
	(async () => {
		let bad = 0;
		while (bad < GIVE_UP) {
			const r = await ask("usage", `node ${tool} watch ${threshold || 101}${weekThreshold ? ` --week ${weekThreshold}` : ""}`);
			if (!r || r.state === "error") {
				bad++;
				continue;
			}
			bad = 0;
			if (r.state === "week") {
				weekStop = {
					used: r.used ?? weekThreshold,
					resetAt: r.resetAt ?? ""
				};
				log(`the weekly usage is at ${weekStop.used}%: no agent starts again in this run`);
				return;
			}
			if (r.state !== "limit") continue;
			log(`usage at ${r.used}% of the session: no agent starts until it resets at ${r.resetAt}`);
			await pause(r.resetAt);
			log("the session has reset: agents start again");
		}
		log(`the usage watch stopped after ${GIVE_UP} failed calls in a row`);
	})();
}

// src/core/run.ts
const ROLE_PHASES = {
	writer: "Write",
	reconciler: "Reconcile",
	reviewer: "Review",
	"whole-reviewer": "Whole review",
	fixer: "Fix",
	measurer: "Measure",
	decider: "Decide",
	adviser: "Advise",
	"units-writer": "Units",
	implementer: "Implement",
	committer: "Commit",
	integrator: "Integrate",
	diagnoser: "Check",
	recovery: "Recover"
};
let execRoles = /* @__PURE__ */ new Set();
function setExecRoles(roles) {
	execRoles = new Set(roles);
}
function phaseOf(opts) {
	return opts.role === "runner" ? opts.phase : ROLE_PHASES[opts.role];
}
function once(model, prompt, opts) {
	const { exec = execRoles.has(opts.role), ...rest } = opts;
	return usageOpen().then(() => admit(model, exec, () => agent(prompt, {
		...rest,
		phase: phaseOf(opts),
		model: model === "measure" ? "sonnet" : model
	})));
}
async function run(model, prompt, opts) {
	const out = await once(model, prompt, opts);
	if (out !== null) return out;
	log(`${opts.label} gave no answer, so it runs once more`);
	return once(model, prompt, {
		...opts,
		label: `${opts.label} retry`
	});
}

// src/core/runner.ts
const TOOL_FIELDS = {
	ok: { type: "boolean" },
	errors: {
		type: "array",
		items: { type: "string" }
	},
	notRun: {
		type: "boolean",
		description: "true when the command printed no JSON object"
	}
};
function toolSchema(properties) {
	return {
		type: "object",
		properties: {
			...TOOL_FIELDS,
			...properties
		},
		required: ["ok", "errors"]
	};
}
const UNITS_TOOL_SCHEMA = toolSchema({
	warnings: STRS,
	criticalPath: STRS,
	widths: {
		type: "array",
		items: { type: "integer" }
	}
});
function stdin(tag, input) {
	return ` <<'${tag}'\n${JSON.stringify(input)}\n${tag}`;
}
function runTool(label, command, schema, phase) {
	return run("haiku", `Run this command exactly as written, run no other command and edit nothing else. Its last line of output is one JSON object: reply with that object, its fields unchanged, and with errors as [] when the object has none. When the command prints no JSON object, reply with notRun true, ok false and its output in errors.
${command}`, {
		label,
		role: "runner",
		phase,
		schema
	});
}

// src/core/reads.ts
function readsSchema(partDescription) {
	return {
		type: "array",
		items: {
			type: "object",
			properties: {
				file: { type: "string" },
				part: {
					type: "string",
					description: partDescription
				},
				quote: {
					type: "string",
					description: "one line from the second half of the file (or of the part)"
				}
			},
			required: ["file", "quote"]
		}
	};
}
function withReads(schema, reads) {
	const { properties: _p, required: _r, ...rest } = schema;
	const properties = schema.properties;
	const required = schema.required;
	return {
		...rest,
		properties: {
			...properties,
			reads
		},
		required: append(required, "reads")
	};
}
function append(t, x) {
	return [...t, x];
}
function readsText(entries) {
	return `\nIn "reads", list every file you read, each with a quote of one line from the second half of the file (for a file read in part, give "part" as "start-end" or several such ranges joined by commas, and quote from the second half of those lines; a file with no text has no line to quote, so give an empty quote). It holds at least the reading list of this prompt: ${entries.map((f) => f.part ? `${f.file} lines ${f.part}` : f.file).join(", ")}. A script checks the quotes against the files.`;
}
const CHECK_READS = toolSchema({
	items: {
		type: "array",
		items: {
			type: "object",
			properties: {
				file: { type: "string" },
				ok: { type: "boolean" },
				reason: { type: "string" },
				unread: { type: "string" }
			},
			required: ["file", "ok"]
		}
	},
	token: {
		type: "string",
		description: "printed only when the check passes"
	}
});
function readResult(v) {
	if (v.notRun) return {
		ran: false,
		ok: false,
		reasons: v.errors
	};
	return {
		ran: true,
		ok: v.ok,
		reasons: [...v.errors, ...(v.items || []).filter((x) => !x.ok).map((x) => `${x.file}: ${x.reason}`)]
	};
}
function selfCheckText(checker, repo, nonce, expected) {
	return `
Before you start the task, read the listed files and check your reading: run this command with your "reads" in place of READS. When it names lines not read, read them, add them to "reads" as a part of their own and run it again until it passes. Only then start the task. A pass prints a token, which the script compares with the one it expects. Return the last JSON it printed, unchanged and with its token, as "readCheck".
node ${checker} ${repo} <<'READS_JSON'
{"nonce": ${JSON.stringify(nonce)}, "expected": ${JSON.stringify(expected)}, "reads": READS}
READS_JSON`;
}

// src/core/token.ts
function hash(text) {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
	return (h >>> 0).toString(16).padStart(8, "0");
}
function callNonce(runNonce, label) {
	return hash(`${runNonce}\n${label}`);
}
function readToken(nonce, expected) {
	return hash([nonce, ...expected.map((e) => e.part ? `${e.file} (${e.part})` : e.file).sort()].join("\n"));
}

// src/core/call.ts
const readFailures = [];
const readUnconfirmed = [];
const READS = readsSchema("\"start-end\", or several joined by commas, for a file read in part");
const place$2 = {
	repo: "",
	checker: "",
	nonce: ""
};
function setReadCheck(repo, checker, nonce) {
	place$2.repo = repo;
	place$2.checker = checker;
	place$2.nonce = nonce;
}
function asking(out) {
	return count(out, "questions") > 0 || count(out, "adviceRequests") > 0 || count(out, "asks") > 0 || field(out, "outcome") === "advice";
}
async function call(model, prompt, opts, tail = "") {
	const { reads, scope: _scope, owners: _owners, ...rest } = opts;
	const withList = withReads(opts.schema, READS);
	const schema = {
		...withList,
		properties: {
			...withList.properties,
			readCheck: CHECK_READS
		}
	};
	const agentOpts = {
		...rest,
		schema
	};
	const owners = opts.owners || [opts.scope];
	const nonce = callNonce(place$2.nonce, opts.label);
	const full = prompt + readsText(reads) + selfCheckText(place$2.checker, place$2.repo, nonce, reads) + tail;
	const out = await run(model, full, agentOpts);
	if (out === null) return null;
	if (asking(out)) return out;
	const own = field(out, "readCheck");
	const result = own && typeof own.ok === "boolean" && readResult({
		...own,
		errors: own.errors || []
	});
	const reason = !result || !result.ran ? "no reading check" : !own?.token ? "no token" : own.token !== readToken(nonce, reads) ? "wrong token" : "";
	for (const s of owners) if (result && result.ran && !result.ok) readFailures.push({
		scope: s,
		label: opts.label,
		reasons: result.reasons
	});
	else if (reason) readUnconfirmed.push({
		scope: s,
		label: opts.label,
		reason
	});
	return out;
}

// src/core/ledger.ts
const VERIFY_TOOL_SCHEMA = toolSchema({
	entry: { type: "string" },
	items: {
		type: "array",
		items: {
			type: "object",
			properties: {
				ok: { type: "boolean" },
				item: { type: "string" },
				reason: { type: "string" }
			},
			required: [
				"ok",
				"item",
				"reason"
			]
		}
	}
});
const place$1 = {
	tool: "",
	root: "",
	file: ""
};
function setLedger(p) {
	Object.assign(place$1, p);
}
function ledgerResult(v) {
	if (!v || !v.entry) return null;
	return {
		entry: v.entry,
		basisVerified: v.ok,
		unverified: (v.items || []).filter((x) => !x.ok).map((x) => `${x.item}: ${x.reason}`)
	};
}
function appendText(from, question) {
	return `
When your outcome is "decided" or "impossible", your answer cites a passage or a measurement (or follows a decision of the record, see sameAs), it is not provisional and its form follows your role file, append it to the decision record as your last step: fill the JSON line below from your final reply (impossible is true for the outcome "impossible"), run the command, and return the JSON it prints, unchanged, as "ledger". Otherwise leave "ledger" out. When the case is the same as one decision of the record that you read whole (\`--show\`) and your answer follows it, put its id in "sameAs" and cite nothing: the record then gets a short entry that only refers to it. Leave "sameAs" empty otherwise.
node ${place$1.tool} ${place$1.root} --append ${place$1.file} <<'BASIS_JSON'
{"citations": [...], "measurements": [...], "entry": {"from": ${JSON.stringify(from)}, "question": ${JSON.stringify(question)}, "decision": "...", "basis": "...", "provisional": false, "importantKind": "...", "approval": "...", "designChange": "...", "options": [...], "proposedStandard": "...", "impossible": false, "sameAs": ""}}
BASIS_JSON`;
}
function searchText(dir) {
	return `
Before you ask or decide, search the record for the same case: run \`node ${place$1.tool.replace(/[^/]*$/, "search-record.mjs")} ${dir} --record ${place$1.file} <the words of your question>\`. It prints the best matches among the decisions and the measure results (add \`--kind decisions\` or \`--kind measures\` to look at one of them), and \`--show <id>\` prints one entry whole. Hashes and decision ids in your words are ignored. A decision of the record is followed when the case is the same and its basis still holds: do not ask or decide it again, and name its id. A measure result that answers a request is cited, not measured again.`;
}
async function appendLedger(label, phase, from, question, d, reasons = []) {
	const input = {
		citations: d.citations || [],
		measurements: d.measurements || [],
		entry: {
			from,
			question,
			decision: d.decision,
			basis: d.basis || "",
			provisional: !!d.provisional,
			reportAfterwards: reasons,
			importantKind: d.importantKind || "",
			approval: d.approval || "",
			designChange: d.designChange || "",
			options: d.options || [],
			proposedStandard: d.proposedStandard || "",
			impossible: d.outcome === "impossible",
			recovery: !!d.recovery,
			...d.supersedes ? { supersedes: d.supersedes } : {}
		}
	};
	return ledgerResult(await runTool(label, `node ${place$1.tool} ${place$1.root} --append ${place$1.file}${stdin("BASIS_JSON", input)}`, VERIFY_TOOL_SCHEMA, phase));
}
function appendedText(out) {
	const entry = field(field(out, "ledger"), "entry");
	return typeof entry === "string" && entry ? ` Your reply appended ${entry} to the decision record: when your decision stays the same, do not append again and return that "ledger" unchanged; when it changes, append the new decision with "supersedes": "${entry}" in its entry.` : "";
}

// src/core/decision.ts
const ENDED = ["decided", "impossible"];
function ended(outcome) {
	return ENDED.includes(outcome);
}
function qKey(text) {
	return text.trim().replace(/\s+/g, " ").toLowerCase();
}
function hasBasis(d) {
	return (d.citations || []).length + (d.measurements || []).length > 0;
}
function formProblem(d, needsApproval) {
	if (!d || !ended(d.outcome)) return "";
	if ((d.questionKind === "approval" || needsApproval) && !["yes", "no"].includes(String(d.approval))) return "an approval question is answered with approval \"yes\" or \"no\"";
	if (d.questionKind === "method" && (d.options || []).length < 2) return "a method question names the options considered (at least two) with the reason for each";
	return "";
}
function reportReasons(provisional, d) {
	return [
		...provisional ? ["provisional"] : [],
		...d.importantKind ? ["important kind"] : [],
		...d.approval === "no" ? ["approval no"] : [],
		...d.designChange ? ["design change"] : []
	];
}
const DECIDE_FIELDS = {
	outcome: { enum: [
		"decided",
		"impossible",
		"measure",
		"advice"
	] },
	adviceRequest: STR,
	decision: STR,
	basis: STR,
	citations: {
		type: "array",
		items: {
			type: "object",
			properties: {
				file: STR,
				line: { type: "number" },
				quote: STR
			},
			required: ["file", "quote"]
		}
	},
	measurements: {
		type: "array",
		items: {
			type: "object",
			properties: {
				id: STR,
				file: STR
			},
			required: ["id", "file"]
		}
	},
	provisional: { type: "boolean" },
	importantKind: {
		type: "string",
		description: "the IMPORTANT KIND of the project rules that the decision changes, empty for any other decision"
	},
	questionKind: { enum: [
		"approval",
		"method",
		"fact"
	] },
	approval: {
		enum: [
			"",
			"yes",
			"no"
		],
		description: "for an approval question: yes or no; empty for any other question"
	},
	options: {
		type: "array",
		items: {
			type: "object",
			properties: {
				option: STR,
				why: {
					type: "string",
					description: "why it was rejected, or why it was chosen"
				}
			},
			required: ["option", "why"]
		},
		description: "for a method question: the options considered (at least two)"
	},
	proposedStandard: STR,
	measureRequests: {
		type: "array",
		items: {
			type: "object",
			properties: {
				id: STR,
				what: STR,
				decides: STR
			},
			required: [
				"id",
				"what",
				"decides"
			]
		}
	},
	ledger: {
		...VERIFY_TOOL_SCHEMA,
		description: "the JSON verify-basis.mjs printed on the append"
	}
};
function decideLast(schema) {
	return {
		...schema,
		properties: {
			...schema.properties,
			outcome: { enum: ENDED }
		}
	};
}

// src/core/decide.ts
const END = "No more measurement or advice: answer outcome \"decided\" or \"impossible\".";
function createDecider(form) {
	const byQuestion = /* @__PURE__ */ new Map();
	const taken = [];
	const seq = {};
	async function decideOne(q) {
		const scope = form.scope(q);
		const n = seq[scope] = (seq[scope] || 0) + 1;
		const earlier = taken.filter((x) => x.scope === scope).map((x) => ({
			question: x.question,
			decision: x.decision
		})).sort((a, b) => a.question.localeCompare(b.question));
		let results = "";
		let d = null;
		const appended = [];
		const note = (x) => {
			const e = x && ledgerResult(x.ledger);
			if (e && !appended.includes(e.entry)) appended.push(e.entry);
		};
		for (let round = 0; round <= 2; round++) {
			const last = round === 2;
			const end = (last ? END : "") + (form.needsApproval(q) ? "\nThis question is an approval: answer approval yes or no." : "");
			const ask = (model, extra, suffix) => form.ask(model, q, {
				label: form.label(q, n, round, suffix),
				last,
				results,
				extra,
				earlier
			});
			d = await ask("opus", end, "");
			note(d);
			if (d && ended(d.outcome) && (!hasBasis(d) || d.provisional) && form.fableWanted(d)) {
				const f = await ask("fable", `${end}\nAn Opus agent answered "${d.decision}" ${d.provisional ? "provisionally" : "without a quoted passage or a measurement"} (${d.basis}). Find the basis (read the standard or the source, or measure) and decide again.${appendedText(d)}`, "fable");
				note(f);
				if (f) d = f;
			}
			const problem = formProblem(d, form.needsApproval(q));
			if (problem) {
				const again = await ask("opus", `${end}\nYour answer did not take the required form: ${problem}. Answer again in that form.${appendedText(d)}`, "form");
				note(again);
				if (again) d = again;
			}
			if (!d || ended(d.outcome)) break;
			if (last) {
				d = {
					...d,
					outcome: "decided",
					provisional: true
				};
				break;
			}
			results += d.outcome === "advice" ? await form.advise(q, d) : await form.measure(q, d, n, round);
		}
		const answer = d || form.fallback;
		const earlierEntry = appended.at(-1);
		const lg = ledgerResult(answer.ledger) || await appendLedger(form.ledgerLabel(q, n), "Decide", form.from(q), q.question, {
			...answer,
			...earlierEntry ? { supersedes: earlierEntry } : {}
		});
		const entry = form.toEntry(q, answer, lg, n);
		taken.push({
			scope,
			question: q.question,
			decision: form.decisionOf(entry)
		});
		return entry;
	}
	return (q) => {
		const k = qKey(q.question);
		let p = byQuestion.get(k);
		if (!p) byQuestion.set(k, p = decideOne(q));
		return p;
	};
}
const NO_ANSWER = {
	outcome: "decided",
	decision: "no answer: decide by DEFAULT of the rules of the decision agent",
	basis: "the decision agent failed",
	citations: [],
	measurements: [],
	provisional: true,
	importantKind: "",
	proposedStandard: "",
	questionKind: "",
	approval: "",
	options: []
};

// src/core/feedback.ts
const place = {
	repo: "",
	dir: ""
};
function setFeedback(repo, dir) {
	place.repo = repo;
	place.dir = dir;
}
const feedbackFailures = [];
function feedbackOf(key) {
	if (!key) throw new Error("no feedback copy is named for this agent");
	return `${place.dir}/feedback/${key}.md`;
}
const COPY_SCHEMA = {
	type: "object",
	properties: {
		ok: { type: "boolean" },
		note: { type: "string" }
	},
	required: ["ok", "note"]
};
async function copyFor(key, phase) {
	const to = feedbackOf(key);
	const r = await oneFile(() => run("haiku", `Work in ${place.repo}. Run this command exactly as written, run no other command, and return ok true when it exits 0, otherwise ok false with its output as "note":
mkdir -p ${place.dir}/feedback && cp ${place.dir}/FEEDBACK.md ${to}`, {
		label: `feedback ${key}`,
		role: "runner",
		phase,
		schema: COPY_SCHEMA
	}));
	if (!r || !r.ok) feedbackFailures.push({
		key,
		reason: `the feedback copy ${to} was not made: ${r ? r.note : "no answer"}`
	});
}

// src/core/findings.ts
const SCORE_MIN = 6;
const PREVIOUS = {
	type: "array",
	items: {
		type: "object",
		properties: {
			id: { type: "string" },
			state: { enum: [
				"fixed",
				"not-fixed",
				"rejection-ok",
				"rejection-disputed"
			] }
		},
		required: ["id", "state"]
	}
};
function isHeavy(f) {
	return f.kind !== "suggestion" && (f.score ?? -1e400) >= 6;
}

// src/core/place.ts
function inRoot(root, place) {
	return place.startsWith("/") ? place : `${root}/${place}`;
}

// src/implement/input.ts
if (typeof args !== "object" || args === null || Array.isArray(args)) throw new Error(`this workflow is started by the skill: run /version-rounds:implement <version>, which builds the input object (got ${args === void 0 ? "no args" : Array.isArray(args) ? "an array" : args === null ? "null" : typeof args})`);
const input = args;

// src/implement/config.ts
if (!input || !input.version || !Array.isArray(input.prs) || !Array.isArray(input.units)) throw new Error("args needs {version, prs, units, rules} (sharedFiles and ledger are optional): the skill implement passes the output of merge-args.mjs --impl on units.json");
for (const k of [
	"root",
	"outDir",
	"flowDir",
	"toolsDir",
	"goal"
]) if (typeof input[k] !== "string" || !input[k]) throw new Error(`args.${k} is required (the input of the run carries it)`);
const REPO = input.root;
const DIR = inRoot(REPO, input.outDir);
const FLOW = inRoot(REPO, input.flowDir);
const GOAL = inRoot(REPO, input.goal);
const TOOLS = inRoot(REPO, input.toolsDir);
const LEDGER = input.ledger ? inRoot(REPO, input.ledger) : `${DIR}/DECISIONS.md`;
if (typeof input.nonce !== "string" || !input.nonce) throw new Error("args.nonce is required: the skill puts a random nonce of the run into the input");
setReadCheck(REPO, `${TOOLS}/check-reads.mjs`, input.nonce);
setLedger({
	tool: `${TOOLS}/verify-basis.mjs`,
	root: REPO,
	file: LEDGER
});
setFeedback(REPO, DIR);
const chapterOf = new Map((input.designs || []).map((d) => [inRoot(DIR, d.file), d.chapter]));
for (const u of input.units) if (typeof chapterOf.get(inRoot(REPO, u.design)) !== "string" || !chapterOf.get(inRoot(REPO, u.design))) throw new Error(`unit ${u.id}: its design ${u.design} has no chapter in args.designs (the skill copies file and chapter of every design from designs.json)`);
const P = input.project;
if (!P || typeof P !== "object") throw new Error("args.project is required: the input names projectFile, and merge-args.mjs --impl merges it");
for (const k of [
	"runDirPrefix",
	"buildEnv",
	"formatCommands",
	"standards",
	"standardsCommitPaths",
	"benchCpus",
	"restCpus",
	"benchOutputs",
	"tools",
	"checkSteps"
]) if (P[k] === void 0 || P[k] === "") throw new Error(`args.project.${k} is required (the project file carries it)`);
const TOOL = {};
for (const k of [
	"checks",
	"worktreeSetup",
	"benchBuild",
	"benchRun",
	"regenerable"
]) {
	if (typeof P.tools[k] !== "string" || !P.tools[k]) throw new Error(`args.project.tools.${k} is required (the project file carries it)`);
	TOOL[k] = inRoot(REPO, P.tools[k]);
}
if (!Array.isArray(P.askKinds?.impl) || !P.askKinds.impl.length) throw new Error("args.project.askKinds.impl needs the kinds of fact an implementer or a fixer may ask the adviser for");
const LIMITS = readLimits(input, P);
setLimits(LIMITS);
setUsageWatch(`${TOOLS}/usage-watch.mjs`, readUsageThreshold(input, P), readUsageThreshold(input, P, "usageWeekThreshold"));
setExecRoles([
	"implementer",
	"fixer",
	"measurer"
]);
const ASK_KINDS = P.askKinds.impl;
const MAX_RESTARTS = LIMITS.maxAskRounds;
const ROLES = [
	"implementer",
	"reviewer",
	"wholeReviewer",
	"fixer",
	"decider",
	"adviser",
	"diagnoser",
	"measurer",
	"integrator",
	"recovery",
	"committer"
];
if (!input.rules || !Array.isArray(input.rules.common) || !input.rules.roles) throw new Error("args.rules needs {common, roles}: pass the output of merge-args.mjs --impl on units.json");
for (const r of ROLES) if (!Array.isArray(input.rules.roles[r]) || !input.rules.roles[r].length) throw new Error(`args.rules.roles.${r} needs the project rules of the ${r} (see roles/); rules.json carries them under implRoles`);
const V = input.version.replace(/\./g, "");
const ROOT = `${P.runDirPrefix}${V}`;
const OUT = `${ROOT}/chk`;
const BASE = input.base || P.base || "main";
function limitArg(k) {
	const v = input[k] ?? P[k] ?? 4;
	if (!Number.isInteger(v) || v < 1) throw new Error(`args.${k} is a whole number of at least 1 (default 4)`);
	return v;
}
const MAX_LANES = limitArg("maxLanes");
const MAX_UNITS = limitArg("maxUnits");
const MAX_HEAVY = limitArg("maxHeavy");
const RECOVERY_MODEL = "sonnet";
const RECOVERY_AGAIN_MODEL = "opus";
const BENCH_CPUS = P.benchCpus;
const REST_CPUS = P.restCpus;
const PINNED = ![input.benchAlone, P.benchAlone].find((v) => typeof v === "boolean");
const sharedFiles = input.sharedFiles || [];
const TRAILER = {
	sonnet: "Claude Sonnet 5.5",
	haiku: "Claude Haiku 5.5",
	opus: "Claude Opus 5.5",
	fable: "Claude Fable 5.2"
};
const EXPECTED_STEPS = P.checkSteps;
function ENV(target) {
	return `${P.buildEnv.replaceAll("<target>", target)}${PINNED ? `. Run every build, test and check under taskset -c ${REST_CPUS}: the cores ${BENCH_CPUS} are kept for the bench` : ""}`;
}

// src/implement/plan.ts
const plan = {
	units: clone(input.units),
	prs: clone(input.prs)
};
const ONE_LANE = new Set(input.units.map((u) => u.lane)).size === 1;
let unitById;
let lanes;
let prevInLane;
let topoIndex;
let histOf;
let prAt = {};
const PLAN_RUN = `${DIR}/units.run.json`;
const planWarnings = [];
derive();
function clone(x) {
	return JSON.parse(JSON.stringify(x));
}
function lineOf(u) {
	return u.branch === void 0 ? u.lane : `${u.lane}+${u.branch}`;
}
function derive() {
	unitById = Object.fromEntries(plan.units.map((u) => [u.id, u]));
	lanes = [...new Set(plan.units.map((u) => u.lane))];
	prevInLane = {};
	const trunk = {};
	const tip = {};
	const branchKey = (u) => u.branch === void 0 ? null : lineOf(u);
	for (const u of plan.units) {
		const b = branchKey(u);
		const prev = b && tip[b] ? tip[b] : trunk[u.lane];
		prevInLane[u.id] = prev ? [prev] : [];
		if (b) tip[b] = u.id;
		else trunk[u.lane] = u.id;
	}
	for (const u of plan.units) if (!branchKey(u)) for (const n of u.needs) {
		const k = unitById[n] && unitById[n].lane === u.lane && branchKey(unitById[n]);
		if (k && !prevInLane[u.id].includes(tip[k])) prevInLane[u.id].push(tip[k]);
	}
	histOf = {};
	for (const l of lanes) {
		const out = [];
		const add = (keys) => {
			for (const v of plan.units) if (keys.has(branchKey(v)) && !out.includes(v.id)) out.push(v.id);
		};
		for (const v of plan.units.filter((x) => x.lane === l && !branchKey(x))) {
			add(new Set(v.needs.filter((n) => unitById[n] && unitById[n].lane === l && branchKey(unitById[n])).map((n) => branchKey(unitById[n]))));
			out.push(v.id);
		}
		for (const v of plan.units) if (v.lane === l && branchKey(v)) add(/* @__PURE__ */ new Set([branchKey(v)]));
		histOf[l] = out;
	}
	topoIndex = {};
	const seenT = /* @__PURE__ */ new Set();
	const visitT = (id) => {
		if (seenT.has(id)) return;
		seenT.add(id);
		for (const n of depsOf(id)) visitT(n);
		topoIndex[id] = Object.keys(topoIndex).length;
	};
	for (const u of plan.units) visitT(u.id);
	prAt = {};
	if (ONE_LANE) {
		const order = Object.fromEntries(histOf[lanes[0]].map((id, i) => [id, i]));
		for (const pr of plan.prs) {
			const last = [...pr.units].sort((a, b) => order[a] - order[b]).pop();
			if (last) prAt[last] = pr;
		}
	}
}
function depsOf(id) {
	return [...unitById[id].needs, ...prevInLane[id]];
}
function waitsOf(id) {
	return [...depsOf(id), ...unitById[id].after || []];
}
function needClosure(u) {
	const out = /* @__PURE__ */ new Set();
	const walk = (id) => {
		for (const n of depsOf(id)) if (!out.has(n)) {
			out.add(n);
			walk(n);
		}
	};
	walk(u.id);
	return out;
}
function dependentsOf(id) {
	const reach = (x, seen = /* @__PURE__ */ new Set()) => {
		for (const n of unitById[x].needs) if (!seen.has(n)) {
			seen.add(n);
			reach(n, seen);
		}
		return seen;
	};
	return plan.units.filter((v) => v.id !== id && reach(v.id).has(id)).map((v) => ({
		unit: v.id,
		direct: v.needs.includes(id)
	}));
}
function wtOf(lane) {
	return `${ROOT}/wt/${lane}`;
}
function targetOf(lane) {
	return `${ROOT}/target-${lane}`;
}
function prOf(prs, id) {
	return prs.find((p) => p.units.includes(id));
}
function deferIn(units, prs, id, behind) {
	const at = (x) => units.findIndex((u) => u.id === x);
	const [x] = units.splice(at(id), 1);
	units.splice(at(behind) + 1, 0, x);
	if (units[at(behind)].lane !== x.lane && !x.needs.includes(behind) && !(x.after || []).includes(behind)) x.after = [...x.after || [], behind];
	const own = prOf(prs, id);
	if (!own) return "";
	const before = units.slice(0, at(id)).filter((u) => u.lane === x.lane && prOf(prs, u.id)).pop();
	const into = [prOf(prs, behind), before && prOf(prs, before.id)].filter((p) => p !== void 0).reduce((a, p) => prs.indexOf(p) > prs.indexOf(a) ? p : a, own);
	if (into === own) return "";
	own.units = own.units.filter((u) => u !== id);
	into.units.push(id);
	return `${id} moves from ${own.id} to ${into.id}`;
}
function needIn(units, prs, id, adds) {
	const at = (x) => units.findIndex((u) => u.id === x);
	const last = adds.reduce((a, b) => at(b) > at(a) ? b : a);
	const moved = at(id) < at(last) ? deferIn(units, prs, id, last) : "";
	const x = units[at(id)];
	x.needs = [...x.needs, ...adds.filter((n) => !x.needs.includes(n))];
	if (x.after) x.after = x.after.filter((n) => !adds.includes(n));
	return moved;
}
function sortPrs(units, prs) {
	const pos = Object.fromEntries(units.map((u, i) => [u.id, i]));
	for (const p of prs) p.units.sort((a, b) => pos[a] - pos[b]);
}
function closureAll(id, seen = /* @__PURE__ */ new Set()) {
	for (const n of waitsOf(id)) if (unitById[n] && !seen.has(n)) {
		seen.add(n);
		closureAll(n, seen);
	}
	return seen;
}

// src/implement/reading.ts
function chaptersOf(key) {
	const pr = plan.prs.find((p) => p.id === key);
	const us = plan.units.filter((u) => pr ? pr.units.includes(u.id) : u.id === key);
	return [...new Set((us.length ? us : plan.units).map((u) => chapterOf.get(inRoot(REPO, u.design))))];
}
const FEEDBACK_ENTRY = "<outDir>/FEEDBACK.md";
const ROLE_FILE = { wholeReviewer: "whole-reviewer" };
const ROLE_BEFORE = {
	fixer: ["implementer"],
	wholeReviewer: ["reviewer"]
};
const notices = {};
function readList(role, fb) {
	return [.../* @__PURE__ */ new Set([
		`${FLOW}/roles/common.md`,
		...(ROLE_BEFORE[role] || []).map((r) => `${FLOW}/roles/${r}.md`),
		`${FLOW}/roles/${ROLE_FILE[role] || role}.md`,
		...[...input.rules.common, ...input.rules.roles[role]].filter((p) => p !== FEEDBACK_ENTRY).map((p) => inRoot(REPO, p.replaceAll("<outDir>", input.outDir))),
		GOAL,
		feedbackOf(fb),
		...role === "implementer" && fb !== void 0 && notices[fb] ? [notices[fb]] : []
	])].map((file) => ({ file }));
}
function readingText(list, key) {
	const cs = chaptersOf(key).map((c) => JSON.stringify(c));
	return `Read these files whole first, in this order: ${list.map((f) => f.file).join(", ")}. The decision record is ${LEDGER}. The chapter${cs.length > 1 ? "s" : ""} of the goal file for this work: ${cs.join(", ")}.`;
}

// src/implement/schemas.ts
const ASKS = {
	type: "array",
	items: {
		type: "object",
		properties: {
			kind: { enum: ASK_KINDS },
			question: STR,
			context: STR
		},
		required: [
			"kind",
			"question",
			"context"
		]
	}
};
const SUPPRESSIONS = {
	type: "array",
	items: {
		type: "object",
		properties: {
			place: STR,
			reason: STR
		},
		required: ["place", "reason"]
	}
};
const PATHS = {
	type: "array",
	items: {
		type: "object",
		properties: {
			path: STR,
			reason: STR
		},
		required: ["path", "reason"]
	}
};
const FINDING = {
	type: "object",
	properties: {
		id: STR,
		content: STR,
		evidence: STR,
		commit: STR
	},
	required: [
		"id",
		"content",
		"evidence",
		"commit"
	]
};
const SCORED = {
	type: "object",
	properties: {
		...FINDING.properties,
		kind: { enum: ["finding", "suggestion"] },
		effect: STR,
		score: {
			type: "number",
			minimum: 1,
			maximum: 10
		},
		scoreReason: STR
	},
	required: [
		...FINDING.required,
		"kind",
		"score",
		"scoreReason"
	]
};
const IMPL_SCHEMA = {
	type: "object",
	properties: {
		report: STR,
		adviceRequests: ASKS,
		suppressions: SUPPRESSIONS,
		designDeviations: {
			type: "array",
			items: {
				type: "object",
				properties: {
					what: STR,
					section: STR,
					reason: STR,
					evidence: STR
				},
				required: [
					"what",
					"section",
					"reason",
					"evidence"
				]
			}
		},
		changedPaths: STRS,
		outsideFiles: PATHS,
		message: {
			type: "string",
			description: "the commit message of the unit when you built it: the planned title, then the body by the message rules; no trailers, the script adds them. Empty when the unit is not built."
		},
		questions: {
			type: "array",
			items: {
				type: "object",
				properties: {
					question: STR,
					context: STR,
					options: STRS
				},
				required: ["question", "context"]
			}
		},
		commands: {
			type: "array",
			items: {
				type: "object",
				properties: {
					cmd: STR,
					exit: { type: "number" }
				},
				required: ["cmd", "exit"]
			}
		},
		blocked: {
			type: "string",
			description: "why the unit cannot be built in this worktree as it is (a unit it builds on is missing underneath, a wrong base); empty when you built it. A blocked unit is never committed."
		},
		noChange: { type: "boolean" },
		noChangeReason: STR,
		neededSpecs: {
			type: "array",
			items: {
				type: "object",
				properties: {
					path: STR,
					url: STR,
					reason: STR
				},
				required: [
					"path",
					"url",
					"reason"
				]
			}
		}
	},
	required: [
		"report",
		"changedPaths",
		"outsideFiles",
		"questions",
		"commands",
		"blocked"
	]
};
const COMMIT_SCHEMA = {
	type: "object",
	properties: {
		ok: { type: "boolean" },
		sha: STR,
		message: STR,
		headMoved: { type: "boolean" },
		deviations: PATHS,
		undeclared: STRS,
		note: STR
	},
	required: [
		"ok",
		"sha",
		"message",
		"headMoved",
		"deviations",
		"undeclared"
	]
};
const REVIEW_SCHEMA = {
	type: "object",
	properties: {
		report: STR,
		production: {
			type: "array",
			items: SCORED
		},
		other: {
			type: "array",
			items: SCORED
		},
		previous: PREVIOUS,
		unmeasured: STRS
	},
	required: [
		"report",
		"production",
		"other",
		"previous",
		"unmeasured"
	]
};
const FIX_SCHEMA = {
	type: "object",
	properties: {
		resolutions: {
			type: "array",
			items: {
				type: "object",
				properties: {
					id: STR,
					resolution: { enum: [
						"fixed",
						"rejected",
						"escalated",
						"declined"
					] },
					speed: { type: "boolean" },
					productionChanged: { type: "boolean" },
					evidence: STR
				},
				required: [
					"id",
					"resolution",
					"productionChanged",
					"evidence"
				]
			}
		},
		messages: {
			type: "array",
			items: {
				type: "object",
				properties: {
					commit: STR,
					message: STR
				},
				required: ["commit", "message"]
			}
		},
		changesByCommit: {
			type: "array",
			items: {
				type: "object",
				properties: {
					commit: STR,
					paths: STRS,
					note: STR
				},
				required: ["commit", "paths"]
			}
		},
		outsideFiles: PATHS,
		questions: {
			type: "array",
			items: {
				type: "object",
				properties: {
					question: STR,
					context: STR
				},
				required: ["question", "context"]
			}
		},
		adviceRequests: ASKS,
		suppressions: SUPPRESSIONS
	},
	required: [
		"resolutions",
		"changesByCommit",
		"outsideFiles",
		"questions"
	]
};
const MEASURE_SCHEMA = {
	type: "object",
	properties: {
		resultFile: STR,
		answered: { type: "number" },
		failed: {
			type: "array",
			items: {
				type: "object",
				properties: {
					id: STR,
					reason: STR
				},
				required: ["id", "reason"]
			}
		},
		needsMac: {
			type: "array",
			items: {
				type: "object",
				properties: {
					id: STR,
					reason: STR
				},
				required: ["id", "reason"]
			}
		}
	},
	required: [
		"resultFile",
		"answered",
		"failed",
		"needsMac"
	]
};
const STEPS_SCHEMA = {
	type: "object",
	properties: {
		summary: STR,
		done: { type: "boolean" }
	},
	required: ["summary"]
};
const UNIT_TOOL_SCHEMA = toolSchema({
	sha: STR,
	subject: STR,
	files: STRS,
	truncated: { type: "boolean" },
	lost: STRS,
	units: {
		type: "array",
		items: {
			type: "object",
			properties: {
				unit: STR,
				new: STR,
				subject: STR
			},
			required: ["unit", "new"]
		}
	},
	moved: {
		type: "object",
		additionalProperties: STR
	},
	below: STR,
	head: STR,
	holds: STRS,
	folded: { type: "boolean" },
	detail: STRS,
	message: STR,
	headMoved: { type: "boolean" },
	undeclared: STRS,
	branch: STR,
	movedFrom: STR,
	snapshot: {
		type: "object",
		properties: {
			branches: {
				type: "object",
				additionalProperties: STR
			},
			worktrees: STRS,
			remote: STR
		},
		required: [
			"branches",
			"worktrees",
			"remote"
		]
	}
});
const UNIT_REQUIRED = {
	record: ["sha", "subject"],
	remap: ["units", "below"],
	batch: ["sha", "units"],
	verify: [
		"head",
		"below",
		"holds",
		"units"
	],
	point: ["sha", "units"],
	commit: [
		"sha",
		"message",
		"headMoved"
	],
	strip: ["moved"]
};
const CLEAN_TOOL_SCHEMA = toolSchema({
	stop: { type: "boolean" },
	message: STR,
	removed: STRS,
	kept: STRS,
	freeBefore: { type: "number" },
	freeAfter: { type: "number" },
	removedBytes: { type: "number" }
});
const GIT_SCHEMA = {
	type: "object",
	properties: {
		ok: { type: "boolean" },
		note: STR,
		detail: STRS
	},
	required: ["ok", "note"]
};
const SHA_SCHEMA = {
	type: "object",
	properties: {
		ok: { type: "boolean" },
		sha: {
			type: "string",
			pattern: "^([0-9a-f]{40})?$"
		},
		note: STR,
		detail: STRS
	},
	required: ["ok", "sha"]
};
function isSha(s) {
	return typeof s === "string" && /^[0-9a-f]{40}$/.test(s);
}
const INTEGRATE_SCHEMA = {
	type: "object",
	properties: {
		ok: { type: "boolean" },
		commits: {
			type: "array",
			items: {
				type: "object",
				properties: {
					unit: STR,
					old: STR,
					new: STR
				},
				required: [
					"unit",
					"old",
					"new"
				]
			}
		},
		conflicts: {
			type: "array",
			items: {
				type: "object",
				properties: {
					file: STR,
					resolution: STR,
					beyondMarkers: { type: "boolean" },
					paths: STRS
				},
				required: [
					"file",
					"resolution",
					"beyondMarkers"
				]
			}
		},
		specConflicts: {
			type: "array",
			description: "conflicts whose two designed behaviours cannot both be kept, which you resolved by keeping the behaviour of the base",
			items: {
				type: "object",
				properties: {
					file: STR,
					behaviours: {
						type: "string",
						description: "both behaviours, the unit of each, and the one the resolution keeps"
					}
				},
				required: ["file", "behaviours"]
			}
		},
		unsolved: {
			type: "string",
			description: "why the integration could not be finished at all (the tree is restored from the backup); empty otherwise"
		},
		note: STR
	},
	required: [
		"ok",
		"commits",
		"conflicts",
		"unsolved",
		"note"
	]
};
const CLEAN_SCHEMA = {
	type: "object",
	properties: {
		removed: STRS,
		kept: {
			type: "array",
			items: {
				type: "object",
				properties: {
					name: STR,
					place: STR,
					reason: STR
				},
				required: [
					"name",
					"place",
					"reason"
				]
			}
		},
		evidence: {
			type: "array",
			items: {
				type: "object",
				properties: {
					name: STR,
					status: STR,
					cherry: STR
				},
				required: [
					"name",
					"status",
					"cherry"
				]
			}
		}
	},
	required: [
		"removed",
		"kept",
		"evidence"
	]
};
const LOG_SCHEMA = {
	type: "object",
	properties: { prs: {
		type: "array",
		items: {
			type: "object",
			properties: {
				branch: STR,
				commits: {
					type: "array",
					items: {
						type: "object",
						properties: {
							sha: STR,
							message: STR
						},
						required: ["sha", "message"]
					}
				}
			},
			required: ["branch", "commits"]
		}
	} },
	required: ["prs"]
};
const GATHER_SCHEMA = {
	type: "object",
	properties: { lanes: {
		type: "array",
		items: {
			type: "object",
			properties: {
				name: STR,
				status: STR,
				cherry: STR,
				plus: {
					type: "array",
					items: {
						type: "object",
						properties: {
							sha: STR,
							unit: STR
						},
						required: ["sha", "unit"]
					}
				}
			},
			required: [
				"name",
				"status",
				"cherry"
			]
		}
	} },
	required: ["lanes"]
};
const BENCH_SCHEMA = {
	type: "object",
	properties: {
		ok: { type: "boolean" },
		resultFile: STR,
		scenarios: {
			type: "array",
			items: {
				type: "object",
				properties: {
					name: STR,
					before: { type: "number" },
					after: { type: "number" },
					beforeSpread: { type: "number" },
					afterSpread: { type: "number" }
				},
				required: [
					"name",
					"before",
					"after",
					"beforeSpread",
					"afterSpread"
				]
			}
		},
		note: STR
	},
	required: [
		"ok",
		"resultFile",
		"scenarios",
		"note"
	]
};
const CHOICES = [
	"continue",
	"partial",
	"skip",
	"stop"
];
const UNIT_CHOICES = [
	"skip",
	"defer",
	"move",
	"split",
	"need",
	"rewind",
	"repair",
	"stop"
];
const PLAN_CHOICES = [
	"defer",
	"move",
	"split",
	"need",
	"rewind"
];
const WAYS = [
	"continue",
	"defer",
	"skip"
];
const PLAN_FIELDS = {
	target: {
		type: "string",
		description: "defer, move, split, need: the unit that changes (empty: the unit of the ticket); rewind: the unit of this lane to go back to"
	},
	addNeeds: {
		type: "array",
		description: "need: the units that go into the needs of the target and out of its after; its lane is rebased onto their commits before it starts again",
		items: STR
	},
	after: {
		type: "string",
		description: "defer: the unit it goes behind"
	},
	lane: {
		type: "string",
		description: "move: the lane it moves to (empty: its own)"
	},
	pr: {
		type: "string",
		description: "move: the PR it moves to (empty: its own)"
	},
	parts: {
		type: "array",
		description: "split: the parts in order; they become <unit>-1, <unit>-2, ... with the design and the section of the unit",
		items: {
			type: "object",
			properties: {
				title: STR,
				files: STRS,
				needs: STRS
			},
			required: [
				"title",
				"files",
				"needs"
			]
		}
	}
};
const REPAIR_FIELDS = {
	repair: {
		type: "string",
		description: "repair: what the recovery role has to change in git, in words"
	},
	contains: {
		type: "array",
		description: "repair: the units of other lines whose commits the line must hold afterwards",
		items: STR
	}
};
const CONSULT_FIELDS = {
	reason: STR,
	basis: STR,
	leaveOut: STR,
	citations: {
		type: "array",
		items: {
			type: "object",
			properties: {
				file: STR,
				line: { type: "number" },
				quote: STR
			},
			required: ["file", "quote"]
		}
	},
	designChange: {
		type: "string",
		description: "the design whose purpose or specification the answer changes, and what changes; empty when none changes"
	}
};
const DEPENDENTS = {
	type: "array",
	description: "for skip: every unit of the dependents of the ticket, with its way, what it misses and what it uses instead",
	items: {
		type: "object",
		properties: {
			unit: STR,
			way: { enum: WAYS },
			missing: STR,
			instead: STR,
			after: {
				type: "string",
				description: "for defer: the unit it goes behind; empty: it is held back"
			}
		},
		required: [
			"unit",
			"way",
			"missing",
			"instead",
			"after"
		]
	}
};
function consultSchema(choices, deps = []) {
	return {
		type: "object",
		properties: {
			choice: { enum: choices },
			...CONSULT_FIELDS,
			...deps.length ? { dependents: DEPENDENTS } : {},
			...choices.some((c) => PLAN_CHOICES.includes(c)) ? PLAN_FIELDS : {},
			...choices.includes("repair") ? REPAIR_FIELDS : {}
		},
		required: [
			"choice",
			"reason",
			"basis",
			"leaveOut",
			"citations",
			"designChange",
			...deps.length ? ["dependents"] : [],
			...choices.some((c) => PLAN_CHOICES.includes(c)) ? Object.keys(PLAN_FIELDS) : [],
			...choices.includes("repair") ? Object.keys(REPAIR_FIELDS) : []
		]
	};
}
const RECOVERY_SCHEMA = {
	type: "object",
	properties: {
		ok: {
			type: "boolean",
			description: "true when the work can go on"
		},
		actions: {
			type: "array",
			items: {
				type: "object",
				properties: {
					what: STR,
					why: STR,
					check: STR
				},
				required: [
					"what",
					"why",
					"check"
				]
			}
		},
		consult: {
			type: "string",
			description: "a plan change that the work needs, for the decision agent; empty otherwise"
		},
		note: STR
	},
	required: [
		"ok",
		"actions",
		"consult",
		"note"
	]
};
const LEAVEOUT_SCHEMA = {
	type: "object",
	properties: {
		ok: { type: "boolean" },
		note: STR,
		patch: STR,
		leftOut: {
			type: "array",
			items: {
				type: "object",
				properties: {
					test: STR,
					cause: STR
				},
				required: ["test", "cause"]
			}
		},
		existing: {
			type: "array",
			items: {
				type: "object",
				properties: {
					test: STR,
					step: STR
				},
				required: ["test", "step"]
			}
		}
	},
	required: [
		"ok",
		"note",
		"patch",
		"leftOut",
		"existing"
	]
};
const AUDIT_SCHEMA = {
	type: "object",
	properties: {
		confirmed: { type: "boolean" },
		summary: STR,
		evidence: STR,
		change: STR,
		resultFile: STR
	},
	required: [
		"confirmed",
		"summary",
		"evidence",
		"change",
		"resultFile"
	]
};
const DECIDE_SCHEMA = {
	type: "object",
	properties: {
		outcome: DECIDE_FIELDS.outcome,
		adviceRequest: DECIDE_FIELDS.adviceRequest,
		decision: DECIDE_FIELDS.decision,
		basis: DECIDE_FIELDS.basis,
		citations: DECIDE_FIELDS.citations,
		measurements: DECIDE_FIELDS.measurements,
		provisional: DECIDE_FIELDS.provisional,
		needsMac: { type: "boolean" },
		importantKind: DECIDE_FIELDS.importantKind,
		designChange: {
			type: "string",
			description: "the design whose purpose or specification the decision changes, and what changes; empty when none changes"
		},
		questionKind: DECIDE_FIELDS.questionKind,
		approval: DECIDE_FIELDS.approval,
		options: DECIDE_FIELDS.options,
		units: {
			type: "array",
			items: STR,
			description: "for impossible: the units that depend on the feature"
		},
		proposedStandard: DECIDE_FIELDS.proposedStandard,
		ledger: DECIDE_FIELDS.ledger,
		planChange: {
			type: "string",
			description: "the change of the plan or of the lane that must happen before the asker can go on (for example 'C-2 needs F-4: the lane WC is rebased onto F-4'); empty when your decision can be followed in the worktree as it is. Writing it in decision alone changes nothing."
		},
		codeChange: STR,
		measureRequests: DECIDE_FIELDS.measureRequests
	},
	required: [
		"outcome",
		"decision",
		"basis",
		"citations",
		"measurements",
		"provisional",
		"needsMac",
		"importantKind",
		"designChange",
		"planChange",
		"questionKind",
		"approval",
		"options",
		"units",
		"proposedStandard",
		"measureRequests"
	]
};
const DECIDE_LAST = decideLast(DECIDE_SCHEMA);

// src/implement/state.ts
const report = {
	commits: [],
	deviations: [],
	undeclared: [],
	rejected: [],
	unresolved: [],
	unstable: [],
	blocked: [],
	failedUnits: [],
	needsMac: [],
	prs: [],
	final: null,
	kept: [],
	decisions: [],
	needsSpecs: [],
	stepWarnings: [],
	finalCommits: [],
	bench: [],
	skipped: [],
	reportAfterwards: [],
	impossible: [],
	proposedStandards: [],
	suggestions: [],
	designDeviations: [],
	judgments: [],
	failures: [],
	leftOutTests: [],
	leftOutParts: [],
	suppressions: [],
	advice: [],
	consultations: [],
	stoppedLanes: [],
	planChanges: [],
	disk: [],
	recovery: [],
	refused: [],
	cascade: []
};
const records = {};
const taken = /* @__PURE__ */ new Set();
const running = /* @__PURE__ */ new Set();
const laneState = {};
const laneIdle = {};
const prStarted = /* @__PURE__ */ new Set();
const joined = /* @__PURE__ */ new Set();
const madeLines = /* @__PURE__ */ new Set();
const baseOf = {};
let guardStart = null;
const rewound = {};
const restoreOf = {};
const repairs = {};
const audits = /* @__PURE__ */ new Set();
let wake = () => {};
let changed = new Promise((r) => wake = r);
function bump() {
	const w = wake;
	changed = new Promise((r) => wake = r);
	w();
}
async function until(cond) {
	while (!cond()) await changed;
}
function setDone(id, rec) {
	records[id] = rec;
	bump();
	return rec;
}
function setGuardStart(snapshot) {
	guardStart = snapshot;
}
function unitsOf(lane) {
	return plan.units.filter((x) => x.lane === lane);
}
function runBase() {
	return guardStart && guardStart.branches[BASE] || BASE;
}
function inLane(v) {
	return v.branch === void 0 || joined.has(lineOf(v));
}
function shaBefore(ids, id, counts) {
	for (let i = ids.indexOf(id) - 1; i >= 0; i--) if (records[ids[i]] && records[ids[i]].sha && counts(unitById[ids[i]])) return records[ids[i]].sha;
	return null;
}
function recordedHead(lane, id) {
	const u = unitById[id];
	const line = u ? lineOf(u) : lane;
	return shaBefore(orderOf(lane, id), id, (v) => line !== lane || inLane(v)) || baseOf[line] || runBase();
}
function orderOf(lane, id) {
	const u = unitById[id];
	return u && u.branch !== void 0 ? plan.units.filter((v) => lineOf(v) === lineOf(u)).map((v) => v.id) : histOf[lane] || [];
}
function recordedBefore(lane, id) {
	const ids = orderOf(lane, id);
	const own = unitById[id]?.branch === void 0;
	const mine = ids.slice(0, ids.indexOf(id)).filter((v) => records[v]?.sha && (!own || inLane(unitById[v])));
	if (own) return mine;
	const base = prevInLane[ids[0]]?.[0];
	const inOrder = histOf[lane] || [];
	return [...(base ? inOrder.slice(0, inOrder.indexOf(base) + 1) : []).filter((v) => records[v]?.sha && inLane(unitById[v])), ...mine];
}
function byKeys(...ks) {
	return (a, b) => {
		for (const k of ks) if (String(a[k]) !== String(b[k])) return String(a[k]) < String(b[k]) ? -1 : 1;
		return 0;
	};
}
function judged(kind, unit, question, decision, d, lg) {
	return report.judgments.push({
		kind,
		unit,
		question,
		decision,
		basis: d.basis || "",
		quotes: (d.citations || []).map((c) => `${c.file}${c.line ? ":" + c.line : ""} "${c.quote}"`),
		measurements: (d.measurements || []).map((m) => `${m.id} (${m.file})`),
		recorded: lg ? `${LEDGER} ${lg.entry}` : "not recorded: the ledger call failed"
	});
}
function slug(x) {
	return String(x).replace(/[^A-Za-z0-9]+/g, "-");
}

// src/implement/advice.ts
const adviceSeq = {};
function appendAdvice(entry, n) {
	return oneFile(() => run("haiku", `Work in ${REPO}. Read only, except the one file you append to. Append one entry to ${DIR}/ADVICE.md (create it when it does not exist): the next id (A1, A2, ... after the last one in the file), then these fields, each on its own line: unit, asker, kind, model, question, advice, basis. Edit nothing else and run no git command.
Entry: ${JSON.stringify(entry)}
Final reply: ok true.`, {
		label: `advicelog ${entry.unit} ${n}`,
		role: "runner",
		phase: "Advise",
		schema: GIT_SCHEMA
	}));
}
function advise(who, wt, kind, question, context, fb) {
	return advise$1({
		asker: who,
		question,
		ask: (model) => call(model, `Work in ${wt || REPO}. You are the adviser of the implementation round of ${input.version}.
${readingText(readList("adviser", fb), fb)}
Kind: ${kind}. Who asks: ${who}. Question: ${question}
Context: ${context || ""}
Final reply: the schema.`, {
			label: `advise ${who} ${kind}`,
			role: "adviser",
			schema: ADVICE_SCHEMA,
			agentType: "Explore",
			reads: readList("adviser", fb),
			scope: fb
		}),
		record: (model, answer) => {
			const entry = {
				who,
				kind,
				model,
				reason: question,
				...answer
			};
			report.advice.push(entry);
			const n = adviceSeq[fb] = (adviceSeq[fb] || 0) + 1;
			return appendAdvice({
				unit: fb,
				asker: who,
				kind,
				model,
				question,
				advice: entry.advice,
				basis: entry.basis
			}, n);
		}
	});
}

// src/implement/replan.ts
let knownWarnings = /* @__PURE__ */ new Set();
let planSeq = 0;
function planFile(p) {
	return {
		...Object.fromEntries(Object.entries(input).filter(([k]) => ![
			"rules",
			"units",
			"prs",
			"done"
		].includes(k))),
		prs: p.prs,
		units: p.units
	};
}
async function checkPlan(cand, why) {
	const next = `${DIR}/units.run.next.json`;
	const v = await oneFile(() => runTool(`plan ${++planSeq} ${slug(why)}`, `cat > ${next} <<'PLAN_JSON'
${JSON.stringify(planFile(cand))}
PLAN_JSON
node ${TOOLS}/check-units.mjs ${next} ${REPO}; rc=$?; if [ $rc = 0 ]; then mv ${next} ${PLAN_RUN}; else rm -f ${next}; fi`, UNITS_TOOL_SCHEMA, "Decide"));
	if (!v) return {
		ok: false,
		errors: ["the runner of the plan check gave no answer"],
		warnings: []
	};
	return {
		ok: v.ok,
		errors: v.errors,
		warnings: v.warnings || []
	};
}
async function planCandidate(d, t) {
	const target = String(d.target || "").trim() || t.unit;
	const x = unitById[target];
	if (!x) return { problem: `${target} is not a unit of the plan` };
	if (d.choice === "rewind") {
		if (x.lane !== t.lane) return { problem: `${target} is not a unit of the lane ${t.lane}` };
		const ids = unitsOf(x.lane).map((v) => v.id);
		if (t.own && ids.indexOf(target) > ids.indexOf(t.own)) return { problem: `${target} comes after ${t.own} in its lane` };
		const cut = ids.slice(ids.indexOf(target));
		const joins = (j, v) => unitById[j].branch === void 0 && unitById[j].needs.some((n) => unitById[n] && lineOf(unitById[n]) === lineOf(v));
		const keys = new Set(unitsOf(x.lane).filter((v) => v.branch !== void 0 && (cut.includes(v.id) || cut.some((j) => joins(j, v)))).map(lineOf));
		const range = ids.filter((id) => cut.includes(id) || keys.has(lineOf(unitById[id])));
		const other = plan.units.filter((v) => v.lane !== x.lane && [...closureAll(v.id)].some((id) => range.includes(id))).map((v) => v.id);
		if (other.length) return { problem: `units of other lanes depend on the range ${range.join(", ")}: ${other.join(", ")}` };
		const crossed = plan.prs.filter((p) => prStarted.has(p.id) && p.units.some((id) => range.includes(id))).map((p) => p.id);
		if (crossed.length) return { problem: `the stage of ${crossed.join(", ")}, which holds units of the range ${range.join(", ")}, has started` };
		return { rewind: {
			target,
			range,
			lane: x.lane
		} };
	}
	if (target !== t.own && records[target]) return { problem: `${target} has ${records[target].sha ? "a commit" : "a result"} already, so it is not changed` };
	if (target !== t.own && running.has(target)) return { problem: `${target} is running` };
	const units = clone(plan.units);
	const prs = clone(plan.prs);
	const notes = [];
	if (d.choice === "defer") {
		const behind = String(d.after || "").trim();
		if (!unitById[behind] || behind === target) return { problem: `defer names no other unit of the plan to go behind (after: "${behind}")` };
		notes.push(`${target} goes behind ${behind}`, deferIn(units, prs, target, behind));
	}
	if (d.choice === "need") {
		const adds = [...new Set((d.addNeeds || []).map((n) => String(n).trim()).filter(Boolean))];
		if (!adds.length) return { problem: "need names no unit to add to the needs (addNeeds is empty)" };
		const unknown = adds.filter((n) => !unitById[n]);
		if (unknown.length) return { problem: `need names units that are not in the plan: ${unknown.join(", ")}` };
		if (adds.includes(target)) return { problem: `${target} cannot need itself` };
		const have = adds.filter((n) => x.needs.includes(n));
		if (have.length === adds.length) return { problem: `${target} needs ${have.join(", ")} already` };
		const cyc = adds.filter((n) => dependentsOf(target).some((d) => d.unit === n));
		if (cyc.length) return { problem: `${cyc.join(", ")} depend on ${target}, so ${target} cannot need them` };
		notes.push(`${target} needs ${adds.join(", ")} (its lane is rebased onto their commits)`, needIn(units, prs, target, adds));
	}
	if (d.choice === "move") {
		const lane = String(d.lane || "").trim() || x.lane;
		const pr = String(d.pr || "").trim();
		if (lane !== x.lane && !lanes.includes(lane)) return { problem: `${lane} is not a lane of the plan` };
		if (laneState[lane] === "ended") return { problem: `the lane ${lane} has ended` };
		if (pr && !prs.some((p) => p.id === pr)) return { problem: `${pr} is not a PR of the plan` };
		if (lane === x.lane && (!pr || (prOf(prs, target) || {}).id === pr)) return { problem: "move names no other lane and no other PR" };
		if (lane !== x.lane) {
			const [u] = units.splice(units.findIndex((v) => v.id === target), 1);
			u.lane = lane;
			const last = units.map((v) => v.lane).lastIndexOf(lane);
			units.splice(last + 1, 0, u);
			notes.push(`${target} moves to the lane ${lane}`);
		}
		if (pr && (prOf(prs, target) || {}).id !== pr) {
			const own = prOf(prs, target);
			if (own) own.units = own.units.filter((v) => v !== target);
			prs.find((p) => p.id === pr)?.units.push(target);
			notes.push(`${target} moves to ${pr}`);
		}
	}
	if (d.choice === "split") {
		const parts = d.parts || [];
		if (parts.length < 2 || parts.some((p) => !String(p.title || "").trim() || !(p.files || []).length)) return { problem: "split needs two parts or more, each with a title and its files" };
		const ids = parts.map((_, i) => `${target}-${i + 1}`);
		const taken2 = ids.filter((id) => unitById[id]);
		if (taken2.length) return { problem: `the ids ${taken2.join(", ")} exist already` };
		const at = units.findIndex((v) => v.id === target);
		const made = parts.map((p, i) => ({
			...clone(x),
			id: ids[i],
			title: p.title,
			files: p.files,
			needs: p.needs || []
		}));
		units.splice(at, 1, ...made);
		for (const v of units) {
			v.needs = v.needs.flatMap((n) => n === target ? ids : [n]);
			if (v.after) v.after = v.after.flatMap((n) => n === target ? ids : [n]);
		}
		for (const p of prs) p.units = p.units.flatMap((n) => n === target ? ids : [n]);
		notes.push(`${target} is split into ${ids.join(", ")}`);
	}
	return checkCandidate({
		units,
		prs
	}, notes.filter(Boolean), target);
}
async function checkCandidate(cand, notes, why) {
	sortPrs(cand.units, cand.prs);
	const was = Object.fromEntries(plan.prs.map((p) => [p.id, p.units.join()]));
	const touched = cand.prs.filter((p) => was[p.id] !== p.units.join() && prStarted.has(p.id)).map((p) => p.id);
	if (touched.length) return { problem: `the stage of ${touched.join(", ")} has started, so its units do not change` };
	const v = await checkPlan(cand, why);
	if (!v.ok) return { problem: `the check of the live plan refused it: ${v.errors.join("; ")}` };
	return {
		cand,
		notes,
		warnings: v.warnings.filter((w) => !knownWarnings.has(w)),
		allWarnings: v.warnings
	};
}
async function applyPlan(p, t, d) {
	plan.units = p.cand.units;
	plan.prs = p.cand.prs;
	derive();
	knownWarnings = new Set(p.allWarnings);
	const entry = {
		unit: t.unit,
		choice: d.choice,
		change: p.notes,
		reason: d.reason || "",
		...p.warnings.length ? { warnings: p.warnings } : {}
	};
	report.planChanges.push(entry);
	for (const w of p.warnings) planWarnings.push({
		after: `${d.choice} at ${t.unit}`,
		warning: w
	});
	const q = {
		unit: t.unit,
		question: `Plan change: ${d.choice}`
	};
	const pd = {
		decision: `${p.notes.join("; ")}${p.warnings.length ? `; warnings of the check: ${p.warnings.join("; ")}` : ""}`,
		basis: d.basis || "",
		citations: d.citations || [],
		measurements: []
	};
	judged("plan change", t.unit, q.question, pd.decision, pd, await appendLedger(`ledger ${q.unit}`, "Decide", q.unit, q.question, pd));
	bump();
}

// src/implement/consult.ts
const oneConsultation = limit(1);
function consultPrompt(t) {
	return `Work in ${REPO}. You are the decision agent of the implementation round of ${input.version}. A consultation.
${readingText(readList("decider", t.fb), t.fb)}
Where: ${t.unit} (worktree ${t.wt}). What happened: ${t.what}
What was tried: ${t.tried || "nothing more"}
Evidence: ${t.evidence || "none"}
The diff: run git -C ${t.wt} status and git -C ${t.wt} diff ${t.base || "HEAD"} yourself. The design: ${t.design || GOAL}${t.section ? ", section " + t.section : ""}.
Choose one of ${JSON.stringify(t.choices)}.${t.skipMeans ? ` At this place skip means: ${t.skipMeans}.` : ""}${t.choices.some((c) => PLAN_CHOICES.includes(c)) ? ` The live plan is ${PLAN_RUN} when the plan changed in this run, otherwise ${DIR}/units.json.` : ""}${t.choices.includes("need") ? ` need: ${t.unit} (or "target") builds on the code of units it does not yet need, often units of its after in another lane: name them in addNeeds. They go from after into needs, its lane is rebased onto their commits, and the unit starts again with its earlier edits put back.` : ""}${t.choices.includes("repair") ? ` repair: the commits of the lane have to change before the work can go on (a commit it lacks, a commit that does not belong there, a wrong head). Only this choice starts the recovery role for that: write in "repair" what it has to change, and name in "contains" the units of other lines whose commits the lane must hold afterwards. The edits of ${t.unit} are saved and put back, the script checks the lane by git, and the unit starts again.` : ""}
${(t.dependents || []).length ? `The units that depend on ${t.unit} through needs ("direct": their needs name ${t.unit}): ${JSON.stringify(t.dependents)}.` : ""}
Final reply: the schema.`;
}
function refusedContinue(deps, ways) {
	return deps.filter((x) => ways.get(x.unit) === "continue" && (x.direct || unitById[x.unit].needs.some((n) => ways.get(n) === "skip")));
}
function cascadeProblem(d, deps) {
	if (!d || d.choice !== "skip" || !deps.length) return "";
	const ways = new Map((d.dependents || []).map((x) => [x.unit, x.way]));
	const missing = deps.filter((x) => !WAYS.includes(String(ways.get(x.unit)))).map((x) => x.unit);
	const direct = refusedContinue(deps, ways).map((x) => x.unit);
	return [missing.length ? `no way is given for ${missing.join(", ")}` : "", direct.length ? `continue is refused for ${direct.join(", ")}, whose needs name the skipped unit or a unit skipped in this answer` : ""].filter(Boolean).join("; ");
}
async function reviewAnswer(d, t, deps) {
	const cascade = cascadeProblem(d, deps);
	if (!d) return { problem: "" };
	if (d.choice === "repair") {
		const { repair, contains } = d;
		const unknown = (contains || []).filter((n) => !records[n]?.sha);
		const unjoined = (contains || []).filter((n) => {
			const v = unitById[n];
			return v?.lane === unitById[t.unit]?.lane && v.branch !== void 0 && lineOf(v) !== lineOf(unitById[t.unit]) && !joined.has(lineOf(v));
		});
		return { problem: [cascade, ...[
			unjoined.length ? `contains names units of a fork that is not joined into the lane: ${unjoined.join(", ")}; a repair does not join, choose another way` : "",
			String(repair || "").trim() ? "" : "a repair says in \"repair\" what has to change",
			unknown.length ? `contains names units with no commit: ${unknown.join(", ")}` : ""
		]].filter(Boolean).join("; ") };
	}
	if (PLAN_CHOICES.includes(d.choice)) {
		const p = await planCandidate(d, t);
		return {
			...p,
			problem: [cascade, p.problem || ""].filter(Boolean).join("; ")
		};
	}
	const placed = d.choice === "skip" ? (d.dependents || []).filter((x) => x.way === "defer" && String(x.after || "").trim()) : [];
	if (cascade || !placed.length) return { problem: cascade };
	const bad = placed.filter((x) => !unitById[x.unit] || !unitById[x.after.trim()] || x.after.trim() === x.unit || records[x.unit] || running.has(x.unit));
	if (bad.length) return { problem: `a dependent cannot be deferred behind the unit named: ${bad.map((x) => `${x.unit} after "${x.after}"`).join(", ")}` };
	const cand = {
		units: clone(plan.units),
		prs: clone(plan.prs)
	};
	const notes = placed.flatMap((x) => [`${x.unit} goes behind ${x.after.trim()}`, deferIn(cand.units, cand.prs, x.unit, x.after.trim())]).filter(Boolean);
	const p = await checkCandidate(cand, notes, `${t.unit} dependents`);
	return {
		...p,
		problem: p.problem || "",
		placed: p.problem ? [] : placed.map((x) => x.unit)
	};
}
function consult(t) {
	return oneConsultation(async () => {
		const deps = t.dependents || [];
		const opts = {
			role: "decider",
			schema: consultSchema(t.choices, deps),
			reads: readList("decider", t.fb),
			scope: t.fb
		};
		let d = await call("opus", consultPrompt(t), {
			...opts,
			label: `consult ${t.unit}`
		});
		let rv = await reviewAnswer(d, t, deps);
		if (rv.problem) {
			const again = await call("opus", `${consultPrompt(t)}\nYour answer was refused: ${rv.problem}. Answer again.`, {
				...opts,
				label: `consult ${t.unit} again`
			});
			if (again) {
				d = again;
				rv = await reviewAnswer(d, t, deps);
			}
		}
		const fallback = t.choices.includes("skip") ? "skip" : t.choices[0];
		const draft = { ...d || {
			choice: fallback,
			reason: "the decision agent gave no answer",
			basis: "",
			leaveOut: "",
			citations: [],
			designChange: ""
		} };
		if (d && (PLAN_CHOICES.includes(d.choice) || d.choice === "repair") && rv.problem) {
			planWarnings.push({
				after: `consult ${t.unit}`,
				warning: `the ${d.choice} of the decision agent was refused twice, so ${fallback} holds: ${rv.problem}`
			});
			Object.assign(draft, {
				choice: fallback,
				refused: d.choice,
				reason: `${d.reason} (the ${d.choice} was refused: ${rv.problem})`
			});
		}
		const ways = new Map((d && d.dependents || []).map((x) => [x.unit, x]));
		const wayOf = new Map([...ways].map(([k, x]) => [k, x.way]));
		const refused = new Set(refusedContinue(deps, wayOf).map((x) => x.unit));
		const placed = new Set(draft.choice === "skip" && !rv.problem ? rv.placed || [] : []);
		const dependents = draft.choice === "skip" ? deps.map((dep) => {
			const x = ways.get(dep.unit);
			return x && WAYS.includes(String(x.way)) && !refused.has(dep.unit) ? {
				...x,
				direct: dep.direct,
				...x.way === "defer" ? { placed: placed.has(dep.unit) } : {}
			} : {
				unit: dep.unit,
				direct: dep.direct,
				way: "defer",
				missing: "",
				instead: "",
				after: "",
				placed: false,
				by: "script"
			};
		}) : [];
		const c = Object.assign(draft, { dependents });
		const ways2 = c.dependents.map((x) => `${x.unit}: ${x.way}${x.way === "continue" ? ` (missing: ${x.missing}; instead: ${x.instead})` : ""}${x.placed ? ` behind ${x.after}` : ""}${x.by ? " (set by the script)" : ""}`);
		const cd = {
			decision: `${c.choice}: ${c.reason}${c.leaveOut ? " (left out: " + c.leaveOut + ")" : ""}${ways2.length ? "; the dependents: " + ways2.join(", ") : ""}`,
			basis: c.basis,
			citations: c.citations,
			measurements: [],
			provisional: !d
		};
		const what = `Consultation: ${t.what}`;
		const lg = await appendLedger(`ledger ${t.unit}`, "Decide", t.unit, what, cd, c.designChange ? ["design change"] : []);
		judged("consultation", t.unit, t.what, cd.decision, cd, lg);
		const verified = !!(lg && lg.basisVerified);
		const reasons = [...!d || !verified ? ["provisional"] : [], ...c.designChange ? ["design change"] : []];
		if (reasons.length) report.reportAfterwards.push({
			unit: t.unit,
			kind: "consultation",
			question: what,
			decision: cd.decision,
			basis: c.basis,
			reportAfterwards: reasons,
			...c.designChange ? { designChange: c.designChange } : {},
			...verified ? {} : { unverified: lg ? lg.unverified : ["the decision was not appended to the record"] }
		});
		report.consultations.push({
			unit: t.unit,
			what: t.what,
			choice: c.choice,
			reason: c.reason,
			basis: c.basis,
			leaveOut: c.leaveOut,
			...c.dependents.length ? { dependents: c.dependents } : {}
		});
		if (!rv.problem && rv.cand && (PLAN_CHOICES.includes(c.choice) || placed.size)) await applyPlan(rv, t, c);
		if (c.choice === "rewind") c.rewind = rv.rewind;
		return c;
	});
}

// src/implement/heavy.ts
let heavyActive = 0;
let aloneActive = false;
const heavyQueue = [];
function heavyPump() {
	while (heavyQueue.length) {
		const q = heavyQueue[0];
		if (q.alone ? heavyActive === 0 && !aloneActive : !aloneActive && heavyActive < MAX_HEAVY) {
			heavyQueue.shift();
			if (q.alone) aloneActive = true;
			else heavyActive++;
			q.go();
		} else break;
	}
}
async function heavyRun(alone, fn) {
	await new Promise((go) => {
		heavyQueue.push({
			alone,
			go
		});
		heavyPump();
	});
	try {
		return await fn();
	} finally {
		if (alone) aloneActive = false;
		else heavyActive--;
		heavyPump();
	}
}
function heavy(fn) {
	return heavyRun(false, fn);
}
function alone(fn) {
	return heavyRun(true, fn);
}
const benchSlot = limit(1);
function benchExec(fn) {
	return PINNED ? benchSlot(() => heavy(fn)) : alone(fn);
}

// src/implement/decide.ts
function decidePrompt(q, results, extra, earlier) {
	return `Work in ${REPO}. You are the decision agent of the implementation round of ${input.version}.
${readingText(readList("decider", q.fb), q.fb)}
Question from ${q.unit}${q.kind ? " (" + q.kind + ")" : ""}: ${q.question}
Context: ${q.context || ""}
The design to read: ${q.design || GOAL}
${q.options && q.options.length ? "Options: " + q.options.join(" | ") : ""}
${earlier && earlier.length ? "Decisions already taken in this run for " + q.unit + " (when the question is the same one, give the same answer): " + JSON.stringify(earlier) : ""}
${results ? "Measurement results and advice so far:\n" + results : ""}
${extra || ""}${searchText(DIR)}
${q.claim ? "This question is a claim of a reviewer: the change of the code goes in \"codeChange\", empty when the code already follows the behaviour." : ""}
Name the kind of the question in "questionKind".${appendText(q.unit, q.question)}
Final reply: the schema.`;
}
function measurePrompt(requests, tag, fb) {
	return `Work in ${REPO}. You are the measurer of the implementation round of ${input.version}: the requests that a unit needs answered.
${readingText(readList("measurer", fb), fb)}
The requests: ${JSON.stringify(requests)}.${PINNED ? ` Run them under taskset -c ${REST_CPUS} (the cores ${BENCH_CPUS} are kept for the bench).` : ""}
The artifact directory: ${DIR}. The results file: ${DIR}/measure-results-impl-${tag}.md.${searchText(DIR)}
Final reply: the schema.`;
}
const decide = createDecider({
	scope: (q) => q.unit,
	label: (q, _n, round, suffix) => `decide ${q.unit} ${round}${suffix ? ` ${suffix}` : ""}`,
	ask: (model, q, o) => call(model, decidePrompt(q, o.results, o.extra, o.earlier), {
		label: o.label,
		role: "decider",
		schema: o.last ? DECIDE_LAST : DECIDE_SCHEMA,
		reads: readList("decider", q.fb),
		scope: q.fb
	}),
	fableWanted: (d) => !d.needsMac,
	needsApproval: (q) => q.kind === "deviation",
	advise: async (q, d) => {
		const a = await advise(`decision ${q.unit}`, REPO, "design gap", d.adviceRequest || q.question, `The question: ${q.question} ${q.context || ""} The design: ${q.design || ""}`, q.fb);
		return `\nAdvice of the adviser on "${d.adviceRequest || q.question}": ${a ? a.advice + " (basis: " + a.basis + ")" : "no answer"}`;
	},
	measure: async (q, d, n, round) => {
		const tag = `${q.unit.replace(/[^A-Za-z0-9]+/g, "-")}-q${n}-${round}`;
		const m = await heavy(() => call("measure", measurePrompt(d.measureRequests, tag, q.fb), {
			reads: readList("measurer", q.fb),
			scope: q.fb,
			label: `measure ${tag}`,
			role: "measurer",
			schema: MEASURE_SCHEMA
		}));
		if (m) for (const x of m.needsMac) report.needsMac.push({
			unit: q.unit,
			...x
		});
		return m ? `\nMeasurement results: ${m.resultFile} (answered ${m.answered}, failed ${JSON.stringify(m.failed)})` : "\nThe measurement failed.";
	},
	fallback: {
		...NO_ANSWER,
		needsMac: false,
		designChange: "",
		planChange: "",
		units: [],
		options: []
	},
	from: (q) => q.unit,
	ledgerLabel: (q) => `ledger ${q.unit}`,
	decisionOf: (e) => e.decision,
	toEntry: (q, d, lg) => {
		const verified = !!(lg && lg.basisVerified);
		const isImpossible = d.outcome === "impossible" && verified && !d.provisional;
		const decision = d.outcome === "impossible" && !isImpossible ? `Keep the feature as the design says (decided provisionally: a claim that it is impossible did not verify: ${d.decision})` : d.decision;
		const kind = q.kind || (q.claim ? "claim" : "question");
		judged(kind, q.unit, q.question, decision, d, lg);
		const provisional = !!d.provisional || !verified;
		const out = {
			unit: q.unit,
			question: q.question,
			outcome: isImpossible ? "impossible" : "decided",
			decision,
			basis: d.basis,
			codeChange: d.codeChange || "",
			provisional,
			confidence: verified ? "high" : "low",
			importantKind: d.importantKind || "",
			designChange: d.designChange || "",
			planChange: d.planChange || "",
			questionKind: d.questionKind || "",
			approval: d.approval || "",
			options: d.options || [],
			proposedStandard: d.proposedStandard || "",
			reportAfterwards: reportReasons(provisional, d)
		};
		if (out.reportAfterwards.length) report.reportAfterwards.push({
			unit: q.unit,
			kind,
			question: q.question,
			decision,
			basis: d.basis,
			reportAfterwards: out.reportAfterwards,
			...out.importantKind ? { importantKind: out.importantKind } : {},
			...out.designChange ? { designChange: out.designChange } : {},
			...verified ? {} : { unverified: lg ? lg.unverified : ["the decision was not appended to the record"] }
		});
		if (isImpossible) report.impossible.push({
			unit: q.unit,
			feature: q.question,
			decision,
			basis: d.basis,
			citations: d.citations || [],
			measurements: d.measurements || [],
			units: d.units || [],
			ledger: lg ? `${LEDGER} ${lg.entry}` : null
		});
		if (d.needsMac) report.needsMac.push({
			unit: q.unit,
			id: "decision",
			reason: d.decision
		});
		if (out.proposedStandard) report.proposedStandards.push({
			unit: q.unit,
			standard: out.proposedStandard,
			question: q.question,
			decision: d.decision
		});
		return out;
	}
});

// src/implement/runner.ts
function unitsOfInput(mode, input) {
	const x = input;
	if (mode === "batch") return (x?.batch ?? []).map((u) => u.unit);
	return mode === "remap" || mode === "verify" ? (x?.units ?? []).map((u) => u.unit) : [];
}
async function unitCommit(label, phase, cmd, input, before = "") {
	const mode = cmd.split(" ")[0] ?? "";
	const required = UNIT_REQUIRED[mode] ?? [];
	const schema = {
		...UNIT_TOOL_SCHEMA,
		required: [
			"ok",
			"errors",
			...required
		]
	};
	const ask = async (name, inp) => {
		return await runTool(name, `${before}node ${TOOLS}/unit-commit.mjs ${cmd}${stdin("UNIT_JSON", inp)}`, schema, phase) ?? {
			ok: false,
			notRun: true,
			errors: ["the runner of unit-commit.mjs gave no answer"]
		};
	};
	const lacks = (v) => v.ok ? unitsOfInput(mode, input).filter((id) => !v.units?.some((x) => x.unit === id && x.new)) : [];
	const first = await ask(label, input);
	if (!lacks(first).length) return first;
	const x = input;
	const again = await ask(`${label} copy`, mode === "remap" ? {
		...x,
		units: x.units?.map((u) => ({
			...u,
			new: void 0
		}))
	} : input);
	const left = lacks(again);
	if (!left.length) return again;
	return {
		...again,
		ok: false,
		errors: [`the reply of the runner lacks the commits of ${left.join(", ")}`]
	};
}
async function cleanUnit(label, input) {
	return await runTool(label, `node ${TOOLS}/clean-unit.mjs${stdin("UNIT_JSON", input)}`, {
		...CLEAN_TOOL_SCHEMA,
		required: [
			"ok",
			"errors",
			"stop"
		]
	}, "Record") ?? {
		ok: false,
		notRun: true,
		errors: ["the runner of clean-unit.mjs gave no answer"]
	};
}

// src/implement/recovery.ts
const OWN = {
	branches: [
		`lane/${input.version}/`,
		"backup-",
		...input.prs.map((p) => p.branch)
	],
	worktrees: `${ROOT}/`
};
const PROTECTED = [.../* @__PURE__ */ new Set([BASE, ...input.project.protectedBranches ?? [
	"main",
	"release/*",
	"develop"
]])];
const MOVING = [`lane/${input.version}/`, ...input.prs.map((p) => p.branch)];
let saveSeq = 0;
function rewindError(c) {
	return Object.assign(/* @__PURE__ */ new Error(`rewind: the decision agent chose to go back to ${c.rewind?.target}: ${c.reason}`), { rewind: c });
}
function errText(e) {
	return String(field(e, "message") || e);
}
function rewindOf(e) {
	return e instanceof Error && "rewind" in e ? e.rewind : void 0;
}
function nextSaveSeq() {
	return ++saveSeq;
}
function saveName(ctx) {
	return `${ctx.label}-${ctx.tag || "x"}-${nextSaveSeq()}`.replace(/[^A-Za-z0-9]+/g, "-");
}
async function guardAtStart() {
	const gs = await unitCommit("guard start", "Setup", `guard ${REPO}`, {
		own: OWN,
		protect: PROTECTED
	});
	if (gs.ok && gs.snapshot) setGuardStart(gs.snapshot);
	else report.unresolved.push({
		stage: "guard",
		id: "(guard)",
		content: "",
		reason: `no snapshot of the branches, worktrees and remote was taken, so no recovery or integrator call is compared: ${gs.errors.join("; ")}`
	});
}
async function guard(after, lane, phase) {
	if (!guardStart) return;
	const v = await unitCommit(`guard ${after}`, phase, `guard ${REPO}`, {
		own: OWN,
		protect: PROTECTED,
		start: guardStart
	});
	if (v.ok) return;
	if (v.notRun) {
		report.unresolved.push({
			stage: after,
			id: "(guard)",
			content: "",
			reason: `the comparison after ${after} did not run: ${v.errors.join("; ")}`
		});
		return;
	}
	report.refused.push({
		after,
		lane,
		errors: v.errors
	});
	throw new Error(`refused: after ${after}: ${v.errors.join("; ")}`);
}
async function logRecovery(e) {
	report.recovery.push(e);
	const q = {
		unit: e.unit,
		question: `Recovery: ${e.event}`
	};
	const acts = e.actions.map((a) => `${a.what} (why: ${a.why}; check: ${a.check})`).join("; ");
	const d = {
		decision: `${e.ok ? "" : "the work cannot go on: "}${acts || "no action"}`,
		basis: e.what,
		citations: [],
		measurements: [],
		recovery: true
	};
	judged("recovery", e.unit, q.question, d.decision, d, await appendLedger(`ledger ${q.unit}`, "Decide", q.unit, q.question, d));
}
const earlier = {};
async function recover(ev) {
	const recs = plan.units.filter((x) => x.lane === ev.lane && records[x.id] && records[x.id].sha).map((x) => ({
		unit: x.id,
		sha: records[x.id].sha,
		subject: records[x.id].subject || x.title
	}));
	const label = `recover ${ev.unit} ${slug(ev.event)}`;
	const failure = ev.event !== "design change";
	const before = failure ? earlier[ev.unit] : void 0;
	const r = await call(before ? RECOVERY_AGAIN_MODEL : RECOVERY_MODEL, `Work in the worktree ${ev.wt}${String(ev.wt).startsWith(`${ROOT}/wt/`) ? ` (branch lane/${input.version}/${ev.wt.split("/").pop()})` : ""}. You are the recovery agent of the implementation round of ${input.version}.
${readingText(readList("recovery", ev.unit), ev.unit)}${searchText(DIR)}
Event: ${ev.event}. Where: ${ev.unit}. What happened: ${ev.what}
The recorded commits of the lane: ${JSON.stringify(recs)}. The run directory: ${ROOT}.${ev.accepts ? `\nThe next step accepts only this, and the script checks it by git: ${ev.accepts}` : ""}${before ? `\nAn earlier recovery of ${ev.unit} (${before.event}) did: ${JSON.stringify(before.actions)}. It said: ${before.note}. When this call is about the same failure, find out why that was not enough.` : ""}
Final reply: the schema.`, {
		label,
		role: "recovery",
		schema: RECOVERY_SCHEMA,
		reads: readList("recovery", ev.unit),
		scope: ev.unit
	});
	const entry = {
		event: ev.event,
		unit: ev.unit,
		lane: ev.lane,
		what: ev.what,
		ok: !!(r && r.ok),
		actions: r ? r.actions : [],
		note: r ? r.note : "the recovery agent gave no answer"
	};
	if (failure) earlier[ev.unit] = entry;
	await logRecovery(entry);
	await guard(label, ev.lane, ev.phase || "Implement");
	if (r && String(r.consult || "").trim()) {
		const c = await consultAndCarry({
			unit: ev.unit,
			fb: ev.unit,
			wt: ev.wt,
			lane: ev.lane,
			design: ev.design,
			what: `the recovery agent asks for a plan change after the event "${ev.event}": ${r.consult}`,
			choices: [
				"continue",
				...PLAN_CHOICES,
				"stop"
			]
		});
		if (c.choice === "stop") throw new Error(`stop: the decision agent stopped the lane at ${ev.unit}: ${c.reason}`);
		if (c.choice === "rewind") throw rewindError(c);
	}
	return r;
}
async function recoverUntil(event, check, failed) {
	let v = failed;
	let said = "nothing";
	for (let n = 1; n <= 2 && !v.ok; n++) {
		const r = await recover(event(v.errors));
		said = r?.note || "nothing";
		v = await check(r, n === 1 ? "again" : `again ${n}`);
	}
	return {
		v,
		said
	};
}
async function repairStage(event, check, failed) {
	try {
		return (await recoverUntil(event, async (r, again) => r?.ok ? check(again) : {
			...failed,
			errors: [...failed.errors, "the recovery agent found that the work cannot go on"]
		}, failed)).v;
	} catch (e) {
		if (usageStop() || errText(e).startsWith("refused:")) throw e;
		return {
			...failed,
			errors: [...failed.errors, errText(e)]
		};
	}
}
async function twoFailures(ev) {
	const asked = {
		...ev,
		event: "two failures of one agent"
	};
	let r = await recover(asked);
	if (r && !r.ok) r = await recover(asked);
	if (r && !r.ok) throw new Error(`stop: after ${ev.what}, the recovery agent found that the work cannot go on: ${r.note}`);
}
async function rescue(ctx, resetTo) {
	const name = saveName(ctx);
	const at = `${DIR}/rescued/${name}`;
	const event = ctx.event || "skip";
	const why = ctx.why || "A unit or a fixer stopped before it finished";
	const label = `discard ${name}`;
	const save = (model, tag, before) => call(model, `Work in the worktree ${ctx.wt}. You are the recovery agent of the implementation round of ${input.version}. ${readingText(readList("recovery", ctx.fb), ctx.fb)}${searchText(DIR)}
Event: ${event}. ${why}, so its edits are taken out of this worktree. Save them to ${at}: the patch ${at}.patch, the untracked files under ${at}/${resetTo ? `, and the commits after ${resetTo} under ${at}/commits` : ""}. Then take them out${resetTo ? ` and reset the worktree to ${resetTo}` : ""}.
Final reply: ok true only when git status --porcelain prints nothing at the end, and the place of the saved patch as "note".${before}`, {
		label: `${label}${tag}`,
		role: "recovery",
		schema: GIT_SCHEMA,
		reads: readList("recovery", ctx.fb),
		scope: ctx.fb
	});
	let r = await save(RECOVERY_MODEL, "", "");
	if (!r?.ok) r = await save(RECOVERY_AGAIN_MODEL, " again", `\nAn earlier try failed: ${r?.note || "no answer"}. Keep what it saved already.`);
	await logRecovery({
		event,
		unit: ctx.fb,
		lane: ctx.lane,
		what: why,
		ok: !!(r && r.ok),
		actions: r ? [{
			what: `saved the edits to ${at}${resetTo ? ` with the commits after ${resetTo}` : ""} and took them out${resetTo ? `, reset to ${resetTo}` : ""}`,
			why,
			check: r.ok ? "the worktree is clean" : r.note
		}] : [],
		note: r ? r.note : "the recovery agent gave no answer"
	});
	await guard(label, ctx.lane, ctx.phase);
	return r;
}
async function restoreSaved(ctx, saved) {
	const at = saved.replace(/\.patch$/, "");
	const label = `restore ${ctx.label}`;
	const r = await call(RECOVERY_MODEL, `Work in the worktree ${ctx.wt}. You are the recovery agent of the implementation round of ${input.version}. ${readingText(readList("recovery", ctx.fb), ctx.fb)}${searchText(DIR)}
Event: restore. The edits of ${ctx.label} were saved to ${at}.patch (and the untracked files under ${at}/) before the commits of its lane changed (a rebase onto the units it needs from now on, or a repair). Put them back: apply the patch with git apply --3way, apply each patch under ${at}/commits in order the same way (they are commits that left the lane: put their changes back uncommitted), and copy the untracked files from ${at}/ to the same paths of the worktree. Leave the saved files where they are. Commit nothing.
Final reply: ok true when every part is back; otherwise ok false and the paths that could not be put back as "detail" (a patch that does not apply cleanly stays in place for the implementer to read). The paths you put back are in "note".`, {
		label,
		role: "recovery",
		schema: GIT_SCHEMA,
		reads: readList("recovery", ctx.fb),
		scope: ctx.fb
	});
	await logRecovery({
		event: "restore",
		unit: ctx.fb,
		lane: ctx.lane,
		what: `the edits saved to ${at} are put back after the commits of the lane changed`,
		ok: !!(r && r.ok),
		actions: r ? [{
			what: `applied ${at}.patch with a three-way merge and copied the untracked files back`,
			why: "the commits of the lane changed under the unit",
			check: r.ok ? "every part is back" : `not back: ${(r.detail || []).join(", ")}`
		}] : [],
		note: r ? r.note : "the recovery agent gave no answer"
	});
	await guard(label, ctx.lane, ctx.phase);
	return r;
}
async function leaveOutPart(ctx, part) {
	const name = saveName(ctx);
	const label = `leaveout ${name}`;
	const g = await call(RECOVERY_MODEL, `Work in the worktree ${ctx.wt}. You are the recovery agent of the implementation round of ${input.version}. ${readingText(readList("recovery", ctx.fb), ctx.fb)}${searchText(DIR)}
Event: partial. The decision agent chose to leave this part of the uncommitted edits out: ${part}. The patch: ${DIR}/left-out/${name}.patch, its untracked files under ${DIR}/left-out/${name}/.
Final reply: ok, and the patch path as "note".`, {
		label,
		role: "recovery",
		schema: GIT_SCHEMA,
		reads: readList("recovery", ctx.fb),
		scope: ctx.fb
	});
	await logRecovery({
		event: "partial",
		unit: ctx.fb,
		lane: ctx.lane,
		what: part,
		ok: !!(g && g.ok),
		actions: g ? [{
			what: `left out ${part} as ${DIR}/left-out/${name}.patch`,
			why: "the decision agent chose partial",
			check: g.ok ? "git diff no longer shows the part" : g.note
		}] : [],
		note: g ? g.note : "the recovery agent gave no answer"
	});
	await guard(label, ctx.lane, ctx.phase);
	report.leftOutParts.push({
		stage: ctx.label,
		part,
		patch: g && g.ok ? g.note : `not saved: ${g ? g.note : "no answer"}`
	});
	return g;
}
async function consultAndCarry(t) {
	const c = await consult(t);
	if (String(c.designChange || "").trim() && c.choice !== "stop") await recover({
		event: "design change",
		unit: t.unit,
		lane: t.lane,
		wt: t.wt,
		phase: "Implement",
		design: t.design,
		what: `the decision agent answered ${c.choice} and changed a design: ${c.designChange}. Adapt the design files that the change touches (the later designs included) and say what you changed.`
	});
	return c;
}

// src/implement/fix.ts
function fixPrompt(ctx, findings, decisions, answers) {
	return `Work in the worktree ${ctx.wt}. ${ctx.where}
${readingText(readList("fixer", ctx.fb), ctx.fb)}
You fix the findings of a review. ${ENV(ctx.target)}.
${decisions ? "Decisions for the escalated findings: " + JSON.stringify(decisions) : ""}
${answers && answers.length ? "Decisions and advice already given for your questions: " + JSON.stringify(answers) : ""}
Findings: ${JSON.stringify(findings)}
Final reply: the schema.`;
}
function foldText(ctx) {
	return `The fold: the backup reference refs/rounds/${input.version}/backup/${ctx.backupTag} (git update-ref it at HEAD before the fold; it is not a branch), the base ${ctx.base}. ${ctx.foldNote || ""}`;
}
function fixupPrompt(ctx, changes, messages = []) {
	return `Work in the worktree ${ctx.wt}. You are the committer. ${readingText(readList("committer", ctx.fb), ctx.fb)}
The job: the fixups of a fix pass in the range ${ctx.base}..HEAD, then the fold. The changes of the fixer, by the commit they belong to: ${JSON.stringify(changes)}.${messages.length ? ` The commits that get another message, each with the message (keep the trailers of the commit): ${JSON.stringify(messages)}.` : ""}
${foldText(ctx)}
Final reply: ok, a note, and in detail the new sha of every commit that was changed.`;
}
function settlePrompt(site, runFormat, hint = "") {
	return `Work in the worktree ${site.wt}. You are the committer. ${readingText(readList("committer", site.fb), site.fb)}
The job: settling the uncommitted changes in the range ${site.base}..HEAD${runFormat ? `, after the formatters ${P.formatCommands.join(" and ")}` : ""}.${hint ? `\nThe tool that settles the plain cases could not do it here: ${hint}` : ""}
${foldText({
		...site,
		backupTag: (site.wt || "").split("/").pop()?.replace(/[^A-Za-z0-9-]+/g, "-")
	})}
Final reply: ok, and the remaining paths in "detail".`;
}
const backupTagOf = (wt) => (wt || "").split("/").pop()?.replace(/[^A-Za-z0-9-]+/g, "-") ?? "";
async function settle(site, runFormat) {
	const formatters = runFormat ? P.formatCommands.map((c) => `( ${c} )`).join(" && ") : "";
	const before = formatters ? `( cd '${site.wt}' && ${formatters} ) > /dev/null 2>&1; export FORMAT_EXIT=$?; ` : "";
	const done = await unitCommit(`settle ${site.label}`, "Commit", `settle ${site.wt}`, {
		base: site.base,
		backup: `refs/rounds/${input.version}/backup/${backupTagOf(site.wt)}`
	}, before);
	if (done.ok) return {
		ok: true,
		note: "",
		detail: []
	};
	const r = await call("sonnet", settlePrompt(site, runFormat, done.errors.join("; ")), {
		label: `settle ${site.label} by agent`,
		role: "committer",
		schema: GIT_SCHEMA,
		reads: readList("committer", site.fb),
		scope: site.fb
	});
	if (!r) await twoFailures({
		unit: site.fb,
		lane: site.lane,
		wt: site.wt,
		phase: site.phase,
		what: `the settling of ${site.label} gave no answer after its retry`
	});
	return r;
}
async function serveAsks(unit, wt, design, fb, r) {
	const answers = [];
	for (const q of r.questions) {
		const d = await decide({
			unit,
			design,
			fb,
			...q
		});
		answers.push({
			question: q.question,
			decision: d.decision,
			basis: d.basis,
			provisional: d.provisional,
			...d.planChange ? { planChange: d.planChange } : {}
		});
	}
	for (const a of r.adviceRequests || []) {
		const ad = await advise(unit, wt, a.kind, a.question, a.context, fb);
		answers.push({
			adviceFor: a.question,
			advice: ad ? ad.advice : "the adviser gave no answer",
			basis: ad ? ad.basis : ""
		});
	}
	return answers;
}
async function runFixer(ctx, findings, decisions) {
	let stall = 0;
	let haltWhy = "";
	let previous = "";
	const res = await askLoop({
		halt: () => haltWhy,
		ask: async (answers, attempt) => {
			const fx = await heavy(() => call("sonnet", fixPrompt(ctx, findings, decisions, answers), {
				reads: readList("fixer", ctx.fb),
				scope: ctx.fb,
				label: `fix ${ctx.label} ${ctx.tag || ""}${decisions ? " escalated" : ""} ${attempt}`,
				role: "fixer",
				schema: FIX_SCHEMA
			}));
			if (!fx) return null;
			for (const o of fx.outsideFiles) report.deviations.push({
				stage: ctx.label,
				...o
			});
			for (const x of fx.suppressions || []) report.suppressions.push({
				stage: ctx.label,
				...x
			});
			const asked = JSON.stringify([...fx.questions.map((q) => q.question), ...(fx.adviceRequests || []).map((a) => a.question)]);
			if (asked === "[]" || asked !== previous) stall = 0;
			else if (++stall >= 3 - 1) haltWhy = `the fixer asked the same ${asked} in ${stall + 1} replies in a row; the answers did not change what it can do`;
			previous = asked;
			return fx;
		},
		asks: (fx) => fx.questions.length > 0 || (fx.adviceRequests || []).length > 0,
		serve: (fx) => serveAsks(ctx.label, ctx.wt, ctx.design, ctx.fb, fx),
		max: MAX_RESTARTS
	});
	if (res.out) return res.out;
	const { last, answers } = res;
	const left = last ? [...last.questions.map((q) => q.question), ...(last.adviceRequests || []).map((a) => a.question)] : [];
	const c = await consult({
		unit: ctx.label,
		fb: ctx.fb,
		wt: ctx.wt,
		base: ctx.base,
		design: ctx.design,
		choices: CHOICES,
		skipMeans: "the fix is not made; the fixer's edits are saved as a patch and taken out, and the findings stay open",
		what: res.halted ? res.halted : last ? `the fixer reached its restart limit (${MAX_RESTARTS} restarts) with these open: ${JSON.stringify(left)}` : "the fixer gave no answer after one retry",
		tried: `answers and advice given: ${JSON.stringify(answers)}`,
		evidence: `the findings: ${JSON.stringify(findings.map((f) => ({
			id: f.id,
			content: f.content
		})))}${last ? "; the last resolutions: " + JSON.stringify(last.resolutions) : ""}`
	});
	if (c.choice === "stop") throw new Error(`stop: the decision agent stopped the lane at ${ctx.label}: ${c.reason}`);
	if (c.choice === "skip") {
		const sv = await rescue({
			...ctx,
			event: last ? "restart limit" : "skip",
			why: "A fixer stopped at its limit and the decision agent chose skip"
		});
		return {
			skipped: true,
			note: sv && sv.ok ? `its edits are saved in ${sv.note}` : `its edits could not be saved: ${sv ? sv.note : "no answer"}`
		};
	}
	if (c.choice === "partial") await leaveOutPart(ctx, c.leaveOut);
	for (const q of left) report.unresolved.push({
		stage: ctx.label,
		id: "(open at the limit)",
		content: q,
		reason: `the fixer stopped at its limit; the decision agent chose ${c.choice}`
	});
	if (last) return last;
	await settle({
		wt: ctx.wt,
		base: ctx.base,
		label: ctx.label,
		phase: ctx.phase,
		tag: "kept",
		target: ctx.target,
		fb: ctx.fb,
		lane: ctx.lane
	}, true);
	return {
		resolutions: [],
		changesByCommit: [],
		outsideFiles: [],
		questions: [],
		note: `the fixer stopped; the decision agent chose ${c.choice} and its edits were folded`
	};
}
async function fixPass(ctx, findings) {
	const content = (id) => {
		const f = findings.find((x) => x.id === id);
		return f ? f.content : "";
	};
	const isSuggestion = (id) => findings.find((x) => x.id === id)?.kind === "suggestion";
	const open = (id, reason) => {
		const f = findings.find((x) => x.id === id) || {};
		if (isSuggestion(id)) report.suggestions.push({
			stage: ctx.label,
			id,
			content: f.content,
			effect: f.effect || "",
			evidence: f.evidence,
			state: "not adopted",
			note: reason
		});
		else report.unresolved.push({
			stage: ctx.label,
			id,
			content: content(id),
			reason
		});
	};
	const fx = await runFixer(ctx, findings, null);
	if (fx.skipped) {
		for (const f of findings) open(f.id, `the fixer stopped (${fx.note})`);
		return {
			resolutions: [],
			fx: null
		};
	}
	let resolutions = fx.resolutions.filter((r) => r.resolution !== "escalated");
	let all = fx.resolutions;
	let changes = fx.changesByCommit;
	let messages = fx.messages ?? [];
	const missing = findings.filter((f) => !all.find((r) => r.id === f.id));
	if (missing.length) {
		const again = await runFixer(ctx, missing, null);
		if (!again.skipped) {
			resolutions = resolutions.concat(again.resolutions.filter((r) => r.resolution !== "escalated"));
			all = all.concat(again.resolutions);
			changes = changes.concat(again.changesByCommit);
			messages = messages.concat(again.messages ?? []);
		}
	}
	const escalated = all.filter((r) => r.resolution === "escalated");
	if (escalated.length) {
		const decisions = [];
		for (const e of escalated) {
			const f = findings.find((x) => x.id === e.id);
			const d = await decide({
				unit: ctx.label,
				design: ctx.design,
				fb: ctx.fb,
				kind: "escalation",
				question: `Finding ${e.id}: ${content(e.id)}. The fixer escalated it (${e.evidence}). Answer FIX or BACKLOG at the start of your decision.`,
				context: f ? f.evidence : ""
			});
			decisions.push({
				id: e.id,
				decision: d.decision,
				basis: d.basis,
				provisional: d.provisional
			});
			report.decisions.push({
				stage: ctx.label,
				id: e.id,
				content: content(e.id),
				decision: d.decision,
				basis: d.basis,
				provisional: d.provisional
			});
		}
		const f2 = await runFixer(ctx, escalated.map((e) => findings.find((x) => x.id === e.id)).filter((f) => f !== void 0), decisions);
		if (!f2.skipped) {
			for (const r of f2.resolutions) if (r.resolution === "escalated") open(r.id, `escalated a second time: ${r.evidence}`);
			else resolutions.push(r);
			changes = changes.concat(f2.changesByCommit);
			messages = messages.concat(f2.messages ?? []);
		} else for (const e of escalated) open(e.id, "the fixer failed on the escalated finding");
	}
	for (const f of findings) if (!resolutions.find((r) => r.id === f.id) && !report.unresolved.find((u) => u.stage === ctx.label && u.id === f.id)) open(f.id, fx.note || "no resolution returned");
	for (const r of resolutions) {
		const f = findings.find((x) => x.id === r.id) || {};
		if (isSuggestion(r.id)) report.suggestions.push({
			stage: ctx.label,
			id: r.id,
			content: f.content,
			effect: f.effect || "",
			evidence: f.evidence,
			state: r.resolution === "fixed" ? "adopted" : "declined",
			note: r.evidence
		});
		else if (r.resolution === "rejected" || r.resolution === "declined") report.rejected.push({
			stage: ctx.label,
			id: r.id,
			content: content(r.id),
			evidence: r.evidence
		});
	}
	if (changes.length || messages.length) {
		const site = {
			...ctx,
			backupTag: backupTagOf(ctx.wt)
		};
		const done = await unitCommit(`fixup ${ctx.label} ${ctx.tag || ""}`, "Commit", `fixup ${ctx.wt}`, {
			base: ctx.base,
			backup: `refs/rounds/${input.version}/backup/${site.backupTag}`,
			changes,
			...messages.length ? { messages } : {}
		});
		const g = done.ok ? {
			ok: true,
			note: ""
		} : await call("sonnet", `${fixupPrompt(site, changes, messages)}\nThe tool that makes the plain fixups could not do it here: ${done.errors.join("; ")}`, {
			reads: readList("committer", ctx.fb),
			scope: ctx.fb,
			label: `fixup ${ctx.label} ${ctx.tag || ""} by agent`,
			role: "committer",
			schema: GIT_SCHEMA
		});
		if (!g) await twoFailures({
			unit: ctx.fb,
			lane: ctx.lane,
			wt: ctx.wt,
			phase: ctx.phase,
			what: `the fixup and fold of ${ctx.label} gave no answer after its retry`
		});
		if (!g || !g.ok) open("(fold)", `the fold failed: ${g ? g.note : "no answer"}`);
		else if (ctx.afterFold) await ctx.afterFold(resolutions, ctx);
	}
	return {
		resolutions,
		fx
	};
}

// src/implement/review.ts
function reviewPrompt(ctx, round, model, previous) {
	return `Work in the worktree ${ctx.wt}. You review ${ctx.diff}, round ${round}, as a ${model} reviewer. You are read-only. Run git diff and git log yourself.
${readingText(readList(reviewRole(ctx, model), ctx.fb), ctx.fb)}
The design: ${ctx.design || GOAL}. ${ctx.known ? "Known and already diagnosed (do not look for the cause again): " + JSON.stringify(ctx.known) : ""}
${ctx.benchState ? "Reference data: the bench table " + ctx.benchState.file + " (medians before and after, measured before this review). It is data, not a finding by itself; use it where the numbers point at a slower or a faster way." : ""}
${ctx.kind === "commit" ? "Review only the head commit of the lane (git show HEAD); every finding names it as its commit." : ""}
${ctx.kind === "pr" ? "Every finding names a commit of this PR branch (git log " + ctx.base + "..HEAD)." : ""}
${accDeviations().length ? "Departures from the design that the decision agent accepted (never ask to undo them): " + JSON.stringify(accDeviations()) : ""}
${ctx.declared && ctx.declared.length ? "The implementer declared these paths outside the unit's files, with the reason: " + JSON.stringify(ctx.declared) : ""}
${previous ? "Findings of the round before with the resolution of the fixer and its evidence (resolutionEvidence): " + JSON.stringify(previous) + "\nFor every one of them return its state in \"previous\": fixed, not-fixed, rejection-ok (the evidence of the rejection convinces you) or rejection-disputed. A finding that is not fixed and a rejection that does not convince also go into the lists below as new findings." : ""}
Final reply: the schema.`;
}
function reviewRole(ctx, model) {
	return ctx.kind === "whole" && model === "fable" ? "wholeReviewer" : "reviewer";
}
function accDeviations() {
	return report.designDeviations.filter((d) => d.accepted).map((d) => ({
		unit: d.unit,
		what: d.what,
		section: d.section
	})).sort(byKeys("unit", "what"));
}
function accepted(res, id) {
	return res.find((r) => r.id === id && r.resolution === "fixed" && r.productionChanged);
}
async function askClaim(ctx, claim, id) {
	const d = await decide({
		unit: ctx.label,
		design: ctx.design,
		fb: ctx.fb,
		claim: true,
		question: `A reviewer claims something about REFERENCE BEHAVIOUR (your rules name it) that no measurement answers: ${claim}. Decide what the code has to do.`,
		context: ""
	});
	report.decisions.push({
		stage: ctx.label,
		id: "(claim)",
		content: claim,
		decision: d.decision,
		basis: d.basis,
		provisional: d.provisional
	});
	if (!d.codeChange || !d.codeChange.trim()) return null;
	return {
		id,
		content: `The decision agent decided that the code has to change to follow the behaviour of the claim "${claim}": ${d.codeChange}`,
		evidence: d.basis,
		commit: "(none named: take the commit of this change that touches the code, or the head commit)",
		score: 6,
		scoreReason: "the decision agent decided that the code has to follow the behaviour"
	};
}
async function reviewStage(ctx) {
	let passes = 0;
	const open = (f, reason) => report.unresolved.push({
		stage: ctx.label,
		id: f.id,
		content: f.content,
		reason
	});
	const round = async (model, n, previous, extra = []) => {
		const rev = await call(model, reviewPrompt(ctx, n, model, previous), {
			reads: readList(reviewRole(ctx, model), ctx.fb),
			scope: ctx.fb,
			label: `review ${ctx.label} ${model} ${n}`,
			role: reviewRole(ctx, model) === "wholeReviewer" ? "whole-reviewer" : "reviewer",
			schema: REVIEW_SCHEMA,
			agentType: "Explore"
		});
		if (!rev) {
			report.unresolved.push({
				stage: ctx.label,
				id: "(review)",
				content: "",
				reason: `the ${model} reviewer of round ${n} gave no answer`
			});
			await twoFailures({
				unit: ctx.fb,
				lane: ctx.lane,
				wt: ctx.wt,
				phase: ctx.phase,
				design: ctx.design,
				what: `the ${model} reviewer of round ${n} of ${ctx.label} gave no answer after its retry`
			});
			return {
				empty: true,
				trigger: false,
				heavy: [],
				found: 0,
				extra
			};
		}
		const claimFindings = [];
		for (const [i, claim] of rev.unmeasured.entries()) {
			const f = await askClaim(ctx, claim, `${ctx.label}/${model}${n}/claim${i + 1}`);
			if (f) claimFindings.push(f);
		}
		const pre = (f) => ({
			...f,
			id: `${ctx.label}/${model}${n}/${f.id}`
		});
		const production = [
			...rev.production.map(pre),
			...claimFindings,
			...extra
		];
		const findings = [...production, ...rev.other.map(pre)];
		const heavyF = production.filter(isHeavy);
		if (!findings.length) return {
			empty: true,
			trigger: false,
			heavy: [],
			found: 0
		};
		passes++;
		const { resolutions } = await fixPass({
			...ctx,
			tag: `${model}${n}`
		}, findings);
		const trigger = heavyF.some((f) => accepted(resolutions, f.id));
		return {
			extra: ctx.checkAfter ? await ctx.checkAfter() : [],
			empty: false,
			trigger,
			heavy: heavyF,
			found: findings.length,
			previous: findings.map((f) => {
				const r = resolutions.find((x) => x.id === f.id) || {};
				return {
					...f,
					resolution: r.resolution,
					resolutionEvidence: r.evidence
				};
			})
		};
	};
	let r;
	let heavyFirst = 0;
	if (ctx.first === "sonnet") {
		let previous = null;
		for (let n = 1; n <= 3; n++) {
			r = await round("sonnet", n, previous);
			if (n === 1) heavyFirst = r.heavy.length;
			if (!r.trigger) return {
				heavyFirst,
				passes
			};
			previous = r.previous;
		}
		for (const f of r?.heavy ?? []) open(f, `after ${3} rounds the fixes of the last round were not reviewed`);
		return {
			heavyFirst,
			passes
		};
	}
	r = await round(ctx.first, 1, null);
	heavyFirst = r.heavy.length;
	const done = async () => {
		if (r && r.extra && r.extra.length) await fixPass({
			...ctx,
			tag: "checkend"
		}, r.extra);
		return {
			heavyFirst,
			passes
		};
	};
	if (r.empty) return done();
	let previous = r.previous;
	let extra = r.extra || [];
	if (ctx.first === "opus" && r.heavy.length >= 3) {
		r = await round("opus", 2, previous, extra);
		if (!r.empty) {
			previous = r.previous;
			extra = r.extra || [];
		}
	}
	for (let n = 1; n <= 3; n++) {
		r = await round("sonnet", n, previous, extra);
		if (!r.trigger) return done();
		previous = r.previous;
		extra = r.extra || [];
	}
	for (const f of r.heavy) open(f, `after ${3} confirm rounds the fixes of the last round were not reviewed`);
	return done();
}

// src/implement/checks.ts
let checkSeq = 0;
function nextCheckSeq() {
	return ++checkSeq;
}
async function checkSteps(label, only, site) {
	const scope = only ?? (site.kind === "commit" && P.unitCheckSteps?.length ? P.unitCheckSteps : null);
	const env = `BASE_REF=${site.base} ` + (scope ? `ONLY="${scope.join(" ")}" ` : "");
	const prompt = `Work in ${REPO}. First delete ${OUT}/${label}.out (rm -f), so that no old DONE line is left. Run the whole-repo checks of the worktree ${site.wt}${only ? " (only the steps " + only.join(", ") + ", a rerun; first wait 60 seconds with sleep 60, a failure may come from the machine)" : ""}: start \`${env}${PINNED ? `taskset -c ${REST_CPUS} ` : ""}bash ${TOOL.checks} ${site.wt} ${site.target} ${OUT} ${label}\` as a detached process that survives the end of your own turn (\`setsid nohup <the command> >/dev/null 2>&1 &\`). Then wait with \`for i in $(seq 1 27); do grep -q '^DONE' ${OUT}/${label}.out && break; sleep 20; done\`. When the line DONE has not come after the wait, return what the file holds. Return the whole text of ${OUT}/${label}.out, unchanged, as "summary". You judge nothing and edit nothing.`;
	const r = await heavy(() => run("haiku", prompt, {
		label: `checks ${label}`,
		role: "runner",
		exec: true,
		phase: "Check",
		schema: STEPS_SCHEMA
	}));
	if (!r) return null;
	let text = String(r.summary || "");
	for (let i = 0; i < 6 && !/^DONE\s*$/m.test(text); i++) {
		const w = await run("haiku", `Work in ${REPO}. A check run writes ${OUT}/${label}.out and ends it with the line DONE. Wait for that line with \`for i in $(seq 1 27); do grep -q '^DONE' ${OUT}/${label}.out && break; sleep 20; done\` and return the whole text of the file, unchanged, as "summary". Edit nothing.`, {
			label: `wait ${label} ${i + 1}`,
			role: "runner",
			phase: "Check",
			schema: STEPS_SCHEMA
		});
		if (w && w.summary) text = String(w.summary);
	}
	const parsed = [];
	for (const line of text.split("\n")) {
		const m = line.match(/^step\s+(\S+)\s+exit=(\d+)\s+warnings=(\d+)\s*:\s*(.*)$/);
		if (m) parsed.push({
			step: m[1],
			exit: Number(m[2]),
			warnings: Number(m[3]),
			command: m[4]
		});
	}
	for (const x of parsed) if (x.exit === 0 && x.warnings > 0) report.stepWarnings.push({
		pr: site.id,
		step: x.step,
		lines: x.warnings
	});
	const want = scope || EXPECTED_STEPS;
	const have = new Set(parsed.map((x) => x.step));
	const missing = want.filter((x) => !have.has(x)).map((x) => ({
		step: x,
		exit: 1,
		warnings: 0,
		command: "(missing from the summary)"
	}));
	return { steps: parsed.concat(missing) };
}
async function checkLoop(site, inherited, mode = "fix") {
	const rounds = site.rounds || 3;
	let red = [];
	let diagnosed = [];
	for (let round = 1; round <= rounds; round++) {
		const label = `${site.id}-c${round}`;
		if (mode !== "none") {
			const st = await settle({
				wt: site.wt,
				base: site.base,
				label: site.id,
				phase: site.phase,
				tag: `r${round}`,
				foldNote: site.foldNote,
				target: site.target,
				fb: site.fb,
				lane: site.lane
			}, true);
			if (!st || !st.ok) report.unresolved.push({
				stage: `${site.id} checks`,
				id: "(settle)",
				content: "",
				reason: `the settling of the formatting left paths: ${st ? (st.detail || []).join(", ") : "no answer"}`
			});
		}
		const first = await checkSteps(label, null, site);
		if (!first) return {
			red: [{
				step: "checks",
				exit: 1,
				command: "the checker gave no answer"
			}],
			diagnosed
		};
		let failed = first.steps.filter((x) => x.exit !== 0);
		if (!failed.length) return {
			red: [],
			diagnosed
		};
		const again = await checkSteps(`${label}-rerun`, failed.map((x) => x.step), site);
		const stillFailing = again ? again.steps.filter((x) => x.exit !== 0) : failed;
		for (const x of failed) if (!stillFailing.find((y) => y.step === x.step)) report.unstable.push({
			pr: site.id,
			step: x.step,
			command: x.command
		});
		failed = stillFailing;
		if (!failed.length) return {
			red: [],
			diagnosed
		};
		red = failed;
		if (mode === "none") return {
			red,
			diagnosed
		};
		const diag = await call("sonnet", `Work in the worktree ${site.wt}. You diagnose a failed check of the branch ${site.branch}. Failed steps (they failed twice): ${JSON.stringify(failed)}. The logs are ${OUT}/${label}-<step>.log (a step that is missing from the summary has no log: its summary file is ${OUT}/${label}.out). ${inherited && inherited.length ? "These steps already failed in the PR below, for their own reason: " + JSON.stringify(inherited) + "." : ""}
${readingText(readList("diagnoser", site.fb), site.fb)}
The commits of this branch: git log ${site.base}..HEAD.
Final reply: the schema.`, {
			label: `diagnose ${label}`,
			role: "diagnoser",
			schema: REVIEW_SCHEMA,
			agentType: "Explore",
			reads: readList("diagnoser", site.fb),
			scope: site.fb
		});
		if (!diag) {
			await twoFailures({
				unit: site.fb,
				lane: site.lane,
				wt: site.wt,
				phase: site.phase,
				design: site.design,
				what: `the diagnoser of ${label} gave no answer after its retry`
			});
			return {
				red,
				diagnosed
			};
		}
		const claimFindings = [];
		for (const [i, claim] of diag.unmeasured.entries()) {
			const f = await askClaim({
				label: `${site.id} checks`,
				design: site.design,
				fb: site.fb
			}, claim, `${site.id}/check${round}/claim${i + 1}`);
			if (f) claimFindings.push(f);
		}
		const findings = [...[...diag.production, ...diag.other].map((f) => ({
			...f,
			id: `${site.id}/check${round}/${f.id}`
		})), ...claimFindings];
		if (!findings.length) {
			const a = await advise(`${site.id} checks`, site.wt, "diagnosis", `The steps ${failed.map((x) => x.step).join(", ")} of the branch ${site.branch} fail twice and the diagnoser found no cause. What is the cause and how is it fixed?`, `The logs: ${OUT}/${label}-<step>.log and ${OUT}/${label}.out. The steps: ${JSON.stringify(failed)}.`, site.fb);
			if (!a) return {
				red,
				diagnosed
			};
			findings.push({
				id: `${site.id}/check${round}/advice`,
				kind: "finding",
				content: `The steps ${failed.map((x) => x.step).join(", ")} fail and the diagnoser found no cause. The adviser advises: ${a.advice}`,
				evidence: a.basis,
				commit: "HEAD",
				score: 7,
				scoreReason: "a check that fails (anchor 7-8)"
			});
		}
		diagnosed = diagnosed.concat(findings);
		if (mode === "diagnose") return {
			red,
			diagnosed
		};
		await fixPass({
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
			where: `You fix failures of the whole-repo checks on branch ${site.branch}.`
		}, findings);
	}
	if (mode === "fix" && diagnosed.length) {
		const label = `${site.id}-cend`;
		const last = await checkSteps(label, null, site);
		if (last) {
			let failed = last.steps.filter((x) => x.exit !== 0);
			if (failed.length) {
				const again = await checkSteps(`${label}-rerun`, failed.map((x) => x.step), site);
				failed = again ? again.steps.filter((x) => x.exit !== 0) : failed;
			}
			red = failed;
		}
	}
	return {
		red,
		diagnosed
	};
}

// src/implement/cleanup.ts
function gatherPrompt(names, into) {
	return `Work in ${REPO}. Read only, change nothing. For each lane in ${JSON.stringify(names)} (worktree ${ROOT}/wt/<lane>, branch lane/${input.version}/<lane>) return the output of \`git -C <worktree> status --porcelain\` as "status" (empty text when it prints nothing) and the output of \`git cherry ${into} lane/${input.version}/<lane>\` as "cherry". For each commit that \`git cherry\` marks with + give its sha and the value of its Round-Unit trailer (\`git log -1 --format='%(trailers:key=Round-Unit,valueonly)' <sha>\`, empty text when it has none) in "plus". Never touch ${REPO} itself or any remote.
Final reply: the schema.`;
}
function finishedBackups() {
	const bad = /* @__PURE__ */ new Set([...report.stoppedLanes.map((s) => s.lane), ...report.recovery.filter((r) => !r.ok).map((r) => r.lane)]);
	const refs = /* @__PURE__ */ new Set();
	for (const l of /* @__PURE__ */ new Set([...lanes, ...madeLines])) {
		if (bad.has(l)) continue;
		refs.add(l);
		refs.add(l.replace(/[^A-Za-z0-9-]+/g, "-"));
	}
	return [...refs].sort();
}
function removePrompt(names, final) {
	const cmds = [];
	for (const l of names) cmds.push(`git worktree remove --force ${wtOf(l)}`, `git branch -D lane/${input.version}/${l}`, `rm -rf ${targetOf(l)}`);
	if (final) {
		for (const a of [...audits].sort()) cmds.push(`git worktree remove --force ${wtOf(a)}`, `git branch -D lane/${input.version}/${a}`, `rm -rf ${targetOf(a)}`);
		for (const l of [...lanes, ...madeLines]) if (!names.includes(l)) cmds.push(`rm -rf ${targetOf(l)}`);
		for (const r of finishedBackups()) cmds.push(`git update-ref -d refs/rounds/${input.version}/backup/${r}`);
	}
	return `Work in ${REPO}. You remove what the implementation round made. The state of each worktree was checked already. Run these commands one by one, exactly as written, and go on after a command that fails: ${JSON.stringify(cmds)}. Run no other rm and no other git worktree command.

${final ? `The backup references of the lanes that ended well are deleted by the commands above. Leave every other reference under refs/rounds/ (the backups of a stopped lane or of a failed recovery, and every rewind) and every branch whose name starts with backup (an earlier run made branches) where it is, and list none of them. Keep the logs in ${ROOT} and ${OUT}.` : ""}
Put in "kept" each command that failed, with the place and the reason; list nothing else. Never touch ${REPO} itself or any remote. Run no push.
Final reply: the schema.`;
}
async function cleanupLanes(names, into, final, held) {
	const removable = [];
	if (names.length) {
		const g = await run("haiku", gatherPrompt(names, into), {
			label: "cleanup evidence",
			role: "runner",
			phase: "Cleanup",
			schema: GATHER_SCHEMA
		});
		for (const l of names) {
			const e = g && g.lanes.find((x) => x.name === l);
			if (!e) {
				report.kept.push({
					name: l,
					place: wtOf(l),
					reason: "no evidence returned"
				});
				continue;
			}
			const dirty = e.status.trim() !== "";
			const missing = e.cherry.split("\n").filter((x) => /^\+\s+\w+/.test(x.trim())).map((x) => x.trim().split(/\s+/)[1]);
			const units = new Map((e.plus ?? []).map((x) => [x.sha, x.unit.trim()]));
			const plus = missing.some((sha) => {
				const unit = units.get(sha);
				return !unit || !held.has(unit);
			});
			if (dirty || plus) report.kept.push({
				name: l,
				place: wtOf(l),
				reason: dirty ? "the worktree has uncommitted changes" : "the lane has commits that no unit of a PR made (a commit for a standard submodule or the commit of a failed unit)"
			});
			else removable.push(l);
		}
	}
	if (!removable.length && !final) return;
	const c = await run("haiku", removePrompt(removable, final), {
		label: "cleanup remove",
		role: "runner",
		phase: "Cleanup",
		schema: CLEAN_SCHEMA
	});
	if (c) for (const k of c.kept) report.kept.push(k);
}
async function cleanStep(tag, unitId, lane, mode) {
	const own = [...audits].filter((n) => unitId && n.startsWith(`audit-${unitId}-`));
	const input$2 = {
		root: ROOT,
		runPrefix: P.runDirPrefix,
		regenerable: TOOL.regenerable,
		repo: REPO,
		mode: mode || input.cleanTarget || P.cleanTarget || "regenerable",
		minFreeGB: [input.minFreeGB, P.minFreeGB].find((v) => typeof v === "number") ?? null,
		laneTarget: targetOf(lane),
		laneBranch: `lane/${input.version}/${lane}`,
		audits: own.map((n) => ({
			wt: wtOf(n),
			target: targetOf(n),
			branch: `lane/${input.version}/${n}`
		}))
	};
	const log = (v, at) => {
		for (const n of own) if ((v.removed || []).some((x) => x.startsWith(`${wtOf(n)} and `))) audits.delete(n);
		const entry = {
			at,
			freeBefore: v.freeBefore,
			freeAfter: v.freeAfter,
			removedBytes: v.removedBytes || 0,
			removed: v.removed || [],
			kept: v.kept || [],
			errors: v.errors
		};
		report.disk.push(entry);
		if (unitId && records[unitId]) records[unitId].disk = entry;
	};
	let v = await cleanUnit(`clean ${tag}`, input$2);
	log(v, tag);
	if (v.stop) {
		let r = null;
		try {
			r = await recover({
				event: "low disk",
				unit: unitId || tag,
				lane,
				wt: wtOf(lane),
				phase: "Implement",
				what: v.message
			});
		} catch (e) {
			if (rewindOf(e)) throw e;
			v = {
				...v,
				message: `${v.message}; ${errText(e)}`
			};
		}
		if (r) {
			v = await cleanUnit(`clean ${tag} again`, input$2);
			log(v, `${tag} again`);
		}
	}
	if (v.stop) report.stoppedLanes.push({
		lane,
		unit: tag,
		reason: v.message
	});
	return v;
}

// src/implement/integrate.ts
const specNotes = {};
const covered = {};
const snaps = {};
let snapSeq = 0;
const prOutcome = {};
let prevBranch = BASE;
let prevRed = [];
const cleaned = /* @__PURE__ */ new Set();
const held = /* @__PURE__ */ new Set();
let stagedPr = "";
const kept = {};
const rewinding = {};
let stageLane = ONE_LANE ? lanes[0] : null;
let STAGE_WT = ONE_LANE ? wtOf(lanes[0]) : null;
let STAGE_TARGET = ONE_LANE ? targetOf(lanes[0]) : null;
function integratePrompt(job, wt, data, fb) {
	return `Work in the worktree ${wt}. You are the integrator of the implementation round of ${input.version}. The job: ${job}.
${readingText(readList("integrator", fb), fb)}${searchText(DIR)}
${data}
Final reply: the schema.`;
}
function coveredOf(line) {
	return covered[line] = covered[line] || /* @__PURE__ */ new Set();
}
function snapshot(id, lane) {
	if (snaps[id]) return;
	const mine = (k) => k === lane || k.startsWith(`${lane}+`);
	snaps[id] = {
		seq: ++snapSeq,
		shas: Object.fromEntries(unitsOf(lane).filter((v) => records[v.id] && records[v.id].sha).map((v) => [v.id, records[v.id].sha])),
		covered: Object.fromEntries(Object.entries(covered).filter(([k]) => mine(k)).map(([k, s]) => [k, [...s]])),
		baseOf: Object.fromEntries(Object.entries(baseOf).filter(([k]) => mine(k)))
	};
}
async function integrator(label, job, wt, data, fb, lane) {
	const opts = {
		label,
		role: "integrator",
		schema: INTEGRATE_SCHEMA,
		reads: readList("integrator", fb),
		scope: fb
	};
	let g = await call("sonnet", integratePrompt(job, wt, data, fb), opts);
	await guard(label, lane, "Integrate");
	if (g && !g.ok && String(g.unsolved || "").trim()) {
		g = await call("opus", `${integratePrompt(job, wt, data, fb)}\nA Sonnet integrator could not finish the integration: ${g.unsolved}`, {
			...opts,
			label: `${label} opus`
		});
		await guard(`${label} opus`, lane, "Integrate");
	}
	if (g && g.ok) for (const c of g.specConflicts || []) {
		const q = {
			unit: fb,
			question: `Integration (${job}): the designs conflict in ${c.file}`
		};
		const d = {
			decision: `${c.behaviours} (the review that follows repairs it)`,
			basis: "the resolution of the integrator",
			citations: [],
			measurements: []
		};
		judged("integration", fb, q.question, d.decision, d, await appendLedger(`ledger ${q.unit}`, "Decide", q.unit, q.question, d));
	}
	if (g && g.ok) for (const c of g.conflicts || []) {
		const q = {
			unit: fb,
			question: `Integration (${job}): a conflict in ${c.file}`
		};
		const d = {
			decision: `${c.resolution}${c.beyondMarkers ? ` (beyond the conflict markers: ${(c.paths || []).join(", ") || c.file})` : ""}`,
			basis: "the resolution of the integrator",
			citations: [],
			measurements: []
		};
		judged("integration", fb, q.question, d.decision, d, await appendLedger(`ledger ${q.unit}`, "Decide", q.unit, q.question, d));
	}
	return g;
}
function newOf(g, unit) {
	return g.commits.find((c) => c.unit === unit)?.new || "";
}
async function remap(label, u, wt, input) {
	const withoutNew = (inp) => {
		const x = inp;
		return {
			...x,
			units: x.units.map((u) => ({
				...u,
				new: void 0
			}))
		};
	};
	let v = await unitCommit(label, "Integrate", `remap ${wt}`, input);
	let said = "";
	if (!v.ok) {
		const again = await recoverUntil((errors) => ({
			event: "failed unit record check",
			unit: u.id,
			lane: u.lane,
			wt,
			phase: "Integrate",
			design: u.design,
			what: `the record of the new commits (${label}) failed: ${errors.join("; ")}`,
			accepts: `the commits from below to the head are exactly one for each unit, in this order: ${JSON.stringify(input)}.`
		}), (_, n) => unitCommit(`${label} ${n}`, "Integrate", `remap ${wt}`, withoutNew(input)), v);
		v = again.v;
		said = ` The recovery agent said: ${again.said}`;
	}
	if (!v.ok) return { error: `the new commits (${label}) could not be recorded, so the lane stops: ${v.errors.join("; ")}.${said}` };
	for (const x of v.units || []) if (records[x.unit]) records[x.unit].sha = x.new;
	return {
		error: "",
		below: v.below
	};
}
async function afterIntegration(u, tag, line, below, picked, g) {
	const beyond = (g.conflicts || []).filter((c) => c.beyondMarkers);
	const spec = g.specConflicts || [];
	const design = [...new Set([u, ...picked.map((p) => unitById[p.unit])].map((v) => v.design))].join(", ");
	const site = {
		id: `${u.id}-${tag}`,
		fb: u.id,
		lane: u.lane,
		wt: wtOf(line),
		target: targetOf(line),
		base: below,
		design,
		phase: "Integrate"
	};
	if (beyond.length || spec.length) await reviewStage({
		...site,
		kind: tag,
		first: "sonnet",
		label: site.id,
		diff: `the commits ${below}..HEAD of this worktree after the ${tag}, above all the conflict resolutions beyond the markers: ${JSON.stringify(beyond)}${spec.length ? `, and the conflicts between two designs, which the integrator resolved by keeping the behaviour of the base so that the other design's behaviour is missing or broken (report each as a finding that the fixer repairs, so that both designs hold): ${JSON.stringify(spec)}` : ""}`,
		where: `The commits under review are ${below}..HEAD after the ${tag}.`
	});
	const uc = await checkLoop({
		...site,
		branch: `lane/${input.version}/${line}`,
		kind: "commit",
		rounds: 2
	}, [], "fix");
	for (const x of uc.red) report.failures.push({
		stage: `${site.id} checks`,
		step: x.step,
		what: x.command,
		note: `the checks of the new commits after the ${tag} stay red`
	});
	return (await remap(`remap ${site.id} read`, u, wtOf(line), {
		below,
		units: picked.map((p) => ({
			unit: p.unit,
			old: records[p.unit].sha
		}))
	})).error;
}
async function joinBranches(u) {
	const keys = [...new Set(u.needs.map((n) => unitById[n]).filter((v) => v && v.lane === u.lane && v.branch !== void 0).map(lineOf))].filter((k) => !joined.has(k));
	if (!keys.length) return null;
	const below = recordedHead(u.lane, u.id);
	const picked = plan.units.filter((v) => keys.includes(lineOf(v)) && records[v.id] && records[v.id].sha).map((v) => ({
		unit: v.id,
		sha: records[v.id].sha
	}));
	snapshot(u.id, u.lane);
	if (picked.length) {
		const wt = wtOf(u.lane);
		const g = await integrator(`integrate ${u.id} join`, "the join of a fork", wt, `The lane: ${wt} (branch lane/${input.version}/${u.lane}), at ${below}. The fork branches: ${keys.join(", ")}. Their commits, in the order of the units table: ${JSON.stringify(picked)}.`, u.id, u.lane);
		if (!g || !g.ok) return {
			what: `the join of ${keys.join(", ")} into the lane before ${u.id} failed: ${g ? g.unsolved || g.note : "no answer"}`,
			at: below
		};
		const r = await remap(`remap ${u.id} join`, u, wt, {
			below,
			units: picked.map((p) => ({
				unit: p.unit,
				old: p.sha,
				new: newOf(g, p.unit)
			}))
		});
		if (r.error) return { stop: r.error };
		for (const k of keys) joined.add(k);
		const e = await afterIntegration(u, "join", u.lane, below, picked, g);
		if (e) return { stop: e };
	} else for (const k of keys) joined.add(k);
	for (const k of keys) if (madeLines.has(k)) await cleanStep(`${k} join`, null, k, "all");
	return null;
}
function prIndexOf(id) {
	return plan.prs.findIndex((p) => p.units.includes(id));
}
function inStartedPr(id) {
	return prStarted.has(String(plan.prs[prIndexOf(id)]?.id));
}
function keptOf(u) {
	return histOf[u.lane].filter((id) => unitById[id].lane === u.lane && inLane(unitById[id]) && records[id] && records[id].sha && inStartedPr(id));
}
function heldBy(u, line) {
	const own = coveredOf(line);
	const base = prevInLane[u.id]?.[0];
	if (line === u.lane || madeLines.has(line) || !base) return own;
	const closure = needClosure(unitById[base]);
	return /* @__PURE__ */ new Set([...own, ...[...coveredOf(u.lane)].filter((id) => closure.has(id))]);
}
function missingOf(u, line) {
	return [...needClosure(u)].filter((id) => unitById[id].lane !== u.lane && unitById[id].kind === "commit" && records[id] && records[id].sha && !heldBy(u, line).has(id));
}
function fetchPlan(u, line) {
	const miss = missingOf(u, line);
	if (!miss.length) return null;
	const all = [
		...miss,
		...heldBy(u, line),
		...keptOf(u)
	];
	const held = [...heldBy(u, line), ...keptOf(u)];
	const holdsOf = (id) => /* @__PURE__ */ new Set([id, ...needClosure(unitById[id])]);
	const heldOf = (id) => miss.filter((x) => holdsOf(id).has(x)).length;
	let y;
	for (const id of miss) if (held.every((x) => holdsOf(id).has(x)) && (y === void 0 || heldOf(id) > heldOf(y))) y = id;
	if (y !== void 0) {
		const h = holdsOf(y);
		const pick = miss.filter((x) => !h.has(x)).sort((a, b) => needClosure(unitById[a]).size - needClosure(unitById[b]).size).map((unit) => ({
			unit,
			sha: records[unit].sha
		}));
		return {
			onto: String(records[y].sha),
			holds: [...h, ...pick.map((p) => p.unit)],
			what: `the commit of ${y}`,
			...pick.length ? { pick } : {}
		};
	}
	const p = Math.max(...all.map(prIndexOf));
	const own = prIndexOf(u.id) < 0 ? 1e400 : prIndexOf(u.id);
	if (p >= 0 && p < own) return {
		pr: p,
		onto: plan.prs[p].branch,
		holds: plan.prs.slice(0, p + 1).flatMap((x) => x.units),
		what: `the PR branch ${plan.prs[p].branch}`
	};
	return { none: miss };
}
function waitsForPr(u) {
	const f = fetchPlan(u, lineOf(u));
	return !!f && f.pr !== void 0 && !prOutcome[f.pr];
}
async function fetchLine(u, line) {
	const f = fetchPlan(u, line);
	if (!f) return null;
	const head = recordedHead(u.lane, u.id);
	if (f.none || f.pr !== void 0 && prOutcome[f.pr] === "failed") return {
		what: `${u.id} needs ${missingOf(u, line).join(", ")} of other lanes, and ${f.none ? "no commit of them holds what the line holds already" : `the PR ${plan.prs[Number(f.pr)].id} that would hold them was not built`}`,
		at: head
	};
	const own = (u.branch === void 0 ? histOf[u.lane].filter((id) => inLane(unitById[id])) : plan.units.filter((v) => lineOf(v) === line).map((v) => v.id)).filter((id) => records[id] && records[id].sha && unitById[id].lane === u.lane && !inStartedPr(id)).map((id) => ({
		unit: id,
		sha: records[id].sha
	}));
	snapshot(u.id, u.lane);
	const wt = wtOf(line);
	const from = own.length ? `${own[0].sha}^` : head;
	const pickText = f.pick ? `Pick these commits of other lanes onto the new base first, in this order, and put the commits of the line on the last of them; report each picked commit with its unit and its new sha: ${JSON.stringify(f.pick)}. ` : "";
	const g = await integrator(`integrate ${u.id} rebase`, "a dependency on another lane", wt, `The line: ${wt} (branch lane/${input.version}/${line}). The new base: ${f.what}, ${f.onto}. The old base: ${from}. ${pickText}The commits of the line that are already there, in their order: ${JSON.stringify(own)}.`, u.id, u.lane);
	if (!g || !g.ok) return {
		what: `the rebase of ${line} onto ${f.what} before ${u.id} failed: ${g ? g.unsolved || g.note : "no answer"}`,
		at: head
	};
	const top = f.pick ? newOf(g, f.pick[f.pick.length - 1].unit) : f.onto;
	if (!top) return {
		what: `the integrator gave no new commit for ${f.pick?.[f.pick.length - 1]?.unit} that it picked below ${u.id}`,
		at: head
	};
	const r = await remap(`remap ${u.id} rebase`, u, wt, {
		below: top,
		units: own.map((p) => ({
			unit: p.unit,
			old: p.sha,
			new: newOf(g, p.unit)
		}))
	});
	if (r.error) return { stop: r.error };
	baseOf[line] = r.below || top;
	for (const id of f.holds) coveredOf(line).add(id);
	if (own.length) {
		const e = await afterIntegration(u, "rebase", line, baseOf[line], own, g);
		if (e) return { stop: e };
	} else if (g.specConflicts?.length) specNotes[u.id] = JSON.stringify(g.specConflicts);
	return null;
}
function stageOf() {
	if (STAGE_WT === null || STAGE_TARGET === null || stageLane === null) throw new Error("stop: no stage worktree");
	return {
		wt: STAGE_WT,
		target: STAGE_TARGET,
		lane: stageLane
	};
}
async function chainPr(pr, segs) {
	const ls = segs.map((s) => s.lane);
	for (const l of ls) held.add(l);
	bump();
	await until(() => !plan.units.some((v) => ls.includes(v.lane) && running.has(v.id)) && !ls.some((l) => rewinding[l]));
	const last = ls[ls.length - 1];
	const moved = segs.map((s) => {
		const h = histOf[s.lane].filter((id) => inLane(unitById[id]) && records[id] && records[id].sha);
		return {
			lane: s.lane,
			worktree: wtOf(s.lane),
			branch: `lane/${input.version}/${s.lane}`,
			commits: h.slice(h.indexOf(s.ids[0])).map((id) => ({
				unit: id,
				sha: records[id].sha
			})),
			last: s.ids[s.ids.length - 1]
		};
	});
	const reply = {};
	const chain = async () => {
		const g = await integrator(`integrate ${pr.id}`, "the PR chain", wtOf(last), `The PR ${pr.id}, onto the final tip of the PR below, ${prevBranch}. Its lane segments in order (each with the lane, its worktree, its branch, the commits from the segment on, and the last unit of the segment): ${JSON.stringify(moved)}. Leave the worktree ${wtOf(last)} detached at the new commit of ${moved[moved.length - 1].last}.`, pr.id, last);
		reply.last = g;
		return {
			ok: !!g?.ok,
			errors: g?.ok ? [] : [g ? g.unsolved || g.note : "no answer"]
		};
	};
	let built = await chain();
	if (!built.ok) built = await repairStage((errors) => ({
		event: "pr chain failed",
		unit: pr.id,
		lane: last,
		wt: wtOf(last),
		phase: "Integrate",
		what: `the PR chain of ${pr.id} onto ${prevBranch} failed: ${errors.join("; ")}`,
		accepts: `the integrator gets the same job again, so each of these lane branches is back at its commits with a clean worktree and no rebase or cherry-pick in progress, and what made the job fail is out of the way: ${JSON.stringify(moved)}.`
	}), chain, built);
	const g = reply.last;
	if (!built.ok || !g) return { error: `the PR chain of ${pr.id} onto ${prevBranch} failed: ${built.errors.join("; ")}` };
	let below = prevBranch;
	for (const [i, m] of moved.entries()) {
		const r = await remap(`remap ${pr.id} ${m.lane}`, unitById[m.last], m.worktree, {
			below,
			head: m.branch,
			units: m.commits.map((c) => ({
				unit: c.unit,
				old: c.sha,
				new: newOf(g, c.unit)
			}))
		});
		if (r.error) return { error: r.error };
		below = String(records[m.last].sha);
		covered[m.lane] = /* @__PURE__ */ new Set([...plan.prs.slice(0, plan.prs.indexOf(pr)).flatMap((p) => p.units), ...segs.slice(0, i).flatMap((s) => s.ids)]);
	}
	for (const l of ls) if (l !== last) held.delete(l);
	bump();
	stageLane = last;
	STAGE_WT = wtOf(last);
	STAGE_TARGET = targetOf(last);
	return {
		error: "",
		conflicts: g.conflicts || [],
		specConflicts: g.specConflicts || []
	};
}
function adoptPr(pr, index, commits) {
	prStarted.add(pr.id);
	const upTo = plan.prs.slice(0, index + 1).flatMap((p) => p.units);
	if (!input.covered) for (const l of lanes) covered[l] = new Set(upTo);
	prevBranch = pr.branch;
	prevRed = [];
	prOutcome[index] = "built";
	report.prs.push({
		pr: pr.id,
		branch: pr.branch,
		integrated: true,
		commits,
		conflicts: [],
		redSteps: [],
		opusHeavyFindings: []
	});
}
async function sureIntegrate(pr, index) {
	try {
		const ok = await tryIntegrate(pr, index);
		if (ok !== true) await leaveStage(pr, "the PR stage failed");
		return ok;
	} catch (e) {
		if (!usageStop() && !errText(e).startsWith("refused:")) await leaveStage(pr, `the PR stage ended with: ${errText(e)}`);
		throw e;
	}
}
async function leaveStage(pr, why) {
	if (ONE_LANE || stagedPr !== pr.id) return;
	stagedPr = "";
	await keepStage(pr, `${why}; the stage worktree goes back to its lane`);
	await backToLane(pr);
}
async function keepStage(pr, what) {
	const name = `refs/rounds/${input.version}/stage/${pr.id}-${kept[pr.id] = (kept[pr.id] || 0) + 1}`;
	const k = await run("haiku", `Work in the worktree ${STAGE_WT}. Run git update-ref ${name} HEAD and return ok true when it exits 0, otherwise ok false with its output as "note".`, {
		label: `keep ${pr.id} stage`,
		role: "runner",
		phase: "Integrate",
		schema: GIT_SCHEMA
	});
	report.failures.push({
		stage: pr.id,
		what,
		choice: "recovery",
		reason: k?.ok ? `the head of the stage, with its folds, is kept as ${name}` : `the head of the stage could not be kept: ${k ? k.note : "no answer"}`
	});
}
async function backToLane(pr) {
	const stage = stageOf();
	const branch = `lane/${input.version}/${stage.lane}`;
	const back = async (tag) => {
		const b = await run("haiku", `Work in the worktree ${stage.wt}. Run git status --porcelain: when it prints anything, change nothing and return ok false with its output as "note". Otherwise run git switch ${branch} and return ok true when it exits 0, otherwise ok false with its output as "note".`, {
			label: `head ${pr.id} back${tag}`,
			role: "runner",
			phase: "Integrate",
			schema: GIT_SCHEMA
		});
		return {
			ok: !!b?.ok,
			errors: b?.ok ? [] : [b ? b.note : "no answer"]
		};
	};
	let b = await back("");
	if (!b.ok) b = await repairStage((errors) => ({
		event: "stage worktree not moved",
		unit: pr.id,
		lane: stage.lane,
		wt: stage.wt,
		phase: "Integrate",
		what: `the worktree did not go back to its lane branch: ${errors.join("; ")}. Save edits that the stage left under ${DIR}/rescued/ before you take them out`,
		accepts: `git status --porcelain prints nothing, and git switch ${branch} succeeds in this worktree.`
	}), (again) => back(` ${again}`), b);
	if (!b.ok) report.unresolved.push({
		stage: pr.id,
		id: "(stage worktree)",
		content: "",
		reason: `${stage.wt} did not go back to its lane branch: ${b.errors.join("; ")}`
	});
}
async function tryIntegrate(pr, index) {
	try {
		return await integrate(pr, index);
	} catch (e) {
		const msg = errText(e);
		if (usageStop() || msg.startsWith("refused:")) throw e;
		const lane = lanes.filter((l) => histOf[l].some((id) => pr.units.includes(id))).at(-1);
		const asked = {
			event: "pr stage error",
			unit: pr.id,
			lane,
			wt: wtOf(lane),
			phase: "Integrate",
			what: `the PR stage of ${pr.id} ended with: ${msg}. The script runs the stage again when you answer ok true. The lane would stop otherwise`
		};
		let r = await recover(asked);
		if (r && !r.ok) r = await recover(asked);
		if (!r?.ok) throw e;
		if (!ONE_LANE && stagedPr === pr.id) await keepStage(pr, `the PR stage of ${pr.id} is built again by a new chain (${msg})`);
		return integrate(pr, index);
	}
}
async function integrate(pr, index) {
	prStarted.add(pr.id);
	const segs = lanes.map((l) => ({
		lane: l,
		ids: histOf[l].filter((id) => pr.units.includes(id) && records[id] && records[id].sha)
	})).filter((s) => s.ids.length);
	const units = segs.flatMap((s) => s.ids.map((id) => records[id]));
	const missing = pr.units.filter((id) => unitById[id].kind === "commit" && !(records[id] && (records[id].sha || records[id].skipped)));
	if (missing.length) report.failedUnits.push({
		unit: `${pr.id}`,
		reason: `units without a commit: ${missing.join(", ")}`
	});
	if (!units.length) {
		report.prs.push({
			pr: pr.id,
			branch: pr.branch,
			integrated: false,
			note: "no unit of the PR has a commit"
		});
		return "empty";
	}
	await copyFor(pr.id, "Integrate");
	const design = [...new Set(pr.units.map((id) => unitById[id].design))].join(", ");
	let conflicts = [];
	let spec = [];
	if (!ONE_LANE) {
		const r = await chainPr(pr, segs);
		if (r.error) {
			const c = await consult({
				unit: pr.id,
				fb: pr.id,
				wt: wtOf(segs[segs.length - 1].lane),
				base: prevBranch,
				design,
				what: r.error,
				evidence: "",
				choices: ["skip", "stop"],
				skipMeans: "this PR is not built, and the next PR is built on the PR below"
			});
			report.prs.push({
				pr: pr.id,
				branch: pr.branch,
				integrated: false,
				note: `${r.error}; ${c.choice === "skip" ? "skipped" : "stopped"} by the decision agent: ${c.reason}`
			});
			return c.choice === "skip" ? "skipped" : false;
		}
		conflicts = r.conflicts || [];
		spec = r.specConflicts || [];
		stagedPr = pr.id;
	}
	const lastRec = units[units.length - 1];
	const asked = () => units.map((r) => ({
		unit: r.unit,
		old: r.sha,
		subject: r.subject || unitById[r.unit].title
	}));
	const point = async (when) => {
		const at = (tag, again) => unitCommit(`point ${pr.id} ${when}${tag}`, "Integrate", `point ${STAGE_WT} ${pr.branch}`, {
			sha: when === "before" && !again ? lastRec.sha : "HEAD",
			below: prevBranch,
			atHead: true,
			folded: again || when === "after",
			branches: MOVING,
			units: asked(),
			standardsPaths: P.standardsCommitPaths
		});
		const first = await at("", false);
		if (first.ok) return first;
		return repairStage((errors) => ({
			event: "pr branch check",
			unit: pr.id,
			lane: stageOf().lane,
			wt: stageOf().wt,
			phase: "Integrate",
			what: `${pr.branch} could not be set ${when} the stage of ${pr.id}: ${errors.join("; ")}`,
			accepts: `the commits ${prevBranch}..HEAD of this worktree are exactly one for each of these units in this order, each with its Round-Unit trailer or its subject: ${JSON.stringify(asked())}. The script then points ${pr.branch} at HEAD.`
		}), (again) => at(` ${again}`, true), first);
	};
	const p0 = await point("before");
	if (!p0.ok) {
		report.prs.push({
			pr: pr.id,
			branch: pr.branch,
			integrated: false,
			note: `the branch ${pr.branch} was not made: ${p0.errors.join("; ")}`
		});
		return false;
	}
	if (ONE_LANE) {
		for (const x of p0.units || []) if (records[x.unit]) records[x.unit].sha = x.new;
	}
	const g = {
		ok: true,
		conflicts,
		commits: units.map((r) => ({
			unit: r.unit,
			sha: r.sha,
			message: r.subject || unitById[r.unit].title
		}))
	};
	const below = prevRed;
	const stage = stageOf();
	const site = {
		id: pr.id,
		branch: pr.branch,
		wt: stage.wt,
		target: stage.target,
		base: prevBranch,
		kind: "pr",
		phase: "Integrate",
		fb: pr.id,
		lane: stage.lane
	};
	const first = await checkLoop(site, below, "fix");
	prevRed = first.red;
	const opus = await reviewStage({
		kind: "pr",
		fb: pr.id,
		lane: site.lane,
		first: "opus",
		label: `${pr.id}`,
		phase: "Integrate",
		wt: stage.wt,
		target: stage.target,
		base: prevBranch,
		diff: `the PR ${pr.id}: the commits ${prevBranch}..HEAD of this worktree (git diff ${prevBranch}..HEAD; ${pr.branch} points at its head)${spec.length ? `. The integrator of the PR chain resolved conflicts between two designs by keeping the behaviour of the base, so that the other design's behaviour is missing or broken; report each as a finding that the fixer repairs, so that both designs hold: ${JSON.stringify(spec)}` : ""}`,
		where: `The PR under review is ${pr.id}: the commits ${prevBranch}..HEAD, checked out in this worktree. Its head is the last commit of the PR; the branch ${pr.branch} is moved to it after the review.`,
		design,
		known: first.diagnosed.length ? first.diagnosed : first.red.length ? first.red : null,
		checkAfter: async () => (await checkLoop({
			...site,
			id: `${pr.id}-o${nextCheckSeq()}`
		}, below, "diagnose")).diagnosed
	});
	let after = first;
	if (first.red.length || opus.passes > 0) after = await checkLoop({
		...site,
		id: `${pr.id}-after-opus`
	}, below, "fix");
	prevRed = after.red;
	const p = await point("after");
	if (!p.ok) {
		report.prs.push({
			pr: pr.id,
			branch: pr.branch,
			integrated: false,
			note: `${pr.branch} could not be moved to the head after the PR stage: ${p.errors.join("; ")}`
		});
		return false;
	}
	if (ONE_LANE) records[lastRec.unit].sha = p.sha;
	g.commits[g.commits.length - 1].sha = p.sha;
	for (const x of p.units || []) {
		if (ONE_LANE && records[x.unit]) records[x.unit].sha = x.new;
		const c = g.commits.find((y) => y.unit === x.unit);
		if (c) Object.assign(c, {
			sha: x.new,
			message: x.subject || c.message
		});
	}
	if (!ONE_LANE) await backToLane(pr);
	const idx = index;
	const doneLanes = lanes.filter((l) => !ONE_LANE && l !== stageLane && !cleaned.has(l) && laneState[l] === "ended" && unitsOf(l).every((u) => records[u.id]) && !plan.units.some((v) => !records[v.id] && [...needClosure(v)].some((id) => unitById[id].lane === l)) && unitsOf(l).filter((u) => u.kind === "commit").every((u) => plan.prs.findIndex((p) => p.units.includes(u.id)) <= idx));
	if (doneLanes.length) {
		for (const l of doneLanes) cleaned.add(l);
		await cleanupLanes(doneLanes, pr.branch, false, new Set(plan.prs.slice(0, idx + 1).flatMap((p) => p.units)));
	}
	prevBranch = pr.branch;
	report.prs.push({
		pr: pr.id,
		branch: pr.branch,
		integrated: true,
		conflicts: g.conflicts,
		...spec.length ? { specConflicts: spec } : {},
		commits: g.commits,
		redSteps: after.red,
		opusHeavyFindings: opus.heavyFirst
	});
	return true;
}

// src/implement/line.ts
function linePlaces(own, contains, tip, head) {
	const all = [...own, ...contains];
	return `${all.length ? `it holds the commits of ${JSON.stringify(all)} (a rebase may give them new shas)` : "it holds no commit of this unit"}${own.length > 1 ? `, those of ${own.map((o) => o.unit).join(", ")} in this order` : ""}, and HEAD is ${tip ? `the commit of ${tip}` : contains.length ? `${head} or the commit of one of the units to bring in` : head}; the others may stand anywhere below HEAD`;
}
function lineChecks(u) {
	const line = lineOf(u);
	const lane = u.lane;
	const resume = () => input.done?.[u.id]?.at ? input.done[u.id] : null;
	const startBase = () => guardStart && guardStart.branches[BASE] || BASE;
	const recHead = () => resume()?.sha ?? recordedHead(lane, u.id);
	const named = () => {
		const own = resume();
		const recorded = Object.values(records).filter((r) => r.sha);
		const built = Object.values(input.donePrs || {}).flatMap((p) => p.commits);
		return {
			subjects: [.../* @__PURE__ */ new Set([
				...recorded.map((r) => r.subject || unitById[r.unit]?.title),
				...built.map((c) => c.message),
				...own?.subject ? [own.subject] : []
			])].sort(),
			known: [.../* @__PURE__ */ new Set([
				...recorded.map((r) => r.unit),
				...built.map((c) => c.unit),
				...own ? [u.id] : []
			])].sort(),
			standardsPaths: P.standardsCommitPaths
		};
	};
	const commitOf = (id) => ({
		unit: id,
		old: records[id].sha,
		subject: records[id].subject || unitById[id]?.title
	});
	const input$1 = (more, keep) => {
		const resumed = keep ? resume() : null;
		const own = [...recordedBefore(lane, u.id).map(commitOf), ...resumed ? [{
			unit: u.id,
			old: resumed.sha,
			subject: resumed.subject
		}] : []];
		const contains = [...new Set(more)].filter((n) => records[n]?.sha && !own.some((o) => o.unit === n)).map(commitOf);
		const head = keep ? recHead() : recordedHead(lane, u.id);
		const tip = own.filter((o) => lineOf(unitById[o.unit]) === line).at(-1)?.unit ?? "";
		return {
			base: startBase(),
			head,
			units: own,
			contains,
			tip,
			...named()
		};
	};
	const branch = () => `lane/${input.version}/${wtOf(line).split("/").pop()}`;
	const verify = (inp) => unitCommit(`verify ${u.id}`, "Implement", `verify ${wtOf(line)}`, {
		...inp,
		branch: branch()
	});
	const adopt = (v) => {
		snapshot(u.id, lane);
		const own = resume();
		for (const x of v.units || []) {
			const old = records[x.unit]?.sha;
			if (records[x.unit]) records[x.unit].sha = x.new;
			if (own && x.unit === u.id) own.sha = x.new;
			for (const s of Object.values(snaps)) if (old && s.shas[x.unit] === old) s.shas[x.unit] = x.new;
		}
		const first = plan.units.find((x) => lineOf(x) === line);
		const forkBase = first && first.branch !== void 0 ? prevInLane[first.id]?.[0] : void 0;
		const holdsOwn = plan.units.some((x) => lineOf(x) === line && records[x.id]?.sha);
		if (forkBase && records[forkBase]?.sha) baseOf[line] = !holdsOwn && v.head || records[forkBase].sha;
		else if (v.below) baseOf[line] = v.below;
		for (const id of v.holds || []) if (unitById[id] && unitById[id].lane !== lane) coveredOf(line).add(id);
	};
	const change = async (event, what, more) => {
		const asked = input$1(more, false);
		const { units: own, contains, head, tip } = asked;
		const result = await recoverUntil((errors) => ({
			event,
			unit: u.id,
			lane,
			wt: wtOf(line),
			phase: "Implement",
			design: u.design,
			what: `${what}${errors.length ? `. Still wrong: ${errors.join("; ")}` : ""}`,
			accepts: `the worktree is clean and on ${branch()}; every commit of ${asked.base}..HEAD is the commit of a unit; ${linePlaces(own, contains, tip, head)}.`
		}), async (r) => {
			const checked = await verify(own.length ? {
				...asked,
				head: void 0
			} : asked);
			if (checked.ok && !r?.ok) return {
				...checked,
				ok: false,
				errors: ["the recovery agent found that the work cannot go on"]
			};
			if (checked.ok) {
				adopt(checked);
				if (input.done && resume()) delete input.done[u.id];
			}
			return checked;
		}, {
			ok: false,
			errors: []
		});
		return {
			ok: result.v.ok,
			errors: result.v.errors,
			said: result.said
		};
	};
	return {
		line,
		resume,
		startBase,
		recHead,
		named,
		input: input$1,
		branch,
		verify,
		adopt,
		change
	};
}
async function lastChance(u, why) {
	if ((repairs[u.id] || 0) >= 2) return null;
	repairs[u.id] = (repairs[u.id] || 0) + 1;
	const at = `${DIR}/rescued/${slug(u.id)}-stop-${nextSaveSeq()}`;
	const checks = lineChecks(u);
	const below = checks.input([], false).head;
	const done = await checks.change("last chance", `${why}. The lane stops now unless you can make the work go on. When you can, save what ${u.id} changed (the uncommitted edits as the patch ${at}.patch, the untracked files under ${at}/, the commits after ${below} under ${at}/commits), take it out and repair what is in the way; the unit then starts again with it put back. Write ${at}.patch only when that file does not exist yet: when it does, an earlier try of yours saved already, and you leave what it saved as it is. When you cannot make the work go on, change nothing and answer ok false`, [...coveredOf(lineOf(u))]);
	if (!done.ok) {
		report.failures.push({
			stage: u.id,
			what: `the lane stops at ${u.id}: ${why}. The recovery agent could not make the work go on (${done.said}); look in ${at}.patch and ${at}/ for edits that a try saved`,
			choice: "last chance"
		});
		return null;
	}
	restoreOf[u.id] = at;
	return at;
}

// src/implement/bench.ts
function outs(dir, sep = ",") {
	return P.benchOutputs.map((f) => `${dir}/${f}`).join(sep);
}
function benchCmd(dir, before) {
	return `bash ${TOOL.benchRun} ${PINNED ? BENCH_CPUS : "-"} 3 ${dir}/runs before=${outs(before)} after=${outs(dir)}`;
}
function baselineText(u, lane) {
	return ` This unit records the baseline of the bench. Follow the design ${u.design} section ${u.section} and the bench method it names: the bench app is ${DIR}/bench${input.benchFrom ? `; when it does not exist yet, copy it from ${input.benchFrom}` : "; when it does not exist yet, make it as the design says"}, and it holds the scenarios that the design and ${DIR}/UNITS.md name. Run ${PINNED ? `BUILD_CPUS=${REST_CPUS} ` : ""}bash ${TOOL.benchBuild} ${wtOf(lane)} ${targetOf(lane)} ${ROOT}/bench/baseline ${DIR}/bench, then bash ${TOOL.benchRun} ${PINNED ? BENCH_CPUS : "-"} 3 ${ROOT}/bench/baseline/runs base=${outs(`${ROOT}/bench/baseline`)}. Write its "base" entry to ${ROOT}/bench/baseline/medians.json as {"<scenario>": {"median": n, "spread": n}} and the table to ${DIR}/measure-results-host.md. Keep ${outs(`${ROOT}/bench/baseline`, " and ")}: the later units are measured against them.`;
}
function benchPrompt(u, lane, dir, tag, prev) {
	return `Work in the worktree ${wtOf(lane)}. You measure the bench of unit ${u.id} (${tag}) of ${input.version}.
${readingText(readList("measurer", u.id), u.id)}
The bench app: ${DIR}/bench.
1. Build: ${PINNED ? `BUILD_CPUS=${REST_CPUS} ` : ""}bash ${TOOL.benchBuild} ${wtOf(lane)} ${targetOf(lane)} ${dir} ${DIR}/bench.
2. Measure against ${prev ? `the build before the change, ${prev} (its sha is in ${prev}/sha); this bench follows a fix pass` : `the baseline ${ROOT}/bench/baseline (${[...P.benchOutputs, "medians.json"].join(", ")})`}: ${benchCmd(dir, prev || `${ROOT}/bench/baseline`)}.
3. The results file: ${DIR}/measure-results-bench-${u.id}-${tag}.md.
Final reply: the schema (every scenario you kept with before, after, beforeSpread and afterSpread).`;
}
async function benchMeasure(u, lane, tag, prev) {
	const dir = `${ROOT}/bench/${u.id}-${tag}`;
	const b = await benchExec(() => call("sonnet", benchPrompt(u, lane, dir, tag, prev), {
		label: `bench ${u.id} ${tag}`,
		role: "measurer",
		schema: BENCH_SCHEMA,
		reads: readList("measurer", u.id),
		scope: u.id
	}));
	if (!b) await twoFailures({
		unit: u.id,
		lane,
		wt: wtOf(lane),
		phase: "Implement",
		design: u.design,
		what: `the bench ${tag} of ${u.id} gave no answer after its retry`
	});
	if (!b || !b.ok) {
		report.bench.push({
			unit: u.id,
			tag,
			note: b ? b.note : "the bench agent gave no answer"
		});
		return null;
	}
	const entry = {
		unit: u.id,
		tag,
		resultFile: b.resultFile,
		scenarios: b.scenarios.map((x) => `${x.name}: ${x.before} -> ${x.after} (spread ${x.beforeSpread} / ${x.afterSpread})`)
	};
	report.bench.push(entry);
	return {
		...b,
		dir,
		entry
	};
}
function benchAfterFold(u, lane, state, adopt) {
	return async (resolutions, ctx) => {
		const changed = resolutions.filter((r) => r.resolution === "fixed" && r.productionChanged);
		if (!changed.length) return;
		const b = await benchMeasure(u, lane, `again${++state.n}`, state.dir);
		if (!b) return;
		state.dir = b.dir;
		state.file = b.resultFile;
		const speed = changed.filter((r) => r.speed);
		if (!adopt || !speed.length) return;
		const faster = b.scenarios.length > 0 && b.scenarios.every((x) => x.after < x.before - x.beforeSpread);
		b.entry.adopted = faster;
		if (faster) return;
		await fixPass({
			...ctx,
			tag: `${ctx.tag}-undo`,
			afterFold: benchAfterFold(u, lane, state, false)
		}, speed.map((r) => ({
			id: `${r.id}/undo`,
			content: `Restore the code before the change you made for ${r.id}. It aimed at speed, and the scenarios it affects are not faster than the code before the change by more than the spread (${b.resultFile}). Keep the other fixes.`,
			evidence: b.resultFile,
			commit: "HEAD",
			score: 1,
			scoreReason: "the adoption rule of the bench"
		})));
	};
}

// src/implement/unit.ts
function batchOf(u) {
	if (!u.batch) return [u];
	const inRow = unitsOf(u.lane).filter((v) => v.batch === u.batch);
	return inRow.slice(inRow.findIndex((v) => v.id === u.id)).filter((v) => !(input.done?.[v.id] && !input.done[v.id].at));
}
function modelTrailer(u) {
	return (P.trailer ?? "Co-Authored-By: {model} <noreply@anthropic.com>").replace("{model}", TRAILER[u.model] || TRAILER.sonnet);
}
function batchText(members, wt, tools, trailer) {
	const list = members.map((m) => ({
		unit: m.id,
		title: m.title,
		files: m.files,
		checks: m.checks
	}));
	return `
This is a batch of ${members.length} commits that you build one after the other, in this order: ${JSON.stringify(list)}. For each: build it, run its checks, then make its commit with this command, the only git write command you may run:
node ${tools}/unit-commit.mjs commit ${wt} <<'UNIT_JSON'
{"unit":"<its id>","parent":"<the output of git rev-parse HEAD before this commit>","message":"<its commit message: its planned title, unless the message rules that you read require another, then the body by those rules>","trailers":[${JSON.stringify(trailer)}],"changed":["<every path that you changed for this commit>"],"outside":["<the paths outside its files, whose reasons go to outsideFiles>"]}
UNIT_JSON
It prints one JSON line. When "ok" is false, read "errors", remove the cause (report a path that you changed in "changed", or undo a change that does not belong to this commit) and run it again. A commit holds the changes of its unit only. Put the paths of all the commits in "changedPaths", every path outside the files of a unit in "outsideFiles" with its reason, and leave "message" empty: the messages are in the commits.`;
}
const measured = {};
const cascade = {};
function commitPrompt(u, lane, headBefore, impl, hint = "") {
	return `Work in the worktree ${wtOf(lane)} (branch lane/${input.version}/${lane}). You are the committer of unit ${u.id}. The implementer of the unit has finished and ran no git command.
${readingText(readList("committer", u.id), u.id)} The model that wrote the content is ${TRAILER[u.model] || TRAILER.sonnet}.
The head before the unit: ${headBefore}. The planned title: "${u.title}". The files that the unit expects: ${JSON.stringify(u.files)}. The paths that the implementer reports as changed: ${JSON.stringify(impl.changedPaths)}. The outside paths that it declared, with their reasons: ${JSON.stringify(impl.outsideFiles)}.
End the message of the unit's commit with the trailer line \`Round-Unit: ${u.id}\`, with the other trailers.${impl.message ? `\nThe implementer wrote this message: ${JSON.stringify(impl.message)}. Keep it unless the message rules require another.` : ""}${hint ? `\nThe tool that makes the plain commits could not make this one: ${hint}` : ""}
Final reply: ok, the sha, the full message, headMoved, deviations (the declared outside paths with their reasons), undeclared, a note.`;
}
function auditPrompt(u, lane, impl, n) {
	return `Work in ${REPO}. You audit the claim of an implementer that unit ${u.id} of ${input.version} needs no change.
${readingText(readList("reviewer", u.id), u.id)}
Your throwaway worktree: make it with \`bash ${FLOW}/mkwt.sh ${REPO} ${ROOT} ${TOOL.worktreeSetup} ${input.version} audit-${u.id}-${n} lane/${input.version}/${lane}\` (a copy of the lane at its head; it is ${ROOT}/wt/audit-${u.id}-${n}). The lane worktree is ${wtOf(lane)}. ${ENV(`${ROOT}/target-audit-${u.id}-${n}`)}.
Read the design ${u.design} section ${u.section} and the unit ${JSON.stringify(u)}. The claim of the implementer: ${JSON.stringify({
		reason: impl.noChangeReason || "",
		report: impl.report
	})}.
The results file: ${DIR}/measure-results-audit-${u.id}-${n}.md.
Final reply: the schema.`;
}
function leaveOutTestsPrompt(u, lane, parent, red) {
	return `Work in the worktree ${wtOf(lane)}. You are the recovery agent of unit ${u.id} of ${input.version}. ${readingText(readList("recovery", u.id), u.id)}${searchText(DIR)}
Event: a new test that stays red. The whole-repo checks of the unit stay red after the fix rounds: ${JSON.stringify(red)}. The logs are ${OUT}/${u.id}-c*.log. The commit of the unit: git diff ${parent}..HEAD. The patch of a test left out: ${DIR}/failing-tests/${u.id}.patch, the note of its cause: ${DIR}/failing-tests/${u.id}.md.
${foldText({
		base: parent,
		backupTag: lane.replace(/[^A-Za-z0-9-]+/g, "-")
	})}
Final reply: ok, a note, the patch path ("" when nothing was left out), leftOut (test, cause) and existing (test, step).`;
}
async function applyCascade(u, c, saved) {
	const ds = c.dependents || [];
	const group = new Set(ds.filter((x) => x.way !== "continue").map((x) => x.unit));
	for (const x of ds) {
		let notice = "";
		if (x.way !== "skip") {
			const file = `${DIR}/rescued/${x.unit}-notice.md`;
			const cites = (c.citations || []).map((q) => `${q.file}${q.line ? ":" + q.line : ""} "${q.quote}"`).join("; ");
			const text = [
				`## ${u.id} (${u.title}) was skipped`,
				"",
				`- Reason: ${c.reason}`,
				`- Basis: ${c.basis}${cites ? " (" + cites + ")" : ""}`,
				`- Missing edits: ${x.missing}`,
				`- Where they are saved: ${saved}`,
				`- How to go on: ${x.instead}`,
				""
			].join("\n");
			const w = await oneFile(() => run("haiku", `Work in ${REPO}. Run this command exactly as written, run no other command, and return ok true when it exits 0, otherwise ok false with its output as "note":
mkdir -p ${DIR}/rescued && cat >> ${file} <<'NOTICE_MD'
${text}
NOTICE_MD`, {
				label: `notice ${x.unit}`,
				role: "runner",
				phase: "Implement",
				schema: GIT_SCHEMA
			}));
			if (w && w.ok) notice = notices[x.unit] = file;
			else report.unresolved.push({
				stage: x.unit,
				id: "(skip notice)",
				content: "",
				reason: `the skip notice ${file} was not written: ${w ? w.note : "no answer"}`
			});
		}
		(cascade[x.unit] = cascade[x.unit] || []).push({
			from: u.id,
			way: x.way,
			group,
			placed: !!x.placed
		});
		report.cascade.push({
			skipped: u.id,
			unit: x.unit,
			direct: x.direct,
			way: x.way,
			missing: x.missing || "",
			instead: x.instead || "",
			notice,
			...x.placed ? { after: x.after } : {},
			...x.by ? { by: x.by } : {}
		});
	}
}
function auditNoChange(u, lane, impl, n) {
	audits.add(`audit-${u.id}-${n}`);
	return heavy(() => call("opus", auditPrompt(u, lane, impl, n), {
		label: `audit ${u.id} ${n}`,
		role: "reviewer",
		exec: true,
		schema: AUDIT_SCHEMA,
		reads: readList("reviewer", u.id),
		scope: u.id
	}));
}
async function runUnit(u) {
	const lane = u.lane;
	const line = lineOf(u);
	const members = batchOf(u);
	const batch = members.length > 1;
	const finish = (rec) => {
		for (const m of members.slice(1)) setDone(m.id, {
			...rec,
			unit: m.id
		});
		return setDone(u.id, rec);
	};
	const unitChoices = batch ? UNIT_CHOICES.filter((x) => ![
		"defer",
		"move",
		"split",
		"need"
	].includes(x)) : UNIT_CHOICES;
	const needs = u.needs.map((n) => records[n]);
	const cs = cascade[u.id] || [];
	const skippedWith = cs.find((x) => x.way === "skip");
	if (skippedWith) return finish({
		unit: u.id,
		failed: true,
		skippedWith: skippedWith.from
	});
	const unplaced = cs.filter((x) => x.way === "defer" && !x.placed);
	const excused = (r) => cs.some((x) => r.unit === x.from || x.group.has(r.unit));
	const bad = needs.find((r) => r && r.failed && !excused(r));
	if (bad) {
		report.blocked.push({
			unit: u.id,
			because: bad.unit
		});
		return finish({
			unit: u.id,
			failed: true,
			blockedBy: bad.unit
		});
	}
	await copyFor(u.id, "Prepare");
	const deps = dependentsOf(u.id).filter((d) => !(input.done && input.done[d.unit] && !input.done[d.unit].at));
	if (unplaced.length) {
		const what = `${u.id} was deferred after the skip of ${[...new Set(unplaced.map((x) => x.from))].join(", ")} with no unit to go behind, and its lane has reached it`;
		const c = await consultAndCarry({
			unit: u.id,
			own: u.id,
			lane,
			fb: u.id,
			wt: wtOf(line),
			base: "HEAD",
			design: u.design,
			section: u.section,
			what,
			choices: ["continue", ...UNIT_CHOICES.filter((x) => x !== "repair")],
			dependents: deps
		});
		for (const x of unplaced) x.placed = true;
		if (c.choice === "stop") throw Object.assign(/* @__PURE__ */ new Error(`stop: the decision agent stopped the lane at ${u.id}: ${c.reason}`), { noLastChance: true });
		if (c.choice === "rewind") return {
			unit: u.id,
			rewind: c
		};
		if ([
			"defer",
			"move",
			"split",
			"need"
		].includes(c.choice)) return {
			unit: u.id,
			replanned: c.choice,
			saved: "nothing, the unit had not started"
		};
		if (c.choice === "skip") {
			report.failedUnits.push({
				unit: u.id,
				reason: `${what}; the decision agent chose skip: ${c.reason}`
			});
			await applyCascade(u, c, "nothing, the unit had not started");
			return finish({
				unit: u.id,
				failed: true,
				deferred: unplaced[0].from
			});
		}
	}
	const checks = lineChecks(u);
	const resume = checks.resume();
	const history = (label) => unitCommit(label, "Prepare", `history ${wtOf(line)}`, {
		base: checks.startBase(),
		head: checks.recHead(),
		...checks.named()
	});
	const h = await history(`history ${u.id}`);
	if (!h.ok) {
		const input = () => checks.input([...coveredOf(line)], true);
		const { v, said } = await recoverUntil((errors) => ({
			event: "unexpected git history",
			unit: u.id,
			lane,
			wt: wtOf(line),
			phase: "Implement",
			design: u.design,
			what: `before ${u.id} started: ${errors.join("; ")}`,
			accepts: `HEAD is ${checks.recHead()}. Or, when the commits had to be written again: the worktree is clean and on ${checks.branch()}, every commit of ${checks.startBase()}..HEAD is the commit of a unit (its Round-Unit trailer), and ${linePlaces(input().units, input().contains, input().tip, checks.recHead())}.`
		}), async (r, again) => {
			const same = await history(`history ${u.id} ${again}`);
			if (same.ok) return same;
			const written = await checks.verify(input());
			if (written.ok && r?.ok) {
				checks.adopt(written);
				return written;
			}
			return {
				...same,
				errors: [...same.errors, ...written.errors]
			};
		}, h);
		if (!v.ok) {
			report.failedUnits.push({
				unit: u.id,
				reason: `the git history of the lane is not the recorded one after the recovery, so the lane stops: ${v.errors.join("; ")}. The recovery agent said: ${said}`
			});
			return finish({
				unit: u.id,
				failed: true,
				stopped: true
			});
		}
	}
	const ask = (what, base, choices = unitChoices, tried = "", evidence = "") => consultAndCarry({
		unit: u.id,
		own: u.id,
		lane,
		fb: u.id,
		wt: wtOf(line),
		base,
		design: u.design,
		section: u.section,
		what,
		tried,
		evidence,
		choices,
		dependents: choices.includes("skip") ? deps : []
	});
	const repairUnit = async (c, what, resetTo) => {
		const stop = (why) => {
			report.failedUnits.push({
				unit: u.id,
				reason: `${what}; the decision agent chose repair (${c.repair}), ${why}`
			});
			return finish({
				unit: u.id,
				failed: true,
				stopped: true
			});
		};
		if ((repairs[u.id] || 0) >= 2) return stop("but the lane was repaired twice already for this unit (repairs and last chances together), so it stops");
		repairs[u.id] = (repairs[u.id] || 0) + 1;
		const below = resume ? checks.input([], false).head : resetTo;
		const sv = await rescue({
			wt: wtOf(line),
			label: u.id,
			tag: "repair",
			phase: "Implement",
			why: what,
			fb: u.id,
			lane,
			event: "repair: save the edits"
		}, below);
		if (!sv || !sv.ok) return stop(`and the edits could not be saved and taken out (${sv ? sv.note : "no answer"}), so the lane stops`);
		const done = await checks.change("repair", `${what}. The decision agent chose repair: ${c.repair} (${c.reason})`, [...coveredOf(line), ...c.contains || []]);
		if (!done.ok) return stop(`and the lane is not repaired, so it stops: ${done.errors.join("; ")}. The recovery agent said: ${done.said}`);
		restoreOf[u.id] = sv.note;
		return {
			unit: u.id,
			replanned: "repair",
			saved: sv.note
		};
	};
	const endUnit = async (c, what, resetTo) => {
		if (c.choice === "repair") return repairUnit(c, what, resetTo);
		if (c.choice === "stop") {
			const saved = await lastChance(u, `${what}; the decision agent chose stop: ${c.reason}`);
			if (saved) return {
				unit: u.id,
				replanned: "a recovery in place of a stop",
				saved
			};
		}
		if (c.choice === "rewind") return {
			unit: u.id,
			rewind: c
		};
		if ([
			"defer",
			"move",
			"split",
			"need"
		].includes(c.choice)) {
			const sv = await rescue({
				wt: wtOf(line),
				label: u.id,
				tag: c.choice,
				phase: "Implement",
				why: what,
				fb: u.id,
				lane,
				event: `plan change: ${c.choice}`
			}, resetTo);
			if (sv && sv.ok) {
				if (c.choice === "need") restoreOf[u.id] = sv.note;
				return {
					unit: u.id,
					replanned: c.choice,
					saved: sv.note
				};
			}
			report.failedUnits.push({
				unit: u.id,
				reason: `${what}; the decision agent chose ${c.choice}, and the edits could not be saved and taken out (${sv ? sv.note : "no answer"}), so the lane stops`
			});
			return finish({
				unit: u.id,
				failed: true,
				stopped: true
			});
		}
		report.failedUnits.push({
			unit: u.id,
			reason: `${what}; the decision agent chose ${c.choice}: ${c.reason}`
		});
		if (c.choice !== "stop") {
			const event = (c.dependents || []).length ? "a skip whose edits another unit needs" : /restart limit/.test(what) ? "restart limit" : "skip";
			const sv = await rescue({
				wt: wtOf(line),
				label: u.id,
				tag: "skip",
				phase: "Implement",
				why: what,
				fb: u.id,
				lane,
				event
			}, resetTo);
			if (sv && sv.ok) {
				await applyCascade(u, c, sv.note);
				return finish({
					unit: u.id,
					failed: true,
					saved: sv.note
				});
			}
			report.failedUnits.push({
				unit: u.id,
				reason: `the edits could not be saved and taken out (${sv ? sv.note : "no answer"}), so the lane stops`
			});
		}
		return finish({
			unit: u.id,
			failed: true,
			stopped: true
		});
	};
	let impl;
	let c;
	const batchInput = () => ({
		parent,
		batch: members.map((m) => ({
			unit: m.id,
			files: m.files,
			changed: [...impl.changedPaths || [], ...(impl.outsideFiles || []).map((o) => o.path)]
		}))
	});
	let parent;
	let extra = "";
	let head0;
	const shaStep = async (label, prompt) => {
		const first = await run("haiku", prompt, {
			label,
			role: "runner",
			phase: "Prepare",
			schema: SHA_SCHEMA
		});
		if (!first || !first.ok || isSha(first.sha)) return first;
		return run("haiku", `${prompt}\nYour last answer gave "${first.sha}" as the sha. The "sha" field holds only the 40 hexadecimal digits of the commit; anything else goes to "note".`, {
			label: `${label} again`,
			role: "runner",
			phase: "Prepare",
			schema: SHA_SCHEMA
		});
	};
	if (resume) {
		const r = await shaStep(`resume ${u.id}`, `Work in the worktree ${wtOf(line)}. Run git rev-parse HEAD, git rev-parse HEAD^ and git show --name-only --format= HEAD. Return ok true only when HEAD is ${resume.sha}; the sha of HEAD^ is "sha" (only the 40 hexadecimal digits) and the paths that the commit changes are "detail", one entry each.`);
		if (!r || !r.ok || !isSha(r.sha)) {
			const what = `the commit ${resume.sha} of ${u.id}, where the run resumes at ${resume.at}, is not the head of the lane: ${r ? r.note || `the parent sha "${r.sha}" is not a commit sha` : "no answer"}`;
			return endUnit(await ask(what, "HEAD"), what, "");
		}
		parent = head0 = r.sha;
		extra = typeof resume.extra === "string" ? resume.extra : "";
		impl = {
			report: "",
			changedPaths: r.detail || [],
			outsideFiles: [],
			questions: [],
			commands: [],
			blocked: ""
		};
		c = {
			ok: true,
			sha: resume.sha,
			message: resume.subject || u.title,
			deviations: [],
			undeclared: [],
			headMoved: false
		};
	} else {
		for (const step of [() => fetchLine(u, line), () => u.branch === void 0 ? joinBranches(u) : null]) {
			const f = await step();
			if (f && f.stop) {
				report.failedUnits.push({
					unit: u.id,
					reason: f.stop
				});
				return finish({
					unit: u.id,
					failed: true,
					stopped: true
				});
			}
			if (f && f.what !== void 0) return endUnit(await ask(f.what, f.at), f.what, f.at);
		}
		let measureNote = "";
		if (u.measureRequests.length) {
			const key = u.measureRequests.join(",");
			if (!measured[key]) measured[key] = heavy(() => call("measure", measurePrompt(u.measureRequests.map((id) => ({
				id,
				what: `request ${id}: read it in ${DIR}/measure-requests-*.md`,
				decides: `unit ${u.id}`
			})), `unit-${u.id}`, u.id), {
				label: `measure for ${u.id}`,
				role: "measurer",
				schema: MEASURE_SCHEMA,
				reads: readList("measurer", u.id),
				scope: u.id
			}));
			const m = await measured[key];
			if (m) for (const n of m.needsMac) report.needsMac.push({
				unit: u.id,
				...n
			});
			measureNote = m ? `Measurement requests ${u.measureRequests.join(", ")} are answered in ${m.resultFile}${m.failed.length ? " (failed: " + JSON.stringify(m.failed) + ")" : ""}. Where a result contradicts the design, the result wins: say so in your report.` : `The measurement of the requests ${u.measureRequests.join(", ")} failed: decide by the design.`;
		}
		if (u.bench === "baseline") measureNote += baselineText(u, line);
		const headBefore = await shaStep(`head ${u.id}`, `Work in the worktree ${wtOf(line)}. Run git rev-parse HEAD and return the sha as "sha" with ok true.`);
		if (!headBefore || !headBefore.ok || !isSha(headBefore.sha)) {
			const what = "the head of the lane could not be read before the implementer started";
			return endUnit(await ask(what, "HEAD"), what, "");
		}
		head0 = headBefore.sha;
		let finished = null;
		let attempt = 0;
		const exec = u.bench === "baseline" ? benchExec : heavy;
		const seen = /* @__PURE__ */ new Set();
		const carried = [];
		let stall = 0;
		let haltWhy = "";
		let haltContinues = 0;
		let restored = "";
		if (restoreOf[u.id]) {
			const saved = restoreOf[u.id];
			delete restoreOf[u.id];
			const rs = await restoreSaved({
				wt: wtOf(line),
				label: u.id,
				tag: "restore",
				phase: "Implement",
				fb: u.id,
				lane
			}, saved);
			restored = rs && rs.ok ? `The commits of the lane changed (a rebase onto the units you need, or a repair), and your earlier edits (saved in ${saved}) are back in the worktree: finish the unit from them.\n` : `The commits of the lane changed (a rebase onto the units you need, or a repair). Your earlier edits are saved in ${saved}.patch and under ${saved}/; ${rs ? `these did not come back cleanly: ${(rs.detail || []).join(", ") || rs.note}` : "putting them back gave no answer"}. Read the patch and redo those parts.\n`;
		}
		let res;
		for (;;) {
			res = await askLoop({
				halt: () => haltWhy,
				ask: async (answers, round) => {
					attempt = round;
					const given = [...carried, ...answers];
					const r = await exec(() => call(u.model, `Work in the worktree ${wtOf(line)} (branch lane/${input.version}/${line}). Implement unit ${u.id} of ${input.version}.
${readingText(readList("implementer", u.id), u.id)}
Read the design ${u.design}, section ${u.section}, whole, and the entry of the unit in ${DIR}/UNITS.md. The unit: ${JSON.stringify(u)}.
Edits that an earlier run left in this worktree are an earlier try of this unit (the role file says what to do with them).
${measureNote}${searchText(DIR)}
${specNotes[u.id] ? `The integration before this unit met conflicts between two designs and kept the behaviour of the base, so the other design's behaviour is missing or broken in the tree you start from: ${specNotes[u.id]}. Build the unit so that both designs hold; declare every path you change for it outside ${JSON.stringify(u.files)} in outsideFiles.\n` : ""}${rewound[u.id] ? `This unit is done again after a rewind: ${rewound[u.id]}. Its earlier work is saved in ${DIR}/rescued/ (rewind-${slug(u.id)}-*).\n` : ""}${restored}${given.length ? "Decisions and advice already given to you (follow them and do not ask a question that they answer again; continue the work from the files as you left them): " + JSON.stringify(given) : ""}
Build the unit as the design says. ${P.standards.what} are in the submodules of ${REPO}/${P.standards.dir}; when one that you need is missing, list it in neededSpecs (path under ${P.standards.dir}/, url, reason) and go on. ${ENV(targetOf(line))}. Run ${P.formatCommands.join(" and ")} before you finish (a file of an earlier commit that a formatter changes is yours to leave: say so in outsideFiles), keep zero warnings, run the tests and checks of the files you touched and these commands: ${JSON.stringify(u.checks)}. Run no git command and start no agent. When the unit cannot be built in this worktree as it is (a unit it builds on is missing underneath, the lane has the wrong base), say why in blocked and stop: you cannot rebase the lane, and asking the same question again changes nothing. Never return no changed path without blocked, noChange or a question. Return noChange true, with the reason in noChangeReason, only when the unit needs no change at all, and only after you tried to make the problem happen in more than one way (an Opus agent audits that claim). Follow the design. When you build something in another way than the design says, declare it in designDeviations (what, the section, the reason, the evidence: a test that shows the same behaviour, a measurement of memory or speed, or why it is simpler); the decision agent accepts it or not. Declare every path outside ${JSON.stringify(u.files)} in outsideFiles with a one-line reason (a section of a design or a line of code). When the unit is built, write its commit message in "message": the planned title "${u.title}" (another only when the message rules that you read require it), then the body by those rules, and no trailer: the script adds them. When the design leaves something open and you cannot decide it by the design, the standards or the decision record, do not guess: put it in questions (the question, the context, the options) and stop; you are started again with the answer.${batch ? batchText(members, wtOf(line), TOOLS, modelTrailer(u)) : ""}
${u.kind === "commit" ? "" : "This unit commits nothing: " + (u.kind === "measure" ? "run its measurement and write the results where the design says." : "do the task of the unit.")}
Final reply: the schema (the commands you ran with their exit codes).`, {
						label: `impl ${u.id}`,
						role: "implementer",
						schema: IMPL_SCHEMA,
						reads: readList("implementer", u.id),
						scope: u.id
					}));
					if (r) {
						for (const x of r.suppressions || []) report.suppressions.push({
							stage: u.id,
							...x
						});
						const blocked = (r.blocked || "").trim();
						const devs = r.designDeviations || [];
						const asking = r.questions.length > 0 || (r.adviceRequests || []).length > 0;
						const fresh = [
							...r.changedPaths || [],
							...(r.outsideFiles || []).map((o) => o.path),
							...devs.map((d) => `deviation: ${d.what}`)
						].filter((x) => !seen.has(x));
						if (blocked) haltWhy = `the implementer of ${u.id} is blocked: ${blocked}`;
						else if (u.kind === "commit" && !asking && !r.noChange && !devs.length && !(r.changedPaths || []).length) haltWhy = `the implementer of ${u.id} reported no changed path, no question and no no-change claim: the unit is not built (its report: ${r.report})`;
						else if (asking && !fresh.length && ++stall >= 3) haltWhy = `the implementer of ${u.id} asked ${stall} times in a row without a new change: ${JSON.stringify([...r.questions.map((q) => q.question), ...(r.adviceRequests || []).map((a) => a.question)])}`;
						else if (!asking || fresh.length) stall = 0;
						for (const x of fresh) seen.add(x);
					}
					return r;
				},
				asks: (r) => r.questions.length > 0 || (r.adviceRequests || []).length > 0 || !!r.noChange || (r.designDeviations || []).length > 0,
				serve: async (r) => {
					if (r.questions.length || (r.adviceRequests || []).length) {
						const served = await serveAsks(u.id, wtOf(line), u.design, u.id, r);
						const change = served.map((a) => a.planChange).find((p) => !!p);
						if (change) haltWhy = `the decision agent answered a question of ${u.id} with a change of the plan: ${change}`;
						return served;
					}
					if (r.noChange) {
						const au = await auditNoChange(u, line, r, attempt);
						if (!au) await twoFailures({
							unit: u.id,
							lane,
							wt: wtOf(line),
							phase: "Implement",
							design: u.design,
							what: `the no-change audit ${attempt} of ${u.id} gave no answer after its retry`
						});
						const aq = {
							unit: u.id,
							question: `Does unit ${u.id} need a change? The implementer said no; an Opus audit followed (${au ? au.resultFile : "no answer"}).`
						};
						const ad = {
							decision: au && au.confirmed ? `No change: ${au.summary}` : `A change is needed: ${au ? au.change : "the audit gave no answer, build the unit as the design says"}`,
							basis: au ? au.evidence : "",
							provisional: !au,
							measurements: au && au.resultFile ? [{
								id: `audit-${u.id}`,
								file: au.resultFile
							}] : []
						};
						judged("no-change audit", u.id, aq.question, ad.decision, ad, await appendLedger(`ledger ${aq.unit}`, "Decide", aq.unit, aq.question, ad));
						if (au && au.confirmed) {
							await rescue({
								wt: wtOf(line),
								label: u.id,
								tag: "skip",
								phase: "Implement",
								why: "An audit confirmed that the unit needs no change",
								fb: u.id,
								lane,
								event: "a unit that needs no change"
							});
							report.skipped.push({
								unit: u.id,
								reason: r.noChangeReason || r.report,
								audit: au.summary,
								evidence: au.evidence,
								resultFile: au.resultFile
							});
							finished = finish({
								unit: u.id,
								lane,
								skipped: true
							});
							return [];
						}
						return [{
							question: "You judged that the unit needs no change.",
							decision: au ? `An audit shows that a change is needed: ${au.change}` : "The audit gave no answer: build the unit as the design says.",
							basis: au ? au.evidence : "",
							provisional: !au
						}];
					}
					const devs = r.designDeviations || [];
					const rejected = [];
					for (const dv of devs) {
						const d = await decide({
							unit: u.id,
							design: u.design,
							fb: u.id,
							kind: "deviation",
							question: `The implementer of ${u.id} departs from the design ${u.design} section ${dv.section}: ${dv.what}. Its reason: ${dv.reason}. Its evidence: ${dv.evidence}. Is the departure accepted?`,
							context: dv.evidence
						});
						const ok = d.approval === "yes";
						if (!report.designDeviations.some((x) => x.unit === u.id && x.what === dv.what)) report.designDeviations.push({
							unit: u.id,
							what: dv.what,
							section: dv.section,
							reason: dv.reason,
							evidence: dv.evidence,
							accepted: ok,
							decision: d.decision,
							basis: d.basis,
							provisional: d.provisional
						});
						if (!ok) rejected.push({
							question: `Your departure from the design: ${dv.what}`,
							decision: d.decision,
							basis: d.basis,
							provisional: d.provisional
						});
					}
					return rejected;
				},
				max: MAX_RESTARTS
			});
			if (finished) return finished;
			if (!res.halted) break;
			const why = res.halted;
			const given = [...carried, ...res.answers];
			const c = await ask(why, head0, haltContinues < 2 ? ["continue", ...unitChoices] : unitChoices, `answers and advice given: ${JSON.stringify(given)}`, res.last ? `its last report: ${res.last.report}` : "");
			if (c.choice !== "continue") return endUnit(c, why, head0);
			haltContinues++;
			carried.push(...res.answers, {
				question: `The script stopped you here: ${why}`,
				decision: c.reason,
				basis: c.basis
			});
			stall = 0;
			haltWhy = "";
			seen.clear();
		}
		const { answers, last: lastImpl } = res;
		if (res.out) impl = res.out;
		else {
			const open = lastImpl ? [...lastImpl.questions.map((q) => q.question), ...(lastImpl.adviceRequests || []).map((a) => a.question)] : [];
			const what = lastImpl ? `the implementer reached its restart limit (${MAX_RESTARTS} restarts) with these open: ${JSON.stringify(open)}` : "the implementer gave no answer after one retry";
			const c = await ask(what, head0, [
				"continue",
				"partial",
				...unitChoices
			], `answers and advice given: ${JSON.stringify(answers)}`, lastImpl ? `its last report: ${lastImpl.report}` : "");
			if (c.choice !== "continue" && c.choice !== "partial") return endUnit(c, what, head0);
			if (c.choice === "partial") await leaveOutPart({
				wt: wtOf(line),
				label: u.id,
				tag: "impl",
				phase: "Implement",
				fb: u.id,
				lane
			}, c.leaveOut);
			report.failures.push({
				stage: u.id,
				what,
				choice: c.choice,
				reason: c.reason
			});
			impl = lastImpl ? {
				...lastImpl,
				questions: []
			} : {
				report: "",
				changedPaths: [],
				outsideFiles: [],
				questions: [],
				commands: [],
				blocked: ""
			};
		}
		if (u.bench === "baseline") {
			const bl = await run("haiku", `Work in ${REPO}. Read only. Return ok true only when these files exist and are not empty: ${[...P.benchOutputs, "medians.json"].map((f) => `${ROOT}/bench/baseline/${f}`).join(", ")}. Otherwise return ok false and name the missing ones as "note".`, {
				label: `baseline check ${u.id}`,
				role: "runner",
				phase: "Prepare",
				schema: GIT_SCHEMA
			});
			if (!bl || !bl.ok) report.unresolved.push({
				stage: `${u.id} baseline`,
				id: "(baseline)",
				content: "",
				reason: `the baseline of the performance gate is missing, so the gates of the later units cannot run: ${bl ? bl.note : "no answer"}`
			});
		}
		if (u.kind !== "commit") return finish({
			unit: u.id,
			lane,
			kind: u.kind
		});
		if (!(impl.changedPaths || []).length && !(impl.outsideFiles || []).length) {
			const what = `the implementer of ${u.id} reported no changed path, so nothing is committed as the unit`;
			return endUnit(await ask(what, head0), what, head0);
		}
		parent = headBefore && isSha(headBefore.sha) ? headBefore.sha : "(unknown)";
		if (batch && impl.neededSpecs && impl.neededSpecs.length) report.needsSpecs.push({
			unit: u.id,
			specs: impl.neededSpecs,
			note: "a batch does not add standard repositories: its commits were made as they are"
		});
		else if (impl.neededSpecs && impl.neededSpecs.length) {
			const sp = await call("sonnet", `Work in the worktree ${wtOf(line)} (branch lane/${input.version}/${line}). You are the committer. The implementer of unit ${u.id} needs these standard repositories as submodules: ${JSON.stringify(impl.neededSpecs)}. The model that wrote the content is ${TRAILER.sonnet}. ${readingText(readList("committer", u.id), u.id)}
Final reply: ok, and the sha of HEAD after your commits as "sha" (only the 40 hexadecimal digits).`, {
				label: `specs ${u.id}`,
				role: "committer",
				schema: SHA_SCHEMA,
				reads: readList("committer", u.id),
				scope: u.id
			});
			if (!sp) await twoFailures({
				unit: u.id,
				lane,
				wt: wtOf(line),
				phase: "Implement",
				design: u.design,
				what: `the specs commit of ${u.id} gave no answer after its retry`
			});
			if (!sp || !sp.ok || !isSha(sp.sha)) report.needsSpecs.push({
				unit: u.id,
				specs: impl.neededSpecs,
				note: sp ? sp.note || (sp.ok ? `the specs commit gave "${sp.sha}", not a commit sha` : "") : "no answer"
			});
			else if (sp.sha !== parent) {
				extra = `${parent}..${sp.sha}`;
				parent = sp.sha;
			}
		}
		let why = "the implementer wrote no message";
		let made = null;
		if (batch) {
			const built = await unitCommit(`batch ${u.id}`, "Commit", `batch ${wtOf(line)}`, batchInput());
			if (!built.ok || !built.sha) {
				const what = `the commits of the batch ${u.batch} are not as the plan says: ${built.errors.join("; ")}`;
				return endUnit(await ask(what, head0), what, head0);
			}
			made = {
				ok: true,
				sha: built.sha,
				message: (built.units || []).map((x) => x.subject).join("; "),
				headMoved: false,
				deviations: impl.outsideFiles || [],
				undeclared: []
			};
		} else if (String(impl.message ?? "").trim()) {
			const trailer = modelTrailer(u);
			const t = await unitCommit(`commit ${u.id}`, "Commit", `commit ${wtOf(line)}`, {
				unit: u.id,
				parent,
				message: impl.message,
				trailers: [trailer],
				changed: impl.changedPaths || [],
				outside: (impl.outsideFiles || []).map((o) => o.path)
			});
			if (t.ok && t.sha) made = {
				ok: true,
				sha: t.sha,
				message: t.message ?? impl.message ?? "",
				headMoved: !!t.headMoved,
				deviations: impl.outsideFiles || [],
				undeclared: []
			};
			else why = t.errors.join("; ");
		}
		made ??= await call("sonnet", commitPrompt(u, line, parent, impl, why), {
			label: `commit ${u.id} by agent`,
			role: "committer",
			schema: COMMIT_SCHEMA,
			reads: readList("committer", u.id),
			scope: u.id
		});
		if (!made || !made.ok) {
			const what = `the commit failed: ${made ? made.note : "no answer"}`;
			return endUnit(await ask(what, head0), what, head0);
		}
		c = made;
	}
	for (const d of c.deviations) report.deviations.push({
		unit: u.id,
		...d
	});
	for (const p of c.undeclared) report.undeclared.push({
		unit: u.id,
		path: p
	});
	if (c.headMoved) report.undeclared.push({
		unit: u.id,
		path: "(the implementer made a commit of its own)"
	});
	const from = resume ? resume.at : "review";
	if (from === "review") {
		const pre = u.bench === "gate" ? await benchMeasure(u, line, "pre", null) : null;
		const benchState = pre ? {
			dir: pre.dir,
			file: pre.resultFile,
			n: 0
		} : null;
		await reviewStage({
			benchState,
			afterFold: benchState ? benchAfterFold(u, line, benchState, true) : null,
			kind: "commit",
			fb: u.id,
			lane,
			first: "sonnet",
			label: `${u.id}`,
			phase: "Implement",
			wt: wtOf(line),
			target: targetOf(line),
			base: parent,
			design: u.design,
			declared: c.deviations,
			diff: batch ? `the ${members.length} commits ${parent}..HEAD of the lane, one for each of the units ${members.map((m) => m.id).join(", ")} (git log ${parent}..HEAD, then git show of each)` : `the head commit of the lane, the commit of unit ${u.id} (git show HEAD; it was ${c.sha} before any fold)`,
			where: batch ? `The commits under review are the last ${members.length} commits of the lane (units ${members.map((m) => m.id).join(", ")}). Fixups made for a commit are folded into it, so they stay the last ones.` : `The commit under review is the head commit of the lane (unit ${u.id}). Fixups made for it are folded into it, so it stays the head.`
		});
	}
	const uc = from === "record" ? { red: [] } : await checkLoop({
		id: u.id,
		branch: `lane/${input.version}/${line}`,
		wt: wtOf(line),
		target: targetOf(line),
		base: parent,
		kind: "commit",
		phase: "Implement",
		design: u.design,
		rounds: 2,
		fb: u.id,
		lane
	}, [], "fix");
	if (uc.red.length) {
		const lo = await call(RECOVERY_MODEL, leaveOutTestsPrompt(u, line, parent, uc.red), {
			label: `leaveout ${u.id} tests`,
			role: "recovery",
			schema: LEAVEOUT_SCHEMA,
			reads: readList("recovery", u.id),
			scope: u.id
		});
		await logRecovery({
			event: "a new test that stays red",
			unit: u.id,
			lane,
			what: JSON.stringify(uc.red),
			ok: !!(lo && lo.ok),
			actions: lo ? lo.leftOut.map((t) => ({
				what: `left out the new test ${t.test} (${lo.patch})`,
				why: t.cause,
				check: lo.note
			})) : [],
			note: lo ? lo.note : "the recovery agent gave no answer"
		});
		await guard(`leaveout ${u.id} tests`, lane, "Implement");
		if (!lo) await twoFailures({
			unit: u.id,
			lane,
			wt: wtOf(line),
			phase: "Implement",
			design: u.design,
			what: `the leave-out of the red tests of ${u.id} gave no answer after its retry`
		});
		if (lo) {
			for (const t of lo.leftOut) report.leftOutTests.push({
				unit: u.id,
				...t,
				patch: lo.patch
			});
			for (const t of lo.existing) report.failures.push({
				stage: `${u.id} checks`,
				test: t.test,
				step: t.step,
				what: "an existing test fails"
			});
		}
		for (const x of uc.red) report.failures.push({
			stage: `${u.id} checks`,
			step: x.step,
			what: x.command,
			note: lo ? lo.note : "the leave-out agent gave no answer"
		});
	}
	const tipPrompt = `Work in the worktree ${wtOf(line)}. Run git log -1 --format=%H%n%s and return the sha as "note". Put one entry in "detail" for every path that git status --porcelain prints (no entry when it prints nothing). Return ok false when the subject starts with "fixup!" or "squash!", otherwise ok true.`;
	let tip = await run("haiku", tipPrompt, {
		label: `tip ${u.id}`,
		role: "runner",
		phase: "Record",
		schema: GIT_SCHEMA
	});
	if (tip && (!tip.ok || (tip.detail || []).length > 0)) {
		await settle({
			wt: wtOf(line),
			base: parent,
			label: u.id,
			phase: "Implement",
			tag: "tip",
			target: targetOf(line),
			fb: u.id,
			lane
		}, false);
		tip = await run("haiku", tipPrompt, {
			label: `tip ${u.id} again`,
			role: "runner",
			phase: "Record",
			schema: GIT_SCHEMA
		});
	}
	if (!tip || !tip.ok || (tip.detail || []).length > 0) {
		const what = `the fold of the fixes failed: ${!tip ? "the head of the lane could not be read" : !tip.ok ? "a fixup commit is at the head of the lane" : `the worktree is not clean: ${(tip.detail || []).join(", ")}`}`;
		return endUnit(await ask(what, head0), what, head0);
	}
	const recordInput = batch ? batchInput() : {
		unit: u.id,
		parent,
		files: u.files,
		changed: [...impl.changedPaths || [], ...(impl.outsideFiles || []).map((o) => o.path)]
	};
	const recordLabel = batch ? `batch ${u.id} record` : `record ${u.id}`;
	const recordMode = batch ? "batch" : "record";
	let k = await unitCommit(recordLabel, "Record", `${recordMode} ${wtOf(line)}`, recordInput);
	if (!k.ok) {
		const event = k.truncated ? "truncated tree" : "failed unit record check";
		const { v, said } = await recoverUntil((errors) => ({
			event,
			unit: u.id,
			lane,
			wt: wtOf(line),
			phase: "Implement",
			design: u.design,
			what: `the record of the commit of ${u.id} on ${parent} failed: ${errors.join("; ")}`,
			accepts: batch ? `${parent}..HEAD are exactly one commit for each of the units ${members.map((m) => m.id).join(", ")}, in a row and in this order, none a fixup, each changing a path of its own files and deleting no path outside them; the worktree is clean.` : `HEAD is one commit on ${parent}, no fixup, that changes a path of ${JSON.stringify(u.files)} and deletes no path outside the unit; the worktree is clean.`
		}), (_, again) => unitCommit(`${recordLabel} ${again}`, "Record", `${recordMode} ${wtOf(line)}`, recordInput), k);
		k = v;
		if (!k.ok) {
			report.failedUnits.push({
				unit: u.id,
				reason: `the commit of ${u.id} could not be recorded, so the lane stops before a PR branch is built on a wrong record: ${k.errors.join("; ")}. The recovery agent said: ${said}`
			});
			return finish({
				unit: u.id,
				failed: true,
				stopped: true
			});
		}
	}
	if (batch) {
		const recs = members.map((m, i) => {
			const x = (k.units || [])[i];
			return {
				unit: m.id,
				lane,
				sha: x?.new ?? k.sha,
				subject: x?.subject,
				extra: i ? "" : extra
			};
		});
		for (const r of recs) report.commits.push({
			unit: r.unit,
			sha: r.sha,
			message: r.subject ?? ""
		});
		for (const r of recs.slice(1)) setDone(r.unit, r);
		return setDone(u.id, recs[0]);
	}
	const rec = {
		unit: u.id,
		lane,
		sha: k.sha,
		subject: k.subject,
		extra
	};
	report.commits.push({
		unit: u.id,
		sha: rec.sha,
		message: c.message
	});
	return finish(rec);
}

// src/implement/lanes.ts
const rewinds = {};
const refusedRewinds = [];
const unitSlot = limit(MAX_UNITS);
const laneRuns = [];
function makeWorktree(lane, base = BASE) {
	return run("haiku", `Work in ${REPO}. When the directory ${wtOf(lane)} exists already as a worktree of the branch lane/${input.version}/${lane}, return ok true at once and run nothing. Otherwise run \`bash ${FLOW}/mkwt.sh ${REPO} ${ROOT} ${TOOL.worktreeSetup} ${input.version} ${lane} ${base}\` and return ok true when the last line it prints is "worktree ${wtOf(lane)}". It makes a worktree outside the project and runs the worktree setup of the project. Run no other command that changes the repository.`, {
		label: `worktree ${lane}`,
		role: "runner",
		exec: true,
		phase: "Setup",
		schema: GIT_SCHEMA
	});
}
async function sureWorktree(lane, line, base = BASE) {
	const make = async () => {
		const w = await makeWorktree(line, base);
		return {
			ok: !!w?.ok,
			errors: w?.ok ? [] : [w?.note || "no answer"]
		};
	};
	const first = await make();
	if (first.ok) return first;
	const unit = unitsOf(lane).find((x) => lineOf(x) === line)?.id ?? line;
	await copyFor(unit, "Setup");
	return repairStage((errors) => ({
		event: "worktree not made",
		unit,
		lane,
		wt: ROOT,
		phase: "Setup",
		what: `the worktree ${wtOf(line)} of the branch lane/${input.version}/${line} at ${base} could not be made: ${errors.join("; ")}. The repository is ${REPO}: run git there as git -C ${REPO} worktree ..., and change nothing in its checkout (its files, its HEAD, its branches). Remove what is in the way`,
		accepts: `the script makes the worktree and the branch again, so neither may be in the way (a worktree of that branch at that path is taken as it is).`
	}), make, first);
}
function nextUnit(lane) {
	return unitsOf(lane).find((x) => !taken.has(x.id));
}
function depsMet(u) {
	return [...u.needs, ...u.after || []].every((n) => records[n]);
}
function startOrder() {
	const first = {};
	plan.units.forEach((u, i) => {
		if (!(u.lane in first)) first[u.lane] = i;
	});
	const waited = new Set(plan.units.flatMap((u) => [...u.needs, ...u.after || []].filter((n) => unitById[n] && unitById[n].lane !== u.lane).map((n) => unitById[n].lane)));
	return [...lanes].sort((a, b) => Number(waited.has(b)) - Number(waited.has(a)) || unitsOf(b).length - unitsOf(a).length || first[a] - first[b]);
}
function startLane(lane) {
	laneState[lane] = "started";
	laneRuns.push(runLane(lane));
}
function waitsOn(lane) {
	const v = laneIdle[lane] && nextUnit(lane);
	return new Set(v ? [...v.needs, ...v.after || []].filter((n) => !records[n] && unitById[n]).map((n) => unitById[n].lane) : []);
}
async function prStage(u, lane) {
	const pr = prAt[u.id];
	prStarted.add(pr.id);
	let ok = false;
	try {
		ok = await sureIntegrate(pr, plan.prs.indexOf(pr));
	} catch (e) {
		report.prs.push({
			pr: pr.id,
			branch: pr.branch,
			integrated: false,
			note: errText(e)
		});
	}
	if (ok) return (await cleanStep(pr.id, null, lane)).stop ? u.id : null;
	report.stoppedLanes.push({
		lane,
		unit: u.id,
		reason: `the PR stage of ${pr.id} failed, so the units after it do not start`
	});
	return u.id;
}
async function doRewind(lane, u, c) {
	rewinding[lane] = (rewinding[lane] || 0) + 1;
	try {
		return await rewindLane(lane, u, c);
	} finally {
		rewinding[lane]--;
		bump();
	}
}
async function rewindLane(lane, u, c) {
	if (!c?.rewind) throw new Error(`rewind: no range is named for ${u.id}`);
	const { target, range } = c.rewind;
	const key = `${target}: ${range.join(", ")}`;
	if ((rewinds[key] || 0) >= 2) {
		refusedRewinds.push({
			lane,
			unit: u.id,
			target,
			range,
			reason: `the range ${range.join(", ")} was rewound twice already`,
			decision: c.reason
		});
		return false;
	}
	await until(() => range.every((id) => !running.has(id)));
	const snap = range.map((id) => snaps[id]).filter((x) => x !== void 0).sort((a, b) => a.seq - b.seq)[0];
	const started = (id) => prStarted.has(String(plan.prs[prIndexOf(id)]?.id));
	const shas = Object.fromEntries(unitsOf(lane).filter((v) => !range.includes(v.id) && records[v.id] && records[v.id].sha).map((v) => [v.id, snap && snap.shas[v.id] && !started(v.id) ? snap.shas[v.id] : records[v.id].sha]));
	const ids = histOf[lane];
	let resetTo = null;
	for (let i = ids.findIndex((id) => range.includes(id)) - 1; i >= 0 && !resetTo; i--) if (shas[ids[i]] && inLane(unitById[ids[i]])) resetTo = shas[ids[i]];
	resetTo = resetTo || (snap ? snap.baseOf[lane] : baseOf[lane]) || runBase();
	const kids = [...new Set(range.map((id) => unitById[id]).filter((v) => v.branch !== void 0).map(lineOf))].filter((k) => madeLines.has(k));
	const at = `${DIR}/rescued/rewind-${slug(target)}-${nextSaveSeq()}`;
	const asked = {
		event: "rewind",
		unit: u.id,
		lane,
		wt: wtOf(lane),
		phase: "Implement",
		design: (unitById[target] || u).design,
		what: `the decision agent chose to go back to ${target}: ${c.reason}. The range: ${range.join(", ")}. Save the uncommitted edits (the patch ${at}.patch, the untracked files under ${at}/) and the commits after ${resetTo} (under ${at}/commits), make the reference refs/rounds/${input.version}/rewind/${slug(target)} (git update-ref, not a branch) at the head of lane/${input.version}/${lane}, only when it does not exist yet (an earlier try of yours made it: then leave it, and the commits it saved, as they are)${kids.length ? `, save the commits of the child worktrees ${kids.map(wtOf).join(", ")} under ${at}/commits as well and remove those worktrees and their branches` : ""}, and reset the worktree to ${resetTo}. ok is true only when the head is ${resetTo} and git status --porcelain prints nothing.`
	};
	const { v: done } = await recoverUntil(() => asked, async (r) => ({
		ok: !!r?.ok,
		errors: r?.ok ? [] : [r?.note || "no answer"]
	}), {
		ok: false,
		errors: []
	});
	if (!done.ok) return false;
	rewinds[key] = (rewinds[key] || 0) + 1;
	for (const id of range) {
		delete records[id];
		delete snaps[id];
		taken.delete(id);
	}
	for (const [id, sha] of Object.entries(shas)) records[id].sha = sha;
	for (const k of kids) {
		joined.delete(k);
		madeLines.delete(k);
		delete baseOf[k];
		delete covered[k];
	}
	if (snap) {
		covered[lane] = new Set(snap.covered[lane] || []);
		if (snap.baseOf[lane]) baseOf[lane] = snap.baseOf[lane];
		else delete baseOf[lane];
	}
	report.commits = report.commits.filter((x) => !range.includes(x.unit));
	rewound[target] = c.reason;
	report.planChanges.push({
		unit: u.id,
		choice: "rewind",
		change: [`back to ${target}: ${range.join(", ")} are done again from ${resetTo}`],
		reason: c.reason,
		saved: at
	});
	bump();
	return true;
}
async function runLane(lane) {
	const st = {
		broken: null,
		idle: /* @__PURE__ */ new Set(),
		lines: [...new Set(unitsOf(lane).map(lineOf))]
	};
	try {
		const ws = await sureWorktree(lane, lane).catch((e) => {
			if (usageStop()) throw e;
			return {
				ok: false,
				errors: [errText(e)]
			};
		});
		st.broken = ws && ws.ok ? null : "(setup)";
		if (st.broken) report.stoppedLanes.push({
			lane,
			unit: st.broken,
			reason: `the worktree of the lane could not be made${ws && "errors" in ws && ws.errors.length ? `: ${ws.errors.join("; ")}` : ""}`
		});
		await parallel(st.lines.map((line) => async () => {
			try {
				await runLine(lane, line, st);
			} catch (e) {
				const at = unitsOf(lane).find((x) => lineOf(x) === line && !records[x.id])?.id ?? line;
				report.stoppedLanes.push({
					lane,
					unit: at,
					reason: errText(e)
				});
				st.broken ||= at;
				bump();
			}
		}));
		laneState[lane] = "ended";
		if (!ONE_LANE) await cleanStep(`${lane} end`, null, lane, "all");
	} finally {
		const left = unitsOf(lane).filter((x) => !records[x.id] && !running.has(x.id));
		for (const x of left) setDone(x.id, {
			unit: x.id,
			failed: true,
			blockedBy: `${lane}: the lane ended`
		});
		if (left.length) report.stoppedLanes.push({
			lane,
			unit: left[0].id,
			reason: `the lane ended before ${left.map((x) => x.id).join(", ")}`
		});
		laneState[lane] = "ended";
		laneIdle[lane] = false;
		bump();
	}
}
async function runLine(lane, line, st) {
	const next = () => unitsOf(lane).find((x) => lineOf(x) === line && !taken.has(x.id));
	const idle = (b) => {
		if (b) st.idle.add(line);
		else st.idle.delete(line);
		laneIdle[lane] = st.idle.size === st.lines.length;
		bump();
	};
	const stopAt = (u, reason) => {
		report.failedUnits.push({
			unit: u.id,
			reason
		});
		if (!records[u.id]) setDone(u.id, {
			unit: u.id,
			failed: true,
			stopped: true
		});
		report.stoppedLanes.push({
			lane,
			unit: u.id,
			reason
		});
		st.broken = u.id;
	};
	const rewindOrStop = async (u, rw) => {
		if (await doRewind(lane, u, rw)) return true;
		stopAt(u, refusedRewinds.some((x) => x.unit === u.id && x.target === rw?.rewind?.target) ? `the rewind to ${rw?.rewind?.target} was refused: ${rw?.rewind?.range.join(", ")} was rewound twice already, so the lane stops` : `the rewind to ${rw?.rewind?.target} could not be carried out, so the lane stops`);
		return false;
	};
	for (;;) {
		idle(true);
		await until(() => {
			const v = next();
			return v ? st.broken || records[v.id] || depsMet(v) && prevInLane[v.id].every((n) => records[n]) && !held.has(lane) && !waitsForPr(v) : st.broken || unitsOf(lane).every((x) => records[x.id]);
		});
		idle(false);
		const u = next();
		if (!u) break;
		taken.add(u.id);
		const batch = batchOf(u);
		for (const m of batch.slice(1)) taken.add(m.id);
		if (input.done && input.done[u.id] && records[u.id]) {
			if (ONE_LANE && !st.broken && prAt[u.id]) {
				const pr = prAt[u.id];
				const at = plan.prs.indexOf(pr);
				const done = input.donePrs?.[pr.id];
				if (done && at < plan.prs.length - 1) {
					adoptPr(pr, at, done.commits);
					bump();
				} else st.broken = await prStage(u, lane);
			}
			continue;
		}
		if (!st.broken && line !== lane && !madeLines.has(line)) {
			const p = prevInLane[u.id][0];
			const base = p && records[p] && records[p].sha || baseOf[lane] || runBase();
			const w = await sureWorktree(lane, line, base).catch((e) => {
				if (usageStop()) throw e;
				return {
					ok: false,
					errors: [errText(e)]
				};
			});
			if (w && w.ok) {
				madeLines.add(line);
				baseOf[line] = base;
				if (p) {
					for (const id of coveredOf(lane)) if (needClosure(unitById[p]).has(id)) coveredOf(line).add(id);
				}
			} else {
				report.stoppedLanes.push({
					lane,
					unit: u.id,
					reason: `the child worktree ${wtOf(line)} could not be made${"errors" in w && w.errors.length ? `: ${w.errors.join("; ")}` : ""}`
				});
				st.broken = u.id;
			}
		}
		if (st.broken) {
			report.blocked.push({
				unit: u.id,
				because: `${st.broken}: the lane was stopped`
			});
			setDone(u.id, {
				unit: u.id,
				failed: true,
				blockedBy: st.broken
			});
			continue;
		}
		let rewind = null;
		for (const m of batch) running.add(m.id);
		try {
			const rec = await unitSlot(() => runUnit(unitById[u.id] || u));
			for (const m of batch) running.delete(m.id);
			if (rec && rec.rewind) rewind = rec.rewind;
			else if (rec && rec.replanned) {
				report.failures.push({
					stage: u.id,
					what: `the unit stopped before its commit, and the decision agent chose ${rec.replanned}`,
					choice: rec.replanned,
					reason: `its edits are saved in ${rec.saved}`
				});
				for (const m of batch) taken.delete(m.id);
				bump();
			} else if (rec && rec.stopped) {
				st.broken = u.id;
				report.stoppedLanes.push({
					lane,
					unit: u.id,
					reason: "the decision agent chose stop, or the edits could not be saved"
				});
			}
		} catch (e) {
			if (rewindOf(e)) rewind = rewindOf(e);
			else {
				const msg = errText(e);
				let saved = null;
				if (msg.startsWith("stop: the decision agent") && !e.noLastChance) try {
					saved = await lastChance(unitById[u.id] || u, msg);
				} catch (e2) {
					if (rewindOf(e2)) rewind = rewindOf(e2);
					else report.failedUnits.push({
						unit: u.id,
						reason: errText(e2)
					});
				}
				if (saved) {
					report.failures.push({
						stage: u.id,
						what: `the lane would have stopped (${msg}); the recovery agent repaired it`,
						choice: "recovery",
						reason: `the edits are saved in ${saved}`
					});
					for (const m of batch) taken.delete(m.id);
					bump();
				} else if (!rewind) {
					report.failedUnits.push({
						unit: u.id,
						reason: msg
					});
					setDone(u.id, {
						unit: u.id,
						failed: true,
						stopped: true
					});
					let r = null;
					if (!/^(stop|refused):/.test(msg)) try {
						const asked = {
							event: "stopped lane",
							unit: u.id,
							lane,
							wt: wtOf(line),
							phase: "Implement",
							design: u.design,
							what: msg
						};
						r = await recover(asked);
						if (r && !r.ok) r = await recover(asked);
					} catch (e2) {
						report.failedUnits.push({
							unit: u.id,
							reason: errText(e2)
						});
					}
					if (!r || !r.ok) {
						report.stoppedLanes.push({
							lane,
							unit: u.id,
							reason: msg
						});
						st.broken = u.id;
					} else report.failures.push({
						stage: u.id,
						what: `the lane stopped (${msg}); the recovery agent repaired it`,
						choice: "recovery",
						reason: r.note
					});
				}
			}
		} finally {
			for (const m of batch) running.delete(m.id);
			bump();
		}
		if (rewind) await rewindOrStop(u, rewind);
		let low = false;
		try {
			low = (await cleanStep(u.id, u.id, line)).stop;
		} catch (e) {
			if (!rewindOf(e)) throw e;
			low = !await rewindOrStop(u, rewindOf(e));
		}
		if (low && !st.broken) st.broken = u.id;
		const tail = batch[batch.length - 1];
		if (ONE_LANE && !st.broken && records[tail.id] && prAt[tail.id]) st.broken = await prStage(tail, lane);
	}
}
async function schedule() {
	for (;;) {
		const order = startOrder();
		for (const l of order) if (!laneState[l] && lanes.filter((x) => laneState[x] === "started").length < MAX_LANES) startLane(l);
		const started = lanes.filter((l) => laneState[l] === "started");
		const need = started.length > 0 && started.every((l) => waitsOn(l).size > 0 && [...waitsOn(l)].every((m) => !laneState[m])) && order.find((l) => !laneState[l] && started.some((s) => waitsOn(s).has(l)));
		if (need) {
			planWarnings.push({
				after: "the lane queue",
				warning: `every started lane (${started.join(", ")}) waited for the lane ${need}, which had not started, so it started over the limit of ${MAX_LANES} lanes`
			});
			startLane(need);
			continue;
		}
		if (lanes.every((l) => laneState[l] === "ended")) return;
		await changed;
	}
}

// src/implement/main.ts
async function removeMarks(integrated, head, reviewed) {
	const command = `node ${TOOLS}/unit-commit.mjs strip ${REPO} ${head ?? ""}`;
	const input = {
		below: runBase(),
		branches: MOVING
	};
	const keep = (why) => {
		report.marks = {
			removed: false,
			note: head ? `the PR branches keep the Round-Unit trailers: ${why}. To remove them before a push: ${command} <<< '${JSON.stringify(input)}'` : `no PR branch was built, so there are no Round-Unit trailers to remove: ${why}`
		};
	};
	if (!reviewed || integrated.length < plan.prs.length || report.stoppedLanes.length) return keep("the round is not complete");
	const v = await unitCommit("strip marks", "Whole review", `strip ${stageOf().wt} ${head}`, input);
	if (!v.ok) return keep(v.errors.join("; "));
	for (const p of integrated) if (p.integrated === true) for (const c of p.commits) c.sha = v.moved?.[c.sha] ?? c.sha;
	report.marks = {
		removed: true,
		note: "the Round-Unit trailers were removed from the PR branches"
	};
}
async function main() {
	startUsageWatch();
	try {
		return await round();
	} catch (e) {
		if (e instanceof UsageStop) return {
			stopped: e.message,
			...result()
		};
		throw e;
	}
}
async function round() {
	phase("Setup");
	const tableCheck = await runTool("check units.json", `node ${TOOLS}/check-units.mjs ${DIR}/units.json ${REPO}`, UNITS_TOOL_SCHEMA, "Setup");
	if (!tableCheck || !tableCheck.ok) return {
		started: false,
		reason: "units.json does not pass its check",
		errors: tableCheck ? tableCheck.errors : ["the check did not run"]
	};
	phase("Setup");
	await guardAtStart();
	for (const u of plan.units) {
		if (!input.done?.[u.id]) continue;
		for (const n of u.needs) {
			const v = plan.units.find((x) => x.id === n);
			if (v && v.lane === u.lane && v.branch !== void 0) joined.add(lineOf(v));
		}
	}
	for (const line of input.joined || []) joined.add(line);
	for (const [line, ids] of Object.entries(input.covered || {})) for (const id of ids) coveredOf(line).add(id);
	for (const line of input.madeLines || []) madeLines.add(line);
	Object.assign(baseOf, input.baseOf || {});
	for (const [id, rec] of Object.entries(input.done || {})) {
		if (rec.at) continue;
		records[id] = {
			unit: id,
			lane: rec.lane,
			sha: rec.sha,
			extra: rec.extra || "",
			...rec.subject ? { subject: rec.subject } : {}
		};
	}
	phase("Implement");
	const chain = ONE_LANE ? null : (async () => {
		for (let i = 0; i < plan.prs.length; i++) {
			await until(() => plan.prs[i].units.every((id) => records[id]));
			const pr = plan.prs[i];
			const dp = input.donePrs?.[pr.id];
			if (dp && i < plan.prs.length - 1) {
				adoptPr(pr, i, dp.commits);
				bump();
				continue;
			}
			prStarted.add(pr.id);
			let ok = false;
			try {
				ok = await sureIntegrate(pr, i);
			} catch (e) {
				report.prs.push({
					pr: pr.id,
					branch: pr.branch,
					integrated: false,
					note: errText(e)
				});
			} finally {
				held.clear();
			}
			prOutcome[i] = ok === true ? "built" : "failed";
			bump();
			if (!ok) {
				for (const [k, later] of plan.prs.slice(i + 1).entries()) {
					prOutcome[i + 1 + k] = "failed";
					report.prs.push({
						pr: later.id,
						branch: later.branch,
						integrated: false,
						note: `not built: ${pr.id} below it failed to integrate`
					});
				}
				bump();
				break;
			}
		}
	})();
	await schedule();
	await Promise.all([...laneRuns, chain]);
	const stop = usageStop();
	if (stop) throw new UsageStop(stop);
	if (ONE_LANE) {
		for (const pr of plan.prs) if (!report.prs.some((p) => p.pr === pr.id)) report.prs.push({
			pr: pr.id,
			branch: pr.branch,
			integrated: false,
			note: "not built: the lane stopped before the last unit of this PR"
		});
	}
	phase("Whole review");
	const integrated = report.prs.filter((p) => p.integrated === true);
	const chainNote = () => `The PR branches form a chain: ${integrated.map((p) => `${p.branch} (${p.commits.map((c) => c.unit).join(", ")})`).join(" > ")}. After the fold put every PR branch back on the last commit of its own units.`;
	const lastPr = integrated.slice(-1)[0];
	let headCheck = {
		ok: true,
		errors: []
	};
	if (lastPr) await copyFor("whole", "Whole review");
	let refusedAt = "";
	const sure = async (what, accepts, check) => {
		const first = await check("");
		if (first.ok || refusedAt || ONE_LANE && integrated.length < plan.prs.length) return first;
		return repairStage((errors) => ({
			event: "whole stage check",
			unit: "whole",
			lane: stageOf().lane,
			wt: stageOf().wt,
			phase: "Whole review",
			what: `${what}: ${errors.join("; ")}`,
			accepts
		}), (again) => check(` ${again}`), first).catch((e) => {
			if (usageStop() || !errText(e).startsWith("refused:")) throw e;
			refusedAt = errText(e);
			return {
				...first,
				errors: [...first.errors, refusedAt]
			};
		});
	};
	if (lastPr && !ONE_LANE) {
		const detached = await sure(`${STAGE_WT} could not be detached at ${lastPr.branch}`, `git switch --detach ${lastPr.branch} succeeds in this worktree.`, async (tag) => {
			const d = await run("haiku", `Work in the worktree ${STAGE_WT}. Run git switch --detach ${lastPr.branch} and return ok true when it exits 0, otherwise ok false with its output as "note".`, {
				label: `head whole${tag}`,
				role: "runner",
				phase: "Whole review",
				schema: GIT_SCHEMA
			});
			return {
				ok: !!d?.ok,
				errors: d?.ok ? [] : [d ? d.note : "no answer"]
			};
		});
		if (!detached.ok) {
			headCheck = {
				ok: false,
				errors: [`${STAGE_WT} could not be detached at ${lastPr.branch}: ${detached.errors.join("; ")}`]
			};
			report.unresolved.push({
				stage: "whole",
				id: "(whole review)",
				content: "",
				reason: `the whole review and the final checks did not run: ${headCheck.errors.join("; ")}`
			});
		}
	}
	if (lastPr && headCheck.ok) {
		const under = integrated.length > 1 ? integrated[integrated.length - 2].branch : BASE;
		const units = lastPr.commits.map((c) => ({
			unit: c.unit,
			subject: c.message
		}));
		headCheck = await sure(`the head of the whole stage is not ${lastPr.branch}`, `HEAD of this worktree is ${lastPr.branch}, and ${under}..HEAD are exactly the commits of ${JSON.stringify(units)} in order.`, (tag) => unitCommit(`point ${lastPr.pr} head${tag}`, "Whole review", `point ${STAGE_WT} ${lastPr.branch}`, {
			sha: lastPr.branch,
			below: under,
			atHead: true,
			units,
			standardsPaths: P.standardsCommitPaths
		}));
		if (!headCheck.ok) report.unresolved.push({
			stage: "whole",
			id: "(whole review)",
			content: "",
			reason: `the whole review and the final checks did not run: ${headCheck.errors.join("; ")}`
		});
	}
	let reviewed = true;
	if (lastPr && headCheck.ok) {
		const stage = stageOf();
		const review = async () => {
			await reviewStage({
				checkAfter: async () => (await checkLoop({
					foldNote: chainNote(),
					fb: "whole",
					id: `whole-o${nextCheckSeq()}`,
					branch: lastPr.branch,
					wt: stage.wt,
					target: stage.target,
					base: BASE,
					kind: "pr",
					phase: "Whole review"
				}, [], "diagnose")).diagnosed,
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
				foldNote: `The PR branches form a chain: ${integrated.map((p) => `${p.branch} (${p.commits.map((c) => c.unit).join(", ")})`).join(" > ")}. After the fold put every PR branch back on the last commit of its own units.`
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
					what: `the whole review ended with: ${msg}. The script runs it again when you answer ok true`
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
				reason: errText(e)
			});
		}
		{
			let below = BASE;
			for (const [i, p] of integrated.entries()) {
				const units = p.commits.map((c) => ({
					unit: c.unit,
					old: c.sha,
					subject: c.message
				}));
				const under = below;
				const k = await sure(`after the whole review ${p.branch} does not hold the commits of ${p.pr}`, `${under}..${p.branch} are exactly the commits of ${JSON.stringify(units)} in order${i === integrated.length - 1 ? `, and HEAD is ${p.branch}` : ""}.`, (tag) => unitCommit(`point ${p.pr} whole${tag}`, "Whole review", `point ${STAGE_WT} ${p.branch}`, {
					sha: p.branch,
					below: under,
					atHead: i === integrated.length - 1,
					folded: true,
					branches: MOVING,
					units,
					standardsPaths: P.standardsCommitPaths
				}));
				for (const x of k.ok && k.units || []) {
					const c = p.commits.find((y) => y.unit === x.unit);
					if (c) Object.assign(c, {
						sha: x.new,
						message: x.subject || c.message
					});
				}
				if (!k.ok) reviewed = false;
				if (!k.ok) report.unresolved.push({
					stage: "chain",
					id: p.branch,
					content: "",
					reason: `after the whole review ${p.branch} does not hold exactly the commits of ${p.pr} on ${below}: ${k.errors.join("; ")}`
				});
				below = p.branch;
			}
		}
		try {
			const fin = await checkLoop({
				id: "final",
				fb: "whole",
				branch: lastPr.branch,
				wt: stage.wt,
				target: stage.target,
				base: BASE,
				kind: "pr",
				phase: "Whole review"
			}, [], "none");
			report.final = {
				branch: lastPr.branch,
				red: fin.red,
				green: fin.red.length === 0
			};
		} catch (e) {
			report.final = {
				branch: lastPr.branch,
				red: [{
					step: "final",
					exit: 1,
					command: errText(e)
				}],
				green: false
			};
		}
		await removeMarks(integrated, lastPr.branch, reviewed);
		try {
			const log = await run("haiku", `Work in ${REPO}. Read only. For each branch of this chain, in order, run git log --reverse --format=%H%x09%B%x1e <below>..<branch> (<below> is main for the first branch, then the branch before it) and return the commits of every branch (sha, full message): ${JSON.stringify(integrated.map((p) => p.branch))}.`, {
				label: "commit list",
				role: "runner",
				phase: "Whole review",
				schema: LOG_SCHEMA
			});
			if (log) report.finalCommits = log.prs;
		} catch (e) {
			report.unresolved.push({
				stage: "commit list",
				id: "(list)",
				content: "",
				reason: errText(e)
			});
		}
	}
	if (!report.marks) await removeMarks(integrated, lastPr?.branch, false);
	phase("Cleanup");
	try {
		await cleanupLanes([...lanes, ...madeLines].filter((l) => !cleaned.has(l)), lastPr ? lastPr.branch : "main", true, new Set(integrated.flatMap((p) => p.commits.map((c) => c.unit))));
	} catch (e) {
		report.kept.push({
			name: "cleanup",
			place: ROOT,
			reason: errText(e)
		});
	}
	return result();
}
function result() {
	return {
		version: input.version,
		refusedOperations: report.refused,
		recovery: report.recovery,
		impossible: report.impossible,
		planChanges: report.planChanges,
		planWarnings,
		refusedRewinds,
		final: report.final,
		prs: report.prs,
		commits: report.finalCommits.length ? report.finalCommits : report.commits,
		judgments: report.judgments,
		reportAfterwards: report.reportAfterwards,
		proposedStandards: report.proposedStandards,
		escalatedDecisions: report.decisions.filter((d) => d.id !== "(claim)"),
		claimDecisions: report.decisions.filter((d) => d.id === "(claim)"),
		consultations: report.consultations,
		needsMac: report.needsMac,
		needsSpecs: report.needsSpecs,
		designDeviations: report.designDeviations,
		suggestions: report.suggestions,
		failures: report.failures,
		leftOutTests: report.leftOutTests,
		leftOutParts: report.leftOutParts,
		suppressions: report.suppressions,
		advice: {
			count: report.advice.length,
			records: report.advice
		},
		stoppedLanes: report.stoppedLanes,
		marks: report.marks,
		disk: report.disk,
		bench: report.bench,
		skippedUnits: report.skipped,
		skippedByDecision: report.consultations.filter((c) => c.choice === "skip"),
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
		feedbackFailures,
		readFailures: readFailures.map((x) => ({
			label: x.label,
			reasons: x.reasons
		})),
		readUnconfirmed: readUnconfirmed.map((x) => ({
			label: x.label,
			reason: x.reason
		}))
	};
}
return await main();
