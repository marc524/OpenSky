/* MMM-OpenSky-Weather node helper: fetches the forecast for the Weather page.
 *
 *   WX_PAGE_FETCH {} → WX_PAGE_RESULT {ok, settings, now, next24, daily, cities, radar, fetchedAt} | {ok:false, settings, error}
 *     next24: the next 24 hours, {day, hour, temp, id, rain}, for the Now box's words, the graph and "Plan around it"
 *       (lib/client/weather-copy.js)
 *     radar: {ok, frames: [{time, url}], base} | {ok:false, error}: RainViewer's last hour of radar pictures and the map's
 *       tile address (the screen loads the pictures itself). A radar failure never stops the rest of the page.
 *
 * Settings are read from opensky.json on every fetch, so changes apply at the next refresh, no restart:
 *   weather.page     hours (the graph, 12–24), days ("This week", 3–16), sections, details, refreshMinutes (all optional)
 *   weather.cities   the "Other cities" (Settings → Weather changes them; lib/weather-cities.js)
 *   location, locale where, units, language/time format
 *
 * Always Open-Meteo (free, no key), whatever weather.provider the header uses: it has the hourly data, rain chances,
 * wind and sunrise that lib/weather.js doesn't return. Condition codes go through lib/weather.js's wmoToId, the same
 * ids the header uses, so both pick icons the same way. Cities: names are looked up once (cached) and all cities come
 * in one request. A city that can't be found or fetched comes back with an error and doesn't stop the rest of the page.
 */
const NodeHelper = require("node_helper");
const fs = require("fs");
const path = require("path");
const lib = (f) => require(path.join(global.root_path, "modules", "opensky-lib", f));
const { wmoToId } = lib("weather.js");
const { SETTINGS } = lib("backup.js");
const { cityList, cityLabel, placeSuffix, geocode } = lib("weather-cities.js");

// (the tests point it at a fake: tools/scenarios/weather.js)
const FORECAST_URL = process.env.OPENSKY_FORECAST_URL || "https://api.open-meteo.com/v1/forecast";
// the rain radar (from chelming/OpenSky, MIT): RainViewer's pictures over a plain gray map
const RAINVIEWER = () => (process.env.OPENSKY_RADAR_URL || "https://api.rainviewer.com").replace(/\/+$/, "");
const BASEMAP = () => process.env.OPENSKY_RADAR_BASE || "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}";
// now · hourly (the 24-hour graph) · plan ("Plan around it") · daily ("This week") · radar · cities
const SECTIONS = ["now", "hourly", "plan", "daily", "radar", "cities"];
const DETAILS = ["feelsLike", "wind", "humidity", "rain", "uv", "sunrise", "sunset"];

function loadSettings() {
  let s = {}, configError = null;
  try { s = JSON.parse(fs.readFileSync(SETTINGS, "utf8")) || {}; } catch (e) {
    if (e.code !== "ENOENT") { configError = `opensky.json: ${e.message}`; console.error(`[MMM-OpenSky-Weather] ${configError} (using defaults until it's fixed)`); }
  }
  const w = (s.weather && typeof s.weather === "object") ? s.weather : {};
  const wp = (w.page && typeof w.page === "object" && !Array.isArray(w.page)) ? w.page : {};
  const loc = s.location || {}, locale = s.locale || {};
  const list = (v, ok, d) => (Array.isArray(v) ? v.filter((x) => ok.includes(x)) : d);
  const int = (v, lo, hi, d) => (Number.isInteger(v) && v >= lo && v <= hi ? v : d);
  return {
    settings: {
      latitude: Number.isFinite(loc.latitude) ? loc.latitude : null,
      longitude: Number.isFinite(loc.longitude) ? loc.longitude : null,
      locationName: String(loc.name || ""),
      units: locale.units === "metric" ? "metric" : "imperial",
      locale: locale.locale || "en-US",
      timeFormat: locale.timeFormat === 24 ? 24 : 12,
      hours: int(wp.hours, 12, 24, 24),   // the graph's hours
      days: int(wp.days, 3, 16, 6),       // "This week": today and the days after
      sections: list(wp.sections, SECTIONS, SECTIONS),
      details: list(wp.details, DETAILS, ["feelsLike", "wind", "humidity", "rain", "sunrise", "sunset"]),
      refreshMinutes: int(wp.refreshMinutes, 5, 120, 15),
      configError
    },
    cities: cityList(w.cities)
  };
}

