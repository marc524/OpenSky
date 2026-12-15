/* Flight tracking with FlightAware AeroAPI (v4): the family's flights ("Mom, AA100, today"), checked on the Pi by one
 * checker, shown on the Flights page (a panel over the aircraft list), as a pill in the top bar on travel days, and
 * highlighted on the Flights map when the plane comes within range (adsb.fi reports its ICAO callsign).
 *
 * - The API key is in secrets.json → flightaware.apiKey (never sent to a browser). Personal plan: $0.005 per check
 *   (one "result set"), the first $5 a month free, 10 checks a minute at most.
 * - A monthly limit keeps the bill at $0: opensky.json → flights.monthlyLimit (dollars, default 4, 0 = no checks);
 *   checks stop once this month's would pass it. The count is kept in flights.json and starts over each month.
 * - Checks speed up as the flight gets close: hourly until 6 hours before departure, every 15 min until the final
 *   hour, then every 5 min; every 10 min in the air (5 min in the last half hour); stops at the gate or when cancelled.
 *   FlightAware only knows flights up to 2 days ahead, so a later one waits.
 * - flights.json sits next to opensky.json (OPENSKY_FLIGHTS overrides; part of backups):
 *     { flights: [{ id, ident, icao, date, label, added, faId?, info?, error?, checkedAt?, nextAt? }], usage: { month, calls } }
 *   info is what the screen shows (see summary()); a flight is dropped 3 hours after it reached the gate, at the end of
 *   the day it was cancelled, or 2 days after its date when FlightAware never found it.
 * OPENSKY_AEROAPI_URL points at another server, OPENSKY_AEROAPI_SPACING_MS shortens the wait between checks (tests).
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { EventEmitter } = require("events");
const { secret } = require("./secrets.js");

const API = () => (process.env.OPENSKY_AEROAPI_URL || "https://aeroapi.flightaware.com/aeroapi").replace(/\/+$/, "");
const SETTINGS = () => process.env.OPENSKY_SETTINGS || path.join(global.root_path || process.cwd(), "config", "opensky.json");
const FILE = () => process.env.OPENSKY_FLIGHTS || path.join(path.dirname(SETTINGS()), "flights.json");
const PRICE = 0.005;          // dollars per check (GET /flights/{ident}, one result set)
const MAX_FLIGHTS = 3;
const SPACING_MS = Number(process.env.OPENSKY_AEROAPI_SPACING_MS) >= 0 && process.env.OPENSKY_AEROAPI_SPACING_MS !== undefined ? Number(process.env.OPENSKY_AEROAPI_SPACING_MS) : 7000;   // Personal plan: 10 result sets a minute
const MIN = 60 * 1000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const bus = new EventEmitter();

// Two-letter (IATA) airline codes → the three-letter (ICAO) ones FlightAware asks for. Others are sent as typed.
const AIRLINES = {
  AA: "AAL", UA: "UAL", DL: "DAL", WN: "SWA", AS: "ASA", B6: "JBU", NK: "NKS", F9: "FFT", G4: "AAY", HA: "HAL",
  SY: "SCX", MX: "MXY", XP: "CXP", QX: "QXE", OO: "SKW", YX: "RPA", MQ: "ENY", OH: "JIA", "9E": "EDV", YV: "ASH",
  ZW: "AWI", PT: "PDT", C5: "UCA", G7: "GJS", EV: "ASQ", AC: "ACA", WS: "WJA", PD: "POE", TS: "TSC", AM: "AMX",
  Y4: "VOI", VB: "VIV", BA: "BAW", VS: "VIR", AF: "AFR", KL: "KLM", LH: "DLH", LX: "SWR", OS: "AUA", SN: "BEL",
  IB: "IBE", EI: "EIN", AY: "FIN", SK: "SAS", TP: "TAP", TK: "THY", LO: "LOT", FR: "RYR", U2: "EZY", EK: "UAE",
  QR: "QTR", EY: "ETD", QF: "QFA", NZ: "ANZ", JL: "JAL", NH: "ANA", KE: "KAL", OZ: "AAR", CX: "CPA", SQ: "SIA",
  BR: "EVA", CI: "CAL", AV: "AVA", CM: "CMP", LA: "LAN", AR: "ARG", ET: "ETH", SA: "SAA", AI: "AIC", "6E": "IGO"
};

/* ---------------- flight numbers and days ---------------- */
// "aa 100", "AA100", "AAL100", "UA1" → { ident: "AA100", icao: "AAL100" }; null when it isn't a flight number
function parseIdent(text) {
  const t = String(text == null ? "" : text).toUpperCase().replace(/[\s-]+/g, "");
  const m = t.match(/^([A-Z]{3}|[A-Z0-9]{2})(\d{1,4}[A-Z]?)$/);
  if (!m || /^\d+$/.test(m[1])) return null;
  const icao = m[1].length === 3 ? m[1] : AIRLINES[m[1]] || m[1];
  const iata = m[1].length === 2 ? m[1] : Object.keys(AIRLINES).find((k) => AIRLINES[k] === m[1]);
  return { ident: `${iata || m[1]}${m[2]}`, icao: `${icao}${m[2]}` };
}

