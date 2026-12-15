/* MMM-OpenSky-Header node helper
 * - WEATHER_FETCH {provider, latitude, longitude, units} → WEATHER_RESULT {ok, current, daily} | {ok:false, error}
 *   (OpenWeatherMap's key comes from secrets.json, never from the page)
 * - GAME_FETCH {key, league, team, ymd} → GAME_RESULT {key, ok, event|null}: ESPN's public scoreboard (key = which of
 *   the header's teams). ESPN refuses requests from the page itself (browser origin) but not from the server. Teams in
 *   the same league share one fetch of that day's scoreboard (kept 20 seconds).
 * - Flight tracking (lib/flights.js): this helper runs the Pi's one FlightAware checker (the top bar is always there)
 *   and sends FLIGHTS {state} after FLIGHTS_HELLO and whenever a flight changes: the travel-day pills.
 */
const NodeHelper = require("node_helper");
const path = require("path");
// The shared library sits at <MagicMirror>/modules/opensky-lib (resolve from MagicMirror's root, not this file:
// in development this module folder is a link into the OpenSky repo)
const lib = (f) => require(path.join(global.root_path, "modules", "opensky-lib", f));
const { fetchWeather } = lib("weather.js");
const { secret } = lib("secrets.js");
const flights = lib("flights.js");

// OpenSky league name → ESPN "sport/league" path
const LEAGUES = {
  nfl: "football/nfl", "college-football": "football/college-football",
  nba: "basketball/nba", wnba: "basketball/wnba", "mens-college-basketball": "basketball/mens-college-basketball",
  mlb: "baseball/mlb", nhl: "hockey/nhl", mls: "soccer/usa.1", nwsl: "soccer/usa.nwsl", epl: "soccer/eng.1"
};

const BOARD_MS = 20 * 1000;

module.exports = NodeHelper.create({
  start() {
    this.boards = new Map();   // "path|ymd" → { at, data: Promise }
    if (process.env.OPENSKY_FLIGHTS_CHECKER !== "0") flights.service();
    this.onFlights = () => this.sendFlights();
    flights.bus.on("change", this.onFlights);
  },

  sendFlights() {
    try { this.sendSocketNotification("FLIGHTS", flights.state()); } catch (e) { console.error(`[OpenSky] flights: ${e.message}`); }
  },

  // one fetch of a league's scoreboard for a day, shared by the teams asking within BOARD_MS
  scoreboard(path, ymd) {
    const k = `${path}|${ymd}`, hit = this.boards.get(k);
    if (hit && Date.now() - hit.at < BOARD_MS) return hit.data;
    const data = (async () => {
      const url = `${process.env.OPENSKY_ESPN_URL || "https://site.api.espn.com/apis/site/v2/sports"}/${path}/scoreboard?dates=${ymd}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    })();
    this.boards.set(k, { at: Date.now(), data });
    for (const [key, v] of this.boards) if (Date.now() - v.at > BOARD_MS) this.boards.delete(key);
    data.catch(() => this.boards.delete(k));
    return data;
  },

  async socketNotificationReceived(n, p) {
    if (n === "FLIGHTS_HELLO") return this.sendFlights();
    if (n === "WEATHER_FETCH") {
      try {
        const w = await fetchWeather({ ...p, apiKey: secret("weather.openweathermap.apiKey") });
        this.sendSocketNotification("WEATHER_RESULT", { ok: true, current: w.current, daily: w.daily });
      } catch (e) {
        this.sendSocketNotification("WEATHER_RESULT", { ok: false, error: e.message });
      }
      return;
    }
    if (n !== "GAME_FETCH" || !p || !/^\d{8}$/.test(p.ymd || "") || !/^[A-Z0-9]{2,5}$/.test(p.team || "")) return;
    const key = Number.isInteger(p.key) ? p.key : 0;
    const path = LEAGUES[p.league];
    if (!path) return this.sendSocketNotification("GAME_RESULT", { key, ok: false, error: `unknown league "${p.league}" (use one of: ${Object.keys(LEAGUES).join(", ")})` });
    try {
      const data = await this.scoreboard(path, p.ymd);
      const ev = (data.events || []).find((e) => (e.competitions?.[0]?.competitors || []).some((c) => c.team?.abbreviation === p.team));
      this.sendSocketNotification("GAME_RESULT", { key, ok: true, event: ev || null });
    } catch (e) {
      this.sendSocketNotification("GAME_RESULT", { key, ok: false, error: e.message });
    }
  }
});
