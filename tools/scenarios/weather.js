// The Weather page (against a fake Open-Meteo): its sidebar button sits where opensky.json → pages puts it; the
// forecast and the other cities show; "Change" opens Settings → Weather, where a city is found, added, moved and
// removed, and the page follows each time without a restart. The radar box opens the full-screen radar and goes back.
const http = require("http");
const PORT = 8095, BASE = `http://127.0.0.1:${PORT}`;
const asked = [];
const fake = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x"), q = Object.fromEntries(u.searchParams);
  asked.push(u.pathname);
  const json = (o) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
  // the radar (a fake RainViewer): two pictures; the map and radar tiles themselves are a 1-pixel PNG
  if (u.pathname === "/radar/public/weather-maps.json") return json({ host: BASE, radar: { past: [{ time: 1797238800, path: "/v2/radar/a" }, { time: 1797239400, path: "/v2/radar/b" }] } });
  if (/^\/(v2|map)\//.test(u.pathname)) {
    res.writeHead(200, { "Content-Type": "image/png" });
    return res.end(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkqPhfDwAEsAIbUTmN8wAAAABJRU5ErkJggg==", "base64"));
  }
  if (u.pathname === "/geo") {
    return json({ results: /^testburg/i.test(q.name || "") ? [
      { name: "Testburg", admin1: "Michigan", country: "United States", country_code: "US", latitude: 42.1, longitude: -85.1 },
      { name: "Testburg", admin1: "Bavaria", country: "Germany", country_code: "DE", latitude: 48.1, longitude: 11.6 }
    ] : /^savage/i.test(q.name || "") ? [
      { name: "Savage", admin1: "Minnesota", country: "United States", country_code: "US", latitude: 44.78, longitude: -93.34 }
    ] : [] });
  }
  // the forecast: one location (the page) or several at once (the cities, a list back)
  const lats = String(q.latitude || "").split(",");
  const hours = Array.from({ length: 48 }, (_, i) => `2026-12-13T${String(i % 24).padStart(2, "0")}:00`);
  const one = (lat) => ({
    current: { time: "2026-12-13T10:00", temperature_2m: 30 + Number(lat) % 10, apparent_temperature: 25, relative_humidity_2m: 80, wind_speed_10m: 4, wind_direction_10m: 225, weather_code: 3, is_day: 1 },
    hourly: { time: hours, temperature_2m: hours.map(() => 31), precipitation_probability: hours.map(() => 10), weather_code: hours.map(() => 3), is_day: hours.map(() => 1) },
    daily: { time: ["2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"],
      weather_code: [3, 3, 71, 3, 3, 3, 0, 3], temperature_2m_max: [43, 40, 33, 33, 35, 35, 34, 39], temperature_2m_min: [29, 26, 25, 27, 30, 29, 30, 31],
      precipitation_probability_max: [3, 21, 31, 3, 9, 6, 4, 4], sunrise: Array(8).fill("2026-12-13T07:10"), sunset: Array(8).fill("2026-12-13T16:21"), uv_index_max: Array(8).fill(1) }
  });
  json(lats.length > 1 ? lats.map(one) : one(lats[0]));
});
fake.listen(PORT, "127.0.0.1"); fake.unref();   // (never keep the test run alive)