const pad = (n) => String(n).padStart(2, "0");
const ymd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const validDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || "")) && !isNaN(Date.parse(`${s}T12:00:00Z`));
const addDays = (s, n) => { const [y, m, d] = s.split("-").map(Number); return ymd(new Date(y, m - 1, d + n)); };
const dayStart = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d).getTime(); };   // local midnight
const month = (now = Date.now()) => ymd(new Date(now)).slice(0, 7);

// the calendar day of an instant in a time zone (the airport's), "YYYY-MM-DD"
function dayIn(ms, tz) {
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz || undefined, year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}`;
  } catch (e) { return ymd(new Date(ms)); }
}

/* ---------------- settings ---------------- */
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return d; } };
function settings() {
  const s = readJson(SETTINGS(), {});
  const f = s.flights && typeof s.flights === "object" ? s.flights : {};
  const limit = Number(f.monthlyLimit);
  return {
    limit: Number.isFinite(limit) && limit >= 0 && limit <= 100 ? limit : 4,
    h12: !(s.locale && s.locale.timeFormat === 24)
  };
}
const keySet = () => !!String(secret("flightaware.apiKey", "") || "").trim();

/* ---------------- what the screen shows ---------------- */
const at = (v) => { const t = Date.parse(v || ""); return Number.isFinite(t) ? t : null; };
const lateMin = (delaySec, est, sch) => {
  if (Number.isFinite(delaySec)) return Math.round(delaySec / 60);
  return est && sch ? Math.round((est - sch) / MIN) : null;
};

// "4:40 PM" in the airport's time, with its zone ("4:40 PM PST") when that differs from the Pi's
function clock(ms, tz, h12 = true) {
  if (!Number.isFinite(ms)) return "";
  const opts = { hour: "numeric", minute: "2-digit", hour12: h12 };
  let text;
  try { text = new Date(ms).toLocaleTimeString("en-US", { ...opts, timeZone: tz || undefined }); } catch (e) { text = new Date(ms).toLocaleTimeString("en-US", opts); tz = null; }
  if (tz) {
    const off = (zone) => new Date(ms).toLocaleString("en-US", { timeZone: zone, hour: "numeric", minute: "numeric", day: "numeric", hour12: false });
    let same = true;
    try { same = off(tz) === off(Intl.DateTimeFormat().resolvedOptions().timeZone); } catch (e) { /* keep */ }
    if (!same) {
      const zone = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(new Date(ms)).find((p) => p.type === "timeZoneName");
      if (zone) text += ` ${zone.value}`;
    }
  }
  return text;
}

const place = (a) => a ? { code: a.code_iata || a.code_lid || a.code_icao || a.code || "", city: a.city || a.name || "", tz: a.timezone || null } : { code: "", city: "", tz: null };

// FlightAware's flight → the facts and the words the screen shows
function summary(f, now = Date.now(), h12 = true) {
  const from = place(f.origin), to = place(f.destination);
  const dep = { scheduled: at(f.scheduled_out) || at(f.scheduled_off), estimated: at(f.estimated_out) || at(f.estimated_off), actual: at(f.actual_out) };
  const arr = { scheduled: at(f.scheduled_in) || at(f.scheduled_on), estimated: at(f.estimated_in) || at(f.estimated_on), landing: at(f.actual_on) || at(f.estimated_on), actual: at(f.actual_in) };
  const off = at(f.actual_off), on = at(f.actual_on);
  const depLate = lateMin(f.departure_delay, dep.estimated, dep.scheduled), arrLate = lateMin(f.arrival_delay, arr.estimated, arr.scheduled);
  const phase = f.cancelled ? "cancelled" : f.diverted ? "diverted" : arr.actual ? "arrived" : on ? "landed" : off ? "air" : dep.actual ? "taxi" : "scheduled";
  const late = (m) => (m >= 5 ? `${m} min late` : m <= -5 ? `${-m} min early` : "on time");
  const departs = dep.actual || dep.estimated || dep.scheduled, lands = on || arr.estimated || arr.landing || arr.scheduled;
  const gateIn = f.gate_destination ? `gate ${f.gate_destination}` : "";
  let headline, short, tone = "good";
  if (phase === "cancelled") { headline = "Cancelled"; short = "cancelled"; tone = "bad"; }
  else if (phase === "diverted") { headline = "Diverted"; short = "diverted"; tone = "bad"; }
  else if (phase === "arrived") { headline = `Arrived${gateIn ? `, at ${gateIn}` : ""}`; short = gateIn ? `at ${gateIn}` : "arrived"; tone = "done"; }
  else if (phase === "landed") { headline = `Landed ${clock(on, to.tz, h12)}, taxiing to the gate`; short = `landed ${clock(on, to.tz, h12)}`; tone = "done"; }
  else if (phase === "air") { headline = `In the air, lands ${clock(lands, to.tz, h12)}`; short = `lands ${clock(lands, to.tz, h12)}`; tone = arrLate >= 15 ? "late" : "good"; if (arrLate >= 5) short += ` (${arrLate} min late)`; }
  else if (phase === "taxi") { headline = "Left the gate"; short = `departing, lands ${clock(lands, to.tz, h12)}`; tone = depLate >= 15 ? "late" : "good"; }
  else {
    headline = depLate >= 5 ? `Departing ${depLate} min late` : "On time";
    short = `departs ${clock(departs, from.tz, h12)}${depLate >= 5 ? ` (${depLate} min late)` : ""}`;
    tone = depLate >= 15 ? "late" : "good";
  }
  const progress = phase === "arrived" || phase === "landed" ? 100 : phase === "air" ? Math.max(1, Math.min(99, Number(f.progress_percent) || 0)) : 0;
  return {
    faId: f.fa_flight_id || null, ident: f.ident_iata || f.ident || "", icao: f.ident_icao || f.ident || "",
    phase, headline, short, tone, progress, aircraft: f.aircraft_type || "",
    from: { ...from, time: clock(departs, from.tz, h12), scheduled: clock(dep.scheduled, from.tz, h12), late: depLate, lateText: depLate == null ? "" : late(depLate), gate: f.gate_origin || "", terminal: f.terminal_origin || "" },
    to: { ...to, time: clock(lands, to.tz, h12), scheduled: clock(arr.scheduled, to.tz, h12), late: arrLate, lateText: arrLate == null ? "" : late(arrLate), gate: f.gate_destination || "", terminal: f.terminal_destination || "", baggage: f.baggage_claim || "" },
    departsAt: departs, landsAt: lands, landedAt: on, arrivedAt: arr.actual, scheduledOut: dep.scheduled
  };
}

// From when until when the top-bar pill shows: the travel day (from its local midnight, or 12 hours before departure
// if that is earlier) until 2 hours after landing; a cancelled flight until the end of its day
function pillWindow(flight) {
  const s = flight.info, start = dayStart(flight.date);
  if (!s) return { from: start, until: dayStart(addDays(flight.date, 1)) };
  const from = Math.min(start, s.departsAt ? s.departsAt - 12 * HOUR : start);
  if (s.phase === "cancelled" || s.phase === "diverted") return { from, until: Math.max(dayStart(addDays(flight.date, 1)), (s.departsAt || 0) + 6 * HOUR) };
  const landed = s.landedAt || s.arrivedAt;
  return { from, until: landed ? landed + 2 * HOUR : null };
}

// When to check next (ms from now), or null = no more checks
function nextDelay(flight, now = Date.now()) {
  const s = flight.info;
  if (s && (s.phase === "arrived" || s.phase === "cancelled")) return null;
  if (s && s.phase === "diverted") return 30 * MIN;
  if (!s) {
    // FlightAware knows flights up to 2 days ahead: wait until then; afterwards look again hourly
    const searchable = dayStart(addDays(flight.date, -2)) + 5 * MIN;
    return searchable > now ? searchable - now : HOUR;
  }
  if (s.phase === "landed") return 5 * MIN;
  if (s.phase === "air") return s.landsAt && s.landsAt - now < 30 * MIN ? 5 * MIN : 10 * MIN;
  if (s.phase === "taxi") return 5 * MIN;
  const until = (s.departsAt || 0) - now;
  if (until > 6 * HOUR) return Math.min(HOUR, until - 6 * HOUR + MIN);
  if (until > HOUR) return Math.min(15 * MIN, until - HOUR + MIN);
  return 5 * MIN;
}

/* ---------------- flights.json ---------------- */
const validId = (v) => /^[a-f0-9]{8,24}$/.test(String(v || ""));
function clean(data) {
  const d = data && typeof data === "object" && !Array.isArray(data) ? data : {};
  const seen = new Set();
  const flights = (Array.isArray(d.flights) ? d.flights : []).filter((f) => f && validId(f.id) && !seen.has(f.id) && seen.add(f.id)
    && parseIdent(f.ident) && validDay(f.date)).map((f) => ({
    id: f.id, ident: parseIdent(f.ident).ident, icao: parseIdent(f.icao || f.ident).icao, date: f.date,
    label: String(f.label || "").trim().slice(0, 20), added: Number(f.added) || Date.now(),
    ...(typeof f.faId === "string" && f.faId.length < 120 ? { faId: f.faId } : {}),
    ...(f.info && typeof f.info === "object" ? { info: f.info } : {}),
    ...(typeof f.error === "string" ? { error: f.error.slice(0, 200) } : {}),
    ...(Number.isFinite(f.checkedAt) ? { checkedAt: f.checkedAt } : {}),
    ...(f.nextAt === null || Number.isFinite(f.nextAt) ? { nextAt: f.nextAt } : {})
  })).slice(0, MAX_FLIGHTS);
  const u = d.usage && typeof d.usage === "object" ? d.usage : {};
  const usage = { month: /^\d{4}-\d{2}$/.test(u.month || "") ? u.month : month(), calls: Number.isInteger(u.calls) && u.calls >= 0 ? u.calls : 0 };
  if (usage.month !== month()) { usage.month = month(); usage.calls = 0; }
  return { flights, usage };
}
function read() { return clean(readJson(FILE(), {})); }
function write(data) {
  const f = FILE();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(data, null, 1));
  fs.renameSync(`${f}.tmp`, f);
  bus.emit("change");
  return data;
}
const change = (fn) => write(fn(read()));

/* ---------------- changes (errors have .status = 400 and a sentence for the screen) ---------------- */
const fail = (msg) => { const e = new Error(msg); e.status = 400; throw e; };

function add(input, now = Date.now()) {
  const id = parseIdent(input && input.ident);
  if (!id) fail("Type the flight number, like AA100 or UA 1234");
  const today = ymd(new Date(now));
  const date = input && input.date === "tomorrow" ? addDays(today, 1) : input && validDay(input.date) ? input.date : today;
  if (date < addDays(today, -1)) fail("That day is past");
  if (date > addDays(today, 30)) fail("Pick a day in the next month");
  let made;
  change((d) => {
    if (d.flights.some((f) => f.icao === id.icao && f.date === date)) fail(`${id.ident} on that day is already tracked`);
    if (d.flights.length >= MAX_FLIGHTS) fail(`That's the most flights at once (${MAX_FLIGHTS}). Remove one first.`);
    made = { id: crypto.randomBytes(6).toString("hex"), ident: id.ident, icao: id.icao, date, label: String((input && input.label) || "").trim().slice(0, 20), added: now };
    d.flights.push(made);
    return d;
  });
  return made;
}

