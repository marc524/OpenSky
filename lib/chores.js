/* Chores: who does what, when, for how many points. Kept on this Pi only, in chores.json next to opensky.json
 * (OPENSKY_CHORES overrides; part of backups). People are the family profiles (opensky.json → profiles), by name.
 *
 * chores.json:
 *   chores: [{ id, title, who: [names], repeat, days?, date?, start, turns?, points }]
 *     repeat "daily"   every day
 *            "days"    on the weekdays in days (0 = Sunday … 6 = Saturday)
 *            "weekly"  once a week, any day of it (the week starts on locale.firstDayOfWeek)
 *            "once"    on date; still on the list after that day until it's done (shown as late)
 *     start   the first day it counts (the day it was made), so it's never "missed" before that
 *     turns   true with two or more people: they take turns, one each time it comes up, in the order of who.
 *             Without it, each person in who does it.
 *     points  what it's worth (0–100)
 *   done:   { <chore id>: { <period>: { <name>: points } } }   period = the day; the week's first day for weekly; date for once.
 *           The points are kept as they were when ticked, so changing a chore later doesn't rewrite anyone's total.
 *   adjust: [{ id, name, points, note, at }]   points a parent added or took away (a reward, a payout…)
 *
 * Streak: days in a row on which everything a person had that day (every-day, some-days and one-off chores) was done.
 * Days with nothing for them don't count and don't break it; today doesn't break it until it's over. Weekly chores
 * don't count toward streaks (they have the whole week). A chore that was removed no longer counts for the past.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { EventEmitter } = require("events");

const FILE = () => process.env.OPENSKY_CHORES || path.join(path.dirname(process.env.OPENSKY_SETTINGS || path.join(global.root_path || process.cwd(), "config", "opensky.json")), "chores.json");
const REPEATS = ["daily", "days", "weekly", "once"];
const MAX_CHORES = 200;
const bus = new EventEmitter();

/* ---------------- dates (as "YYYY-MM-DD" in local time) ---------------- */
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const validDay = (v) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ""));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
};
const toUTC = (s) => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d); };
const fromUTC = (t) => { const d = new Date(t); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
const addDays = (s, n) => fromUTC(toUTC(s) + n * 86400000);
const dayDiff = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 86400000);   // b − a in days
const weekday = (s) => new Date(toUTC(s)).getUTCDay();
const weekStart = (s, firstDay = 0) => addDays(s, -((weekday(s) - firstDay + 7) % 7));