module.exports = async (page, h) => {
  const ok = (k, v, i) => h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`);
  const until = async (fn, tries = 40) => { for (let i = 0; i < tries && !(await fn()); i++) await h.sleep(500); return fn(); };
  const tiles = () => page.evaluate(() => [...document.querySelectorAll(".os-tile")].map((t) => (t.className.match(/os-page-([\w-]+)/) || [])[1]).filter(Boolean));
  const cities = () => page.evaluate(() => [...document.querySelectorAll(".wx-city-name")].map((e) => e.textContent));
  const rows = () => page.evaluate(() => [...document.querySelectorAll(".ost-city .ost-label")].map((e) => e.textContent));

  ok("the Weather button is where pages puts it (between Lists and Timer)", JSON.stringify(await tiles()) === JSON.stringify(["home", "calendar", "lists", "weather", "timer"]), await tiles());
  await h.tap(".os-page-weather");
  await until(async () => (await cities()).length === 2);
  ok("the page: now, the graph, Plan around it, 6 days, and the other cities as \"Name, ST\" / \"Name, Country\"",
    await page.evaluate(() => /\d+°/.test(document.querySelector(".wx-now-temp").textContent) && !!document.querySelector(".wx-graph svg path")
      && document.querySelectorAll(".wx-plan-card").length >= 2 && document.querySelectorAll(".wx-day").length === 6) &&
    JSON.stringify(await cities()) === '["Rome, Italy","Savage, MN"]', await cities());
  await h.shot("weather");
  await until(() => page.evaluate(() => document.querySelectorAll(".wx-radar-slot .wx-frame").length === 2));
  await h.tap(".wx-radar-open");
  await until(() => page.evaluate(() => !document.querySelector(".wx-full").hidden && !!document.querySelector(".wx-stage .wx-map")));
  ok("the radar: two pictures in the box; tapping it opens the full radar with the map",
    await page.evaluate(() => !document.querySelector(".wx-full").hidden && !!document.querySelector(".wx-stage .wx-map") && document.querySelectorAll(".wx-stage .wx-frame").length === 2));
  await h.shot("weather-radar");
  await h.tap(".wx-back");
  await until(() => page.evaluate(() => document.querySelector(".wx-full").hidden && !!document.querySelector(".wx-radar-slot .wx-map")));
  ok("\"Weather\" goes back: the map is in its box again", await page.evaluate(() => document.querySelector(".wx-full").hidden && !!document.querySelector(".wx-radar-slot .wx-map")));

  // "Change" → Settings, at its Weather part
  await h.tap(".wx-cities .wx-edit-btn");
  await until(async () => (await rows()).length === 2);
  ok("\"Change\" opens Settings with the cities listed", JSON.stringify(await rows()) === '["Rome, Italy","Savage, MN"]', await rows());

  // find + add a city (the on-screen keyboard types into the box)
  await h.tap(".ost-add-city");
  await until(() => page.evaluate(() => document.activeElement && document.activeElement.classList.contains("ost-city-q")));
  await page.keyboard.type("Testburg");
  await until(() => page.evaluate(() => document.querySelectorAll(".ost-city-pick").length === 2));
  ok("searching lists the matching places with their state / country", await page.evaluate(() => [...document.querySelectorAll(".ost-city-pick span")].map((e) => e.textContent).join("|") === "Michigan, United States|Bavaria, Germany"));
  await h.shot("weather-settings-search");
  await h.tap(".ost-city-pick");
  await until(async () => (await rows()).length === 3 && (await cities()).length === 3);
  ok("added: in Settings and on the page right away, no restart asked for",
    (await rows())[2] === "Testburg, MI" && (await cities())[2] === "Testburg, MI" && !(await page.evaluate(() => !!document.querySelector(".ost-restart"))), [await rows(), await cities()]);

  // move it to the top, then remove Rome (Remove asks once more)
  await page.evaluate(() => document.querySelectorAll(".ost-city")[2].querySelector('[data-cmove="-1"]').click());
  await until(async () => (await rows())[1] === "Testburg, MI");
  await page.evaluate(() => document.querySelectorAll(".ost-city")[1].querySelector('[data-cmove="-1"]').click());
  await until(async () => (await rows())[0] === "Testburg, MI" && (await cities())[0] === "Testburg, MI");
  ok("moved up twice: first in Settings and on the page", (await rows())[0] === "Testburg, MI" && (await cities())[0] === "Testburg, MI", await cities());
  const rm = () => page.evaluate(() => [...document.querySelectorAll(".ost-city")].find((r) => /Rome/.test(r.textContent)).querySelector(".ost-city-rm").click());
  await rm(); await h.sleep(300);
  ok("Remove asks once more first", (await rows()).length === 3);
  await rm();
  await until(async () => (await rows()).length === 2 && (await cities()).length === 2);
  ok("removed: gone from Settings and the page", JSON.stringify(await cities()) === '["Testburg, MI","Savage, MN"]', await cities());
  ok("only the fakes were asked (Open-Meteo, RainViewer)", asked.includes("/geo") && asked.includes("/forecast") && asked.includes("/radar/public/weather-maps.json"), [...new Set(asked)]);
};
module.exports.patchSettings = (s) => {
  s.pages = ["home", "calendar", "lists", "weather", "timer"];
  s.location = { name: "Testville", latitude: 42.9, longitude: -85.8 };
  s.weather = { ...(s.weather || {}), cities: [{ name: "Rome", region: "Lazio", country: "Italy", countryCode: "IT", latitude: 41.89, longitude: 12.51 }, "Savage, MN"] };
};
module.exports.env = {
  OPENSKY_FORECAST_URL: `${BASE}/forecast`, OPENSKY_GEOCODE_URL: `${BASE}/geo`,
  OPENSKY_RADAR_URL: `${BASE}/radar`, OPENSKY_RADAR_BASE: `${BASE}/map/{z}/{y}/{x}`
};