function remove(id) {
  change((d) => {
    const i = d.flights.findIndex((f) => f.id === id);
    if (i < 0) fail("That flight isn't tracked any more");
    d.flights.splice(i, 1);
    return d;
  });
}

// done with a flight: 3 hours at the gate, the end of a cancelled flight's day, or 2 days after a flight never found
function expired(f, now = Date.now()) {
  const s = f.info;
  if (s && s.phase === "arrived") return now - (s.arrivedAt || f.checkedAt || now) > 3 * HOUR;
  if (s && s.phase === "cancelled") return now > pillWindow(f).until;
  return now > dayStart(addDays(f.date, s ? 3 : 2));
}

/* What the screens get: the flights (soonest first) with their pill windows, this month's checks and the limit */
function state(now = Date.now()) {
  const d = read(), set = settings();
  const cap = Math.floor(set.limit / PRICE + 1e-9);
  return {
    keySet: keySet(),
    flights: d.flights.map((f) => ({ id: f.id, ident: f.ident, icao: (f.info && f.info.icao) || f.icao, date: f.date, label: f.label, info: f.info || null,
      error: f.error || null, checkedAt: f.checkedAt || null, nextAt: f.nextAt || null, pill: pillWindow(f) }))
      .sort((a, b) => ((a.info && a.info.departsAt) || dayStart(a.date)) - ((b.info && b.info.departsAt) || dayStart(b.date))),
    usage: { calls: d.usage.calls, dollars: +(d.usage.calls * PRICE).toFixed(3), limit: set.limit, capped: d.usage.calls >= cap },
    today: ymd(new Date(now))
  };
}

