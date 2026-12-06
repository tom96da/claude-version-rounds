export const meta = {
  name: "design-round@tom96da",
  description:
    "Started by the skill /version-rounds:design <version>, which builds the input object; do not run this directly. Design round of one version: write designs, measure their claims, review each design on its own schedule (Sonnet, Sonnet, Opus, Sonnet, Fable whole review, then Sonnet) that repeats only for accepted and fixed production findings, cap of 8 rounds per design; a decision agent decides every question and only an impossible feature reaches the user",
  phases: [
    { title: "Write" },
    { title: "Measure" },
    { title: "Reconcile" },
    { title: "Review" },
    { title: "Fix" },
    { title: "Units" },
    { title: "Whole review" },
    { title: "Advise" },
    { title: "Decide" },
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
	return `\nIn "reads", list every file you read, each with a quote of one line from the second half of the file (for a file read in part, give "part" as "start-end" or several such ranges joined by commas, and quote from the second half of those lines). It holds at least the reading list of this prompt: ${entries.map((f) => f.part ? `${f.file} lines ${f.part}` : f.file).join(", ")}. A script checks the quotes against the files.`;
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
async function call$1(model, prompt, opts, tail = "") {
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

// src/core/fan.ts
async function fan(thunks) {
	const failed = /* @__PURE__ */ new Map();
	const out = await parallel(thunks.map((f, i) => async () => {
		try {
			return await f();
		} catch (e) {
			failed.set(i, e);
			return;
		}
	}));
	if (failed.size) throw failed.get(Math.min(...failed.keys()));
	return out;
}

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

// src/design/input.ts
if (typeof args !== "object" || args === null || Array.isArray(args)) throw new Error(`this workflow is started by the skill: run /version-rounds:design <version>, which builds the input object (got ${args === void 0 ? "no args" : Array.isArray(args) ? "an array" : args === null ? "null" : typeof args})`);
const input = args;

// src/design/config.ts
if (!input || !input.version || !Array.isArray(input.designs) || !input.units) throw new Error("args needs {version, decisions, designs, units}: the skill design reads designs.json and passes it");
for (const k of [
	"root",
	"outDir",
	"flowDir",
	"toolsDir"
]) if (typeof input[k] !== "string" || !input[k]) throw new Error(`args.${k} is required (designs.json carries it)`);
if (typeof input.goal !== "string" || !input.goal) throw new Error("args.goal is required: the one file of the round that states the common goal, with a chapter for each design");
const REPO = input.root;
const DIR = inRoot(REPO, input.outDir);
const FLOW = inRoot(REPO, input.flowDir);
const GOAL = inRoot(REPO, input.goal);
const TOOLS = inRoot(REPO, input.toolsDir);
const LEDGER = `${DIR}/DECISIONS.md`;
const UNITS_JSON = `${DIR}/units.json`;
if (typeof input.nonce !== "string" || !input.nonce) throw new Error("args.nonce is required: the skill puts a random nonce of the run into the input");
setReadCheck(REPO, `${TOOLS}/check-reads.mjs`, input.nonce);
setLedger({
	tool: `${TOOLS}/verify-basis.mjs`,
	root: REPO,
	file: LEDGER
});
setFeedback(REPO, DIR);
for (const d of input.designs) if (typeof d.chapter !== "string" || !d.chapter) throw new Error(`design ${d.letter} needs a "chapter": its chapter in the goal file`);
function chapterText(letter) {
	const c = [...input.designs, input.units].find((d) => d.letter === letter)?.chapter;
	return c ? ` The chapter of this design is "${c}".` : "";
}
if (!input.project || !Array.isArray(input.project.askKinds?.design) || !input.project.askKinds.design.length) throw new Error("args.project.askKinds.design needs the kinds of fact a designer may ask the adviser for: designs.json names the project file in projectFile");
const LIMITS = readLimits(input, input.project);
setLimits(LIMITS);
setUsageWatch(`${TOOLS}/usage-watch.mjs`, readUsageThreshold(input, input.project), readUsageThreshold(input, input.project, "usageWeekThreshold"));
const PLAN_LIMITS = ["planMaxAgents", "planMaxExec"].map((k, i) => {
	const v = field(input, k) ?? field(input.project, k) ?? [LIMITS.maxAgents, LIMITS.maxExec][i];
	if (!Number.isInteger(v) || v < 1) throw new Error(`${k} is a whole number of at least 1 (the input or the project file sets it)`);
	return v;
});
setExecRoles(["measurer"]);
const ASK_KINDS = input.project.askKinds.design;
if (!input.rules || !input.rules.roles || !Array.isArray(input.rules.roles.decider) || !input.rules.roles.decider.length) throw new Error("args.rules.roles.decider needs the project rules of the decision agent (see roles/decider.md); designs.json carries it");
if (!Array.isArray(input.rules.roles.writer) || !input.rules.roles.writer.length) throw new Error("args.rules.roles.writer needs the project rules of the writer (see roles/writer.md); designs.json carries it");
for (const role of ["reviewer", "wholeReviewer"]) if (!Array.isArray(input.rules.roles[role]) || !input.rules.roles[role].length) throw new Error(`args.rules.roles.${role} needs the project rules of the ${role} (see roles/); designs.json carries it`);
if (input.skipMeasure !== true && (!Array.isArray(input.rules.roles.measurer) || !input.rules.roles.measurer.length)) throw new Error("args.rules.roles.measurer needs the project rules of the measurer (see roles/measurer.md); designs.json carries it");
if (!Array.isArray(input.rules.roles.adviser) || !input.rules.roles.adviser.length) throw new Error("args.rules.roles.adviser needs the project rules of the adviser (see roles/adviser.md); designs.json carries it");
if (!Array.isArray(input.rules.roles.unitsWriter) || !input.rules.roles.unitsWriter.length) throw new Error("args.rules.roles.unitsWriter needs the project rules of the units writer (see roles/units-writer.md); designs.json carries it");
function rulesOf(files) {
	return (Array.isArray(files) ? files : []).map((p) => inRoot(REPO, p));
}
const COMMON_RULES = rulesOf(input.rules.common);
const DECIDER_RULES = [...COMMON_RULES, ...rulesOf(input.rules.roles.decider)];
const WRITER_RULES = [...COMMON_RULES, ...rulesOf(input.rules.roles.writer)];
const FIXER_RULES = [...COMMON_RULES, ...rulesOf(input.rules.roles.fixer)];
const MEASURER_RULES = [...COMMON_RULES, ...rulesOf(input.rules.roles.measurer)];
const ADVISER_RULES = [...COMMON_RULES, ...rulesOf(input.rules.roles.adviser)];
const UNITS_RULES = [...COMMON_RULES, ...rulesOf(input.rules.roles.unitsWriter)];
const RECONCILER_RULES = [...COMMON_RULES, ...rulesOf(input.rules.roles.reconciler)];
const REVIEWER_RULES = [...COMMON_RULES, ...rulesOf(input.rules.roles.reviewer)];
const WHOLE_RULES = [...COMMON_RULES, ...rulesOf(input.rules.roles.wholeReviewer)];
const U = input.units.letter;
const SKIP_WRITE = input.skipWrite === true;
const SKIP_MEASURE = input.skipMeasure === true;
const ENVIRONMENTS = Array.isArray(input.environments) ? input.environments : [];
const environmentsText = ENVIRONMENTS.length ? ` The environments: ${ENVIRONMENTS.join(", ")}.` : "";
const MEASURE_LOOP_MAX = Number.isInteger(input.measureLoopMax) && (input.measureLoopMax ?? 0) > 0 ? input.measureLoopMax ?? null : null;
const RECONCILER_MODEL = input.reconcilerModel === "opus" || input.reconcilerModel === "sonnet" ? input.reconcilerModel : "sonnet";

// src/design/advice.ts
const adviceLog = [];
const adviceSeq = {};
function appendAdvice(entry) {
	return oneFile(() => run("haiku", `Work in ${REPO}. Read only, except the one file you append to. Append one entry to ${DIR}/ADVICE.md (create it when it does not exist): the next id (A1, A2, ... after the last one in the file), then these fields, each on its own line: design, asker, kind, model, question, advice, basis. Edit nothing else and run no git command.
Entry: ${JSON.stringify(entry)}
Final reply: ok.`, {
		label: `advicelog ${entry.design} ${entry.n}`,
		role: "runner",
		phase: "Advise",
		schema: {
			type: "object",
			properties: { ok: { type: "boolean" } },
			required: ["ok"]
		}
	}));
}
function advise(letter, who, kind, question, context) {
	const n = adviceSeq[letter] = (adviceSeq[letter] || 0) + 1;
	return advise$1({
		asker: who,
		question,
		ask: (model) => call$1(model, `Work in ${REPO}. You are the adviser of the design round of ${input.version}.
Read ${FLOW}/roles/common.md and ${FLOW}/roles/adviser.md whole, then the project rules of your role: ${ADVISER_RULES.join(", ")}.
The goal of the round is in ${GOAL}: read it whole.${chapterText(letter)} ${input.decisions || "The decisions of " + DIR + "/PLAN.md"} are FINAL.
Kind: ${kind}. Who asks: ${who}. Question: ${question}
Context: ${context || ""}
Follow the active entries of the user's feedback in ${feedbackOf(letter)}.
Final reply: the schema.`, {
			label: `ask ${letter} ${n}`,
			role: "adviser",
			schema: ADVICE_SCHEMA,
			agentType: "Explore",
			scope: letter,
			reads: [
				`${FLOW}/roles/common.md`,
				`${FLOW}/roles/adviser.md`,
				...ADVISER_RULES,
				GOAL,
				feedbackOf(letter)
			].map((file) => ({ file }))
		}),
		record: (model, answer) => {
			const entry = {
				who,
				design: letter,
				kind,
				model,
				question,
				...answer
			};
			adviceLog.push(entry);
			return appendAdvice({
				...entry,
				asker: who,
				n
			});
		}
	});
}

// src/design/asks.ts
const ASK_TEXT = `\nWhen you are stuck on a fact that can be read but you could not find it, put it in "asks" (the kind, one of ${ASK_KINDS.map((k) => `"${k}"`).join(", ")}, the question and the context) and stop: an adviser reads it and you are started again with its advice.`;
async function call(model, prompt, opts) {
	const base = /^(write \S+|fix \S+ r\d+)/.exec(opts.label)?.[1] ?? opts.label;
	const fb = feedbackOf(opts.letter);
	const reads = [...opts.reads, { file: fb }];
	const once = (text, label) => call$1(model, `${text}\nFollow the active entries of the user's feedback in ${fb}.`, {
		...opts,
		reads,
		label,
		scope: opts.letter
	}, opts.asks ? ASK_TEXT : "");
	let merged = null;
	const res = await askLoop({
		ask: async (answers, round) => {
			const next = round === 0 ? await once(prompt, opts.label) : await once(`${prompt}\nThe adviser answered your asks (it decides nothing; you decide what the design says): ${JSON.stringify(answers)}\nContinue your task with this advice and reply with the full schema.`, `${base} asked`);
			if (next === null) return null;
			const prev = merged;
			merged = prev === null ? next : {
				...next,
				resolutions: [...list(prev, "resolutions"), ...list(next, "resolutions")],
				openQuestions: [...list(prev, "openQuestions"), ...list(next, "openQuestions")],
				rejected: [...list(prev, "rejected"), ...list(next, "rejected")]
			};
			return merged;
		},
		asks: (out) => !!opts.asks && count(out, "asks") > 0,
		serve: async (out) => {
			const answers = [];
			for (const a of list(out, "asks")) {
				const ad = await advise(opts.letter, `designer ${opts.letter}`, a.kind, a.question, a.context);
				answers.push({
					question: a.question,
					advice: ad ? ad.advice : "the adviser gave no answer",
					basis: ad ? ad.basis : ""
				});
			}
			return answers;
		},
		max: LIMITS.maxAskRounds
	});
	if (res.limited) log(`${opts.label}: the asks after ${LIMITS.maxAskRounds} rounds of advice are not served`);
	return res.out ?? res.last;
}

// src/design/schemas.ts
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
const DESIGN_FIELD = {
	type: "string",
	description: "the letter of the design that must change (default: the reviewed design), U for the units, or \"plan\""
};
const FINDING = {
	type: "object",
	properties: {
		content: STR,
		evidence: STR,
		design: DESIGN_FIELD
	},
	required: ["content", "evidence"]
};
const SCORE = {
	type: "number",
	minimum: 1,
	maximum: 10,
	description: "frequency times severity, 1 to 10, by the anchors of the prompt"
};
const SCORED = {
	type: "object",
	properties: {
		content: STR,
		evidence: STR,
		design: DESIGN_FIELD,
		kind: { enum: ["finding", "suggestion"] },
		effect: {
			type: "string",
			description: "for a suggestion: the expected effect"
		},
		score: SCORE,
		scoreReason: STR
	},
	required: [
		"content",
		"evidence",
		"kind",
		"score",
		"scoreReason"
	]
};
const WRITE_SCHEMA = {
	type: "object",
	properties: {
		file: STR,
		openQuestions: {
			type: "array",
			items: {
				type: "object",
				properties: {
					title: STR,
					recommendation: STR
				},
				required: ["title"]
			}
		},
		measureRequests: { type: "number" },
		rejected: {
			type: "array",
			items: {
				type: "object",
				properties: {
					finding: STR,
					evidence: STR
				},
				required: ["finding", "evidence"]
			}
		},
		asks: ASKS
	},
	required: ["file", "openQuestions"]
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
			items: FINDING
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
const WHOLE_SCHEMA = {
	type: "object",
	properties: {
		report: STR,
		production: {
			type: "array",
			items: {
				...SCORED,
				required: [...SCORED.required, "design"]
			}
		},
		other: {
			type: "array",
			items: {
				...FINDING,
				required: [...FINDING.required, "design"]
			}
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
	...WRITE_SCHEMA,
	properties: {
		...WRITE_SCHEMA.properties,
		resolutions: {
			type: "array",
			items: {
				type: "object",
				properties: {
					id: STR,
					resolution: { enum: ["fixed", "rejected"] },
					evidence: {
						type: "string",
						minLength: 1
					}
				},
				required: [
					"id",
					"resolution",
					"evidence"
				]
			}
		}
	},
	required: [...WRITE_SCHEMA.required, "resolutions"]
};
const MEASURE_SCHEMA = {
	type: "object",
	properties: {
		answered: { type: "number" },
		resultFile: STR,
		notMeasured: {
			type: "array",
			items: {
				type: "object",
				properties: {
					id: STR,
					why: STR,
					handout: { type: "boolean" }
				},
				required: [
					"id",
					"why",
					"handout"
				]
			}
		}
	},
	required: ["answered", "notMeasured"]
};
const APPLY_MEASURE_SCHEMA = {
	...WRITE_SCHEMA,
	properties: {
		...WRITE_SCHEMA.properties,
		changed: {
			type: "array",
			items: { enum: [
				"testViewpoints",
				"specification",
				"approach"
			] },
			description: "the elements of the design that the results changed; empty when they only confirm claims"
		}
	},
	required: [...WRITE_SCHEMA.required, "changed"]
};
const RECONCILE_SCHEMA = {
	type: "object",
	properties: { items: {
		type: "array",
		items: {
			type: "object",
			properties: {
				name: STR,
				definedIn: STRS,
				neededBy: STRS,
				ownerProposal: STR,
				reason: STR
			},
			required: [
				"name",
				"definedIn",
				"neededBy",
				"ownerProposal",
				"reason"
			]
		}
	} },
	required: ["items"]
};
const DECIDE_SCHEMA = {
	type: "object",
	properties: {
		outcome: DECIDE_FIELDS.outcome,
		adviceRequest: DECIDE_FIELDS.adviceRequest,
		measureRequests: DECIDE_FIELDS.measureRequests,
		decision: DECIDE_FIELDS.decision,
		basis: DECIDE_FIELDS.basis,
		citations: DECIDE_FIELDS.citations,
		measurements: DECIDE_FIELDS.measurements,
		provisional: DECIDE_FIELDS.provisional,
		importantKind: DECIDE_FIELDS.importantKind,
		questionKind: DECIDE_FIELDS.questionKind,
		approval: DECIDE_FIELDS.approval,
		options: DECIDE_FIELDS.options,
		proposedStandard: DECIDE_FIELDS.proposedStandard,
		ledger: DECIDE_FIELDS.ledger,
		designs: {
			type: "array",
			items: STR,
			description: "the letters of the designs whose fixer applies the decision (for impossible: the design and every design that depends on the feature)"
		}
	},
	required: [
		"outcome",
		"decision",
		"basis",
		"citations",
		"measurements",
		"provisional",
		"importantKind",
		"questionKind",
		"approval",
		"options",
		"proposedStandard",
		"designs",
		"measureRequests"
	]
};
const DECIDE_LAST = decideLast(DECIDE_SCHEMA);

// src/design/state.ts
const states = [];
const handout = [];
const unmeasurable = [];
function newState(d) {
	return {
		letter: d.letter,
		file: d.file,
		model: d.model,
		d,
		written: false,
		round: 0,
		inbox: {
			findings: [],
			reports: [],
			decisions: []
		},
		reviews: 0,
		lastReviewed: 0,
		secondOpus: false,
		reviewDue: false,
		dirty: false,
		unsettled: null,
		history: [],
		openQuestions: [],
		asked: {},
		failures: [],
		failed: [],
		capDecided: false,
		rejected: [],
		disputed: [],
		unclassified: [],
		previous: [],
		unmeasured: []
	};
}
function absorb(st, out) {
	if (!out) return;
	st.dirty = true;
	if (out.openQuestions) st.openQuestions.push(...out.openQuestions);
	if (out.rejected) st.rejected.push(...out.rejected);
}
function pending(st) {
	return st.previous.some((f) => isHeavy(f) && (f.resolution === "fixed" || f.resolution === "unclassified"));
}
function leftOf(st) {
	return st.previous.filter((f) => isHeavy(f) && f.resolution !== "rejected");
}
function fail(st, label) {
	const what = `the agent of "${label}" gave no answer after one retry`;
	st.unsettled ||= what;
	st.failed.push(label);
	st.failures.push({
		what,
		apply: !label.endsWith(" decisions")
	});
}
function live() {
	return states.filter((s) => s.written);
}
function idle(st, r) {
	return r > 8 || r > 5 && !st.secondOpus && !st.reviewDue && !pending(st);
}
function hasInbox(st) {
	return st.inbox.findings.length > 0 || st.inbox.decisions.length > 0 || st.inbox.reports.length > 0;
}

// src/design/wait.ts
let active = 0;
const parked = /* @__PURE__ */ new Map();
function releaseWhenQuiet() {
	if (active > 0) return;
	for (const [letter, go] of parked) {
		parked.delete(letter);
		go(false);
	}
}
function startLane() {
	active++;
}
function endLane() {
	active--;
	releaseWhenQuiet();
}
function park(st) {
	if (hasInbox(st)) return Promise.resolve(true);
	return new Promise((go) => {
		parked.set(st.letter, go);
		active--;
		releaseWhenQuiet();
	});
}
function news(st) {
	const go = parked.get(st.letter);
	if (!go) return;
	parked.delete(st.letter);
	active++;
	go(true);
}
function barrier(members, work) {
	const waiting = new Set(members);
	let started = false;
	let done = () => {};
	const result = new Promise((r) => done = r);
	const check = () => {
		if (waiting.size || started) return;
		started = true;
		work().then(done, (e) => {
			log(`the work at a meeting point of the lanes failed: ${String(e)}`);
			done(null);
		});
	};
	return {
		arrive: (letter) => {
			waiting.delete(letter);
			check();
			return result;
		},
		leave: (letter) => {
			waiting.delete(letter);
			check();
		}
	};
}

// src/design/fix.ts
const unrouted = [];
function fixPrompt(d, reports, findings) {
	return `Work in ${REPO}. You are the fixer of ${DIR}/${d.file} (letter ${d.letter}).
Read ${FLOW}/roles/common.md and ${FLOW}/roles/fixer.md whole${FIXER_RULES.length ? `, then the project rules of your role: ${FIXER_RULES.join(", ")}` : ""}.
The goal of the round is in ${GOAL}: read it whole.${chapterText(d.letter)} ${input.decisions || "The decisions of " + DIR + "/PLAN.md"} are FINAL.
Case: after a review. Read the design and ${reports.join(", ")} whole.
The findings your design must answer, with their ids: ${JSON.stringify(findings)}${d.letter === U ? ` Also edit ${UNITS_JSON} and keep it equal to the units file.` : ""}
Final reply: the schema.`;
}
function classifyPrompt(d, reports, findings) {
	return `Work in ${REPO}. You are the fixer of ${DIR}/${d.file} (letter ${d.letter}).
Read ${FLOW}/roles/common.md and ${FLOW}/roles/fixer.md whole${FIXER_RULES.length ? `, then the project rules of your role: ${FIXER_RULES.join(", ")}` : ""}.
The goal of the round is in ${GOAL}: read it whole.${chapterText(d.letter)} ${input.decisions || "The decisions of " + DIR + "/PLAN.md"} are FINAL.
Case: when your reply left findings without a resolution. Read the design and ${reports.join(", ")} whole.
Your last reply gave no resolution for these findings: ${JSON.stringify(findings)}${d.letter === U ? ` Also edit ${UNITS_JSON} and keep it equal to the units file.` : ""}
Final reply: the schema.`;
}
async function fixCall(st, label, prompt, items, reports) {
	const reads = [
		`${FLOW}/roles/common.md`,
		`${FLOW}/roles/fixer.md`,
		...FIXER_RULES,
		GOAL,
		`${DIR}/${st.file}`,
		...reports
	].map((file) => ({ file }));
	const opts = {
		role: "fixer",
		schema: FIX_SCHEMA,
		letter: st.letter,
		reads,
		asks: true
	};
	const out = await call(st.model, prompt, {
		...opts,
		label
	});
	if (!out) fail(st, label);
	absorb(st, out);
	const resolved = /* @__PURE__ */ new Map();
	const take = (o) => {
		for (const r of o && o.resolutions || []) if ((r.resolution === "fixed" || r.resolution === "rejected") && r.evidence && !resolved.has(r.id)) resolved.set(r.id, r);
	};
	take(out);
	const missing = items.filter((f) => !resolved.has(f.id));
	if (missing.length) {
		const again = await call(st.model, classifyPrompt(st.d, reports, missing), {
			...opts,
			label: `${label} classify`
		});
		absorb(st, again);
		take(again);
	}
	return resolved;
}
function route(res) {
	const touched = /* @__PURE__ */ new Set();
	for (const f of res.findings) {
		const st = live().find((s) => s.letter === f.design);
		if (!st) {
			unrouted.push({
				report: res.report,
				...f
			});
			continue;
		}
		st.inbox.findings.push(f);
		if (!st.inbox.reports.includes(res.report)) st.inbox.reports.push(res.report);
		touched.add(st);
	}
	if (res.own && !res.own.inbox.reports.includes(res.report)) {
		res.own.inbox.reports.push(res.report);
		touched.add(res.own);
	}
	for (const st of touched) news(st);
}
async function fixInbox(st) {
	if (!st.inbox.findings.length && !st.inbox.reports.length) return;
	const findings = st.inbox.findings.splice(0);
	const reports = st.inbox.reports.splice(0);
	const resolved = await fixCall(st, `fix ${st.letter} r${st.round}`, fixPrompt(st.d, reports, findings), findings, reports);
	for (const f of findings) {
		const res = resolved.get(f.id);
		if (!res) st.unclassified.push({
			round: st.round,
			id: f.id,
			content: f.content,
			score: f.score
		});
		else if (res.resolution === "rejected") st.rejected.push({
			finding: f.content,
			evidence: res.evidence
		});
		st.previous.push({
			...f,
			resolution: res ? res.resolution : "unclassified",
			resolutionEvidence: res ? res.evidence : void 0
		});
	}
}

// src/design/measure.ts
const wholeUnmeasured = [];
const seenUnmeasurable = /* @__PURE__ */ new Set();
const gateSeq = {};
const measurerHead = `Work in ${REPO}. You are the measurer of the round.
Read ${FLOW}/roles/common.md and ${FLOW}/roles/measurer.md whole, then the project rules of your role: ${MEASURER_RULES.join(", ")}.
The goal of the round is in ${GOAL}: read it whole.`;
const measurerReads = [
	`${FLOW}/roles/common.md`,
	`${FLOW}/roles/measurer.md`,
	...MEASURER_RULES,
	GOAL
].map((file) => ({ file }));
function measurePrompt$1(d, tag) {
	return `${measurerHead}
Case: a measurement pass for design ${d.letter}. Its requests are in ${DIR}/measure-requests-${d.letter}.md. Write the answers to ${DIR}/measure-results-${tag}-${d.letter}.md.${environmentsText}
Final reply: the schema.`;
}
function applyMeasurePrompt(d, file) {
	return `Work in ${REPO}. You are the fixer of ${DIR}/${d.file} (letter ${d.letter}).
Read ${FLOW}/roles/common.md and ${FLOW}/roles/fixer.md whole${FIXER_RULES.length ? `, then the project rules of your role: ${FIXER_RULES.join(", ")}` : ""}.
The goal of the round is in ${GOAL}: read it whole.${chapterText(d.letter)} ${input.decisions || "The decisions of " + DIR + "/PLAN.md"} are FINAL.
Case: measured results. Read the design and ${file} whole.
Final reply: the schema.`;
}
async function measureOne(st) {
	if (SKIP_MEASURE || st.letter === U || !st.dirty) return false;
	let progress = false;
	for (let pass = 1; MEASURE_LOOP_MAX === null || pass <= MEASURE_LOOP_MAX; pass++) {
		st.dirty = false;
		const tag = `g${gateSeq[st.letter] = (gateSeq[st.letter] || 0) + 1}`;
		const m = await call("measure", measurePrompt$1(st.d, tag), {
			label: `measure ${st.letter} ${tag}`,
			role: "measurer",
			schema: MEASURE_SCHEMA,
			letter: st.letter,
			reads: measurerReads
		});
		if (!m) {
			fail(st, `measure ${st.letter} ${tag}`);
			break;
		}
		for (const x of m.notMeasured) {
			const key = `${st.letter}:${x.id}`;
			if (seenUnmeasurable.has(key)) continue;
			seenUnmeasurable.add(key);
			unmeasurable.push({
				letter: st.letter,
				id: x.id,
				why: x.why
			});
			if (x.handout) handout.push({
				design: st.letter,
				id: x.id,
				why: x.why
			});
			progress = true;
		}
		if (!(m.answered > 0 && m.resultFile)) break;
		progress = true;
		const fixed = await call(st.model, applyMeasurePrompt(st.d, m.resultFile), {
			label: `apply measure ${st.letter} ${tag}`,
			role: "fixer",
			schema: APPLY_MEASURE_SCHEMA,
			letter: st.letter,
			reads: [
				`${FLOW}/roles/common.md`,
				`${FLOW}/roles/fixer.md`,
				...FIXER_RULES,
				GOAL,
				`${DIR}/${st.file}`,
				m.resultFile
			].map((file) => ({ file })),
			asks: true
		});
		if (!fixed) {
			fail(st, `apply measure ${st.letter} ${tag}`);
			break;
		}
		absorb(st, fixed);
		if ((fixed.changed || []).some((x) => x === "specification" || x === "approach")) st.reviewDue = true;
	}
	return progress;
}
async function handoutPass() {
	if (handout.length && !SKIP_MEASURE) {
		phase("Measure");
		await call("measure", `${measurerHead}
Case: the handout. Write ${DIR}/measure-handout.md. The requests: ${JSON.stringify(handout)}. The recipient writes the results of design <letter> to ${DIR}/measure-results-handout-<letter>.md. The code of a request is in ${DIR}/measure-requests-<letter>.md.
Final reply: the schema.`, {
			label: "handout",
			role: "measurer",
			letter: "whole",
			schema: {
				type: "object",
				properties: { file: { type: "string" } },
				required: ["file"]
			},
			reads: measurerReads
		});
	}
}

// src/design/reconcile.ts
const sharedQ = [];
const reconcileReport = {
	ran: false,
	failed: false,
	items: []
};
async function reconcile() {
	const designs = live().filter((s) => s.letter !== U);
	if (designs.length < 2) return;
	phase("Reconcile");
	reconcileReport.ran = true;
	await copyFor("whole", "Reconcile");
	const files = designs.map((s) => `${DIR}/${s.file}`);
	const r = await call(RECONCILER_MODEL, `Work in ${REPO}. You are the reconciler of the design round of ${input.version}.
Read ${FLOW}/roles/common.md and ${FLOW}/roles/reconciler.md whole, then the project rules of your role: ${RECONCILER_RULES.join(", ")}.
The goal of the round is in ${GOAL}: read it whole. ${input.decisions || "The decisions of " + DIR + "/PLAN.md"} are FINAL.
The design files: ${files.join(", ")}.
Final reply: the schema.`, {
		label: "reconcile",
		role: "reconciler",
		schema: RECONCILE_SCHEMA,
		letter: "whole",
		owners: designs.map((s) => s.letter),
		reads: [
			`${FLOW}/roles/common.md`,
			`${FLOW}/roles/reconciler.md`,
			...RECONCILER_RULES,
			GOAL,
			...files
		].map((file) => ({ file }))
	});
	if (!r) {
		reconcileReport.failed = true;
		return;
	}
	for (const it of r.items) {
		reconcileReport.items.push(it);
		sharedQ.push(it);
	}
}

// src/design/units.ts
const UNITS_HEAD = `Work in ${REPO}. You are the units writer of the design round of ${input.version}.
Read ${FLOW}/roles/common.md and ${FLOW}/roles/units-writer.md whole, then the project rules of your role: ${UNITS_RULES.join(", ")}.
${input.decisions || "The decisions of " + DIR + "/PLAN.md"} are FINAL.
The implementation round is expected to run about ${PLAN_LIMITS[0]} agents at once, ${PLAN_LIMITS[1]} of them running code. This is a hint for the size of the useful parallelism, not a target: plan the parallelism that the dependencies allow, whatever these numbers are.`;
function unitsReads(...files) {
	return [
		`${FLOW}/roles/common.md`,
		`${FLOW}/roles/units-writer.md`,
		...UNITS_RULES,
		GOAL,
		...files
	].map((file) => ({ file }));
}
const UNITS_JSON_SPEC = `${UNITS_JSON} is the copy of the units file for the script of the implementation round. It holds exactly the units of ${DIR}/${input.units.file} and is changed together with it. Its shape:
{ "version": "<version>", "sharedFiles": ["paths that two units that can run at the same time edit"],
  "prs": [ { "id": "PR1", "branch": "feature/<what>", "units": ["A-1", "A-2"], "overLimit": "the reason (only for a PR over the limit)" } ],
  "units": [ { "id": "A-1", "design": "${DIR}/A-x.md", "section": "4", "model": "sonnet" or "haiku", "lane": "WA", "branch": "<name> (optional: a fork branch inside the lane)", "needs": ["ids whose code this unit needs"], "after": ["ids that should finish first without a code need (optional)"], "kind": "commit" or "measure" or "task", "title": "the commit title", "files": ["every path the unit touches"], "checks": ["commands that belong to the unit alone"], "measureRequests": ["ids answered before the unit starts"] } ] }
"design" is the path of the design file and "section" the section number to read, never the text of the design. Units of one lane run in the order of the list. The units of one "branch" name in a lane form a chain beside the lane; the first unit whose "needs" names a unit of the branch is the join. The check is: node ${TOOLS}/check-units.mjs ${UNITS_JSON} (it prints {ok, errors, warnings}).`;
function designFiles() {
	return live().filter((s) => s.letter !== U).map((s) => `${DIR}/${s.file}`);
}
function unitsPrompt(d, unrouted) {
	return `${UNITS_HEAD}
You write ${DIR}/${d.file} (letter ${d.letter}): ${d.scope}. The goal of the round is in ${GOAL}: read it whole.${chapterText(d.letter)} The design files of the round: ${designFiles().join(", ")}. The units file of the previous version is the model of the layout.
${UNITS_JSON_SPEC}
${unrouted.length ? `The reviews before you named the units in these findings; take them into account: ${JSON.stringify(unrouted)}` : ""}
Create only ${DIR}/${d.file} and ${UNITS_JSON}.
Final reply: the schema (measurement requests 0).`;
}
let unitsTried = false;
async function writeUnits() {
	const unitsState = newState(input.units);
	const forU = unrouted.filter((f) => f.design === U);
	const w = await call(input.units.model, unitsPrompt(input.units, forU), {
		label: `write ${U}`,
		role: "units-writer",
		schema: WRITE_SCHEMA,
		letter: U,
		reads: unitsReads(...designFiles()),
		asks: true
	});
	if (!w) fail(unitsState, `write ${U}`);
	else {
		absorb(unitsState, w);
		unitsState.written = true;
		for (const f of forU) unrouted.splice(unrouted.indexOf(f), 1);
	}
	states.push(unitsState);
	unitsTried = true;
}
async function checkUnits() {
	let unitsCheck = null;
	for (let i = 1; i <= 3; i++) {
		phase("Units");
		unitsCheck = await runTool(`check units.json ${i}`, `node ${TOOLS}/check-units.mjs ${UNITS_JSON} ${REPO}`, UNITS_TOOL_SCHEMA, "Units");
		if (!unitsCheck || unitsCheck.ok || i === 3) break;
		await call(input.units.model, `${UNITS_HEAD}
You fix ${UNITS_JSON} and, where the cause is there, ${DIR}/${input.units.file}. The goal of the round is in ${GOAL}: read it whole.${chapterText(U)} The check of the table printed these errors:
${unitsCheck.errors.map((e) => "- " + e).join("\n")}
${UNITS_JSON_SPEC}
Edit only those two files. Keep them equal. Final reply: the schema.`, {
			label: `fix units.json ${i}`,
			role: "units-writer",
			schema: WRITE_SCHEMA,
			letter: U,
			reads: unitsReads(UNITS_JSON, `${DIR}/${input.units.file}`),
			asks: true
		});
	}
	if (unitsCheck && (unitsCheck.warnings || []).filter((w) => SHARED_WARNING.test(w)).length > 10) {
		const byFile = /* @__PURE__ */ new Map();
		for (const w of unitsCheck.warnings || []) {
			const m = SHARED_WARNING.exec(w);
			if (!m) continue;
			const e = byFile.get(m[3]) || {
				file: m[3],
				count: 0,
				units: []
			};
			e.count++;
			for (const id of [m[1], m[2]]) if (!e.units.includes(id)) e.units.push(id);
			byFile.set(m[3], e);
		}
		unitsCheck = {
			...unitsCheck,
			warningsByFile: [...byFile.values()]
		};
	}
	return unitsCheck;
}
const SHARED_WARNING = /^(\S+) and (\S+) both touch the shared file (.+)$/;

// src/design/decide.ts
const decisions = [];
const impossible = [];
const reportAfterwards = [];
const unmeasured = /* @__PURE__ */ new Map();
const DECIDER_READS = [
	`${FLOW}/roles/common.md`,
	`${FLOW}/roles/decider.md`,
	...DECIDER_RULES
];
function decidePrompt(q, extra, earlier) {
	return `Work in ${REPO}. You are the decision agent of the design round of ${input.version}.
Read ${FLOW}/roles/common.md and ${FLOW}/roles/decider.md whole, then the project rules of your role: ${DECIDER_RULES.join(", ")}.
The files of this version are ${DIR}/PLAN.md, the design files of ${DIR} and the decision record ${LEDGER}. ${input.decisions || "The decisions of " + DIR + "/PLAN.md"} are FINAL.
Question from design ${q.letter} (${q.kind}): ${q.question}
The goal of the round is in ${GOAL}: read it whole.${chapterText(q.letter)}
${q.context ? "Context: " + q.context : ""}
${earlier.length ? "Decisions already taken for design " + q.letter + " (when the question is the same one, give the same answer): " + JSON.stringify(earlier) : ""}
${extra || ""}${searchText(DIR)}
${SKIP_MEASURE ? "Measuring is off in this run, so a request for a measurement is answered without the result and you decide provisionally." : "A request for a measurement is run now and you are asked again with the result."} Name the kind of the question in "questionKind".
${appendText(`design ${q.letter} (${q.kind})`, q.question).slice(1)}
Final reply: the schema.`;
}
function measurePrompt(q, requests, n) {
	return `${measurerHead}
Case: requests of the decision agent for design ${q.letter}. The requests: ${JSON.stringify(requests)}. The measure-requests file is ${DIR}/measure-requests-${q.letter}.md. Write the answers to ${DIR}/measure-results-decide${n}-${q.letter}.md.${environmentsText}
${searchText(DIR).slice(1)}
Final reply: the schema.`;
}
function applyPrompt(d, items) {
	return `Work in ${REPO}. You are the fixer of ${DIR}/${d.file} (letter ${d.letter}).
Read ${FLOW}/roles/common.md and ${FLOW}/roles/fixer.md whole${FIXER_RULES.length ? `, then the project rules of your role: ${FIXER_RULES.join(", ")}` : ""}.
The goal of the round is in ${GOAL}: read it whole.${chapterText(d.letter)} ${input.decisions || "The decisions of " + DIR + "/PLAN.md"} are FINAL.
Case: decisions of the decision agent. Read the design and ${LEDGER} whole.
The decisions, each with its id: ${JSON.stringify(items)}${d.letter === U ? ` Also edit ${UNITS_JSON} and keep it equal to the units file.` : ""}
Final reply: the schema.`;
}
function askDecider(model, prompt, opts) {
	return call(model, prompt, {
		...opts,
		role: "decider",
		reads: [...DECIDER_READS, GOAL].map((file) => ({ file }))
	});
}
const decide = createDecider({
	scope: (q) => q.letter,
	label: (q, n, round, suffix) => `decide ${q.letter} ${n}${round > 0 ? ` round${round + 1}` : ""}${suffix ? ` ${suffix}` : ""}`,
	ask: (model, q, o) => askDecider(model, decidePrompt(q, o.results + o.extra, o.earlier), {
		label: o.label,
		letter: q.letter,
		schema: o.last ? DECIDE_LAST : DECIDE_SCHEMA
	}),
	fableWanted: () => true,
	needsApproval: () => false,
	advise: async (q, d) => {
		const a = await advise(q.letter, `decision ${q.letter}`, "code reading", d.adviceRequest || q.question, `The question: ${q.question} ${q.context || ""}`);
		return `\nAdvice of the adviser on "${d.adviceRequest || q.question}": ${a ? a.advice + " (basis: " + a.basis + ")" : "no answer"}`;
	},
	measure: async (q, d, n) => {
		if (SKIP_MEASURE) {
			const k = qKey(q.question);
			unmeasured.set(k, [...unmeasured.get(k) || [], ...d.measureRequests || []]);
			return `\nMeasuring is off in this run: the requests ${JSON.stringify(d.measureRequests || [])} are not measured; decide provisionally without them.`;
		}
		const m = await call("measure", measurePrompt(q, d.measureRequests || [], n), {
			label: `measure ${q.letter} decide${n}`,
			role: "measurer",
			schema: MEASURE_SCHEMA,
			letter: q.letter,
			reads: measurerReads
		});
		if (m) {
			for (const x of m.notMeasured) if (x.handout && !handout.some((y) => y.design === q.letter && y.id === x.id)) handout.push({
				design: q.letter,
				id: x.id,
				why: x.why
			});
		}
		return m ? `\nMeasurement results: ${m.resultFile} (answered ${m.answered}, not measured ${JSON.stringify(m.notMeasured)})` : "\nThe measurement failed.";
	},
	fallback: {
		...NO_ANSWER,
		designs: []
	},
	from: (q) => `design ${q.letter} (${q.kind})`,
	ledgerLabel: (q, n) => `ledger ${q.letter} ${n}`,
	decisionOf: (e) => e.decision,
	toEntry: (q, d, lg) => {
		const verified = !!(lg && lg.basisVerified);
		const notMeasured = unmeasured.get(qKey(q.question)) || [];
		const noMeasure = SKIP_MEASURE && notMeasured.length > 0;
		const isImpossible = d.outcome === "impossible" && verified && !d.provisional;
		const entry = {
			id: `Q${decisions.length + 1}`,
			design: q.letter,
			kind: q.kind,
			question: q.question,
			outcome: isImpossible ? "impossible" : "decided",
			decision: d.outcome === "impossible" && !isImpossible ? `Keep the feature as the design says (decided provisionally: a claim that it is impossible did not verify: ${d.decision})` : d.decision,
			basis: d.basis,
			citations: d.citations || [],
			measurements: d.measurements || [],
			designs: d.designs && d.designs.length && (isImpossible || d.outcome !== "impossible") ? d.designs : [q.letter],
			provisional: !!d.provisional || !verified || noMeasure || q.kind === "unmeasurable",
			measureRequests: noMeasure ? notMeasured : [],
			unverified: verified ? [] : lg ? lg.unverified : ["the decision was not appended to the record"],
			importantKind: d.importantKind || "",
			questionKind: d.questionKind || "",
			approval: d.approval || "",
			options: d.options || [],
			proposedStandard: d.proposedStandard || "",
			ledger: lg ? `${LEDGER} ${lg.entry}` : null,
			reportAfterwards: []
		};
		entry.reportAfterwards = reportReasons(entry.provisional, entry);
		decisions.push(entry);
		if (isImpossible) impossible.push(entry);
		if (entry.reportAfterwards.length) reportAfterwards.push(entry);
		return entry;
	}
});
async function applyDecisions(st, ds) {
	const all = [...st.inbox.decisions.splice(0), ...ds].filter((d, i, xs) => xs.findIndex((e) => e.id === d.id) === i);
	if (!all.length) return;
	const items = all.map((d) => ({
		id: d.id,
		outcome: d.outcome,
		question: d.question,
		decision: d.decision,
		basis: d.basis,
		...d.measureRequests.length ? { measureRequests: d.measureRequests } : {}
	}));
	const resolved = await fixCall(st, `fix ${st.letter} r${st.round} decisions`, applyPrompt(st.d, items), items, [LEDGER]);
	for (const d of all) (d.applied ||= {})[st.letter] = resolved.get(d.id)?.resolution || "unclassified";
}
async function decideFor(designs, final, own) {
	const mine = new Set(designs.map((s) => s.letter));
	let any = false;
	for (;;) {
		const qs = [];
		for (const st of designs) {
			for (const q of st.openQuestions || []) {
				const k = qKey(q.title);
				if (st.asked[k]) continue;
				st.asked[k] = true;
				qs.push({
					letter: st.letter,
					kind: "question",
					question: q.title,
					context: q.recommendation ? "the asker recommends: " + q.recommendation : "",
					apply: true
				});
			}
			for (const f of st.failures.splice(0)) qs.push({
				letter: st.letter,
				kind: "failure",
				question: `${f.what}. Decide how the development of design ${st.letter} goes on without it.`,
				apply: f.apply
			});
			if (final && st.written && !st.capDecided) {
				st.capDecided = true;
				for (const f of leftOf(st)) qs.push({
					letter: st.letter,
					kind: "afterCap",
					question: `Finding ${f.id} (score ${f.score}) of design ${st.letter} is left at the cap of ${8} rounds with the resolution "${f.resolution}": ${f.content} (evidence: ${f.evidence}). Decide: accept the design as it is, or apply one more fix without a further review.`,
					apply: true
				});
			}
		}
		for (const f of unmeasurable.filter((x) => mine.has(x.letter))) {
			unmeasurable.splice(unmeasurable.indexOf(f), 1);
			qs.push({
				letter: f.letter,
				kind: "unmeasurable",
				question: `Request ${f.id} of design ${f.letter} cannot be measured here (${f.why}). Decide how design ${f.letter} goes on without the measurement.`,
				apply: true
			});
		}
		if (!own) {
			for (const it of sharedQ.splice(0)) {
				const owner = live().some((s) => s.letter === it.ownerProposal) ? it.ownerProposal : [...it.definedIn, ...it.neededBy].find((x) => live().some((s) => s.letter === x));
				if (!owner) continue;
				qs.push({
					letter: owner,
					kind: "shared",
					question: `Shared item "${it.name}": defined in ${it.definedIn.join(", ") || "no design"}, needed by ${it.neededBy.join(", ") || "no design"}. The reconciler proposes ${it.ownerProposal} as its owner (${it.reason}). Decide which design owns it and how the others refer to it, and name every design that changes in "designs".`,
					apply: true
				});
			}
			for (const f of unrouted.filter((x) => x.design !== U || unitsTried)) {
				unrouted.splice(unrouted.indexOf(f), 1);
				qs.push({
					letter: f.design,
					kind: "unrouted",
					question: `Finding ${f.id} of ${f.report} names "${f.design}", which is no written design: ${f.content} (evidence: ${f.evidence}). Decide which design changes and how, or that nothing changes.`,
					apply: true
				});
			}
		}
		if (!qs.length) return any;
		any = true;
		const toApply = /* @__PURE__ */ new Map();
		const ds = await fan(qs.map((q) => () => decide(q)));
		for (const [i, q] of qs.entries()) {
			const d = ds[i];
			if (!q.apply) continue;
			const targets = d.design === q.letter ? d.designs : [q.letter];
			for (const x of targets) {
				const st = live().find((s) => s.letter === x);
				if (!st) continue;
				if (!mine.has(x)) {
					if (!st.inbox.decisions.some((e) => e.id === d.id)) st.inbox.decisions.push(d);
					news(st);
					continue;
				}
				let dl = toApply.get(st);
				if (!dl) toApply.set(st, dl = []);
				if (!dl.some((e) => e.id === d.id)) dl.push(d);
			}
		}
		await fan([...toApply].map(([st, dl]) => () => applyDecisions(st, dl)));
	}
}
async function settle(designs, own) {
	for (let i = 1; MEASURE_LOOP_MAX === null || i <= MEASURE_LOOP_MAX; i++) {
		const measured = (await fan(designs.map((st) => () => measureOne(st)))).some(Boolean);
		const decided = await decideFor(designs, false, own);
		if (!measured && !decided) return;
	}
}

// src/design/review.ts
const wholeRuns = [];
const CRITERIA_TEXT = typeof input.criteria === "string" && input.criteria.trim() ? `For this round the definition of a finding and the score anchors of the project rules are replaced by this text: ${input.criteria}` : "";
function previousText(previous) {
	return previous.length ? `Findings of the reviews before, with the resolution of the fixer and its evidence (resolutionEvidence): ${JSON.stringify(previous)}
Return the state of every one of them in "previous" (see "Findings before" in the rules of your role).` : "";
}
function reviewPrompt(d, round, model, previous) {
	return `Work in ${REPO}. You review ${DIR}/${d.file} (letter ${d.letter}), round ${round}, as a ${model} reviewer.
Read ${FLOW}/roles/common.md and ${FLOW}/roles/reviewer.md whole, then the project rules of your role: ${REVIEWER_RULES.join(", ")}.
The goal of the round is in ${GOAL}: read it whole.${chapterText(d.letter)} ${input.decisions || "The decisions of " + DIR + "/PLAN.md"} are FINAL.${d.letter === U ? ` Also read ${UNITS_JSON} and check that it holds the same units, lanes, needs, titles and files as the units file, and run \`node ${TOOLS}/check-units.mjs ${UNITS_JSON}\`.` : ""}
${previousText(previous)}
${CRITERIA_TEXT}
Save the report to ${DIR}/reviews/round-${round}-${d.letter}.md.
Final reply: the schema (report path, production, other, previous, unmeasured).`;
}
function wholePrompt(files, report, previous) {
	return `Work in ${REPO}. You review the whole version design set once: ${files} of ${DIR}, and PLAN.md.
Read ${FLOW}/roles/common.md and ${FLOW}/roles/whole-reviewer.md whole, then the project rules of your role: ${WHOLE_RULES.join(", ")}.
The goal of the round is in ${GOAL}. ${input.decisions || "The decisions of " + DIR + "/PLAN.md"} are FINAL.
${previousText(previous)}
${CRITERIA_TEXT}
Save the report to ${report}.
Final reply: the schema.`;
}
function idsOf(rev, prefix, letter) {
	return [...rev.production.map((f) => ({
		...f,
		list: "production"
	})), ...rev.other.map((f) => ({
		...f,
		list: "other"
	}))].map((f, i) => ({
		...f,
		id: `${prefix}-${i + 1}`,
		design: f.design || letter,
		kind: f.kind || "finding"
	}));
}
function takePrevious(st, rev, r) {
	for (const p of rev.previous || []) {
		const f = st.previous.find((x) => x.id === p.id);
		if (f && p.state === "rejection-disputed") st.disputed.push({
			round: r,
			id: f.id,
			content: f.content
		});
	}
	st.previous = [];
}
function record(st, r, model, findings) {
	const own = findings.filter((f) => f.design === st.letter);
	st.reviews++;
	st.lastReviewed = r;
	st.history.push({
		round: r,
		model,
		production: own.filter((f) => f.list === "production").length,
		heavy: own.filter(isHeavy).length,
		suggestions: own.filter((f) => f.kind === "suggestion").length,
		other: own.filter((f) => f.list === "other").length
	});
}
async function reviewOne(st, r, model) {
	const rev = await call(model, reviewPrompt(st.d, r, model, st.previous), {
		label: `review ${st.letter} r${r} ${model}`,
		role: "reviewer",
		schema: REVIEW_SCHEMA,
		letter: st.letter,
		reads: [
			`${FLOW}/roles/common.md`,
			`${FLOW}/roles/reviewer.md`,
			...REVIEWER_RULES,
			GOAL,
			`${DIR}/${st.file}`
		].map((file) => ({ file }))
	});
	st.secondOpus = false;
	st.reviewDue = false;
	if (!rev) {
		fail(st, `review ${st.letter} r${r} ${model}`);
		return null;
	}
	const findings = idsOf(rev, `${st.letter}r${r}`, st.letter);
	takePrevious(st, rev, r);
	record(st, r, model, findings);
	if (r >= 3) st.unmeasured.push(...rev.unmeasured);
	if (model === "opus" && r === 3) st.secondOpus = findings.filter((f) => f.design === st.letter && f.list === "production" && isHeavy(f)).length >= 3;
	return {
		report: rev.report,
		findings,
		own: rev.unmeasured.length ? st : null
	};
}
async function reviewWhole(group) {
	const letters = group.map((s) => s.letter);
	const report = `${DIR}/reviews/whole-fable${wholeRuns.length ? "-" + letters.join("") : ""}.md`;
	const label = group.length === 1 ? `review ${letters[0]} r${group[0].round} fable` : "whole review fable";
	const files = live().map((s) => s.file).join(", ");
	const rev = await call("fable", wholePrompt(files, report, group.flatMap((s) => s.previous)), {
		label,
		role: "whole-reviewer",
		schema: WHOLE_SCHEMA,
		letter: group.length === 1 ? letters[0] : "whole",
		owners: letters,
		reads: [
			`${FLOW}/roles/common.md`,
			`${FLOW}/roles/whole-reviewer.md`,
			...WHOLE_RULES,
			`${DIR}/PLAN.md`,
			GOAL,
			...live().map((s) => `${DIR}/${s.file}`)
		].map((file) => ({ file }))
	});
	for (const st of group) {
		st.secondOpus = false;
		st.reviewDue = false;
	}
	if (!rev) {
		for (const st of group) fail(st, label);
		return null;
	}
	const findings = idsOf(rev, `whole${letters.join("")}r${5}`, "plan");
	for (const st of group) {
		takePrevious(st, rev, 5);
		record(st, 5, "fable", findings);
	}
	wholeUnmeasured.push(...rev.unmeasured);
	wholeRuns.push({
		designs: letters,
		report: rev.report,
		production: rev.production.length,
		other: rev.other.length,
		round: 5
	});
	return {
		report,
		findings,
		own: null
	};
}

// src/design/lanes.ts
function modelFor(st, r) {
	if (r === 5) return "fable";
	if (r === 3 || st.secondOpus) return "opus";
	if (r === 1 || pending(st) || st.reviewDue) return "sonnet";
	return null;
}
async function lane(st, points) {
	let waiting = false;
	try {
		await fixInbox(st);
		await applyDecisions(st, []);
		for (st.round = 1; st.round <= 8; st.round++) {
			const r = st.round;
			await copyFor(st.letter, "Review");
			if (r === 5 && points) await points.whole.arrive(st.letter);
			else {
				const model = modelFor(st, r);
				const res = !model ? null : r === 5 ? await reviewWhole([st]) : await reviewOne(st, r, model);
				if (res) route(res);
			}
			await fixInbox(st);
			await settle([st], true);
			if (r === 5 && points) await points.units.arrive(st.letter);
			if (r === 8 || !idle(st, r + 1)) continue;
			waiting = true;
			if (!await park(st)) return;
			waiting = false;
		}
	} finally {
		points?.whole.leave(st.letter);
		points?.units.leave(st.letter);
		if (!waiting) endLane();
	}
}
async function runLanes() {
	const first = live().filter((s) => s.letter !== U);
	const letters = first.map((s) => s.letter);
	const unitsLane = [];
	const startUnits = async () => {
		await copyFor(U, "Units");
		await writeUnits();
		await decideFor(states, false, false);
		const u = live().find((s) => s.letter === U);
		if (!u) return;
		startLane();
		unitsLane.push(lane(u, null));
	};
	const points = {
		whole: barrier(letters, async () => {
			await copyFor("whole", "Whole review");
			const res = await reviewWhole(live().filter((s) => letters.includes(s.letter)));
			if (res) route(res);
		}),
		units: barrier(letters, startUnits)
	};
	for (const _ of first) startLane();
	if (!first.length) await startUnits();
	await fan(first.map((st) => () => lane(st, points)));
	await Promise.all(unitsLane);
}

// src/design/main.ts
function writerPrompt(d) {
	return `Work in ${REPO}. You are the writer of ${DIR}/${d.file} (letter ${d.letter}). Scope: ${d.scope}.
Read ${FLOW}/roles/common.md and ${FLOW}/roles/writer.md whole, then the project rules of your role: ${WRITER_RULES.join(", ")}.
The goal of the round is in ${GOAL}: read it whole.${chapterText(d.letter)} ${input.decisions || "The decisions of " + DIR + "/PLAN.md"} are FINAL.${searchText(DIR)}
Final reply: the schema.`;
}
async function main() {
	startUsageWatch();
	try {
		return await round();
	} catch (e) {
		if (e instanceof UsageStop) return {
			stopped: e.message,
			version: input.version,
			designs: states.map((s) => ({
				letter: s.letter,
				file: s.file,
				written: s.written
			}))
		};
		throw e;
	}
}
async function round() {
	phase("Write");
	states.push(...(await parallel(input.designs.map((d) => async () => {
		const st = newState(d);
		await copyFor(d.letter, "Write");
		if (SKIP_WRITE) {
			st.written = true;
			st.dirty = true;
			return st;
		}
		const w = await call(d.model, writerPrompt(d), {
			label: `write ${d.letter} ${d.model}`,
			role: "writer",
			schema: WRITE_SCHEMA,
			letter: d.letter,
			reads: [
				`${FLOW}/roles/common.md`,
				`${FLOW}/roles/writer.md`,
				...WRITER_RULES,
				GOAL
			].map((file) => ({ file })),
			asks: true
		});
		if (!w) fail(st, `write ${d.letter} ${d.model}`);
		else {
			absorb(st, w);
			st.written = true;
		}
		return st;
	}))).filter((s) => s !== null));
	await fan(states.map((st) => () => settle([st], true)));
	await reconcile();
	await settle(states, false);
	await runLanes();
	await fan(live().map((st) => () => fixInbox(st)));
	await decideFor(states, true, false);
	await fan(live().map((st) => () => applyDecisions(st, [])));
	await settle(states, false);
	await handoutPass();
	const unitsCheck = await checkUnits();
	const settled = (s) => !s.unsettled && !leftOf(s).length;
	return {
		version: input.version,
		impossible: impossible.map((d) => ({
			design: d.design,
			feature: d.question,
			decision: d.decision,
			basis: d.basis,
			citations: d.citations,
			measurements: d.measurements,
			removedFrom: d.designs,
			ledger: d.ledger
		})),
		decisions,
		reportAfterwards,
		advice: {
			calls: adviceLog.length,
			entries: adviceLog
		},
		unitsJson: unitsCheck,
		wholeReview: wholeRuns[0] || null,
		wholeReviews: wholeRuns,
		unrouted,
		handout,
		feedbackFailures,
		reconcile: reconcileReport,
		unmeasuredClaims: [...states.flatMap((s) => s.unmeasured.map((c) => ({
			design: s.letter,
			claim: c
		}))), ...wholeUnmeasured.map((c) => ({
			design: "whole",
			claim: c
		}))],
		designs: states.map((s) => ({
			letter: s.letter,
			file: s.file,
			rounds: s.written ? Math.min(8, s.round) : 0,
			reviews: s.reviews,
			settled: settled(s),
			history: s.history,
			rejected: s.rejected,
			disputedRejections: s.disputed,
			unclassified: s.unclassified,
			failures: s.failed,
			readFailures: readFailures.filter((x) => x.scope === s.letter).map((x) => ({
				label: x.label,
				reasons: x.reasons
			})),
			readUnconfirmed: readUnconfirmed.filter((x) => x.scope === s.letter).map((x) => ({
				label: x.label,
				reason: x.reason
			}))
		}))
	};
}
return await main();
