// The Night Sky page's corner card (modules/MMM-OpenSky-Planetarium/sky-facts.js with SunCalc): the next sunrise, sunset,
// moonrise and moonset, and the Moon's phase. Run with TZ=America/Chicago (set below) so the times are fixed.
process.env.TZ = "America/Chicago";
const path = require("path");
const REPO = path.join(__dirname, "..");
const SunCalc = require(path.join(REPO, "modules", "MMM-OpenSky-Planetarium", "vendor", "suncalc.js"));
const F = require(path.join(REPO, "modules", "MMM-OpenSky-Planetarium", "sky-facts.js"));
let passed = 0, failed = 0;
const ok = (k, v, info) => { if (v) passed++; else failed++; console.log(`${v ? "PASS" : "FAIL"}  ${k}${!v && info !== undefined ? "  — " + JSON.stringify(info) : ""}`); };
const hm = (d) => d && `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
const LAT = 41.89, LNG = -87.98;   // near Chicago

// 1 in the morning: today's sunrise and sunset still to come
const morning = F.facts(SunCalc, new Date(2026, 11, 14, 6, 0), LAT, LNG);
ok("1 6 AM on Dec 14: sunrise about 7:12 and sunset about 4:21 today, not tomorrow",
  !morning.sunrise.tomorrow && !morning.sunset.tomorrow && /^7:1[0-3]$/.test(hm(morning.sunrise.at)) && /^16:(19|2[0-3])$/.test(hm(morning.sunset.at)),
  { rise: hm(morning.sunrise.at), set: hm(morning.sunset.at) });

// 2 in the evening: sunrise and sunset are tomorrow's; every time given is still ahead
const now = new Date(2026, 11, 14, 20, 0);
const evening = F.facts(SunCalc, now, LAT, LNG);
ok("2 8 PM: the next sunrise and sunset are tomorrow's; every time shown is after now",
  evening.sunrise.tomorrow && evening.sunset.tomorrow && ["sunrise", "sunset", "moonrise", "moonset"].every((k) => !evening[k] || evening[k].at >= now),
  evening);

// 3 phase names around the month, and the Moon's phase on a known full moon (Dec 24, 2026)
const names = [0, 0.1, 0.25, 0.4, 0.5, 0.6, 0.75, 0.9, 0.99].map(F.phaseName);
ok("3 phase names: new, waxing crescent, first quarter, waxing gibbous, full, waning gibbous, last quarter, waning crescent, new",
  JSON.stringify(names) === JSON.stringify(["New Moon", "Waxing Crescent", "First Quarter", "Waxing Gibbous", "Full Moon", "Waning Gibbous", "Last Quarter", "Waning Crescent", "New Moon"]), names);
const full = F.facts(SunCalc, new Date(2026, 11, 24, 12, 0), LAT, LNG).moon;
ok("4 Dec 24, 2026 is a full moon: 'Full Moon', over 98% lit", full.name === "Full Moon" && full.fraction > 0.98, full);

// 5 the drawing: a waxing moon lit on the right, a waning one mirrored
ok("5 moon drawing: waxing not mirrored, waning mirrored", !/scale\(-1,1\)/.test(F.moonSvg(0.2)) && /scale\(-1,1\)/.test(F.moonSvg(0.8)) && /<svg/.test(F.moonSvg(0.5)));

// 6 daylight and moonlight: Dec 14 near Chicago has about 9h 9m of daylight (today's in the morning, tomorrow's at night);
// the Moon's stretch above the horizon is current (it's up) or ahead, and a few hours to about 16 hours long
const moonOk = (x, at) => x && x.ms > 3 * 3600e3 && x.ms < 17 * 3600e3;
ok("6 daylight about 9h 9m (today's at 6 AM, tomorrow's at 8 PM); moonlight a sensible length; duration '9h 9m'",
  /^9h (8|9|10)m$/.test(F.duration(morning.daylight.ms)) && !morning.daylight.tomorrow && evening.daylight.tomorrow
  && moonOk(morning.moonlight) && moonOk(evening.moonlight) && F.duration(9 * 3600e3 + 9 * 60e3) === "9h 9m",
  { day: F.duration(morning.daylight.ms), m1: morning.moonlight, m2: evening.moonlight });
// 7 at 8 PM on Dec 14 the Moon (set ~9:41 PM) is still up: "up now"
ok("7 8 PM Dec 14: the Moon is up (sets about 9:41 PM), so moonlight is the stretch it's in now", evening.moonlight && evening.moonlight.upNow, evening.moonlight);

console.log(`SUMMARY pass=${passed} fail=${failed}`);