/* ---------------- asking FlightAware ---------------- */
let lastCall = 0, queue = Promise.resolve();

// one check (waits its turn: at most one every SPACING_MS); counts toward the month first, so a failed one is counted too
function lookup(flight, fetcher = global.fetch) {
  const run = async () => {
    const wait = lastCall + SPACING_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    const key = String(secret("flightaware.apiKey", "") || "").trim();
    if (!key) fail("Add your FlightAware API key on the phone: phone setup → Flights");
    const set = settings();
    let allowed = false;
    change((d) => { if (d.usage.calls < Math.floor(set.limit / PRICE + 1e-9)) { d.usage.calls++; allowed = true; } return d; });
    if (!allowed) fail(`This month's limit ($${set.limit.toFixed(2)}) is used up; checks start again next month`);
    lastCall = Date.now();
    let url;
    if (flight.faId) url = `${API()}/flights/${encodeURIComponent(flight.faId)}?ident_type=fa_flight_id`;
    else {
      // flights scheduled from the day before to the day after (the airport's day can differ from ours); FlightAware
      // looks at most 2 days ahead
      const start = new Date(dayStart(addDays(flight.date, -1))), end = new Date(Math.min(dayStart(addDays(flight.date, 2)), Date.now() + 2 * DAY - 10 * MIN));
      const iso = (t) => t.toISOString().replace(/\.\d{3}Z$/, "Z");
      url = `${API()}/flights/${encodeURIComponent(flight.icao)}?ident_type=designator&start=${iso(start)}&end=${iso(end)}&max_pages=1`;
    }
    const res = await fetcher(url, { headers: { "x-apikey": key, Accept: "application/json" }, signal: AbortSignal.timeout(20000) });
    if (res.status === 401 || res.status === 403) fail("FlightAware didn't accept the API key. Check it on the phone: phone setup → Flights");
    if (res.status === 429) { const e = new Error("FlightAware asked to slow down; trying again soon"); e.retry = 2 * MIN; throw e; }
    if (!res.ok) { const e = new Error(`FlightAware answered ${res.status}`); e.retry = 15 * MIN; throw e; }
    const body = await res.json();
    return pick(Array.isArray(body && body.flights) ? body.flights : [], flight);
  };
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}