const TIMEOUT = 20000;

// WMO weather code → words for the page
function describe(code) {
  if (code === 0) return "Clear";
  if (code === 1) return "Mostly clear";
  if (code === 2) return "Partly cloudy";
  if (code === 3) return "Cloudy";
  if (code === 45 || code === 48) return "Fog";
  if (code >= 51 && code <= 55) return "Drizzle";
  if (code === 56 || code === 57) return "Freezing drizzle";
  if (code === 61) return "Light rain";
  if (code === 63) return "Rain";
  if (code === 65) return "Heavy rain";
  if (code === 66 || code === 67) return "Freezing rain";
  if (code === 71) return "Light snow";
  if (code === 73) return "Snow";
  if (code === 75) return "Heavy snow";
  if (code === 77) return "Snow grains";
  if (code >= 80 && code <= 82) return "Rain showers";
  if (code === 85 || code === 86) return "Snow showers";
  if (code === 95) return "Thunderstorms";
  if (code === 96 || code === 99) return "Thunderstorms with hail";
  return "";
}

const round = (v) => (Number.isFinite(v) ? Math.round(v) : null);

async function fetchForecast({ latitude, longitude, units, days }) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) throw new Error("no location set");
  const imperial = units !== "metric";
  const url = FORECAST_URL +
    `?latitude=${latitude}&longitude=${longitude}` +
    "&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,wind_direction_10m,weather_code,is_day" +
    "&hourly=temperature_2m,precipitation_probability,weather_code,is_day" +
    "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset,uv_index_max" +
    (imperial ? "&temperature_unit=fahrenheit&wind_speed_unit=mph" : "&wind_speed_unit=kmh") +
    `&timezone=auto&forecast_days=${Math.min(16, Math.max(days, 2))}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`Open-Meteo answered HTTP ${res.status}`);
  const j = await res.json();

  const c = j.current || {};
  const d = j.daily || {};
  const h = j.hourly || {};

  // times are local to the location ("2026-12-13T16:15"); the hourly list starts at midnight, so skip to this hour
  const thisHour = String(c.time || "").slice(0, 13);
  let start = (h.time || []).findIndex((t) => t.slice(0, 13) >= thisHour);
  if (start < 0) start = 0;
  // the next 24 hours: the Now box's words, the graph (its first weather.page.hours) and "Plan around it"
  // (lib/client/weather-copy.js's shape)
  const next24 = (h.time || []).slice(start, start + 24).map((t, k) => {
    const i = start + k;
    return { day: t.slice(0, 10), hour: Number(t.slice(11, 13)), temp: round(h.temperature_2m[i]), rain: round(h.precipitation_probability[i]), id: wmoToId(h.weather_code[i]) };
  }).filter((x) => x.temp != null);

  const daily = (d.time || []).slice(0, days).map((date, i) => ({
    date,
    high: round(d.temperature_2m_max[i]),
    low: round(d.temperature_2m_min[i]),
    rain: round(d.precipitation_probability_max[i]),
    id: wmoToId(d.weather_code[i]),
    text: describe(d.weather_code[i])
  }));

  const today = daily[0] || {};
  return {
    now: {
      temp: round(c.temperature_2m),
      feelsLike: round(c.apparent_temperature),
      humidity: round(c.relative_humidity_2m),
      wind: round(c.wind_speed_10m),
      windDir: Number.isFinite(c.wind_direction_10m) ? c.wind_direction_10m : null,
      id: wmoToId(c.weather_code),
      text: describe(c.weather_code),
      day: c.is_day === 1,
      high: today.high ?? null,
      low: today.low ?? null,
      rain: today.rain ?? null,
      uv: Number.isFinite(d.uv_index_max && d.uv_index_max[0]) ? Math.round(d.uv_index_max[0]) : null,
      sunrise: (d.sunrise && d.sunrise[0]) || null,
      sunset: (d.sunset && d.sunset[0]) || null
    },
    next24,
    daily,
    units: imperial ? "imperial" : "metric"
  };
}

// WMO code → the main kind of weather, in one or two words (the Other cities box)
function mainType(code, day) {
  if (code === 0 || code === 1) return day ? "Sunny" : "Clear";
  if (code === 2) return "Partly cloudy";
  if (code === 3) return "Cloudy";
  if (code === 45 || code === 48) return "Fog";
  if (code >= 51 && code <= 55) return "Drizzle";
  if (code === 56 || code === 57 || code === 66 || code === 67) return "Freezing rain";
  if ((code >= 61 && code <= 65) || (code >= 80 && code <= 82)) return "Rain";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "Snow";
  if (code >= 95) return "Storms";
  return "";
}

async function fetchCities(cities, units) {
  if (!Array.isArray(cities) || !cities.length) return [];
  // 1) where each city is (looked up once, then cached)
  const places = await Promise.all(cities.map(async (c) => {
    const label = cityLabel(c);
    try {
      // a saved place: its suffix from its own region/country; a "label" of your own is shown as it is
      if (c && typeof c === "object" && Number.isFinite(c.latitude) && Number.isFinite(c.longitude)) return { label, place: c.label ? "" : placeSuffix(c), latitude: c.latitude, longitude: c.longitude };
      const q = typeof c === "string" ? c : String((c && c.name) || "");
      if (!q.trim()) throw new Error("no name");
      const p = await geocode(q);
      return { label: label || p.name, place: c && c.label ? "" : placeSuffix(p), latitude: p.latitude, longitude: p.longitude };
    } catch (e) {
      return { label: label || "?", error: e.message };
    }
  }));
  // 2) current weather for every city found, in one request
  const found = places.filter((p) => !p.error);
  if (found.length) {
    const imperial = units !== "metric";
    const url = FORECAST_URL +
      `?latitude=${found.map((p) => p.latitude).join(",")}&longitude=${found.map((p) => p.longitude).join(",")}` +
      "&current=temperature_2m,weather_code,is_day" + (imperial ? "&temperature_unit=fahrenheit" : "") + "&timezone=auto";
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      const list = Array.isArray(j) ? j : [j];   // one location → one object, several → a list
      found.forEach((p, i) => {
        const c = (list[i] && list[i].current) || {};
        p.temp = round(c.temperature_2m);
        p.id = wmoToId(c.weather_code);
        p.day = c.is_day === 1;
        p.text = mainType(c.weather_code, p.day);
      });
    } catch (e) {
      found.forEach((p) => { p.error = e.message; });
    }
  }
  // name: the city's own name; place: "IL" / "Italy" for display
  return places.map(({ label, place, temp, id, day, text, error }) => (error ? { name: label, error } : { name: label, place: place || "", temp, id, day, text }));
}

async function fetchRadar() {
  const res = await fetch(`${RAINVIEWER()}/public/weather-maps.json`, { signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`the radar answered HTTP ${res.status}`);
  const j = await res.json();
  const host = String(j.host || "").replace(/\/+$/, "");
  const past = (j.radar && j.radar.past) || [];
  const frames = past.slice(-6).filter((f) => /^\/[\w/.-]+$/.test(String(f.path)) && Number.isFinite(f.time))
    .map((f) => ({ time: f.time, url: `${host}${f.path}/256/{z}/{x}/{y}/2/1_1.png` }));
  if (!/^https?:\/\//.test(host) || !frames.length) throw new Error("no radar pictures in the answer");
  return { frames, base: BASEMAP() };
}

module.exports = NodeHelper.create({
  async socketNotificationReceived(n, p) {
    if (n === "WX_PAGE_FETCH") return this.sendPage();
  },

  async sendPage() {
    const { settings, cities } = loadSettings();
    try {
      const [w, cityWeather, radar] = await Promise.all([
        fetchForecast(settings),
        settings.sections.includes("cities") ? fetchCities(cities, settings.units) : [],
        settings.sections.includes("radar") ? fetchRadar().then((r) => ({ ok: true, ...r }), (e) => ({ ok: false, error: e.message })) : null
      ]);
      this.sendSocketNotification("WX_PAGE_RESULT", { ok: true, settings, ...w, cities: cityWeather, radar, fetchedAt: Date.now() });
    } catch (e) {
      this.sendSocketNotification("WX_PAGE_RESULT", { ok: false, settings, error: e.message });
    }
  }
});
