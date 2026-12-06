/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */
import fs from "node:fs/promises";
import path from "node:path";

// src/tools/merge-args.ts
const IMPL = process.argv.includes("--impl");
const file = process.argv.slice(2).find((a) => a !== "--impl");
if (!file) {
	console.error("usage: node merge-args.mjs [--impl] <designs.json or units.json>");
	process.exit(2);
}
function union(a = [], b = []) {
	return [.../* @__PURE__ */ new Set([...a, ...b])];
}
async function mergeRules(args) {
	const project = args.rulesFile ? JSON.parse(await fs.readFile(path.resolve(args.root || ".", args.rulesFile), "utf8")) : {
		common: [],
		roles: {}
	};
	const projectCommon = IMPL ? [...project.common || [], ...project.implCommon || []] : project.common;
	const projectRoles = (IMPL ? project.implRoles : project.roles) || {};
	const own = args.rules || {
		common: [],
		roles: {}
	};
	const roles = {};
	for (const role of /* @__PURE__ */ new Set([...Object.keys(projectRoles), ...Object.keys(own.roles || {})])) roles[role] = union(projectRoles[role], (own.roles || {})[role]);
	return {
		common: union(projectCommon, own.common),
		roles
	};
}
async function checkChapters(args) {
	const chapters = [...args.designs || [], ...args.units ? [args.units] : []].filter((d) => d.chapter);
	if (!chapters.length) return;
	const place = IMPL ? String(args.goal ?? "") : path.join(args.outDir || ".", "PLAN.md");
	const name = IMPL ? "the goal file" : "the plan";
	let goal;
	try {
		goal = await fs.readFile(path.resolve(args.root || ".", place), "utf8");
	} catch {
		console.error(`${name} ${place} does not exist`);
		process.exit(1);
	}
	const headings = new Set([...goal.matchAll(/^#+[ \t]+(.*?)[ \t]*$/gm)].map((m) => m[1]));
	const missing = chapters.filter((d) => !headings.has(d.chapter));
	if (missing.length) {
		for (const d of missing) console.error(`${d.letter || d.file}: the chapter "${d.chapter}" is no heading of ${place}`);
		process.exit(1);
	}
}
const args = JSON.parse(await fs.readFile(file, "utf8"));
const rules = await mergeRules(args);
await checkChapters(args);
const values = args.projectFile ? { project: JSON.parse(await fs.readFile(path.resolve(args.root || ".", args.projectFile), "utf8")) } : {};
const rest = { ...args };
delete rest.rulesFile;
delete rest.projectFile;
console.log(JSON.stringify({
	...rest,
	...values,
	rules
}));

export {  };