// the flight leaving on that day (in the departure airport's own day; else the one closest to that day's noon)
function pick(list, flight) {
  if (flight.faId) return list.find((f) => f.fa_flight_id === flight.faId) || list[0] || null;
  const when = (f) => at(f.scheduled_out) || at(f.scheduled_off);
  const sameDay = list.filter((f) => when(f) && dayIn(when(f), f.origin && f.origin.timezone) === flight.date);
  if (sameDay.length) return sameDay.sort((a, b) => when(a) - when(b))[0];
  const noon = dayStart(flight.date) + 12 * HOUR;
  const near = list.filter((f) => when(f) && Math.abs(when(f) - noon) < 18 * HOUR).sort((a, b) => Math.abs(when(a) - noon) - Math.abs(when(b) - noon));
  return near[0] || null;
}

/* ---------------- the checker (one per Pi: started by the top bar's helper) ---------------- */
class Checker {
  constructor(fetcher) { this.fetcher = fetcher || ((...a) => global.fetch(...a)); this.timer = null; this.running = false; this.busy = false; this.onChange = () => this.schedule(); }
  start() { if (this.running) return; this.running = true; bus.on("change", this.onChange); this.schedule(); }
  stop() { this.running = false; clearTimeout(this.timer); bus.off("change", this.onChange); }