/* ---------------- cleaning ---------------- */
const cleanName = (v) => String(v == null ? "" : v).trim().slice(0, 20);
function cleanChore(c, today = ymd()) {
  if (!c || typeof c !== "object") return null;
  const title = String(c.title == null ? "" : c.title).trim().slice(0, 60);
  const who = [...new Set((Array.isArray(c.who) ? c.who : []).map(cleanName).filter(Boolean))].slice(0, 12);
  const repeat = REPEATS.includes(c.repeat) ? c.repeat : null;
  if (!title || !who.length || !repeat) return null;
  const out = {
    id: /^[a-z0-9]{4,24}$/.test(String(c.id || "")) ? String(c.id) : newId(),
    title, who, repeat,
    start: validDay(c.start) ? c.start : today,
    points: Number.isFinite(Number(c.points)) ? Math.max(0, Math.min(100, Math.round(Number(c.points)))) : 1
  };
  if (repeat === "days") {
    out.days = [...new Set((Array.isArray(c.days) ? c.days : []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
    if (!out.days.length) return null;
  }
  if (repeat === "once") {
    if (!validDay(c.date)) return null;
    out.date = c.date;
  }
  if (c.turns === true && who.length > 1) out.turns = true;
  return out;
}

function clean(data) {
  const d = data && typeof data === "object" && !Array.isArray(data) ? data : {};
  const seen = new Set();
  const chores = (Array.isArray(d.chores) ? d.chores : []).map((c) => cleanChore(c)).filter((c) => c && !seen.has(c.id) && seen.add(c.id)).slice(0, MAX_CHORES);
  const done = {};
  for (const [id, periods] of Object.entries(d.done && typeof d.done === "object" ? d.done : {})) {
    if (!/^[a-z0-9]{4,24}$/.test(id) || !periods || typeof periods !== "object") continue;
    for (const [p, who] of Object.entries(periods)) {
      if (!validDay(p) || !who || typeof who !== "object") continue;
      for (const [name, pts] of Object.entries(who)) {
        const n = cleanName(name), v = Number(pts);
        if (n && Number.isFinite(v)) ((done[id] = done[id] || {})[p] = done[id][p] || {})[n] = Math.max(0, Math.min(100, Math.round(v)));
      }
    }
  }
  const adjust = (Array.isArray(d.adjust) ? d.adjust : []).filter((a) => a && cleanName(a.name) && Number.isFinite(Number(a.points)))
    .map((a) => ({ id: /^[a-z0-9]{4,24}$/.test(String(a.id || "")) ? String(a.id) : newId(), name: cleanName(a.name),
      points: Math.max(-10000, Math.min(10000, Math.round(Number(a.points)))), note: String(a.note == null ? "" : a.note).trim().slice(0, 60), at: Number(a.at) || 0 }));
  return { chores, done, adjust };
}

const newId = () => crypto.randomBytes(6).toString("hex");

/* ---------------- who has what on a day ---------------- */
// The period a tick is saved under
function periodOf(c, date, firstDay = 0) {
  if (c.repeat === "once") return c.date;
  if (c.repeat === "weekly") return weekStart(date, firstDay);
  return date;
}

// Whether a repeating chore comes up on a day (a weekly one: in that day's week); once: on its date
function comesUp(c, date, firstDay = 0) {
  if (c.repeat === "once") return date === c.date;
  if (c.repeat === "weekly") return weekStart(date, firstDay) >= weekStart(c.start, firstDay);
  if (date < c.start) return false;
  return c.repeat === "daily" || c.days.includes(weekday(date));
}

// Taking turns: which time this is since it started (0, 1, 2…)
function turnIndex(c, date, firstDay = 0) {
  if (c.repeat === "daily") return dayDiff(c.start, date);
  if (c.repeat === "weekly") return Math.round(dayDiff(weekStart(c.start, firstDay), weekStart(date, firstDay)) / 7);
  if (c.repeat === "days") {
    // how many of its weekdays fell from start up to (not including) date
    const span = dayDiff(c.start, date), whole = Math.floor(span / 7);
    let n = whole * c.days.length;
    for (let i = whole * 7; i < span; i++) if (c.days.includes(weekday(addDays(c.start, i)))) n++;
    return n;
  }
  return 0;
}

// Who does it on a day: [] when it doesn't come up
function assignees(c, date, firstDay = 0) {
  if (!comesUp(c, date, firstDay)) return [];
  if (c.turns && c.who.length > 1) return [c.who[((turnIndex(c, date, firstDay) % c.who.length) + c.who.length) % c.who.length]];
  return c.who.slice();
}

const isDone = (data, c, period, name) => !!(data.done[c.id] && data.done[c.id][period] && data.done[c.id][period][name] != null);

/* A person's list for a day: [{ id, title, points, repeat, done, late?, turns?, since? }], open ones first */
function listFor(data, name, date = ymd(), firstDay = 0) {
  const items = [];
  for (const c of data.chores) {
    if (c.repeat === "once") {
      if (date < c.date) continue;
      const who = c.turns ? [c.who[0]] : c.who;
      if (!who.includes(name)) continue;
      const done = isDone(data, c, c.date, name);
      if (date > c.date && done) continue;   // done on an earlier day: gone
      items.push({ id: c.id, title: c.title, points: c.points, repeat: c.repeat, done, ...(date > c.date ? { late: true, since: c.date } : {}) });
      continue;
    }
    if (!assignees(c, date, firstDay).includes(name)) continue;
    items.push({ id: c.id, title: c.title, points: c.points, repeat: c.repeat, done: isDone(data, c, periodOf(c, date, firstDay), name), ...(c.turns ? { turns: true } : {}) });
  }
  const order = (i) => (i.done ? 2 : i.late ? 0 : 1);
  return items.sort((a, b) => order(a) - order(b) || a.title.localeCompare(b.title));
}

/* ---------------- points and streaks ---------------- */
function points(data, name) {
  let n = 0;
  for (const periods of Object.values(data.done)) for (const who of Object.values(periods)) if (who[name] != null) n += who[name];
  for (const a of data.adjust) if (a.name === name) n += a.points;
  return n;
}

// points earned from chores this week (adjustments not included)
function weekPoints(data, name, date = ymd(), firstDay = 0) {
  const from = weekStart(date, firstDay);
  let n = 0;
  for (const periods of Object.values(data.done)) for (const [p, who] of Object.entries(periods)) if (p >= from && p <= date && who[name] != null) n += who[name];
  return n;
}

function streak(data, name, date = ymd(), firstDay = 0) {
  const dated = data.chores.filter((c) => c.repeat !== "weekly" && (c.repeat === "once" ? (c.turns ? [c.who[0]] : c.who).includes(name) : c.who.includes(name)));
  if (!dated.length) return 0;
  const earliest = dated.reduce((m, c) => { const s = c.repeat === "once" ? c.date : c.start; return s < m ? s : m; }, date);
  let n = 0;
  for (let d = date; d >= earliest; d = addDays(d, -1)) {
    const due = dated.filter((c) => (c.repeat === "once" ? c.date === d && (c.turns ? [c.who[0]] : c.who).includes(name) : assignees(c, d, firstDay).includes(name)));
    if (!due.length) continue;
    const all = due.every((c) => isDone(data, c, periodOf(c, d, firstDay), name));
    if (all) n++;
    else if (d !== date) break;
  }
  return n;
}

/* Everything the screen shows, for the people in profiles order (people with no chores at all are left out) */
function board(data, people, date = ymd(), firstDay = 0) {
  return people.filter((name) => data.chores.some((c) => c.who.includes(name))).map((name) => {
    const items = listFor(data, name, date, firstDay);
    return { name, items, open: items.filter((i) => !i.done).length, doneCount: items.filter((i) => i.done).length,
      points: points(data, name), weekPoints: weekPoints(data, name, date, firstDay), streak: streak(data, name, date, firstDay) };
  });
}

/* ---------------- changes (each returns the new data; errors have .status = 400 and a sentence for the screen) ---------------- */
const fail = (msg) => { const e = new Error(msg); e.status = 400; throw e; };

// Tick a chore off for a person today, or undo it. Only what's on their list today can be ticked.
function toggle(data, id, name, date = ymd(), firstDay = 0) {
  const c = data.chores.find((x) => x.id === id);
  if (!c) fail("That chore isn't there any more");
  const item = listFor(data, name, date, firstDay).find((i) => i.id === id);
  if (!item) fail(`That isn't on ${name}'s list today`);
  const p = periodOf(c, date, firstDay);
  const per = (data.done[id] = data.done[id] || {});
  if (item.done) {
    delete per[p][name];
    if (!Object.keys(per[p]).length) delete per[p];
    if (!Object.keys(per).length) delete data.done[id];
  } else (per[p] = per[p] || {})[name] = c.points;
  return data;
}

// Add (no id) or change a chore. A changed chore keeps its start, so turns and streaks carry on.
function save(data, input, people, today = ymd()) {
  const known = new Set(people);
  const who = (Array.isArray(input && input.who) ? input.who : []).map(cleanName).filter((n) => known.has(n));
  const old = input && input.id ? data.chores.find((c) => c.id === input.id) : null;
  if (input && input.id && !old) fail("That chore isn't there any more");
  if (!String((input && input.title) || "").trim()) fail("Please give the chore a name");
  if (!who.length) fail("Choose who does it");
  if (input.repeat === "days" && !(Array.isArray(input.days) && input.days.length)) fail("Choose the days");
  if (input.repeat === "once" && !validDay(input.date)) fail("Choose the day");
  const c = cleanChore({ ...input, who, id: old ? old.id : newId(), start: old ? old.start : today }, today);
  if (!c) fail("Please check the chore");
  // a one-off moved to another day keeps nothing of the old day; changing how often a chore repeats starts its turns over
  if (old && old.repeat !== c.repeat) c.start = today;
  if (old) data.chores[data.chores.indexOf(old)] = c;
  else {
    if (data.chores.length >= MAX_CHORES) fail(`That's the most chores (${MAX_CHORES})`);
    data.chores.push(c);
  }
  return data;
}

// Remove a chore. Points already earned for it stay with the people who earned them.
function remove(data, id) {
  const i = data.chores.findIndex((c) => c.id === id);
  if (i < 0) fail("That chore isn't there any more");
  data.chores.splice(i, 1);
  return data;
}

function adjustPoints(data, name, pts, note, people) {
  const n = cleanName(name), v = Math.round(Number(pts));
  if (!people.includes(n)) fail("Choose a person");
  if (!Number.isFinite(v) || v === 0) fail("Choose how many points");
  if (Math.abs(v) > 10000) fail("That's too many points");
  data.adjust.push({ id: newId(), name: n, points: v, note: String(note == null ? "" : note).trim().slice(0, 60), at: Date.now() });
  if (data.adjust.length > 2000) data.adjust.splice(0, data.adjust.length - 2000);
  return data;
}

// A person was renamed (phone setup → People): their chores, ticks and points follow
function rename(data, from, to) {
  const a = cleanName(from), b = cleanName(to);
  if (!a || !b || a === b) return data;
  for (const c of data.chores) c.who = [...new Set(c.who.map((n) => (n === a ? b : n)))];
  for (const periods of Object.values(data.done)) for (const who of Object.values(periods)) if (who[a] != null) { who[b] = (who[b] || 0) + who[a]; delete who[a]; }
  for (const x of data.adjust) if (x.name === a) x.name = b;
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
// read, change, write (one change at a time: everything here is synchronous)
const change = (fn) => write(fn(read()));

module.exports = {
  FILE, REPEATS, bus, ymd, validDay, addDays, weekStart, weekday,
  clean, cleanChore, periodOf, comesUp, turnIndex, assignees, listFor, points, weekPoints, streak, board,
  toggle, save, remove, adjustPoints, rename, read, write, change
};
