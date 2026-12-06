/*!
 * Copyright (c) 2026 tom96da
 * SPDX-License-Identifier: MIT OR Apache-2.0
 */

/**
 * Watches the usage limit of the 5-hour session by running `claude -p /usage`.
 *
 * usage: node usage-watch.mjs watch <threshold %> [--week <threshold %>] [--interval <s>] [--max <s>]
 *        node usage-watch.mjs wait <ISO time> [--below <threshold %>] [--max <s>]
 * `watch` polls until the session is at the threshold (prints state "limit" and `resetAt`) or `--max`
 * seconds pass (state "ok"); with `--week` it prints state "week" (and the week's `resetAt`) first when
 * the week is at that threshold; it prints state "error" when the output cannot be read. `wait` sleeps
 * until a minute past the time (state "reached") or `--max` seconds (state "waiting"). With `--below` it
 * reads the usage first and is "reached" at once when the session is below that threshold, since
 * the limit may have lifted before the time it gave (an output that cannot be read does not end the
 * wait). Both print one JSON line; `--max` stays below the 10 minutes a command may run.
 */
import { execFileSync } from "node:child_process";

const [mode, target, ...rest] = process.argv.slice(2);
const opt = (name: string, dflt: number) => {
  const i = rest.indexOf(name);
  return i >= 0 ? Number(rest[i + 1]) : dflt;
};
const print = (o: object): never => {
  console.log(JSON.stringify(o));
  process.exit(0);
};
const sleep = (s: number) => new Promise((r) => setTimeout(r, s * 1000));

/** The month names `/usage` prints, as their first three letters. */
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** The offset of a time zone from UTC at an instant, in ms. */
const offset = (t: number, tz: string) => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    })
      .formatToParts(t)
      .map((x) => [x.type, Number(x.value)]),
  ) as Record<string, number>;
  return (
    Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!) -
    Math.floor(t / 1000) * 1000
  );
};

/**
 * Reads "Dec 5, 11:09am (UTC)" (the date may be missing) as an instant.
 *
 * @param text - the text after "resets"
 * @param now - the current time, ms
 * @returns the instant, ms, or null when the text has another form
 */
function parseReset(text: string, now: number): number | null {
  const m =
    /^(?:([A-Za-z]{3})[a-z]*\s+(\d{1,2}),\s*)?(\d{1,2})(?::(\d{2}))?\s*([ap]m)\s*\(([^)]+)\)/i.exec(
      text.trim(),
    );
  if (!m) return null;
  const tz = m[6]!;
  let h = Number(m[3]) % 12;
  if (m[5]!.toLowerCase() === "pm") h += 12;
  const at = (y: number, mo: number, d: number) => {
    let t = Date.UTC(y, mo, d, h, Number(m[4] ?? 0));
    for (let i = 0; i < 2; i++) t = Date.UTC(y, mo, d, h, Number(m[4] ?? 0)) - offset(t, tz);
    return t;
  };
  try {
    const here = new Date(now + offset(now, tz));
    if (m[1]) {
      const mo = MONTHS.indexOf(m[1].toLowerCase());
      if (mo < 0) return null;
      let t = at(here.getUTCFullYear(), mo, Number(m[2]));
      if (t < now - 30 * 864e5) t = at(here.getUTCFullYear() + 1, mo, Number(m[2]));
      return t;
    }
    let t = at(here.getUTCFullYear(), here.getUTCMonth(), here.getUTCDate());
    if (t < now) t += 864e5;
    return t;
  } catch {
    return null;
  }
}

/**
 * Reads the usage of the 5-hour session from the output of `/usage`.
 *
 * @param out - the output
 * @param now - the current time, ms
 * @returns the percent used and the time it resets, or null when the output has another form
 */
function parseUsage(out: string, now: number) {
  const read = (name: string) => {
    const m = new RegExp(`${name}[^:\\n]*:\\s*(\\d+)% used\\s*·\\s*resets\\s*(.+)`).exec(out);
    const at = m ? parseReset(m[2]!, now) : null;
    return m && at !== null ? { used: Number(m[1]), resetAt: new Date(at).toISOString() } : null;
  };
  const session = read("Current session");
  return session && { ...session, week: read("Current week") };
}

const poll = () => {
  try {
    const out = execFileSync("claude", ["-p", "/usage"], { encoding: "utf8", timeout: 60_000 });
    return parseUsage(out, Date.now()) ?? { note: `unreadable output: ${out.slice(0, 200)}` };
  } catch (e) {
    return { note: `claude -p /usage failed: ${String(e).slice(0, 200)}` };
  }
};

const max = opt("--max", 540);
if (mode === "watch") {
  const threshold = Number(target);
  const weekAt = opt("--week", 0);
  const interval = opt("--interval", 60);
  const end = Date.now() + max * 1000;
  for (;;) {
    const u = poll();
    if (!("used" in u)) print({ state: "error", note: u.note });
    else if (weekAt > 0 && u.week && u.week.used >= weekAt)
      print({ state: "week", used: u.week.used, resetAt: u.week.resetAt });
    else if (u.used >= threshold) print({ state: "limit", used: u.used, resetAt: u.resetAt });
    else if (Date.now() + interval * 1000 >= end) print({ state: "ok", used: u.used });
    await sleep(interval);
  }
} else if (mode === "wait") {
  const started = Date.now();
  const until = Date.parse(target ?? "");
  if (Number.isNaN(until)) print({ state: "error", note: `not a time: ${target}` });
  const below = opt("--below", 0);
  if (below > 0) {
    const u = poll();
    if ("used" in u && u.used < below)
      print({ state: "reached", used: u.used, note: "the session is below the threshold" });
  }
  const left = (until + 60_000 - Date.now()) / 1000;
  if (left <= 0) print({ state: "reached" });
  // the reading above took time of the command, which may run for 10 minutes
  await sleep(Math.max(0, Math.min(left, max - (Date.now() - started) / 1000)));
  const more = (until + 60_000 - Date.now()) / 1000;
  print(more <= 0 ? { state: "reached" } : { state: "waiting", secondsLeft: Math.ceil(more) });
} else {
  print({
    state: "error",
    note: "usage: watch <threshold> [--week <threshold>] | wait <ISO time>",
  });
}
