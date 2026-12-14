/* MMM-OpenSky-Weather: the full-screen Weather page (sidebar button "Weather").
 *
 * Layout: four sections in two columns (MMM-OpenSky-Weather.css → .wx-grid): now + hourly on the left, daily +
 * cities on the right. The cities box is as tall as its rows of tiles; the daily forecast takes the rest.
 *   now     big current conditions + detail tiles
 *   hourly  the next few hours: time, icon, temperature, chance of rain
 *   daily   one row per day: icon, words, chance of rain, low, a bar showing the day's range within the week, high
 *   cities  up to 6 other cities in two columns: name + state (US) or country, current temperature, kind of weather.
 *           The list is changed in Settings → Weather ("Change" in the box's header opens it there).
 *
 * Settings come from node_helper.js, which reads opensky.json on every fetch (weather.page: sections, hours, days,
 * tiles; weather.cities; location, units, time format) and sends them with each result. So a change shows at the
 * next refresh; Settings asks for one right away after the cities change (OPENSKY_WEATHER_REFRESH).
 * The page is "weather" in opensky.json → pages. No emoji anywhere (the Pi has no color-emoji font): SVG icons.
 */
Module.register("MMM-OpenSky-Weather", {
  // only used until the first answer from node_helper.js, which replaces them with the real settings
  defaults: {
    latitude: null,
    longitude: null,
    locationName: "",
    units: "imperial",
    locale: "en-US",
    timeFormat: 12,
    hours: 12,
    days: 8,
    sections: ["now", "hourly", "daily", "cities"],
    details: ["feelsLike", "wind", "humidity", "rain", "sunrise", "sunset"],
    refreshMinutes: 15
  },

  getStyles() { return ["MMM-OpenSky-Weather.css"]; },
  getScripts() { return ["modules/opensky-lib/client/opensky-client.js"]; },

  start() {
    this.wx = null;          // last good result
    this.wxError = null;
    this.wxFetchedAt = 0;
    this.wxLoaded = false;   // true once node_helper.js has sent settings
    this.fetchForecast();
    // once a minute: fetch again when the data is older than refreshMinutes (opensky.json → weather.page)
    this.wxTimer = setInterval(() => { if (this.isStale()) this.fetchForecast(); }, 60 * 1000);
  },

  hasLocation() { return Number.isFinite(this.config.latitude) && Number.isFinite(this.config.longitude); },
  isStale() { return Date.now() - this.wxFetchedAt > Math.max(5, this.config.refreshMinutes) * 60 * 1000; },

  fetchForecast() { this.sendSocketNotification("WX_PAGE_FETCH", {}); },

  // the page was opened: refresh if the data is old
  resume() { if (this.isStale()) this.fetchForecast(); },

  // Settings → Weather changed the cities: fetch now, so the page already shows them
  notificationReceived(n) { if (n === "OPENSKY_WEATHER_REFRESH") this.fetchForecast(); },

  socketNotificationReceived(n, p) {
    if (n !== "WX_PAGE_RESULT" || !p) return;
    clearTimeout(this.wxRetry);
    if (p.settings) { Object.assign(this.config, p.settings); this.wxLoaded = true; }
    if (p.ok) {
      this.wx = p;
      this.wxError = null;
      this.wxFetchedAt = p.fetchedAt || Date.now();
    } else {
      this.wxError = p.error || "unknown error";
      Log.warn(`${this.name}: forecast failed: ${this.wxError} (retrying in 1 minute)`);
      this.wxRetry = setTimeout(() => this.fetchForecast(), 60 * 1000);
    }
    this.renderPage();
  },

  getDom() {
    if (!this.wxRoot) {
      this.wxRoot = document.createElement("div");
      this.wxRoot.className = "wx-root";
      // "Change" / "Add cities" in the cities box (the page is re-drawn often, so one listener on the root)
      this.wxRoot.addEventListener("click", (e) => {
        const b = e.target.closest && e.target.closest("[data-wx]");
        if (b && this.wxRoot.contains(b) && b.dataset.wx === "cities") this.sendNotification("OPENSKY_SETTINGS_OPEN", { section: "weather" });
      });
    }
    this.renderPage();
    return this.wxRoot;
  },

  /* ---------------- rendering ---------------- */

  renderPage() {
    if (!this.wxRoot) return;
    const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
    const cloud = window.OpenSkyIcons ? window.OpenSkyIcons.svg("cloud") : "";
    const updated = this.wx ? `Updated ${this.fmtTime(new Date(this.wxFetchedAt))}` : "";
    const head = `
      <header class="wx-head">
        <span class="wx-title">${cloud}Weather</span>
        <span class="wx-meta">${this.config.configError ? `<span class="wx-config-error">${esc(this.config.configError)}</span> · ` : ""}${esc(this.config.locationName)}${this.config.locationName && updated ? " · " : ""}${updated}</span>
      </header>`;

    let body;
    if (this.wxLoaded && !this.hasLocation()) {
      body = `<div class="wx-msg">No location set. Go to <b>Settings</b> → <b>Set up from your phone</b> and enter your town.</div>`;
    } else if (!this.wx) {
      body = this.wxError
        ? `<div class="wx-msg">The forecast isn't available right now (${esc(this.wxError)}). Trying again in a minute.</div>`
        : `<div class="wx-msg">Loading the forecast…</div>`;
    } else {
      const parts = { now: () => this.renderNow(), hourly: () => this.renderHourly(), daily: () => this.renderDaily(), cities: () => this.renderCities(esc) };
      // two columns, each in the order "sections" lists them; a column with nothing in it is left out
      const col = (names, cls) => { const html = this.config.sections.filter((s) => names.includes(s) && parts[s]).map((s) => parts[s]()).join(""); return html ? `<div class="wx-col ${cls}">${html}</div>` : ""; };
      body = `<div class="wx-grid">${col(["now", "hourly"], "wx-col-main")}${col(["daily", "cities"], "wx-col-side")}</div>`;
    }
    this.wxRoot.innerHTML = head + body;
  },

  renderNow() {
    const n = this.wx.now;
    const speed = this.wx.units === "metric" ? "km/h" : "mph";
    const tiles = {
      feelsLike: ["Feels like", this.deg(n.feelsLike)],
      wind: ["Wind", n.wind == null ? "–" : `${n.wind} ${speed}${n.windDir == null ? "" : ` ${this.compass(n.windDir)}`}`],
      humidity: ["Humidity", n.humidity == null ? "–" : `${n.humidity}%`],
      rain: ["Rain / snow", n.rain == null ? "–" : `${n.rain}%`],
      uv: ["UV index", n.uv == null ? "–" : String(n.uv)],
      sunrise: ["Sunrise", n.sunrise ? this.fmtTime(new Date(n.sunrise)) : "–"],
      sunset: ["Sunset", n.sunset ? this.fmtTime(new Date(n.sunset)) : "–"]
    };
    const details = this.config.details.filter((k) => tiles[k])
      .map((k) => `<div class="wx-tile"><span class="wx-tile-label">${tiles[k][0]}</span><span class="wx-tile-value">${tiles[k][1]}</span></div>`).join("");
    return `
      <section class="wx-card wx-now">
        <div class="wx-now-main">
          <span class="wx-now-icon">${this.icon(n.id, n.day)}</span>
          <div class="wx-now-text">
            <span class="wx-now-temp">${this.deg(n.temp)}</span>
            <span class="wx-now-cond">${n.text || ""}</span>
            <span class="wx-now-hilo">High ${this.deg(n.high)} · Low ${this.deg(n.low)}</span>
          </div>
        </div>
        ${details ? `<div class="wx-tiles">${details}</div>` : ""}
      </section>`;
  },

  renderHourly() {
    const cells = this.wx.hourly.map((h, i) => `
      <div class="wx-hour${i === 0 ? " wx-hour-now" : ""}">
        <span class="wx-hour-time">${i === 0 ? "Now" : this.fmtHour(new Date(h.time))}</span>
        <span class="wx-hour-icon">${this.icon(h.id, h.day)}</span>
        <span class="wx-hour-temp">${this.deg(i === 0 && this.wx.now.temp != null ? this.wx.now.temp : h.temp)}</span>
        <span class="wx-rain${h.rain >= 20 ? " wx-rain-likely" : ""}">${this.dropSvg()}${h.rain == null ? "–" : `${h.rain}%`}</span>
      </div>`).join("");
    return `
      <section class="wx-card wx-hourly">
        <h2 class="wx-card-title">Next ${this.wx.hourly.length} hours</h2>
        <div class="wx-hours" style="--wx-hours:${this.wx.hourly.length}">${cells}</div>
      </section>`;
  },

  renderDaily() {
    const days = this.wx.daily;
    const lows = days.map((d) => d.low).filter(Number.isFinite), highs = days.map((d) => d.high).filter(Number.isFinite);
    const min = Math.min(...lows), max = Math.max(...highs), span = Math.max(1, max - min);
    const rows = days.map((d, i) => {
      const [y, m, day] = d.date.split("-").map(Number);
      const label = i === 0 ? "Today" : new Date(y, m - 1, day).toLocaleDateString(this.config.locale, { weekday: "short" });
      const left = Number.isFinite(d.low) ? ((d.low - min) / span) * 100 : 0;
      const width = Number.isFinite(d.low) && Number.isFinite(d.high) ? ((d.high - d.low) / span) * 100 : 0;
      return `
        <div class="wx-day${i === 0 ? " wx-day-today" : ""}">
          <span class="wx-day-name">${label}</span>
          <span class="wx-day-icon">${this.icon(d.id, true)}</span>
          <span class="wx-day-text">${d.text || ""}</span>
          <span class="wx-rain${d.rain >= 20 ? " wx-rain-likely" : ""}">${this.dropSvg()}${d.rain == null ? "–" : `${d.rain}%`}</span>
          <span class="wx-day-low">${this.deg(d.low)}</span>
          <span class="wx-range"><span class="wx-range-fill" style="left:${left}%;width:${width}%"></span></span>
          <span class="wx-day-high">${this.deg(d.high)}</span>
        </div>`;
    }).join("");
    return `
      <section class="wx-card wx-daily">
        <h2 class="wx-card-title">${days.length}-day forecast</h2>
        <div class="wx-days">${rows}</div>
      </section>`;
  },

  renderCities(esc) {
    const cities = this.wx.cities || [];
    const pencil = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg>`;
    const plus = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`;
    const tiles = cities.map((c) => (c.error
      ? `<div class="wx-city wx-city-error">
           <span class="wx-city-icon"></span>
           <span class="wx-city-text"><span class="wx-city-name">${esc(c.name)}</span><span class="wx-city-cond">${c.error === "not found" ? "City not found" : "Not available"}</span></span>
           <span class="wx-city-temp">–</span>
         </div>`
      : `<div class="wx-city">
           <span class="wx-city-icon">${this.icon(c.id, c.day)}</span>
           <span class="wx-city-text"><span class="wx-city-name">${esc(c.name)}${c.place ? `<span class="wx-city-place">, ${esc(c.place)}</span>` : ""}</span><span class="wx-city-cond">${esc(c.text)}</span></span>
           <span class="wx-city-temp">${this.deg(c.temp)}</span>
         </div>`)).join("");
    const empty = `<div class="wx-cities-empty">
        <span>No other cities yet.</span>
        <button class="wx-edit-btn" data-wx="cities">${plus}<span>Add cities</span></button>
      </div>`;
    return `
      <section class="wx-card wx-cities">
        <div class="wx-card-head"><h2 class="wx-card-title">Other cities</h2>${cities.length ? `<button class="wx-edit-btn" data-wx="cities">${pencil}Change</button>` : ""}</div>
        ${cities.length ? `<div class="wx-city-grid">${tiles}</div>` : empty}
      </section>`;
  },

  /* ---------------- formatting ---------------- */

  deg(v) { return v == null ? "–" : `${v}°`; },
  fmtTime(d) { return d.toLocaleTimeString(this.config.locale, { hour: "numeric", minute: "2-digit", hour12: this.config.timeFormat !== 24 }); },
  fmtHour(d) { return d.toLocaleTimeString(this.config.locale, { hour: "numeric", hour12: this.config.timeFormat !== 24 }); },
  compass(deg) { return ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(deg / 45) % 8]; },

  /* ---------------- icons (24×24, full color; same condition ids as the header) ---------------- */

  dropSvg() {
    return `<svg class="wx-drop" viewBox="0 0 24 24"><path d="M12 3c3.5 4.6 6 8 6 11a6 6 0 0 1-12 0c0-3 2.5-6.4 6-11z" fill="currentColor"/></svg>`;
  },

  icon(id, day) {
    const sun = `<circle cx="12" cy="12" r="5" fill="#FFA726"/><g stroke="#FFB74D" stroke-width="2" stroke-linecap="round"><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></g>`;
    const moon = `<path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5z" fill="#B0BEC5"/>`;
    const cloud = (fill = "#90A4AE", y = 0) => `<path transform="translate(0 ${y})" d="M6.5 19h10a4 4 0 0 0 .4-8 5.5 5.5 0 0 0-10.5 1.4A3.3 3.3 0 0 0 6.5 19z" fill="${fill}"/>`;
    const drops = `<g stroke="#42A5F5" stroke-width="2" stroke-linecap="round"><path d="M9 17v3.5M12.5 17v4.5M16 17v3.5"/></g>`;
    const flakes = `<g fill="#90CAF9"><circle cx="9" cy="19" r="1.4"/><circle cx="13" cy="21" r="1.4"/><circle cx="16.5" cy="18.5" r="1.4"/></g>`;
    const bolt = `<path d="M12.5 14 9.5 19.5h3l-1.5 4 5-6.5h-3l1.5-3z" fill="#FFCA28"/>`;
    const fog = `<path d="M4 9h16M3 12.5h18M4 16h16M6 19.5h12" stroke="#B0BEC5" stroke-width="2" stroke-linecap="round"/>`;
    // the clouds over rain/snow/storms sit higher so the drops fit below
    const wrap = (inner) => `<svg viewBox="0 0 24 24" width="100%" height="100%">${inner}</svg>`;
    const sky = day ? sun : moon;
    if (id >= 200 && id < 300) return wrap(cloud("#675e68", -4) + bolt);
    if (id >= 300 && id < 600) return wrap(cloud("#90A4AE", -4) + drops);
    if (id >= 600 && id < 700) return wrap(cloud("#cbe2ff", -4) + flakes);
    if (id >= 700 && id < 800) return wrap(fog);
    if (id === 800) return wrap(sky);
    if (id === 801 || id === 802) return wrap(`<g transform="translate(-3 -3) scale(.8)">${sky}</g>` + cloud("#CFD8DC", 1));
    return wrap(cloud());
  }
});
