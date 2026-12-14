/* OpenSky countdowns (server side): a trip, a birthday or a big day with days to go, a title and a photo.
 * One list, in opensky.json → countdowns: { keepDays, items: [{ id, title, date: "YYYY-MM-DD", yearly?, color?, photo?, home? }] }.
 * Phone setup edits it (saved with everything else on Finish); the Countdowns page adds and removes from the screen (add /
 * remove below, written straight into opensky.json). After a change `bus` says "change", so Home and the page redraw at once.
 *
 * Photos: one per countdown, in countdown-photos/ next to opensky.json (OPENSKY_COUNTDOWN_PHOTOS = another folder, for tests),
 * named after its id; shown through /opensky-countdown/<id> (MMM-OpenSky-Home's node helper).
 *   save(id, bytes) · copyFrom(id, file) (a photo from the photo library) · removePhoto(id) · read(id) → { type, body } | null
 * Ids are lowercase letters and digits only, so an id can never point outside the folder.
 * (Built on chelming/OpenSky's countdowns, MIT: https://github.com/chelming/OpenSky)
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { EventEmitter } = require("events");

const MM_ROOT = global.root_path || process.cwd();
const SETTINGS = () => process.env.OPENSKY_SETTINGS || path.join(MM_ROOT, "config", "opensky.json");
const DIR = () => process.env.OPENSKY_COUNTDOWN_PHOTOS || path.join(path.dirname(SETTINGS()), "countdown-photos");
const MAX_BYTES = 6 * 1024 * 1024;       // an upload (the phone page shrinks it first)
const MAX_LIBRARY = 40 * 1024 * 1024;    // a library photo is copied as it is
const MAX_ITEMS = 24, MAX_TITLE = 60;
const ID_RE = /^[a-z0-9]{4,24}$/;
const fail = (m, status) => Object.assign(new Error(m), { status });
const bus = new EventEmitter();

/* ---------------- the list ---------------- */

const validDate = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ""));
  if (!m) return false;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3];
};
const colorOk = (c) => /^[a-z]+$|^#[0-9a-f]{6}$/i.test(String(c || ""));

// opensky.json → countdowns, cleaned: what the screens show (config.js uses the same rules)
function clean(settings) {
  const cd = (settings && settings.countdowns && typeof settings.countdowns === "object" && !Array.isArray(settings.countdowns)) ? settings.countdowns : {};
  const items = (Array.isArray(cd.items) ? cd.items : [])
    .filter((c) => c && ID_RE.test(String(c.id)) && String(c.title == null ? "" : c.title).trim() && validDate(c.date))
    .filter((c, i, all) => all.findIndex((q) => q.id === c.id) === i).slice(0, MAX_ITEMS)
    .map((c) => ({ id: String(c.id), title: String(c.title).trim().slice(0, MAX_TITLE), date: String(c.date), yearly: c.yearly === true,
      photo: c.photo === true, color: colorOk(c.color) ? String(c.color) : "orange", home: c.home !== false }));
  const keepDays = Number.isFinite(Number(cd.keepDays)) ? Math.min(365, Math.max(0, Math.round(Number(cd.keepDays)))) : 0;
  return { items, keepDays };
}

// a damaged opensky.json (a typo from editing it by hand) is never replaced
function readSettings() {
  try { return JSON.parse(fs.readFileSync(SETTINGS(), "utf8")) || {}; } catch (e) {
    if (e.code === "ENOENT") return {};
    throw fail("opensky.json has a mistake, so nothing was changed — fix it first (opensky check shows where)", 409);
  }
}
const list = () => { try { return clean(readSettings()); } catch (e) { return clean({}); } };

function change(fn) {
  const s = readSettings();
  s.countdowns = (s.countdowns && typeof s.countdowns === "object" && !Array.isArray(s.countdowns)) ? s.countdowns : {};
  s.countdowns.items = Array.isArray(s.countdowns.items) ? s.countdowns.items : [];
  fn(s.countdowns);
  const f = SETTINGS();
  if (fs.existsSync(f)) fs.copyFileSync(f, `${f}.bak`);
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(s, null, 2) + "\n");
  fs.renameSync(`${f}.tmp`, f);
  bus.emit("change");
}

// from the screen: a name, a date, every year or not (orange, no photo; phone setup can add those later)
function add(title, date, yearly) {
  const t = String(title || "").replace(/\s+/g, " ").trim().slice(0, MAX_TITLE);
  if (!t) throw fail("Please give it a name", 400);
  if (!validDate(date)) throw fail("Please pick a date", 400);
  const id = "c" + crypto.randomBytes(5).toString("hex");
  change((cd) => {
    if (cd.items.length >= MAX_ITEMS) throw fail(`There's room for ${MAX_ITEMS} countdowns. Remove one first.`, 400);
    cd.items.push({ id, title: t, date: String(date), ...(yearly ? { yearly: true } : {}), color: "orange" });
  });
  return id;
}

function remove(id) {
  id = String(id || "");
  change((cd) => {
    const n = cd.items.length;
    cd.items = cd.items.filter((c) => !(c && c.id === id));
    if (cd.items.length === n) throw fail("That countdown isn't there any more", 404);
  });
  removePhoto(id);
}

/* ---------------- photos ---------------- */

function typeOf(b) {
  if (b[0] === 0xff && b[1] === 0xd8) return ["jpg", "image/jpeg"];
  if (b.length > 8 && b.toString("ascii", 1, 4) === "PNG") return ["png", "image/png"];
  if (b.length > 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return ["webp", "image/webp"];
  return null;
}
const files = (id) => ["jpg", "png", "webp"].map((e) => path.join(DIR(), `${id}.${e}`));

function removePhoto(id) {
  if (!ID_RE.test(String(id))) return;
  for (const f of files(id)) { try { fs.unlinkSync(f); } catch (e) { /* not there */ } }
}

function save(id, body, max = MAX_BYTES) {
  if (!ID_RE.test(String(id))) throw fail("That countdown has no photo slot yet", 400);
  if (!Buffer.isBuffer(body) || !body.length) throw fail("Please choose a photo first", 400);
  if (body.length > max) throw fail(`That photo is too big (${Math.round(max / 1048576)} MB at most)`, 413);
  const t = typeOf(body);
  if (!t) throw fail("That isn't a photo OpenSky can show (JPEG, PNG or WebP)", 400);
  fs.mkdirSync(DIR(), { recursive: true });
  removePhoto(id);
  const f = path.join(DIR(), `${id}.${t[0]}`);
  fs.writeFileSync(`${f}.tmp`, body);
  fs.renameSync(`${f}.tmp`, f);
}

// a photo from the photo library (the path photos.findInFolder gave)
function copyFrom(id, file) { save(id, fs.readFileSync(file), MAX_LIBRARY); }

function read(id) {
  if (!ID_RE.test(String(id))) return null;
  for (const f of files(id)) {
    try { const body = fs.readFileSync(f); const t = typeOf(body); if (t) return { type: t[1], body }; } catch (e) { /* next */ }
  }
  return null;
}

module.exports = { clean, list, add, remove, bus, save, copyFrom, removePhoto, read, validDate, MAX_BYTES, MAX_ITEMS, ID_RE };
