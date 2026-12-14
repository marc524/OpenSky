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
    weather: { provider: "open-meteo", page: { hours: 6, sections: ["daily", "cities", "radar"] }, cities: ["Rome, Italy"] }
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
    r.ok === false && /503/.test(r.error) && st.hours === 6 && st.days === 8 && JSON.stringify(st.sections) === '["daily","cities"]' && st.units === "metric" && st.locationName === "Testville", { error: r.error, st });
  global.fetch = origFetch;
  fs.rmSync(tmp, { recursive: true, force: true });

  console.log(`SUMMARY pass=${passed} fail=${failed}`);
  process.exit(failed ? 1 : 0);
})();
