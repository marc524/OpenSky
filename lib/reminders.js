/* Reminders: what to remember on which days, per person (school: "Bring your trumpet" on Mondays and Wednesdays,
 * "Library day" on Thursdays). Kept on this Pi only, in reminders.json next to opensky.json (OPENSKY_REMINDERS overrides;
 * part of backups). People are the family profiles (opensky.json → profiles), by name. Nothing is ticked off and
 * nothing earns points: a reminder simply shows on its days.
 *
 * reminders.json:
 *   reminders: [{ id, title, who: [names], repeat, days?, date?, start }]
 *     repeat: the same "How often" as chores (lib/chores.js):
 *       "daily"   every day
 *       "days"    on the weekdays in days (0 = Sunday … 6 = Saturday)
 *       "weekly"  all week (the week starts on locale.firstDayOfWeek)
 *       "once"    on date only
 *     start   the day it was made: it doesn't show before that
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { EventEmitter } = require("events");
const chores = require("./chores.js");

const { ymd, validDay, addDays, comesUp, REPEATS } = chores;
const FILE = () => process.env.OPENSKY_REMINDERS || path.join(path.dirname(process.env.OPENSKY_SETTINGS || path.join(global.root_path || process.cwd(), "config", "opensky.json")), "reminders.json");
const MAX_REMINDERS = 200;
const bus = new EventEmitter();

const newId = () => crypto.randomBytes(6).toString("hex");
const cleanName = (v) => String(v == null ? "" : v).trim().slice(0, 20);
const validId = (v) => /^[a-z0-9]{4,24}$/.test(String(v || ""));

function cleanReminder(r, today = ymd()) {
  if (!r || typeof r !== "object") return null;
  const title = String(r.title == null ? "" : r.title).trim().slice(0, 80);
  const who = [...new Set((Array.isArray(r.who) ? r.who : []).map(cleanName).filter(Boolean))].slice(0, 12);
  const repeat = REPEATS.includes(r.repeat) ? r.repeat : null;
  if (!title || !who.length || !repeat) return null;
  const out = { id: validId(r.id) ? String(r.id) : newId(), title, who, repeat, start: validDay(r.start) ? r.start : today };
  if (repeat === "days") {
    out.days = [...new Set((Array.isArray(r.days) ? r.days : []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
    if (!out.days.length) return null;
  }
  if (repeat === "once") {
    if (!validDay(r.date)) return null;
    out.date = r.date;
  }
  return out;
}

function clean(data) {
  const d = data && typeof data === "object" && !Array.isArray(data) ? data : {};
  const seen = new Set();
  const reminders = (Array.isArray(d.reminders) ? d.reminders : []).map((r) => cleanReminder(r))
    .filter((r) => r && !seen.has(r.id) && seen.add(r.id)).slice(0, MAX_REMINDERS);
  return { reminders };
}

/* A person's reminders on a day: [{ id, title, repeat }], in the order they were added */
function listFor(data, name, date = ymd(), firstDay = 0) {
  return data.reminders.filter((r) => r.who.includes(name) && comesUp(r, date, firstDay))
    .map((r) => ({ id: r.id, title: r.title, repeat: r.repeat }));
}

/* Everything the screen shows, for the people in profiles order (people with no reminders at all are left out) */
function board(data, people, date = ymd(), firstDay = 0) {
  const tomorrow = addDays(date, 1);
  return people.filter((name) => data.reminders.some((r) => r.who.includes(name)))
    .map((name) => ({ name, today: listFor(data, name, date, firstDay), tomorrow: listFor(data, name, tomorrow, firstDay) }));
}

/* ---------------- changes (errors have .status = 400 and a sentence for the screen) ---------------- */
const fail = (msg) => { const e = new Error(msg); e.status = 400; throw e; };

// Add (no id) or change a reminder
function save(data, input, people, today = ymd()) {
  const known = new Set(people);
  const who = (Array.isArray(input && input.who) ? input.who : []).map(cleanName).filter((n) => known.has(n));
  const old = input && input.id ? data.reminders.find((r) => r.id === input.id) : null;
  if (input && input.id && !old) fail("That reminder isn't there any more");
  if (!String((input && input.title) || "").trim()) fail("Please write the reminder");
  if (!who.length) fail("Choose who it's for");
  if (input.repeat === "days" && !(Array.isArray(input.days) && input.days.length)) fail("Choose the days");
  if (input.repeat === "once" && !validDay(input.date)) fail("Choose the day");
  const r = cleanReminder({ ...input, who, id: old ? old.id : newId(), start: old ? old.start : today }, today);
  if (!r) fail("Please check the reminder");
  if (old) data.reminders[data.reminders.indexOf(old)] = r;
  else {
    if (data.reminders.length >= MAX_REMINDERS) fail(`That's the most reminders (${MAX_REMINDERS})`);
    data.reminders.push(r);
  }
  return data;
}

function remove(data, id) {
  const i = data.reminders.findIndex((r) => r.id === id);
  if (i < 0) fail("That reminder isn't there any more");
  data.reminders.splice(i, 1);
  return data;
}

// A person was renamed (phone setup → People): their reminders follow
function rename(data, from, to) {
  const a = cleanName(from), b = cleanName(to);
  if (!a || !b || a === b) return data;
  for (const r of data.reminders) r.who = [...new Set(r.who.map((n) => (n === a ? b : n)))];
  return data;
}

/* ---------------- the file ---------------- */
function read() {
  try { return clean(JSON.parse(fs.readFileSync(FILE(), "utf8"))); } catch (e) { return clean({}); }
}
function write(data) {
  const f = FILE();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  if (fs.existsSync(f)) fs.copyFileSync(f, `${f}.bak`);
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(data, null, 1));
  fs.renameSync(`${f}.tmp`, f);
  bus.emit("change");
  return data;
}
const change = (fn) => write(fn(read()));

module.exports = { FILE, bus, clean, cleanReminder, listFor, board, save, remove, rename, read, write, change };
