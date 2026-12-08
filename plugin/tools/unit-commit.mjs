/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

// src/tools/unit-commit.ts
const [mode, wt, branch] = process.argv.slice(2);
const errors = [];
const out = (o) => {
	console.log(JSON.stringify({
		ok: errors.length === 0,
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
if (!wt || ![
	"record",
	"point",
	"remap",
	"history",
	"guard",
	"strip",
	"verify"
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
	const last = own.at(-1);
	if (last && found.get(last) && found.get(last).sha !== head) errors.push(`the head of the line is not the commit of ${last}`);
	const places = own.flatMap((u) => found.has(u) ? [log.indexOf(found.get(u))] : []);
	if (places.some((p, i) => i > 0 && p < places[i - 1])) errors.push("the commits of the line are not in the order of their units");
	const brought = (a.contains || []).some((c) => found.get(c.unit)?.sha === head);
	if (!own.length && !brought && a.head && head !== tryGit("rev-parse", "--verify", `${a.head}^{commit}`)) errors.push(`the head is not the recorded ${a.head}`);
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
	const remote = createHash("sha256").update(tryGit("ls-remote", "origin") ?? "(no remote)").digest("hex");
	const checkout = tryGit("symbolic-ref", "-q", "HEAD") ?? "(detached)";
	const now = {
		branches,
		worktrees,
		remote,
		checkout
	};
	if (!a.start) out({ snapshot: now });
	const own = a.own || {};
	const ownBranch = (b) => (own.branches || []).some((p) => b.startsWith(p));
	const ownWt = (w) => !!own.worktrees && w.startsWith(own.worktrees);
	const s = a.start;
	for (const [b, sha] of Object.entries(s.branches || {})) if (!ownBranch(b) && branches[b] !== sha) errors.push(`the branch ${b} ${branches[b] ? `moved from ${sha} to ${branches[b]}` : "was deleted"}`);
	for (const b of Object.keys(branches)) if (!ownBranch(b) && !(b in (s.branches || {}))) errors.push(`the branch ${b} was made outside the run`);
	for (const w of s.worktrees || []) if (!ownWt(w) && !worktrees.includes(w)) errors.push(`the worktree ${w} was removed`);
	for (const w of worktrees) if (!ownWt(w) && !(s.worktrees || []).includes(w)) errors.push(`the worktree ${w} was made outside the run`);
	if (remote !== s.remote) errors.push("git ls-remote origin differs from the start of the run");
	if (s.checkout !== void 0 && checkout !== s.checkout) errors.push(`the checkout was switched from ${s.checkout.replace("refs/heads/", "")} to ${checkout.replace("refs/heads/", "")}`);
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
if (mode === "record") record();
else if (mode === "remap") remap();
else if (mode === "history") history();
else if (mode === "guard") guard();
else if (mode === "strip") strip();
else if (mode === "verify") verify();
else point();

export {  };