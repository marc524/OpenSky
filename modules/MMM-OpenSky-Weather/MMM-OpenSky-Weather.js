/* MMM-OpenSky-Weather: the full-screen Weather page (sidebar button "Weather").
 *
 * Layout (MMM-OpenSky-Weather.css → .wx-grid), three rows:
 *   top     now | hourly                  middle  plan (full width)                bottom  daily | radar | cities
 *   now     sky-colored by the weather: town, temperature, "Cloudy and cold", the day in one sentence, tips (what to
 *           wear, when it rains) and the detail figures
 *   hourly  the next 24 hours as a temperature curve with Now / High / Low and the rain line
 *   plan    "Plan around it": the rest of today in parts (to 5 PM, to 9 PM, overnight) and tomorrow, each with a range,
 *           a trend and what to wear
 *   daily   "This week": one row per day, with a bar on the week's scale that runs from blue (cold) to red (hot)
 *   radar   the last hour of rain radar (RainViewer) over a gray map, looping; tap it for the full-screen radar
 *           (zoom, play/pause, time slider; "Weather" goes back)
 *   cities  up to 6 other cities. The list is changed in Settings → Weather ("Change" in the box's header opens it).
 * Sections left out (weather.page.sections) are skipped; a row with none left is skipped and the others take its room.
 * The words, curve and plans come from lib/client/weather-copy.js, and the radar is adapted from MMM-OpenSky-WeatherPage,
 * both from chelming/OpenSky (MIT, https://github.com/chelming/OpenSky).
 *
 * Settings come from node_helper.js, which reads opensky.json on every fetch (weather.page: sections, hours, days,
 * details; weather.cities; location, units, time format) and sends them with each result. So a change shows at the
 * next refresh; Settings asks for one right away after the cities change (OPENSKY_WEATHER_REFRESH).
 * The page is "weather" in opensky.json → pages. No emoji anywhere (the Pi has no color-emoji font): SVG icons.
 * Everything from outside (city names, the error text) goes in escaped.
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
    hours: 24,
    days: 6,
    sections: ["now", "hourly", "plan", "daily", "radar", "cities"],
    details: ["feelsLike", "wind", "humidity", "rain", "sunrise", "sunset"],
    refreshMinutes: 15
  },

  getStyles() { return ["MMM-OpenSky-Weather.css"]; },
  getScripts() { return ["modules/opensky-lib/client/opensky-client.js", "modules/opensky-lib/client/weather-copy.js"]; },

  start() {
    this.wx = null;          // last good result
    this.wxError = null;
    this.wxFetchedAt = 0;
    this.wxLoaded = false;   // true once node_helper.js has sent settings
    // the radar: zoom level, playing or paused, which picture shows, full screen or in its box
    this.zoom = 6;
    this.playing = true;
    this.frame = 0;
    this.fullOpen = false;
    this.fetchForecast();
    // once a minute: fetch again when the data is older than refreshMinutes (opensky.json → weather.page)
    this.wxTimer = setInterval(() => { if (this.isStale()) this.fetchForecast(); }, 60 * 1000);
  },

  hasLocation() { return Number.isFinite(this.config.latitude) && Number.isFinite(this.config.longitude); },
  isStale() { return Date.now() - this.wxFetchedAt > Math.max(5, this.config.refreshMinutes) * 60 * 1000; },

  fetchForecast() { this.sendSocketNotification("WX_PAGE_FETCH", {}); },

  // the page was opened: refresh if the data is old, start the radar again; closed: stop it, leave the full radar
  resume() { if (this.isStale()) this.fetchForecast(); this.buildMap(); },
  suspend() { clearTimeout(this.loop); this.loop = null; if (this.fullOpen) this.closeFull(); },

  // Settings → Weather changed the cities: fetch now, so the page already shows them
  notificationReceived(n) { if (n === "OPENSKY_WEATHER_REFRESH") this.fetchForecast(); },

  socketNotificationReceived(n, p) {
    if (n !== "WX_PAGE_RESULT" || !p) return;
    clearTimeout(this.wxRetry);
    if (p.settings) { Object.assign(this.config, p.settings); this.wxLoaded = true; }
    if (p.ok) {
      // a radar that failed this time keeps the last pictures it had
      if (p.radar && !p.radar.ok && this.wx && this.wx.radar && this.wx.radar.ok) p.radar = this.wx.radar;
      const radarChanged = JSON.stringify(p.radar) !== JSON.stringify(this.wx && this.wx.radar);
      this.wx = p;
      this.wxError = null;
      this.wxFetchedAt = p.fetchedAt || Date.now();
      this.renderPage();
      if (radarChanged) this.buildMap();
      return;
    }
    this.wxError = p.error || "unknown error";
    Log.warn(`${this.name}: forecast failed: ${this.wxError} (retrying in 1 minute)`);
    this.wxRetry = setTimeout(() => this.fetchForecast(), 60 * 1000);
    this.renderPage();
  },

  getDom() {
    if (!this.wxRoot) {
      this.wxRoot = document.createElement("div");
      this.wxRoot.className = "wx-root";
      // the page is re-drawn often, so one listener on the root for every button
      this.wxRoot.addEventListener("click", (e) => {
        const b = e.target.closest && e.target.closest("[data-wx]");
        if (!b || !this.wxRoot.contains(b) || b.disabled) return;
        const act = b.dataset.wx;
        if (act === "cities") this.sendNotification("OPENSKY_SETTINGS_OPEN", { section: "weather" });
        else if (act === "radar-open") this.openFull();
        else if (act === "radar-back") this.closeFull();
        else if (act === "zoom-in") this.setZoom(this.zoom + 1);
        else if (act === "zoom-out") this.setZoom(this.zoom - 1);
        else if (act === "play") { this.playing = !this.playing; this.drawPlay(); if (this.playing) this.startLoop(); else clearTimeout(this.loop); }
      });
      this.wxRoot.addEventListener("input", (e) => {
        if (!e.target.matches || !e.target.matches(".wx-range-time")) return;
        this.playing = false; this.drawPlay(); clearTimeout(this.loop);
        this.frame = Number(e.target.value) || 0;
        this.showFrame();
      });
      this.buildRadarParts();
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
        <span class="wx-meta">${this.config.configError ? `<span class="wx-config-error">${esc(this.config.configError)}</span> · ` : ""}${updated}</span>
      </header>`;

    let body;
    if (this.wxLoaded && !this.hasLocation()) {
      body = `<div class="wx-msg">No location set. Go to <b>Settings</b> → <b>Set up from your phone</b> and enter your town.</div>`;
    } else if (!this.wx) {
      body = this.wxError
        ? `<div class="wx-msg">The forecast isn't available right now (${esc(this.wxError)}). Trying again in a minute.</div>`
        : `<div class="wx-msg">Loading the forecast…</div>`;
    } else {
      const parts = {
        now: () => this.renderNow(esc), hourly: () => this.renderGraph(), plan: () => this.renderPlan(esc),
        daily: () => this.renderDaily(), radar: () => this.renderRadar(), cities: () => this.renderCities(esc)
      };
      // three rows; a section left out is skipped, a row with nothing in it too
      const row = (names, cls) => {
        const html = names.filter((s) => this.config.sections.includes(s)).map((s) => parts[s]()).join("");
        return html ? `<div class="wx-row ${cls}">${html}</div>` : "";
      };
      body = `<div class="wx-grid">${row(["now", "hourly"], "wx-row-top")}${row(["plan"], "wx-row-plan")}${row(["daily", "radar", "cities"], "wx-row-bottom")}</div>`;
    }
    this.wxRoot.innerHTML = head + body;
    this.placeMap();
  },

  // the next hours in lib/client/weather-copy.js's shape; the first is the current reading, not the hour's forecast
  nextHours() {
    const n = this.wx.now;
    const hrs = Array.isArray(this.wx.next24) && this.wx.next24.length >= 2 ? this.wx.next24.slice() : null;
    if (hrs && n && n.temp != null) hrs[0] = { ...hrs[0], temp: n.temp };
    return hrs;
  },
  copyOpts() { return { units: this.wx.units, hour12: this.config.timeFormat !== 24 }; },

  renderNow(esc) {
    const n = this.wx.now, W = window.OpenSkyWeatherCopy, units = this.wx.units, hrs = this.nextHours(), opts = this.copyOpts();
    // the words (lib/client/weather-copy.js): "Cloudy and cold", the day in one sentence, and tips
    const cond = W && n.id != null ? W.condLabel(n.id, n.temp, n.day, units) : (n.text || "");
    const sentence = W && hrs ? W.sentence(hrs, opts) : "";
    let tips = "";
    if (W && hrs) {
      const ahead = hrs.slice(0, 13);   // the next 12 hours: what to wear when going out
      const chip = W.chipFor(Math.min(...ahead.map((h) => h.temp)), Math.max(...ahead.map((h) => h.rain || 0)), units);
      const rain = W.rainStrip(hrs, { ...opts, now: n.id });
      tips = `<div class="wx-now-tips"><span class="wx-chip wx-chip-${chip.key}">${esc(chip.label)}</span>${rain ? `<span class="wx-chip wx-chip-sky">${this.dropSvg()}${esc(!rain.now && rain.max >= 20 && rain.max < 40 ? `${rain.text} (${rain.max}%)` : rain.text)}</span>` : ""}</div>`;
    }
    // the box's colors: clear-day, cloudy, rain, snow or night
    const sky = W && n.id != null ? W.skyKind(n.id, n.day) : "clear-day";
    const place = this.config.locationName ? `${esc(this.config.locationName)} · Now` : "Now";
    const speed = units === "metric" ? "km/h" : "mph";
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
      .map((k) => `<div class="wx-stat"><span class="wx-stat-label">${tiles[k][0]}</span><span class="wx-stat-value">${tiles[k][1]}</span></div>`).join("");
    return `
      <section class="wx-card wx-now" data-sky="${sky}">
        <div class="wx-now-left">
          <div class="wx-now-place">${place}</div>
          <div class="wx-now-main">
            <span class="wx-now-temp">${this.deg(n.temp)}</span>
            <span class="wx-now-icon">${this.icon(n.id, n.day)}</span>
          </div>
          <span class="wx-now-cond">${esc(cond)}</span>
          <span class="wx-now-hilo">High ${this.deg(n.high)} · Low ${this.deg(n.low)}</span>
        </div>
        <div class="wx-now-right">
          ${sentence ? `<p class="wx-now-say">${esc(sentence)}</p>` : ""}
          ${tips}
          ${details ? `<div class="wx-stats">${details}</div>` : ""}
        </div>
      </section>`;
  },

  // the next hours as a curve (weather-copy.js's curve(): a 1000 × 260 box), Now / High / Low marked, ticks every 3 hours
  renderGraph() {
    const W = window.OpenSkyWeatherCopy, all = this.nextHours();
    const hrs = all ? all.slice(0, this.config.hours) : null;
    if (!W || !hrs || hrs.length < 2) {
      return `<section class="wx-card wx-graph"><h2 class="wx-card-title">Next 24 hours</h2><p class="wx-note">No hourly forecast right now.</p></section>`;
    }
    const opts = this.copyOpts(), e = W.extremes(hrs), cv = W.curve(hrs);
    const grid = [65, 130, 195].map((y) => `<line x1="0" y1="${y}" x2="1000" y2="${y}" stroke="#eef0f3" stroke-width="1" vector-effect="non-scaling-stroke"/>`).join("");
    const svg = `<svg viewBox="0 0 1000 260" preserveAspectRatio="none">
        <defs><linearGradient id="wx-graph-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="var(--os-accent)" stop-opacity=".28"/><stop offset="100%" stop-color="var(--os-accent)" stop-opacity="0"/></linearGradient></defs>
        ${grid}<path d="${cv.area}" fill="url(#wx-graph-fill)"/>
        <path d="${cv.line}" fill="none" stroke="var(--os-accent)" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
      </svg>`;
    // Now / High / Low; a High or Low right next to Now only gets its dot (the line above the graph says it)
    const spots = [{ i: 0, label: `Now ${this.deg(hrs[0].temp)}`, now: true }];
    if (e.highIdx !== 0) spots.push({ i: e.highIdx, label: `High ${this.deg(e.high)}` });
    if (e.lowIdx !== 0 && e.lowIdx !== e.highIdx) spots.push({ i: e.lowIdx, label: `Low ${this.deg(e.low)}` });
    const marks = spots.map((s) => {
      const p = cv.pts[s.i], label = !s.now && s.i <= 2 ? "" : `<span class="wx-mark-label">${s.label}</span>`;
      return `<div class="wx-mark" style="left:${p.x}%;top:${p.y}%">${label}<i class="wx-dot${s.now ? " wx-dot-now" : ""}"></i></div>`;
    }).join("");
    const step = hrs.length > 16 ? 3 : 2;
    const ticks = hrs.map((h, i) => (i % step ? "" : `<span class="wx-tick" style="left:${cv.pts[i].x}%">${i === 0 ? "Now" : W.hourLabel(h.hour, opts.hour12)}</span>`)).join("");
    const rs = W.rainStrip(hrs, { ...opts, now: this.wx.now && this.wx.now.id });
    const rain = rs ? `
        <div class="wx-rainline">
          <span class="wx-rainline-label">Rain/snow chance</span>
          <span class="wx-rainline-bar"><i style="width:${Math.max(3, rs.max)}%"></i></span>
          <b class="wx-rainline-text">${rs.text}${rs.max >= 20 ? ` · ${rs.max}%` : ""}</b>
        </div>` : "";
    return `
      <section class="wx-card wx-graph">
        <div class="wx-card-head">
          <h2 class="wx-card-title">Next ${hrs.length} hours</h2>
          <span class="wx-graph-sub">High ${this.deg(e.high)} at ${W.hourLabel(e.highHour, opts.hour12)} · Low ${this.deg(e.low)} at ${W.hourLabel(e.lowHour, opts.hour12)}</span>
        </div>
        <div class="wx-chart">${svg}<div class="wx-marks">${marks}</div></div>
        <div class="wx-ticks">${ticks}</div>
        ${rain}
      </section>`;
  },

  // "Plan around it": the rest of today in parts and tomorrow (weather-copy.js's plans())
  renderPlan(esc) {
    const W = window.OpenSkyWeatherCopy, hrs = this.nextHours() || [];
    const d = (this.wx.daily || [])[1];
    const tomorrow = d && d.high != null && d.low != null ? { high: d.high, low: d.low, id: d.id, rain: d.rain } : null;
    const plans = W ? W.plans(hrs, tomorrow, this.copyOpts()) : [];
    if (!plans.length) return "";
    const cards = plans.map((p) => `
        <div class="wx-plan-card">
          <span class="wx-plan-when">${esc(p.when)}</span>
          <span class="wx-plan-range">${esc(p.range)}</span>
          <span class="wx-plan-text">${esc(p.text)}</span>
          <span class="wx-chip wx-chip-${p.chip.key}">${esc(p.chip.label)}</span>
        </div>`).join("");
    return `
      <section class="wx-card wx-plan">
        <h2 class="wx-card-title">Plan around it</h2>
        <div class="wx-plan-cards">${cards}</div>
      </section>`;
  },

  // "This week": each day's bar sits on the week's scale and shows its part of the blue (cold) to red (hot) gradient
  renderDaily() {
    const days = this.wx.daily.slice(0, this.config.days);
    const lows = days.map((d) => d.low).filter(Number.isFinite), highs = days.map((d) => d.high).filter(Number.isFinite);
    const min = Math.min(...lows) - 2, max = Math.max(...highs) + 2, span = Math.max(1, max - min);
    const rows = days.map((d, i) => {
      const [y, m, day] = d.date.split("-").map(Number);
      const label = i === 0 ? "Today" : new Date(y, m - 1, day).toLocaleDateString(this.config.locale, { weekday: "short" });
      const ok = Number.isFinite(d.low) && Number.isFinite(d.high);
      const left = ok ? ((d.low - min) / span) * 100 : 0;
      const right = ok ? Math.max(0, 100 - left - Math.max(4, ((d.high - d.low) / span) * 100)) : 100;
      return `
        <div class="wx-day${i === 0 ? " wx-day-today" : ""}">
          <span class="wx-day-name">${label}</span>
          <span class="wx-day-icon">${this.icon(d.id, true)}</span>
          <span class="wx-rain${d.rain >= 20 ? " wx-rain-likely" : ""}">${this.dropSvg()}${d.rain == null ? "–" : `${d.rain}%`}</span>
          <span class="wx-day-low">${this.deg(d.low)}</span>
          <span class="wx-range"><span class="wx-range-fill" style="clip-path:inset(0 ${right.toFixed(1)}% 0 ${left.toFixed(1)}% round 5px)"></span></span>
          <span class="wx-day-high">${this.deg(d.high)}</span>
        </div>`;
    }).join("");
    return `
      <section class="wx-card wx-daily">
        <h2 class="wx-card-title">This week</h2>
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
        ${cities.length ? `<div class="wx-city-list">${tiles}</div>` : empty}
      </section>`;
  },

  /* ---------------- radar (adapted from chelming/OpenSky's MMM-OpenSky-WeatherPage, MIT) ----------------
   * The map is one element that lives in the radar box or in the full-screen view (both kept across re-draws, so the
   * pictures don't load again every refresh). It's built from 256-pixel tiles: a gray map and, over it, one layer per
   * radar picture (the last hour, every 10 minutes), shown one after the other. */

  renderRadar() {
    const r = this.wx.radar, W = window.OpenSkyWeatherCopy, hrs = this.nextHours();
    const status = W && (hrs || this.wx.now) ? W.radarStatus(hrs || [], this.wx.now && this.wx.now.id).text : "";
    return `
      <section class="wx-card wx-radar">
        <div class="wx-card-head">
          <h2 class="wx-card-title">Radar</h2>
          <span class="wx-radar-stamp"></span>
          ${r && r.ok ? `<span class="wx-radar-hint">Tap to expand</span>` : ""}
        </div>
        <div class="wx-radar-inset">
          <div class="wx-radar-slot"></div>
          ${r && r.ok ? `<button type="button" class="wx-radar-open" data-wx="radar-open" aria-label="Open the full radar"></button>` : ""}
        </div>
        <div class="wx-radar-foot"><span class="wx-radar-status">${status}</span><span class="wx-credit">Map © Esri, HERE, Garmin, OpenStreetMap · radar RainViewer</span></div>
      </section>`;
  },

  // the map and the full-screen view, made once
  buildRadarParts() {
    const back = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg>`;
    this.radarMap = document.createElement("div");
    this.radarMap.className = "wx-map";
    this.radarMap.innerHTML = `<div class="wx-tiles"></div>
      <div class="wx-pin"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="rgba(255,255,255,.55)"/><circle cx="12" cy="12" r="5.5" fill="#c93a19" stroke="#fff" stroke-width="2.5"/></svg></div>
      <div class="wx-map-msg" hidden></div>`;
    this.radarFull = document.createElement("div");
    this.radarFull.className = "wx-full";
    this.radarFull.hidden = true;
    this.radarFull.innerHTML = `
      <div class="wx-full-head">
        <button type="button" class="wx-back" data-wx="radar-back">${back}<span>Weather</span></button>
        <span class="wx-full-title">Rain radar</span>
        <span class="wx-radar-stamp"></span>
        <span class="wx-dry"></span>
      </div>
      <div class="wx-stage">
        <div class="wx-map-ctl">
          <button type="button" class="wx-btn" data-wx="zoom-in" aria-label="Zoom in"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg></button>
          <button type="button" class="wx-btn" data-wx="zoom-out" aria-label="Zoom out"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M5 12h14"/></svg></button>
        </div>
        <div class="wx-bar">
          <button type="button" class="wx-btn wx-play" data-wx="play"></button>
          <div class="wx-scrub">
            <div class="wx-scrub-labels"><span class="wx-t0"></span><span>Past hour</span><span class="wx-t1"></span></div>
            <input type="range" class="wx-range-time" min="0" max="0" step="1" value="0" aria-label="Radar time">
          </div>
          <div class="wx-legend"><span>Light</span><i></i><span>Heavy</span></div>
        </div>
      </div>
      <div class="wx-credit">Map © Esri, HERE, Garmin, OpenStreetMap contributors · radar RainViewer</div>`;
    this.drawPlay();
    if (window.ResizeObserver) new ResizeObserver(() => { clearTimeout(this.rz); this.rz = setTimeout(() => this.buildMap(), 200); }).observe(this.radarMap);
  },

  // after each re-draw: put the full view back on the page and the map where it belongs
  placeMap() {
    if (!this.radarMap) return;
    const on = !!(this.wx && this.config.sections.includes("radar"));
    if (!on) { this.radarFull.hidden = true; this.fullOpen = false; this.radarMap.remove(); return; }
    this.wxRoot.append(this.radarFull);
    const slot = this.fullOpen ? this.radarFull.querySelector(".wx-stage") : this.wxRoot.querySelector(".wx-radar-slot");
    if (slot && this.radarMap.parentNode !== slot) slot.prepend(this.radarMap);
    this.renderRadarMsg();
    this.renderDry();
    this.showFrame();
  },

  openFull() {
    this.fullOpen = true;
    this.radarFull.hidden = false;
    this.placeMap();
    this.setZoom(6);
  },
  closeFull() {
    this.fullOpen = false;
    this.radarFull.hidden = true;
    this.zoom = 6;
    if (this.wxRoot) this.placeMap();
    setTimeout(() => this.buildMap(), 60);
  },
  setZoom(z) {
    this.zoom = Math.max(4, Math.min(8, z));
    this.radarFull.querySelector('[data-wx="zoom-in"]').disabled = this.zoom >= 8;
    this.radarFull.querySelector('[data-wx="zoom-out"]').disabled = this.zoom <= 4;
    this.buildMap();
  },
  drawPlay() {
    const b = this.radarFull && this.radarFull.querySelector(".wx-play");
    if (!b) return;
    b.innerHTML = this.playing ? '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
    b.setAttribute("aria-label", this.playing ? "Pause the radar" : "Play the radar");
  },
  // "Dry near Villa Park for the next 5 hours" / "Rain near Villa Park" in the full view
  renderDry() {
    const W = window.OpenSkyWeatherCopy, dry = this.radarFull.querySelector(".wx-dry"), hrs = this.nextHours();
    if (!W || !hrs) { dry.hidden = true; return; }
    const s = W.radarStatus(hrs, this.wx.now && this.wx.now.id), town = (this.config.locationName || "").split(",")[0].trim() || "you";
    dry.hidden = false;
    dry.classList.toggle("wx-wet", !s.dry);
    dry.textContent = !s.dry ? `Rain near ${town}` : s.hours >= 24 ? `Dry near ${town} for the next 24 hours` : `Dry near ${town} for the next ${s.hours} hour${s.hours === 1 ? "" : "s"}`;
  },

  // the world pixel of a place at a zoom level (the usual web-map projection)
  project(lat, lon, z) {
    const n = 256 * Math.pow(2, z), s = Math.sin(lat * Math.PI / 180);
    return { x: (lon + 180) / 360 * n, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n };
  },

  buildMap() {
    const d = this.wx && this.wx.radar, map = this.radarMap;
    if (!map || !d || !d.ok || !this.hasLocation() || !this.config.sections.includes("radar")) return;
    const W = map.clientWidth, H = map.clientHeight;
    if (!W || !H) return;   // (hidden or not laid out yet: the resize observer and resume() call again)
    clearTimeout(this.loop); clearTimeout(this.giveUp);
    const tiles = map.querySelector(".wx-tiles");
    tiles.replaceChildren();
    this.tally = { baseOk: 0, baseBad: 0, radarOk: 0, radarBad: 0 };
    this.mapBroken = false;
    const z = this.zoom, c = this.project(this.config.latitude, this.config.longitude, z), T = 256;
    const left = c.x - W / 2, top = c.y - H / 2, maxIdx = Math.pow(2, z);
    const layer = (cls) => { const l = document.createElement("div"); l.className = `wx-layer ${cls}`; tiles.append(l); return l; };
    const base = layer("wx-base");
    this.frames = d.frames.map(() => layer("wx-frame"));
    const fill = (tpl, into, k) => {
      for (let ty = Math.floor(top / T); ty <= Math.floor((top + H) / T); ty++) {
        if (ty < 0 || ty >= maxIdx) continue;
        for (let tx = Math.floor(left / T); tx <= Math.floor((left + W) / T); tx++) {
          const img = document.createElement("img");
          img.alt = ""; img.draggable = false;
          img.style.left = `${Math.round(tx * T - left)}px`; img.style.top = `${Math.round(ty * T - top)}px`;
          img.onload = () => { this.tally[`${k}Ok`]++; this.checkMap(false); };
          img.onerror = () => { img.remove(); this.tally[`${k}Bad`]++; this.checkMap(false); };
          img.src = tpl.replace("{z}", z).replace("{x}", ((tx % maxIdx) + maxIdx) % maxIdx).replace("{y}", ty);
          into.append(img);
        }
      }
    };
    fill(d.base, base, "base");
    d.frames.forEach((f, i) => fill(f.url, this.frames[i], "radar"));
    this.frame = d.frames.length - 1;
    const r = this.radarFull.querySelector(".wx-range-time");
    r.max = String(d.frames.length - 1);
    this.radarFull.querySelector(".wx-t0").textContent = this.fmtTime(new Date(d.frames[0].time * 1000));
    this.radarFull.querySelector(".wx-t1").textContent = this.fmtTime(new Date(d.frames[d.frames.length - 1].time * 1000));
    this.showFrame();
    this.giveUp = setTimeout(() => this.checkMap(true), 8000);
    if (this.playing) this.startLoop();
  },
  // nothing at all loaded (no internet, or the map service is down): say so instead of a blank box
  checkMap(final) {
    const t = this.tally || {};
    this.mapBroken = t.radarOk === 0 && t.baseOk === 0 && (t.radarBad + t.baseBad >= 6 || (final && t.radarBad + t.baseBad > 0));
    this.renderRadarMsg();
  },
  renderRadarMsg() {
    const m = this.radarMap && this.radarMap.querySelector(".wx-map-msg"), d = this.wx && this.wx.radar;
    if (!m) return;
    let text = "";
    if (!d) text = "Loading the radar…";
    else if (!d.ok) text = `The radar can't be loaded right now (${d.error}). It tries again in a few minutes.`;
    else if (this.mapBroken) text = "The radar map can't be reached right now. Is the internet connected? It tries again in a few minutes.";
    m.textContent = text; m.hidden = !text;
  },
  showFrame() {
    const d = this.wx && this.wx.radar;
    if (!d || !d.ok || !this.frames || !this.wxRoot) return;
    this.frames.forEach((f, i) => f.classList.toggle("on", i === this.frame));
    const f = d.frames[this.frame], t = f ? this.fmtTime(new Date(f.time * 1000)) : "";
    this.wxRoot.querySelectorAll(".wx-radar-stamp").forEach((e) => { e.textContent = t; });
    this.radarFull.querySelector(".wx-range-time").value = String(this.frame);
  },
  startLoop() {
    clearTimeout(this.loop);
    const d = this.wx && this.wx.radar;
    if (!d || !d.ok || this.hidden || d.frames.length < 2) return;
    const step = () => {
      this.frame = (this.frame + 1) % d.frames.length;
      this.showFrame();
      this.loop = setTimeout(step, this.frame === d.frames.length - 1 ? 1800 : 600);
    };
    this.loop = setTimeout(step, 600);
  },

  /* ---------------- formatting ---------------- */

  deg(v) { return v == null ? "–" : `${v}°`; },
  fmtTime(d) { return d.toLocaleTimeString(this.config.locale, { hour: "numeric", minute: "2-digit", hour12: this.config.timeFormat !== 24 }); },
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
