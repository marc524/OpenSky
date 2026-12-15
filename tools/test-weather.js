// Unit test for lib/weather-cities.js (the Weather page's other cities) and the Weather page's node helper: what goes
// after a city's name, finding the right same-named place, changes to the list, and the page's settings coming from
// opensky.json. No network: Open-Meteo is a fake. Run: node tools/test-weather.js
const fs = require("fs"), os = require("os"), path = require("path"), Module = require("module");
const REPO = path.join(__dirname, "..");
const W = require(path.join(REPO, "lib", "weather-cities.js"));

let passed = 0, failed = 0;
const ok = (n, c, i) => { c ? passed++ : failed++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
const throws = (fn) => { try { fn(); return ""; } catch (e) { return e.message; } };

// a fake geocoder: three Portlands, the biggest first (as Open-Meteo sorts them)
const PORTLANDS = [
  { name: "Portland", admin1: "Oregon", country: "United States", country_code: "US", latitude: 45.52345, longitude: -122.67621 },
  { name: "Portland", admin1: "Maine", country: "United States", country_code: "US", latitude: 43.66147, longitude: -70.25533 },
  { name: "Portland", admin1: "Victoria", country: "Australia", country_code: "AU", latitude: -38.34174, longitude: 141.60797 },
  { name: "Portland", admin1: "Oregon", country: "United States", country_code: "US", latitude: 45.5, longitude: -122.7 }   // the same place twice
];
const asked = [];
const fakeFetch = async (url) => { asked.push(url); return { ok: true, json: async () => ({ results: /name=Portland/.test(url) ? PORTLANDS : [] }) }; };

(async () => {
  ok("1 after the name: a US state's abbreviation, else the country; older saves (\"Oregon, United States\") too",
    W.placeSuffix({ region: "Illinois", countryCode: "US" }) === "IL" && W.placeSuffix({ region: "Lazio", country: "Italy" }) === "Italy" &&
    W.placeSuffix({ region: "Oregon, United States" }) === "OR" && W.cityTitle("Savage, MN") === "Savage, MN" &&
    W.cityTitle({ name: "Davenport", region: "Florida", country: "United States", latitude: 28.16, longitude: -81.6 }) === "Davenport, FL");

  const or = await W.geocode("Portland, OR", fakeFetch), me = await W.geocode("Portland, Maine", fakeFetch), au = await W.geocode("Portland, AU", fakeFetch), big = await W.geocode("Portland", fakeFetch);
  ok("2 the part after the comma picks the place (state abbreviation, state name, country code); none → the biggest",
    or.region === "Oregon" && me.region === "Maine" && au.country === "Australia" && big.region === "Oregon", [or.region, me.region, au.country, big.region]);
  const n = asked.length;
  await W.geocode("portland,  or", fakeFetch);
  ok("3 a name looked up once is remembered (any case or spacing)", asked.length === n);
  let missing = ""; try { await W.geocode("Portland, Texas", fakeFetch); } catch (e) { missing = e.message; }
  ok("4 a place that isn't there → \"not found\"", missing === "not found", missing);

  const found = await W.searchPlaces("Portland, OR", fakeFetch);
  ok("5 search: one entry per place (the duplicate Oregon one left out), the name searched without what's after the comma",
    found.length === 3 && found[0].region === "Oregon" && Math.abs(found[0].latitude - 45.5234) < 0.0002 && String(found[0].latitude).length <= 7 && /name=Portland&/.test(asked[asked.length - 1]) && (await W.searchPlaces("P", fakeFetch)).length === 0, found.map((f) => f.region));

  const six = ["A", "B", "C", "D", "E", "F"];
  ok("6 a seventh city → refused; a broken place → refused",
    /room for 6/.test(throws(() => W.changeCities(six, { add: found[0] }))) && /couldn't be added/.test(throws(() => W.changeCities([], { add: { name: "X", latitude: 200, longitude: 0 } }))));
  const withJunk = ["Savage, MN", null, 42, { name: "Rome", latitude: 41.9, longitude: 12.5 }];
  const moved = W.changeCities(withJunk, { move: 1, by: -1 });
  ok("7 move/remove count only the cities shown (entries that aren't cities stay where they are)",
    moved[0].name === "Rome" && moved[3] === "Savage, MN" && moved[1] === null && JSON.stringify(W.changeCities(withJunk, { remove: 0, name: "Savage" })) === JSON.stringify([null, 42, withJunk[3]]) &&
    /can't move/.test(throws(() => W.changeCities(withJunk, { move: 0, by: -1 }))), moved);
  ok("8 the list given is never changed itself (a copy comes back)", withJunk[0] === "Savage, MN" && W.changeCities(withJunk, { add: found[1] }).length === 5 && withJunk.length === 4);

  // the Weather page's node helper: its settings come from opensky.json (weather.page / weather.cities)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-weather-"));
  fs.mkdirSync(path.join(tmp, "mm", "modules"), { recursive: true });
  fs.symlinkSync(path.join(REPO, "lib"), path.join(tmp, "mm", "modules", "opensky-lib"));
  global.root_path = path.join(tmp, "mm");
  process.env.OPENSKY_SETTINGS = path.join(tmp, "opensky.json");
  fs.writeFileSync(process.env.OPENSKY_SETTINGS, JSON.stringify({
    family: { name: "The Testers" }, location: { name: "Testville", latitude: 42.9, longitude: -85.8 }, locale: { units: "metric" },
    weather: { provider: "open-meteo", page: { hours: 18, sections: ["daily", "cities", "chores"] }, cities: ["Rome, Italy"] }
  }));
  const sent = [];
  const origResolve = Module._resolveFilename;
  Module._resolveFilename = function (req, ...a) { return req === "node_helper" ? path.join(tmp, "nh.js") : origResolve.call(this, req, ...a); };
  fs.writeFileSync(path.join(tmp, "nh.js"), "module.exports = { create: (o) => Object.assign({ sendSocketNotification(n, p) { global.__sent.push([n, p]); } }, o) };");
  global.__sent = sent;
  const origFetch = global.fetch;
  global.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });   // Open-Meteo is down
  const h = require(path.join(REPO, "modules", "MMM-OpenSky-Weather", "node_helper.js"));
  await h.socketNotificationReceived("WX_PAGE_FETCH", {});
  const r = (sent.pop() || [])[1] || {}, st = r.settings || {};
  ok("9 page settings from opensky.json: weather.page (unknown sections dropped, defaults for the rest), units, location; a failed fetch says why",
    r.ok === false && /503/.test(r.error) && st.hours === 18 && st.days === 6 && JSON.stringify(st.sections) === '["daily","cities"]' && st.units === "metric" && st.locationName === "Testville", { error: r.error, st });

  // 10 the next 24 hours (the Now box, the graph, "Plan around it"), whatever weather.page.hours is (out of range: 24)
  fs.writeFileSync(process.env.OPENSKY_SETTINGS, JSON.stringify({ location: { name: "Testville", latitude: 42.9, longitude: -85.8 }, weather: { page: { hours: 6 } } }));
  const times = Array.from({ length: 48 }, (_, i) => `2026-12-${String(14 + Math.floor(i / 24)).padStart(2, "0")}T${String(i % 24).padStart(2, "0")}:00`);
  const fake = { current: { time: "2026-12-14T09:15", temperature_2m: 31.4, apparent_temperature: 25, relative_humidity_2m: 80, wind_speed_10m: 9, wind_direction_10m: 270, weather_code: 3, is_day: 1 },
    hourly: { time: times, temperature_2m: times.map((_, i) => 28 + (i % 24) / 2), precipitation_probability: times.map((_, i) => (i === 20 ? 60 : 10)), weather_code: times.map(() => 3), is_day: times.map((_, i) => (i % 24 > 7 && i % 24 < 17 ? 1 : 0)) },
    daily: { time: ["2026-12-14", "2026-12-15"], temperature_2m_max: [39, 41], temperature_2m_min: [27, 30], precipitation_probability_max: [60, 10], weather_code: [3, 3], uv_index_max: [1, 1], sunrise: ["2026-12-14T08:10", "2026-12-15T08:11"], sunset: ["2026-12-14T17:05", "2026-12-15T17:05"] } };
  // RainViewer's answer: 8 pictures (the last 6 are used), one with a path that isn't a path
  const past = Array.from({ length: 8 }, (_, i) => ({ time: 1797238800 + i * 600, path: i === 7 ? "/v2/radar/../x?y=1" : `/v2/radar/${1797238800 + i * 600}` }));
  let radarDown = false;
  global.fetch = async (url) => (/weather-maps\.json$/.test(String(url))
    ? (radarDown ? { ok: false, status: 500, json: async () => ({}) } : { ok: true, status: 200, json: async () => ({ host: "https://tilecache.example.com", radar: { past } }) })
    : { ok: true, status: 200, json: async () => fake });
  await h.socketNotificationReceived("WX_PAGE_FETCH", {});
  const r10 = (sent.pop() || [])[1] || {};
  ok("10 next24: 24 hours from this hour, in the shape weather-copy.js reads; the graph's hours 6 is out of range → 24",
    r10.ok === true && r10.settings.hours === 24 && !("hourly" in r10) && r10.next24.length === 24 && r10.next24[0].hour === 9 && r10.next24[0].day === "2026-12-14" && r10.next24[15].day === "2026-12-15"
    && r10.next24[11].rain === 60 && typeof r10.next24[0].id === "number", { ok: r10.ok, error: r10.error, n: r10.next24 && r10.next24.length, first: r10.next24 && r10.next24[0] });

  // 11 the radar: the last hour's pictures as tile addresses over the gray map; a radar failure doesn't stop the page
  const rr = r10.radar || {};
  const radarOk = rr.ok === true && rr.frames.length === 5 && rr.frames[0].url === `https://tilecache.example.com/v2/radar/${past[2].time}/256/{z}/{x}/{y}/2/1_1.png`
    && /\{z\}\/\{y\}\/\{x\}$/.test(rr.base);
  radarDown = true;
  await h.socketNotificationReceived("WX_PAGE_FETCH", {});
  const r12 = (sent.pop() || [])[1] || {};
  fs.writeFileSync(process.env.OPENSKY_SETTINGS, JSON.stringify({ location: { name: "Testville", latitude: 42.9, longitude: -85.8 }, weather: { page: { sections: ["now", "daily"] } } }));
  await h.socketNotificationReceived("WX_PAGE_FETCH", {});
  const r12b = (sent.pop() || [])[1] || {};
  ok("11 radar: RainViewer's pictures (bad paths dropped); down → the page still comes, radar says why; not in sections → not fetched",
    radarOk && r12.ok === true && r12.radar.ok === false && /500/.test(r12.radar.error) && r12b.ok === true && r12b.radar === null, { radar: rr, r12: r12.radar, r12b: r12b.radar });

  // 12 the Now box's words (lib/client/weather-copy.js, from chelming/OpenSky)
  const C = require(path.join(REPO, "lib", "client", "weather-copy.js"));
  const hrs = (temps, rain = []) => temps.map((tt, i) => ({ day: "2026-12-14", hour: (9 + i) % 24, temp: tt, rain: rain[i] || 0, id: 803 }));
  const cold = hrs([31, 33, 35, 36, 35, 33, 30, 29, 28, 28, 27, 27, 26]);
  ok("12 tips: a warm coat when cold, a jacket when cool, a rain jacket when wet, light layers when warm; metric thresholds converted",
    C.chipFor(26, 10, "imperial").label === "Warm coat" && C.chipFor(55, 0, "imperial").label === "Jacket" && C.chipFor(70, 50, "imperial").label === "Rain jacket"
    && C.chipFor(70, 0, "imperial").key === "light" && C.chipFor(5, 0, "metric").key === "coat" && C.chipFor(18, 0, "metric").key === "light"
    && /warm coat/.test(C.sentence(cold, { units: "imperial" })) && /Warming to 36° around noon/.test(C.sentence(cold, { units: "imperial" }))
    && /umbrella/.test(C.sentence(hrs([50, 52, 53], [0, 0, 70]), { units: "imperial" })) && C.condLabel(803, 31, true, "imperial") === "Cloudy and freezing"
    && C.rainStrip(cold).text === "Dry next 13 hours", C.sentence(cold, { units: "imperial" }));

  // 12b rain or snow: snow when the wet hours' weather is snow; "… now" while it's falling (opts.now); words for snow
  const snowy = hrs([30, 30, 29, 29], [10, 30, 45, 25]).map((x, i) => (i ? { ...x, id: 600 } : x));
  ok("12b rain strip: 'Snow around 11 AM' for snow, 'Rain around …' for rain, 'Snow now' / 'Rain now' while falling, snow in the sentence",
    C.rainStrip(snowy).text === "Snow around 11 AM" && C.rainStrip(hrs([50, 50, 50], [0, 30, 50])).text === "Rain around 11 AM"
    && C.rainStrip(cold, { now: 600 }).text === "Snow now" && C.rainStrip(cold, { now: 500 }).text === "Rain now"
    && /Snow is likely around 10 AM\./.test(C.sentence(snowy.map((x) => ({ ...x, rain: x.rain + 20 })), { units: "imperial" })),
    { s: C.rainStrip(snowy), r: C.rainStrip(hrs([50, 50, 50], [0, 30, 50])), sent: C.sentence(snowy.map((x) => ({ ...x, rain: x.rain + 20 })), { units: "imperial" }) });

  // 13 "Plan around it": from 9 AM, the rest of today in parts, then tomorrow, each with what to wear
  const day = hrs(Array.from({ length: 24 }, (_, i) => (i < 6 ? 30 + i : 36 - i / 2)));
  const pl = C.plans(day, { high: 41, low: 30, id: 803, rain: 60 }, { units: "imperial" });
  ok("13 plans: Now to 5 PM, 5 PM to 9 PM, 9 PM to 5 AM, Tomorrow (rain 60% → rain jacket)",
    JSON.stringify(pl.map((p) => p.when)) === '["Now to 5 PM","5 PM to 9 PM","9 PM to 5 AM","Tomorrow"]' && pl[0].chip.key === "coat" && pl[3].chip.key === "rain" && /umbrella/i.test(pl[3].text), pl);

  global.fetch = origFetch;
  fs.rmSync(tmp, { recursive: true, force: true });

  console.log(`SUMMARY pass=${passed} fail=${failed}`);
  process.exit(failed ? 1 : 0);
})();
