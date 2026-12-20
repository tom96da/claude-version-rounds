/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

// src/tools/unit-commit.ts
let [mode, wt, branch] = process.argv.slice(2);
const errors = [];
const EMPTY = {
	record: {
		sha: "",
		subject: ""
	},
	remap: {
		units: [],
		below: ""
	},
	batch: {
		sha: "",
		units: []
	},
	verify: {
		head: "",
		below: "",
		holds: [],
		units: []
	},
	point: {
		sha: "",
		units: []
	},
	commit: {
		sha: "",
		message: "",
		headMoved: false
	},
	strip: { moved: {} }
};
const out = (o) => {
	console.log(JSON.stringify({
		ok: errors.length === 0,
		...EMPTY[mode ?? ""],
		...o,
		errors
	}));
	process.exit(errors.length ? 1 : 0);
};
const git = (...a) => execFileSync("git", [
	"-C",
	wt,
	...a
], {
	encoding: "utf8",
	stdio: [
		"ignore",
		"pipe",
		"pipe"
	]
}).trimEnd();
const tryGit = (...a) => {
	try {
		return git(...a);
	} catch {
		return null;
	}
};
const countOf = (rev) => git("ls-tree", "-r", "--name-only", rev).split("\n").filter(Boolean).length;
const under = (list) => (f) => list.some((p) => f === p || f.startsWith(String(p).replace(/\/$/, "") + "/"));
const standardsOnly = (f) => f === ".gitmodules" || under(a.standardsPaths || [])(f);
const filesOf = (sha) => git("diff-tree", "--no-commit-id", "--name-only", "-r", "--root", sha).split("\n").filter(Boolean);
let input = "";
for await (const chunk of process.stdin) input += chunk;
let a;
try {
	a = JSON.parse(input);
} catch (e) {
	errors.push(`the input is not JSON: ${e.message}`);
	out({});
}
if (wt && !branch && wt.includes(" ")) {
	const [w = "", b = ""] = wt.split(" ", 2);
	[wt, branch] = [w, b];
}
branch ||= a.branch ?? "";
if (!wt || ![
	"record",
	"point",
	"remap",
	"history",
	"guard",
	"strip",
	"verify",
	"fixup",
	"settle",
	"commit",
	"batch"
].includes(mode ?? "") || [
	"point",
	"strip",
	"verify"
].includes(mode) && !branch) {
	errors.push("usage: record|remap|history <worktree> | point|strip|verify <worktree> <branch> | guard <repository>");
	out({});
}
const MARK = "Round-Unit";
const unitOf = (sha) => git("log", "-1", `--format=%(trailers:key=${MARK},valueonly,separator=%x2C)`, sha).trim() || null;
const subjectOf = (sha) => git("log", "-1", "--format=%s", sha);
const unmarked = (message) => message.includes(`${MARK}: `) ? message.split(/\n{2,}/).map((p) => p.split("\n").filter((l) => !l.startsWith(`${MARK}: `)).join("\n")).filter((p) => p.trim()).join("\n\n").trimEnd() : message;
const marked = (message, unit) => execFileSync("git", [
	"-C",
	wt,
	"interpret-trailers",
	"--no-divider",
	"--trailer",
	`${MARK}: ${unit}`
], {
	input: `${unmarked(message)}\n`,
	encoding: "utf8"
}).trimEnd();
const standsFor = (sha, unit, subject, folded) => {
	const mark = unitOf(sha);
	if (mark !== null) return mark === unit;
	const now = subjectOf(sha);
	if (now === subject) return true;
	return !!folded?.old && !folded.others.includes(now) && filesOf(sha).some((f) => filesOf(folded.old).includes(f));
};
const rewrite = (below, head, change, branches = []) => {
	const moved = /* @__PURE__ */ new Map();
	const sign = tryGit("config", "--bool", "commit.gpgsign") === "true" ? ["-S"] : [];
	const list = git("rev-list", "--reverse", "--topo-order", "--parents", `${below}..${head}`);
	for (const line of list.split("\n").filter(Boolean)) {
		const [sha = "", ...parents] = line.split(" ");
		const message = git("log", "-1", "--format=%B", sha);
		const next = change(sha, message);
		const onto = parents.map((p) => moved.get(p) ?? p);
		if (next === message && onto.every((p, i) => p === parents[i])) continue;
		const [name, email, date] = git("log", "-1", "--format=%an%x00%ae%x00%aD", sha).split("\0");
		const written = execFileSync("git", [
			"-C",
			wt,
			"commit-tree",
			...sign,
			`${sha}^{tree}`,
			...onto.flatMap((p) => ["-p", p])
		], {
			input: `${next}\n`,
			encoding: "utf8",
			env: {
				...process.env,
				GIT_AUTHOR_NAME: name,
				GIT_AUTHOR_EMAIL: email,
				GIT_AUTHOR_DATE: date
			}
		});
		moved.set(sha, written.trim());
	}
	if (!moved.size) return moved;
	const at = git("rev-parse", "HEAD");
	const current = tryGit("symbolic-ref", "-q", "HEAD");
	const mine = (b) => branches.some((p) => p.endsWith("/") ? b.startsWith(p) : b === p);
	for (const line of git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads").split("\n")) {
		const [ref = "", sha = ""] = line.split(" ");
		const to = moved.get(sha);
		if (to && (ref === current || mine(ref.slice(11)))) git("update-ref", ref, to, sha);
	}
	if (current === null && moved.has(at)) git("update-ref", "--no-deref", "HEAD", moved.get(at), at);
	return moved;
};
function record() {
	const sha = tryGit("rev-parse", "--verify", "HEAD^{commit}");
	const parent = tryGit("rev-parse", "--verify", `${a.parent}^{commit}`);
	if (!sha) errors.push("HEAD is not a commit");
	if (!parent) errors.push(`the head before the unit ${a.parent} is not a commit`);
	if (!sha || !parent) out({});
	const up = tryGit("rev-parse", "--verify", "HEAD^");
	if (up !== parent) errors.push(`HEAD ${sha} is not one commit on the head before the unit ${parent} (its parent is ${up || "none"}): the head of the lane is not the commit of this unit`);
	const subject = git("log", "-1", "--format=%s", sha);
	if (/^(fixup|squash)!/.test(subject)) errors.push(`HEAD is a ${subject.split("!")[0]} commit: ${subject}`);
	const files = filesOf(sha);
	const listed = a.files || [];
	const inUnit = under(listed);
	if (listed.length && !files.some(inUnit)) errors.push(`HEAD ${sha} touches none of the unit's files ${JSON.stringify(listed)} (it touches ${JSON.stringify(files)})`);
	const dirty = git("status", "--porcelain");
	if (dirty) errors.push(`the worktree is not clean: ${dirty.split("\n").join(", ")}`);
	const declared = under([...listed, ...a.changed || []]);
	const lost = git("diff", "--diff-filter=D", "--name-only", parent, sha).split("\n").filter(Boolean).filter((f) => !declared(f));
	if (lost.length) errors.push(`HEAD ${sha} deletes ${lost.length} paths outside the unit's files and the reported paths: ${JSON.stringify(lost.slice(0, 20))}`);
	let at = sha;
	if (!errors.length && a.unit) at = rewrite(parent, sha, (c, m) => c === sha ? marked(m, a.unit) : m).get(sha) ?? sha;
	out({
		sha: at,
		subject,
		files,
		...lost.length ? {
			truncated: true,
			lost
		} : {}
	});
}
const commitsOf = (from, to) => (tryGit("log", "--reverse", "--format=%H%x09%s", `${from}..${to}`) || "").split("\n").filter(Boolean).map((l) => ({
	sha: l.slice(0, l.indexOf("	")),
	subject: l.slice(l.indexOf("	") + 1)
}));
function remap() {
	const below = tryGit("rev-parse", "--verify", `${a.below}^{commit}`);
	if (!below) {
		errors.push(`the base ${a.below} is not a commit`);
		out({});
	}
	const head = a.head || "HEAD";
	const logged = commitsOf(below, head).map((c) => c.sha);
	const olds = (a.units || []).map((u) => tryGit("log", "-1", "--format=%s", `${u.old}`));
	const units = [];
	for (const [i, u] of (a.units || []).entries()) {
		const read = u.new === void 0;
		const o = tryGit("rev-parse", "--verify", `${u.old}^{commit}`);
		const n = read ? logged[i] || null : tryGit("rev-parse", "--verify", `${u.new}^{commit}`);
		if (read && !n) {
			errors.push(`${u.unit}: ${a.below}..${head} has no commit at its place ${i + 1}`);
			continue;
		}
		if (!o || !n) {
			errors.push(`${u.unit}: ${!o ? u.old : u.new} is not a commit`);
			continue;
		}
		const so = subjectOf(o);
		const sn = subjectOf(n);
		const others = olds.filter((_, j) => j !== i);
		if (!standsFor(n, u.unit, so, read ? {
			old: o,
			others
		} : null)) errors.push(`${u.unit}: the new commit ${n} has the subject "${sn}"${unitOf(n) ? ` and the unit ${unitOf(n)}` : ""}, the old one "${so}"`);
		const delta = (c) => countOf(c) - (tryGit("rev-parse", "--verify", `${c}^`) ? countOf(`${c}^`) : 0);
		if (!read && delta(o) !== delta(n)) errors.push(`${u.unit}: the new commit ${n} changes the file count by ${delta(n)}, the old one by ${delta(o)}`);
		units.push({
			unit: u.unit,
			old: o,
			new: n,
			subject: sn
		});
	}
	const want = units.map((u) => u.new);
	if (JSON.stringify(logged) !== JSON.stringify(want)) errors.push(`the commits ${a.below}..${head} are not the new commits in order: expected ${JSON.stringify(want)}, found ${JSON.stringify(logged)}`);
	if (!errors.length && units.some((u) => (a.units || []).find((x) => x.unit === u.unit)?.new === void 0)) {
		const of = new Map(units.map((u) => [u.new, u.unit]));
		const named = tryGit("rev-parse", "--verify", `refs/heads/${a.head}`) ? [a.head] : [];
		const moved = rewrite(below, head, (sha, m) => of.has(sha) ? marked(m, of.get(sha)) : m, [...named, ...a.branches || []]);
		for (const u of units) u.new = moved.get(u.new) ?? u.new;
	}
	out({
		units,
		below
	});
}
function history() {
	const head = git("rev-parse", "HEAD");
	const want = tryGit("rev-parse", "--verify", `${a.head}^{commit}`);
	if (head !== want) errors.push(`the head of the lane is ${head}, not the recorded ${a.head} (${want || "not a commit"})`);
	const subjects = new Set(a.subjects || []);
	const known = new Set(a.known || []);
	const stray = commitsOf(a.base, "HEAD").filter((c) => !known.has(unitOf(c.sha) ?? "") && !subjects.has(c.subject) && !filesOf(c.sha).every(standardsOnly));
	if (stray.length) errors.push(`commits of the lane that no unit record names: ${JSON.stringify(stray.map((c) => `${c.sha.slice(0, 8)}: ${c.subject}`))}`);
	out({ head });
}
function verify() {
	if (tryGit("symbolic-ref", "-q", "HEAD") !== `refs/heads/${branch}`) errors.push(`the worktree is not on ${branch}`);
	const dirty = git("status", "--porcelain");
	if (dirty) errors.push(`the worktree is not clean: ${dirty.split("\n").join(", ")}`);
	const head = git("rev-parse", "HEAD");
	const log = commitsOf(a.base, "HEAD");
	const known = new Set(a.known || []);
	const holds = [];
	const found = /* @__PURE__ */ new Map();
	const wanted = [...a.units || [], ...a.contains || []];
	for (const c of log) {
		const mark = unitOf(c.sha);
		const stands = wanted.filter((w) => standsFor(c.sha, w.unit, w.subject, null));
		const u = (stands.find((w) => !found.has(w.unit)) ?? stands[0])?.unit ?? (mark !== null && known.has(mark) ? mark : null);
		if (u === null) {
			if (!(a.subjects || []).includes(c.subject) && !filesOf(c.sha).every(standardsOnly)) errors.push(`${c.sha.slice(0, 8)}: ${c.subject} is a commit that no unit record names`);
			continue;
		}
		if (found.has(u)) errors.push(`the line holds two commits of ${u}`);
		holds.push(u);
		found.set(u, c);
	}
	for (const w of wanted) {
		const c = found.get(w.unit);
		if (!c) {
			errors.push(`the line does not hold the commit of ${w.unit}`);
			continue;
		}
		const old = tryGit("rev-parse", "--verify", `${w.old}^{commit}`);
		const files = old ? filesOf(old) : [];
		if (files.length && !filesOf(c.sha).some((f) => files.includes(f))) errors.push(`the commit of ${w.unit} changes none of the paths it changed`);
	}
	const own = (a.units || []).map((u) => u.unit);
	const tip = a.tip ?? own.at(-1) ?? "";
	if (tip && found.get(tip) && found.get(tip).sha !== head) errors.push(`the head of the line is not the commit of ${tip}`);
	const places = own.flatMap((u) => found.has(u) ? [log.indexOf(found.get(u))] : []);
	if (places.some((p, i) => i > 0 && p < places[i - 1])) errors.push("the commits of the line are not in the order of their units");
	const brought = (a.contains || []).some((c) => found.get(c.unit)?.sha === head);
	if (!tip && !brought && a.head && head !== tryGit("rev-parse", "--verify", `${a.head}^{commit}`)) errors.push(`the head is not the recorded ${a.head}`);
	const first = own.length ? found.get(own[0]) : void 0;
	out({
		head,
		below: first ? tryGit("rev-parse", "--verify", `${first.sha}^`) : head,
		holds: [...new Set(holds)],
		units: own.flatMap((u) => {
			const c = found.get(u);
			return c ? [{
				unit: u,
				new: c.sha,
				subject: c.subject
			}] : [];
		})
	});
}
function guard() {
	const branches = Object.fromEntries(git("for-each-ref", "--format=%(refname:short) %(objectname)", "refs/heads").split("\n").filter(Boolean).map((l) => l.split(" ")));
	const worktrees = git("worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).map((l) => l.slice(9));
	const own = a.own || {};
	const ownBranch = (b) => (own.branches || []).some((p) => b.startsWith(p));
	const ownWt = (w) => !!own.worktrees && w.startsWith(own.worktrees);
	const protects = (a.protect || []).map((p) => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`));
	const isProtected = (b) => protects.some((re) => re.test(b));
	const watched = (b) => isProtected(b) || ownBranch(b);
	const remoteLines = (tryGit("ls-remote", "origin") ?? "(no remote)").split("\n").filter((l) => !l.includes("	") || watched(l.split("	")[1].replace(/^refs\/heads\//, ""))).filter((l) => !l.includes("	") || l.split("	")[1].startsWith("refs/heads/"));
	const remote = createHash("sha256").update(remoteLines.join("\n")).digest("hex");
	const now = {
		branches,
		worktrees,
		remote
	};
	if (!a.start) out({ snapshot: now });
	const s = a.start;
	for (const [b, sha] of Object.entries(s.branches || {})) if (isProtected(b) && !ownBranch(b) && branches[b] !== sha) errors.push(`the protected branch ${b} ${branches[b] ? `moved from ${sha} to ${branches[b]}` : "was deleted"}`);
	for (const w of s.worktrees || []) if (!ownWt(w) && !worktrees.includes(w)) errors.push(`the worktree ${w} was removed`);
	if (remote !== s.remote) errors.push("a protected branch or a branch of the run differs on origin from the start of the run");
	out({});
}
function point() {
	let sha = tryGit("rev-parse", "--verify", `${a.sha}^{commit}`);
	const below = tryGit("rev-parse", "--verify", `${a.below}^{commit}`);
	if (!sha) errors.push(`${a.sha} is not a commit`);
	if (!below) errors.push(`the branch below ${a.below} is not a commit`);
	if (!sha || !below) out({ branch });
	if (a.atHead) {
		const head = git("rev-parse", "HEAD");
		if (head !== sha) errors.push(`${a.sha} is ${sha}, but the head of the lane is ${head}`);
	}
	try {
		git("merge-base", "--is-ancestor", below, sha);
	} catch {
		errors.push(`${a.below} (${below}) is not an ancestor of ${sha}, so the branch would not stack on the one below`);
	}
	let range = commitsOf(below, sha).filter((c) => !filesOf(c.sha).every(standardsOnly));
	const units = a.units || [];
	const want = units.map((u) => u.subject);
	if (!(units.length === range.length && range.every((c, i) => standsFor(c.sha, units[i].unit, want[i], a.folded ? {
		old: tryGit("rev-parse", "--verify", `${units[i].old}^{commit}`),
		others: want.filter((_, j) => j !== i)
	} : null)))) errors.push(`the commits ${a.below}..${sha} are not the commits of the PR's units in order: expected ${JSON.stringify((a.units || []).map((u) => `${u.unit}: ${u.subject}`))}, found ${JSON.stringify(range.map((c) => `${c.sha.slice(0, 8)}: ${c.subject}`))}`);
	if (errors.length) out({
		branch,
		sha
	});
	if (a.folded && range.some((c) => unitOf(c.sha) === null)) {
		const of = new Map(range.map((c, i) => [c.sha, units[i].unit]));
		const head = git("rev-parse", "HEAD");
		const top = tryGit("merge-base", "--is-ancestor", sha, head) === null ? sha : head;
		const moved = rewrite(below, top, (c, m) => of.has(c) ? marked(m, of.get(c)) : m, a.branches);
		sha = moved.get(sha) ?? sha;
		range = range.map((c) => ({
			...c,
			sha: moved.get(c.sha) ?? c.sha
		}));
	}
	const old = tryGit("rev-parse", "--verify", `refs/heads/${branch}`);
	if (old !== sha) git("branch", "-f", branch, sha);
	const now = tryGit("rev-parse", "--verify", `refs/heads/${branch}`);
	if (now !== sha) errors.push(`${branch} is ${now} after the branch command, not ${sha}`);
	out({
		branch,
		sha,
		units: units.map((u, i) => ({
			unit: u.unit,
			new: range[i].sha,
			subject: range[i].subject
		})),
		...old && old !== sha ? { movedFrom: old } : {}
	});
}
function strip() {
	const below = tryGit("rev-parse", "--verify", `${a.below}^{commit}`);
	const head = tryGit("rev-parse", "--verify", `${branch}^{commit}`);
	if (!below || !head) {
		errors.push(`${!below ? a.below : branch} is not a commit`);
		out({});
	}
	const [first] = commitsOf(below, head);
	if (first && git("for-each-ref", "--contains", first.sha, "refs/remotes")) errors.push(`${first.sha} is on a remote branch, so the commits are not written again`);
	if (errors.length) out({});
	const moved = rewrite(below, head, (_, m) => unmarked(m), [branch, ...a.branches || []]);
	out({ moved: Object.fromEntries(moved) });
}
function changedPaths() {
	const raw = execFileSync("git", [
		"-C",
		wt,
		"status",
		"--porcelain=v1",
		"-z",
		"--no-renames",
		"--ignore-submodules=all",
		"--untracked-files=all"
	], { encoding: "utf8" });
	const tracked = [];
	const created = [];
	const unmerged = [];
	for (const entry of raw.split("\0").filter(Boolean)) {
		const code = entry.slice(0, 2);
		const file = entry.slice(3);
		if (code === "??") created.push(file);
		else if (/U/.test(code) || code === "AA" || code === "DD") unmerged.push(file);
		else tracked.push(file);
	}
	return {
		tracked,
		created,
		unmerged
	};
}
const gitLiteral = (...args) => execFileSync("git", [
	"-C",
	wt,
	...args
], {
	encoding: "utf8",
	env: {
		...process.env,
		GIT_LITERAL_PATHSPECS: "1"
	},
	stdio: [
		"ignore",
		"pipe",
		"pipe"
	]
}).trimEnd();
function foldRange(base) {
	const FIXUP = /^(fixup|squash)! /;
	const left = () => git("log", "--format=%s", `${base}..HEAD`).split("\n").filter((s) => FIXUP.test(s));
	if (!left().length) return null;
	const pre = git("rev-parse", "HEAD");
	const env = {
		...process.env,
		GIT_SEQUENCE_EDITOR: "true",
		GIT_EDITOR: "true"
	};
	const rebase = (more) => {
		try {
			execFileSync("git", [
				"-C",
				wt,
				"rebase",
				"-i",
				"--autosquash",
				...more,
				base
			], {
				env,
				stdio: [
					"ignore",
					"pipe",
					"pipe"
				]
			});
			return null;
		} catch (e) {
			tryGit("rebase", "--abort");
			return String(e.stderr ?? e).trim();
		}
	};
	let failed = rebase([]);
	if (!failed && left().length) failed = rebase(["--force-rebase"]);
	if (!failed && left().length) failed = "a fixup commit is left after the fold";
	if (failed) {
		tryGit("reset", "--hard", pre);
		return `the fold conflicts or stalls: ${failed.split("\n").slice(-3).join(" ")}`;
	}
	if (git("rev-parse", "HEAD^{tree}") !== git("rev-parse", `${pre}^{tree}`)) {
		git("reset", "--hard", pre);
		return "the fold changed the tree, so the head is as it was before the fold";
	}
	return null;
}
function reword(base) {
	const range = git("rev-list", `${base}..HEAD`).split("\n").filter(Boolean);
	const next = /* @__PURE__ */ new Map();
	for (const m of a.messages ?? []) {
		const sha = tryGit("rev-parse", "--verify", `${m.commit}^{commit}`);
		if (!sha || !range.includes(sha)) {
			errors.push(`${m.commit} is not in the range, so its message stays`);
			continue;
		}
		const parts = m.message.trim().split(/\n{2,}/);
		const last = parts.at(-1).split("\n");
		if (parts.length > 1 && last.every((l) => /^[A-Za-z][A-Za-z-]*: /.test(l))) parts.pop();
		const kept = git("log", "-1", "--format=%(trailers:only)", sha).trim();
		next.set(sha, [parts.join("\n\n"), kept].filter(Boolean).join("\n\n"));
	}
	if (errors.length || !next.size) return /* @__PURE__ */ new Map();
	return rewrite(base, "HEAD", (sha, m) => next.get(sha) ?? m);
}
function settle() {
	const base = tryGit("rev-parse", "--verify", `${a.base}^{commit}`);
	if (!base) {
		errors.push(`the base ${a.base} is not a commit`);
		out({});
	}
	if (tryGit("merge-base", "--is-ancestor", base, "HEAD") === null) {
		errors.push(`${a.base} is not an ancestor of HEAD`);
		out({});
	}
	if (a.backup) git("update-ref", a.backup, "HEAD");
	const reworded = reword(base);
	if (errors.length) out({});
	const range = git("rev-list", "--reverse", `${base}..HEAD`).split("\n").filter(Boolean);
	const dirty = changedPaths();
	if (dirty.unmerged.length) errors.push(`unmerged paths: ${dirty.unmerged.join(", ")}`);
	const entries = a.changes ?? [];
	const named = /* @__PURE__ */ new Map();
	const notes = [];
	const lastTouch = (p) => gitLiteral("log", "-1", "--format=%H", `${base}..HEAD`, "--", p) || null;
	for (const e of entries) {
		const old = tryGit("rev-parse", "--verify", `${e.commit}^{commit}`);
		const sha = old ? reworded.get(old) ?? old : null;
		for (const p of e.paths) {
			const target = sha && range.includes(sha) ? sha : lastTouch(p) ?? range.at(-1);
			if (target !== sha) notes.push(`${p}: ${e.commit} is outside the range, so ${String(target).slice(0, 8)}`);
			if (named.has(p) && named.get(p) !== target) errors.push(`${p} is claimed by two commits`);
			if (target) named.set(p, target);
		}
	}
	const touched = [...dirty.tracked, ...dirty.created];
	for (const p of dirty.created) if (!named.has(p)) errors.push(`${p} is a new file that no commit is named for`);
	const groups = /* @__PURE__ */ new Map();
	for (const p of touched) {
		const target = named.get(p) ?? lastTouch(p) ?? range.at(-1);
		if (!target) {
			errors.push(`${p} has no commit of the range to go into`);
			continue;
		}
		groups.set(target, [...groups.get(target) ?? [], p]);
	}
	if (errors.length) out({});
	for (const [target, paths] of groups) {
		gitLiteral("add", "-A", "--", ...paths);
		if (tryGit("diff", "--cached", "--quiet") !== null) continue;
		try {
			gitLiteral("commit", "-q", `--fixup=${target}`);
		} catch (e) {
			errors.push(`the fixup of ${target.slice(0, 8)} failed: ${String(e.stderr ?? e).trim()}`);
			out({ detail: notes });
		}
	}
	const failed = foldRange(base);
	if (failed) errors.push(failed);
	const formatExit = process.env["FORMAT_EXIT"];
	if (formatExit && formatExit !== "0") errors.push(`the formatters failed with exit ${formatExit}`);
	const left = changedPaths();
	if (!failed && (left.tracked.length || left.created.length)) errors.push(`paths are left: ${[...left.tracked, ...left.created].join(", ")}`);
	out({
		folded: groups.size > 0,
		head: git("rev-parse", "HEAD"),
		detail: notes
	});
}
function commit() {
	const parent = tryGit("rev-parse", "--verify", `${a.parent}^{commit}`);
	const message = String(a.message ?? "").trim();
	if (!parent) errors.push(`the head before the unit ${a.parent} is not a commit`);
	if (!a.unit) errors.push("no unit is named");
	if (!message) errors.push("the message is empty");
	if (/^(fixup|squash)! /.test(message)) errors.push(`the title is a fixup: ${message.split("\n")[0]}`);
	if (errors.length) out({});
	const head = git("rev-parse", "HEAD");
	if (head !== parent && tryGit("rev-parse", "HEAD^") === parent && unitOf(head) === a.unit) out({
		sha: head,
		message: git("log", "-1", "--format=%B", head),
		headMoved: false,
		undeclared: []
	});
	let headMoved = false;
	if (head !== parent) {
		if (tryGit("merge-base", "--is-ancestor", parent, "HEAD") === null) {
			errors.push(`HEAD is not on the head before the unit ${parent}`);
			out({});
		}
		git("reset", "--soft", parent);
		headMoved = true;
	}
	const refuse = (why, more = {}) => {
		if (headMoved) git("reset", "--soft", head);
		errors.push(why);
		return out({
			headMoved,
			...more
		});
	};
	const now = changedPaths();
	if (now.unmerged.length) refuse(`unmerged paths: ${now.unmerged.join(", ")}`);
	const reported = [...a.changed ?? [], ...a.outside ?? []];
	const under = (f) => reported.some((p) => f === p || f.startsWith(`${p.replace(/\/$/, "")}/`));
	const all = [...now.tracked, ...now.created];
	const mine = all.filter(under);
	const undeclared = all.filter((f) => !under(f));
	if (!mine.length) refuse(`none of the reported paths has a change: ${JSON.stringify(reported)}`, { undeclared });
	if (undeclared.length) refuse(`changed paths that nobody reported: ${undeclared.join(", ")}`, { undeclared });
	gitLiteral("add", "-A", "--", ...mine);
	const full = execFileSync("git", [
		"-C",
		wt,
		"interpret-trailers",
		"--no-divider",
		...(a.trailers ?? []).flatMap((t) => ["--trailer", t]),
		"--trailer",
		`${MARK}: ${a.unit}`
	], {
		input: `${unmarked(message)}\n`,
		encoding: "utf8"
	}).trimEnd();
	try {
		execFileSync("git", [
			"-C",
			wt,
			"commit",
			"-q",
			"-F",
			"-"
		], {
			input: `${full}\n`,
			encoding: "utf8",
			stdio: [
				"pipe",
				"pipe",
				"pipe"
			]
		});
	} catch (e) {
		git("reset", "-q");
		refuse(`the commit failed: ${String(e.stderr ?? e).trim()}`);
	}
	out({
		sha: git("rev-parse", "HEAD"),
		message: full,
		headMoved,
		undeclared: []
	});
}
function batch() {
	const parent = tryGit("rev-parse", "--verify", `${a.parent}^{commit}`);
	if (!parent) {
		errors.push(`the head before the batch ${a.parent} is not a commit`);
		out({});
	}
	const units = a.batch ?? [];
	const log = git("rev-list", "--reverse", "--parents", `${parent}..HEAD`).split("\n").filter(Boolean).map((l) => l.split(" "));
	if (log.length !== units.length) errors.push(`${a.parent}..HEAD holds ${log.length} commits, the batch has ${units.length} units`);
	let truncated = false;
	let before = parent;
	for (const [i, line] of log.entries()) {
		const [sha = "", ...parents] = line;
		const u = units[i];
		if (!u) break;
		if (parents.length !== 1 || parents[0] !== before) errors.push(`the commit ${sha.slice(0, 8)} of ${u.unit} does not follow the one before it`);
		const subject = subjectOf(sha);
		if (/^(fixup|squash)! /.test(subject)) errors.push(`${u.unit}: ${sha.slice(0, 8)} is a fixup commit: ${subject}`);
		const mark = unitOf(sha);
		if (mark !== null && mark !== u.unit) errors.push(`the commit ${sha.slice(0, 8)} is expected to be that of ${u.unit}, but it names ${mark}`);
		const files = filesOf(sha);
		if (u.files.length && !files.some(under(u.files))) errors.push(`${u.unit} touches none of its files ${JSON.stringify(u.files)} (it touches ${JSON.stringify(files)})`);
		const declared = under([...u.files, ...u.changed]);
		const lost = git("diff", "--diff-filter=D", "--name-only", before, sha).split("\n").filter(Boolean).filter((f) => !declared(f));
		if (lost.length) {
			truncated = true;
			errors.push(`${u.unit} deletes ${lost.length} paths outside its files and the reported paths: ${JSON.stringify(lost.slice(0, 20))}`);
		}
		before = sha;
	}
	const dirty = git("status", "--porcelain");
	if (dirty) errors.push(`the worktree is not clean: ${dirty.split("\n").join(", ")}`);
	if (errors.length) out(truncated ? { truncated } : {});
	const of = new Map(log.map((l, i) => [l[0], units[i].unit]));
	const moved = rewrite(parent, "HEAD", (sha, m) => unitOf(sha) === null && of.has(sha) ? marked(m, of.get(sha)) : m);
	const shas = log.map((l) => moved.get(l[0]) ?? l[0]);
	out({
		sha: shas.at(-1) ?? parent,
		units: units.map((u, i) => ({
			unit: u.unit,
			new: shas[i],
			subject: subjectOf(shas[i])
		}))
	});
}
if (mode === "record") record();
else if (mode === "remap") remap();
else if (mode === "history") history();
else if (mode === "guard") guard();
else if (mode === "strip") strip();
else if (mode === "verify") verify();
else if (mode === "fixup" || mode === "settle") settle();
else if (mode === "commit") commit();
else if (mode === "batch") batch();
else point();

export {  };