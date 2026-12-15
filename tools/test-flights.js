// Flight tracking (lib/flights.js) against a fake FlightAware AeroAPI: flight numbers, what the screen shows in each phase,
// when the next check is due, the top-bar pill's window, adding and removing, the checker (key header, the day's flight,
// then its fa_flight_id), a refused key, the monthly limit, finished flights dropped, and the Flights page's helper.
// Run: node tools/test-flights.js
process.env.TZ = "America/Chicago";
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const Module = require("module");

let passed = 0, failed = 0;
const ok = (name, cond, info) => { if (cond) { passed++; console.log(`PASS  ${name}`); } else { failed++; console.log(`FAIL  ${name}${info !== undefined ? "  — " + JSON.stringify(info) : ""}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-flights-"));
process.env.OPENSKY_SETTINGS = path.join(tmp, "opensky.json");
process.env.OPENSKY_SECRETS = path.join(tmp, "secrets.json");
process.env.OPENSKY_FLIGHTS = path.join(tmp, "flights.json");
process.env.OPENSKY_AEROAPI_SPACING_MS = "0";
fs.writeFileSync(process.env.OPENSKY_SETTINGS, JSON.stringify({ locale: { timeFormat: 12 } }));
fs.writeFileSync(process.env.OPENSKY_SECRETS, JSON.stringify({ flightaware: { apiKey: "good-key" } }));

const MIN = 60000, HOUR = 60 * MIN;
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const LAX = { code: "KLAX", code_icao: "KLAX", code_iata: "LAX", timezone: "America/Los_Angeles", name: "Los Angeles Intl", city: "Los Angeles" };
const ORD = { code: "KORD", code_icao: "KORD", code_iata: "ORD", timezone: "America/Chicago", name: "Chicago O'Hare Intl", city: "Chicago" };
// a flight leaving at `dep`, landing 4 hours later, with FlightAware's fields
function fa(dep, extra = {}) {
  return { ident: "AAL100", ident_icao: "AAL100", ident_iata: "AA100", fa_flight_id: `AAL100-${dep}`, origin: LAX, destination: ORD,
    scheduled_out: iso(dep), estimated_out: iso(dep), actual_out: null, scheduled_off: iso(dep + 15 * MIN), actual_off: null,
    scheduled_on: iso(dep + 4 * HOUR - 10 * MIN), estimated_on: iso(dep + 4 * HOUR - 10 * MIN), actual_on: null,
    scheduled_in: iso(dep + 4 * HOUR), estimated_in: iso(dep + 4 * HOUR), actual_in: null,
    departure_delay: 0, arrival_delay: 0, progress_percent: 0, status: "Scheduled", aircraft_type: "A321",
    gate_origin: "41", gate_destination: "H12", terminal_origin: "4", terminal_destination: "3", baggage_claim: null,
    cancelled: false, diverted: false, ...extra };
}

let hits = [], reply = () => ({ status: 200, body: { flights: [] } });
const server = http.createServer((req, res) => {
  hits.push({ url: req.url, key: req.headers["x-apikey"] });
  const r = reply(req);
  res.writeHead(r.status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(r.body));
});

server.listen(0, "127.0.0.1", async () => {
  process.env.OPENSKY_AEROAPI_URL = `http://127.0.0.1:${server.address().port}/aeroapi`;
  const F = require("../lib/flights.js");
  const now = Date.now();
  try {
    /* ---- flight numbers ---- */
    const p = (t) => { const r = F.parseIdent(t); return r ? `${r.ident}/${r.icao}` : null; };
    ok("F1 flight numbers: two-letter codes get FlightAware's three-letter one, spaces and case don't matter, nonsense is refused",
      p("aa 100") === "AA100/AAL100" && p("AAL100") === "AA100/AAL100" && p("ua1") === "UA1/UAL1" && p("WN-1234") === "WN1234/SWA1234"
      && p("B6 23") === "B623/JBU23" && p("XQ77") === "XQ77/XQ77" && p("hello") === null && p("1234") === null && p("") === null,
      ["aa 100", "AAL100", "ua1", "WN-1234", "B6 23", "XQ77", "hello", "1234"].map(p));

    /* ---- what the screen shows ---- */
    const dep = now + 3 * HOUR;
    const s1 = F.summary(fa(dep, { estimated_out: iso(dep + 35 * MIN), departure_delay: 35 * 60 }), now);
    ok("F2 before departure, 35 min late: \"Departing 35 min late\", the pill says when it leaves in LA's time with its zone, late tone",
      s1.phase === "scheduled" && s1.headline === "Departing 35 min late" && s1.tone === "late" && /^departs \d{1,2}:\d{2} [AP]M PST \(35 min late\)$/.test(s1.short)
      && s1.from.code === "LAX" && s1.to.code === "ORD" && s1.from.gate === "41" && s1.from.scheduled !== s1.from.time, s1);
    const air = F.summary(fa(now - 2 * HOUR, { actual_out: iso(now - 2 * HOUR), actual_off: iso(now - 110 * MIN), progress_percent: 55, arrival_delay: 15 * 60,
      estimated_on: iso(now + 100 * MIN), estimated_in: iso(now + 110 * MIN) }), now);
    ok("F3 in the air: \"In the air, lands …\" in Chicago's time (no zone: the Pi's own), 15 min late, progress 55",
      air.phase === "air" && /^In the air, lands \d{1,2}:\d{2} [AP]M$/.test(air.headline) && /\(15 min late\)$/.test(air.short) && air.progress === 55 && air.tone === "late", air);
    const landed = F.summary(fa(now - 5 * HOUR, { actual_out: iso(now - 5 * HOUR), actual_off: iso(now - 290 * MIN), actual_on: iso(now - 5 * MIN) }), now);
    const arrived = F.summary(fa(now - 5 * HOUR, { actual_out: iso(now - 5 * HOUR), actual_off: iso(now - 290 * MIN), actual_on: iso(now - 10 * MIN), actual_in: iso(now - 2 * MIN), baggage_claim: "7" }), now);
    const cancelled = F.summary(fa(dep, { cancelled: true }), now);
    ok("F4 landed → \"Landed …, taxiing to the gate\"; at the gate → \"Arrived, at gate H12\" with the bags' carousel; cancelled → \"Cancelled\"",
      landed.phase === "landed" && /^Landed .*taxiing/.test(landed.headline) && arrived.phase === "arrived" && arrived.headline === "Arrived, at gate H12"
      && arrived.to.baggage === "7" && arrived.progress === 100 && cancelled.phase === "cancelled" && cancelled.tone === "bad", [landed.headline, arrived.headline, cancelled.headline]);

    /* ---- when to check ---- */
    const fl = (info, date = F.ymd()) => ({ date, info });
    const d = (info, date) => F.nextDelay(fl(info, date), now);
    const sch = (h) => ({ phase: "scheduled", departsAt: now + h * HOUR });
    ok("F5 checks: hourly > 6 h before, ≤ 15 min within 6 h, 5 min in the last hour, 10 min in the air (5 near landing), none at the gate or cancelled; a flight 5 days off waits until 2 days before",
      d(sch(10)) === HOUR && d(sch(3)) === 15 * MIN && d(sch(0.5)) === 5 * MIN && d({ phase: "air", landsAt: now + 2 * HOUR }) === 10 * MIN
      && d({ phase: "air", landsAt: now + 20 * MIN }) === 5 * MIN && d({ phase: "arrived" }) === null && d({ phase: "cancelled" }) === null
      && d(null, F.addDays(F.ymd(), 5)) > 2 * 24 * HOUR && d(null) === HOUR,
      [d(sch(10)), d(sch(3)), d(sch(0.5)), d(null, F.addDays(F.ymd(), 5))]);

    /* ---- the pill ---- */
    const w1 = F.pillWindow({ date: F.ymd(), info: { phase: "air", departsAt: now - HOUR } });
    const w2 = F.pillWindow({ date: F.ymd(), info: { phase: "arrived", departsAt: now - 5 * HOUR, landedAt: now - 30 * MIN, arrivedAt: now - 20 * MIN } });
    ok("F6 the pill shows from the travel day's start until 2 hours after landing",
      w1.from <= now && w1.until === null && w2.until === now - 30 * MIN + 2 * HOUR, [w1, w2]);

    /* ---- adding and removing ---- */
    let err = (fn) => { try { fn(); return null; } catch (e) { return e.message; } };
    const a = F.add({ ident: "aa 100", date: "today", label: "Mom" }, now);
    ok("F7 add: today's AA100 for Mom is saved as AAL100", a.icao === "AAL100" && a.date === F.ymd() && a.label === "Mom" && F.read().flights.length === 1, a);
    ok("F8 the same flight twice, a bad number, a past day are refused with a sentence",
      /already tracked/.test(err(() => F.add({ ident: "AAL100", date: "today" }, now))) && /flight number/.test(err(() => F.add({ ident: "hi" }, now)))
      && /past/.test(err(() => F.add({ ident: "UA1", date: F.addDays(F.ymd(), -3) }, now))));
    F.add({ ident: "UA1", date: "tomorrow" }, now); F.add({ ident: "DL2", date: "today" }, now);
    ok("F9 at most 3 flights at once", /most flights/.test(err(() => F.add({ ident: "WN5", date: "today" }, now))) && F.read().flights.length === 3);
    for (const f of F.read().flights.filter((x) => x.icao !== "AAL100")) F.remove(f.id);
    ok("F10 remove", F.read().flights.length === 1 && /isn't tracked/.test(err(() => F.remove("ffffffffffff"))));

    /* ---- the checker ---- */
    const depToday = now + 3 * HOUR;
    reply = () => ({ status: 200, body: { flights: [fa(depToday - 24 * HOUR, { fa_flight_id: "yesterday" }), fa(depToday, { fa_flight_id: "AAL100-today" }), fa(depToday + 24 * HOUR, { fa_flight_id: "tomorrow" })] } });
    const c = new F.Checker();
    hits = [];
    await c.check(F.read().flights[0].id);
    let f = F.read().flights[0];
    ok("F11 first check: the key goes in x-apikey, it asks for AAL100 as a designator around that day, picks today's flight and saves it; the next check is due in ≤ 15 min",
      hits.length === 1 && hits[0].key === "good-key" && /^\/aeroapi\/flights\/AAL100\?ident_type=designator&start=\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ&end=.+&max_pages=1$/.test(hits[0].url)
      && f.faId === "AAL100-today" && f.info && f.info.phase === "scheduled" && f.nextAt - Date.now() <= 15 * MIN && f.nextAt - Date.now() > 10 * MIN && !f.error, { hits, f });
    hits = [];
    reply = () => ({ status: 200, body: { flights: [fa(depToday, { fa_flight_id: "AAL100-today", actual_out: iso(now - MIN), actual_off: iso(now), progress_percent: 3 })] } });
    await c.check(f.id);
    f = F.read().flights[0];
    ok("F12 later checks ask for that exact flight (fa_flight_id): now in the air", hits.length === 1 && hits[0].url === "/aeroapi/flights/AAL100-today?ident_type=fa_flight_id" && f.info.phase === "air", { hits, info: f.info && f.info.phase });
    const st = F.state();
    ok("F13 state for the screens: the key is set, 2 checks this month = $0.01 of $4, with the pill window",
      st.keySet === true && st.usage.calls === 2 && st.usage.dollars === 0.01 && st.usage.limit === 4 && !st.usage.capped && st.flights[0].pill && st.flights[0].icao === "AAL100", st.usage);

    reply = () => ({ status: 401, body: { title: "Unauthorized" } });
    await c.check(f.id);
    f = F.read().flights[0];
    ok("F14 a refused key: the flight keeps its last status and says to check the key on the phone; tried again in an hour",
      /didn't accept the API key/.test(f.error || "") && f.info.phase === "air" && f.nextAt - Date.now() > 50 * MIN, f.error);
    F.retryErrors();
    ok("F15 a new key (Save on the phone): flights that stopped on an error are due right away", F.read().flights[0].nextAt === undefined);

    fs.writeFileSync(process.env.OPENSKY_SETTINGS, JSON.stringify({ flights: { monthlyLimit: 0.015 } }));   // 3 checks
    hits = []; reply = () => ({ status: 200, body: { flights: [fa(depToday, { fa_flight_id: "AAL100-today" })] } });
    await c.check(f.id);
    f = F.read().flights[0];
    ok("F16 the monthly limit: once this month's checks reach it, no more are asked for and the card says why",
      hits.length === 0 && /limit/.test(f.error || "") && F.state().usage.capped === true, { hits: hits.length, e: f.error, u: F.state().usage });
    fs.writeFileSync(process.env.OPENSKY_SETTINGS, JSON.stringify({}));

    fs.writeFileSync(process.env.OPENSKY_SECRETS, JSON.stringify({}));
    await sleep(150);
    await c.check(f.id);
    ok("F17 no key: nothing is asked for, the card says to add it on the phone", hits.length === 0 && /Add your FlightAware API key/.test(F.read().flights[0].error || "") && F.state().keySet === false);
    fs.writeFileSync(process.env.OPENSKY_SECRETS, JSON.stringify({ flightaware: { apiKey: "good-key" } }));
    await sleep(150);

    // not found: FlightAware has nothing on that day
    reply = () => ({ status: 200, body: { flights: [] } });
    const b = F.add({ ident: "UA1", date: "today" }, now);
    await c.check(b.id);
    const nf = F.read().flights.find((x) => x.id === b.id);
    ok("F18 a flight FlightAware doesn't have that day: \"has no UA1 on that day (yet)\", looked for again in an hour", /has no UA1/.test(nf.error || "") && !nf.info && nf.nextAt - Date.now() >= 59 * MIN, nf);

    /* ---- finished flights ---- */
    const done = { date: F.ymd(), info: { phase: "arrived", arrivedAt: now - 4 * HOUR, landedAt: now - 4.2 * HOUR }, checkedAt: now };
    ok("F19 dropped 3 hours after reaching the gate, or 2 days after a day FlightAware never found; kept while flying",
      F.expired(done, now) && !F.expired({ ...done, info: { ...done.info, arrivedAt: now - HOUR } }, now)
      && F.expired({ date: F.addDays(F.ymd(), -3) }, now) && !F.expired({ date: F.ymd(), info: { phase: "air" } }, now));

    /* ---- the Flights page's helper ---- */
    const origLoad = Module._load;
    Module._load = function (req, ...rest) {
      if (req === "node_helper") return { create: (o) => o };
      if (/opensky-lib[\\/](.+)$/.test(req)) return origLoad.call(this, path.join(__dirname, "..", "lib", req.match(/opensky-lib[\\/](.+)$/)[1]), ...rest);
      return origLoad.call(this, req, ...rest);
    };
    process.env.OPENSKY_FLIGHTS_CHECKER = "0";
    const helper = require("../modules/MMM-OpenSky-Radar/node_helper.js");
    helper.start();
    const sent = [];
    helper.sendSocketNotification = (n, pl) => sent.push({ n, p: pl });
    helper.socketNotificationReceived("FLIGHTS_HELLO");
    ok("F20 the page says hello → it gets the tracked flights", sent.length === 1 && sent[0].n === "FLIGHTS" && sent[0].p.flights.length === 2);
    sent.length = 0;
    await helper.socketNotificationReceived("FLIGHT_ADD", { id: "page1", ident: "dl 22", date: "tomorrow", label: "Grandpa" });
    ok("F21 adding on the screen: saved, every page gets the new list, the page that asked hears it worked",
      sent.some((x) => x.n === "FLIGHTS" && x.p.flights.some((y) => y.ident === "DL22" && y.label === "Grandpa")) && sent.some((x) => x.n === "FLIGHT_DONE" && x.p.id === "page1" && x.p.ok), sent.map((x) => x.n));
    sent.length = 0;
    await helper.socketNotificationReceived("FLIGHT_ADD", { id: "page1", ident: "WN7", date: "today" });
    ok("F22 a fourth flight is refused with the reason", sent.some((x) => x.n === "FLIGHT_DONE" && !x.p.ok && /most flights/.test(x.p.error)), sent);
    sent.length = 0; hits = [];
    const recent = F.read().flights.find((x) => x.checkedAt);
    await helper.socketNotificationReceived("FLIGHT_CHECK", { id: "page1", flight: recent.id });
    ok("F23 \"Check now\" right after a check asks FlightAware nothing (each check costs)", hits.length === 0 && sent.some((x) => x.n === "FLIGHT_DONE" && x.p.ok));
    const grandpa = F.read().flights.find((x) => x.label === "Grandpa");
    sent.length = 0;
    await helper.socketNotificationReceived("FLIGHT_REMOVE", { id: "page1", flight: grandpa.id });
    ok("F24 removing on the screen", !F.read().flights.some((x) => x.label === "Grandpa") && sent.some((x) => x.n === "FLIGHT_DONE" && x.p.ok));
    helper.stop();
  } catch (e) {
    failed++; console.log(`FAIL  (crashed) ${e.stack}`);
  }
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`SUMMARY pass=${passed} fail=${failed}`);
  process.exit(failed ? 1 : 0);
});