  // the next due flight decides the timer; new flights (no nextAt) are due now
  schedule() {
    if (!this.running || this.busy) return;
    clearTimeout(this.timer);
    const d = read(), now = Date.now();
    if (d.flights.some((f) => expired(f, now))) { change((x) => { x.flights = x.flights.filter((f) => !expired(f, now)); return x; }); return; }   // (writes → schedule again)
    const due = d.flights.map((f) => (f.nextAt === undefined ? now : f.nextAt)).filter((t) => t !== null && Number.isFinite(t));
    // wake at least hourly to drop finished flights and start over at a new month
    const next = Math.min(now + HOUR, ...due);
    this.timer = setTimeout(() => this.run(), Math.max(0, Math.min(next - now, 2 ** 31 - 1)));
  }

  async run() {
    if (!this.running || this.busy) return;
    this.busy = true;
    try {
      const now = Date.now();
      for (const f of read().flights) if ((f.nextAt === undefined ? now : f.nextAt) !== null && (f.nextAt === undefined ? now : f.nextAt) <= now) await this.check(f.id);
    } finally { this.busy = false; this.schedule(); }
  }

  // check one flight now and save what came back (also for "Check now" on the screen)
  async check(id) {
    const f = read().flights.find((x) => x.id === id);
    if (!f) return;
    let found = null, error = null, retry = null;
    if (!keySet()) error = "Add your FlightAware API key on the phone: phone setup → Flights";
    else {
      try { found = await lookup(f, this.fetcher); } catch (e) { error = e.message; retry = e.retry || (e.status === 400 ? null : 15 * MIN); }
    }
    const now = Date.now(), h12 = settings().h12;
    change((d) => {
      const x = d.flights.find((y) => y.id === id);
      if (!x) return d;
      x.checkedAt = now;
      if (found) {
        x.info = summary(found, now, h12);
        if (x.info.faId) x.faId = x.info.faId;
        delete x.error;
        const wait = nextDelay(x, now);
        x.nextAt = wait === null ? null : now + wait;
      } else if (error) {
        x.error = error;
        // no key / limit used up: wait for a change (a new key or month starts the checks again via the hourly wake)
        x.nextAt = retry ? now + retry : now + HOUR;
      } else {
        x.error = `FlightAware has no ${x.ident} on that day (yet)`;
        const wait = nextDelay({ ...x, info: null }, now);
        x.nextAt = now + Math.max(wait, HOUR);
        if (x.info) delete x.info;
      }
      return d;
    });
  }
}

// a new API key or a higher limit: flights waiting after an error are checked again right away
function retryErrors() {
  if (!read().flights.some((f) => f.error)) return;
  change((d) => { d.flights.forEach((f) => { if (f.error) delete f.nextAt; }); return d; });
}

let checker = null;
function service(fetcher) { if (!checker) { checker = new Checker(fetcher); checker.start(); } return checker; }

module.exports = {
  parseIdent, summary, pillWindow, nextDelay, clean, read, write, change, add, remove, expired, state, lookup, pick,
  Checker, service, retryErrors, bus, FILE, PRICE, MAX_FLIGHTS, AIRLINES, dayIn, clock, ymd, addDays
};
