/* global Module, S */
/* MMM-OpenSky-Planetarium: the Night Sky page (key planetarium). The sky over home right now: stars, constellations,
 * planets, the Moon and the Milky Way, slowly turning.
 * From MMM-Planetarium (MMRIZE, MIT, https://github.com/MMRIZE/MMM-Planetarium), which draws with VirtualSky
 * (Stuart Lowe, Las Cumbres Observatory; virtualsky/, unchanged). OpenSky's changes: centered on opensky.json → location
 * (config.js passes latitude/longitude/name), filling the page area; the sky is built the first time the page shows (it
 * needs its size) and its clock and turning run only while the page is showing and the screen is awake (VirtualSky's own
 * `live` timer can't be stopped, so the clock is moved here: once a minute); English names; no keyboard.
 * opensky.json → planetarium.rotate (default true) turns the slow turning off.
 * A see-through card in the top right corner: the next sunrise, sunset, moonrise and moonset and the Moon's phase
 * (sky-facts.js with SunCalc, vendor/suncalc.js, BSD-2-Clause; worked out here, nothing fetched), refreshed with the clock.
 */
Module.register("MMM-OpenSky-Planetarium", {
  defaults: {
    latitude: null, longitude: null, locationLabel: "",   // (config.js: opensky.json → location)
    rotate: true,
    panoffset: -0.2,          // degrees of azimuth a step (negative = westward)
    paninterval: 1000,        // ms a step: a full turn in 30 minutes
    projection: "stereo",
    constellations: true, constellationlabels: true, constellationwidth: 1,
    showplanets: true, showplanetlabels: true, showstarlabels: true,
    showgalaxy: true, meridian: true, gridlines_gal: true, ground: true, cardinalpoints: true
  },

  getScripts() { return [this.file("virtualsky/stuquery.min.js"), this.file("virtualsky/virtualsky.min.js"), this.file("vendor/suncalc.js"), this.file("sky-facts.js")]; },
  getStyles() { return [this.file("MMM-OpenSky-Planetarium.css")]; },

  start() {
    this.sky = null;
    this.showing = false;      // page on screen
    this.asleep = false;
    this.clock = this.turn = null;
  },

  hasPlace() { return Number.isFinite(this.config.latitude) && Number.isFinite(this.config.longitude); },
  live() { return this.showing && !this.asleep; },

  getDom() {
    if (this.root) return this.root;   // keep the canvas across MagicMirror's DOM refreshes
    const root = document.createElement("section");
    root.className = "pl-root";
    const head = document.createElement("div");
    head.className = "pl-head";
    head.innerHTML = `<div class="pl-eyebrow"></div><div class="pl-title">The sky right now</div>`;
    head.querySelector(".pl-eyebrow").textContent = this.config.locationLabel || "";
    const box = document.createElement("div");
    box.className = "pl-sky";
    box.id = `PLNTRM_${this.identifier}`;
    const facts = document.createElement("aside");
    facts.className = "pl-facts";
    facts.hidden = true;
    root.append(box, head, facts);
    this.factsEl = facts;
    if (!this.hasPlace()) {
      const msg = document.createElement("div");
      msg.className = "pl-msg";
      msg.textContent = "Set your town first: phone setup → Your family → Town.";
      root.appendChild(msg);
    }
    this.root = root;
    this.box = box;
    setTimeout(() => { if (!this.hidden && !this.showing) { this.showing = true; this.wake(); } }, 0);   // (the first page shown gets no resume())
    return root;
  },

  // build the sky once it has a size (the first time the page shows)
  build() {
    if (this.sky || !this.hasPlace() || !this.box || typeof S === "undefined" || !S.virtualsky) return;
    const w = Math.round(this.box.clientWidth), h = Math.round(this.box.clientHeight);
    if (w < 50 || h < 50) return;
    const c = this.config;
    this.sky = S.virtualsky({
      id: this.box.id, width: w, height: h, lang: "en",
      latitude: c.latitude, longitude: c.longitude, projection: c.projection, az: 0,
      live: false, keyboard: false, transparent: true, credit: true, showdate: false, showposition: false,
      constellations: c.constellations, constellationlabels: c.constellationlabels, constellationwidth: c.constellationwidth,
      showplanets: c.showplanets, showplanetlabels: c.showplanetlabels, showstarlabels: c.showstarlabels,
      showgalaxy: c.showgalaxy, meridian: c.meridian, gridlines_gal: c.gridlines_gal, ground: c.ground, cardinalpoints: c.cardinalpoints
    });
    // a new size (Settings → text size, portrait/landscape): the canvas follows
    this.resizer = new ResizeObserver(() => {
      const nw = Math.round(this.box.clientWidth), nh = Math.round(this.box.clientHeight);
      if (this.sky && nw > 50 && nh > 50 && (nw !== this.sky.wide || nh !== this.sky.tall)) this.sky.resize(nw, nh);
    });
    this.resizer.observe(this.box);
  },

  // the clock (once a minute) and the slow turn run only while the page is showing and the screen is awake
  wake() {
    clearInterval(this.clock); clearInterval(this.turn); this.clock = this.turn = null;
    if (!this.live()) return;
    this.build();
    if (!this.sky) return;
    const now = () => { try { this.sky.setClock("now"); this.sky.draw(); } catch (e) { /* (a sky that couldn't load its data yet) */ } this.renderFacts(); };
    now();
    this.clock = setInterval(now, 60 * 1000);
    if (this.config.rotate && this.config.paninterval > 0) this.turn = setInterval(() => this.sky.changeAzimuth(this.config.panoffset), this.config.paninterval);
  },

  // the corner card: next sunrise/sunset/moonrise/moonset ("tomorrow" once today's has passed) and the Moon's phase
  renderFacts() {
    const F = window.OpenSkySkyFacts, el = this.factsEl;
    if (!el || !F || !window.SunCalc || !this.hasPlace()) return;
    let f;
    try { f = F.facts(window.SunCalc, new Date(), this.config.latitude, this.config.longitude); } catch (e) { return; }
    const h12 = !(typeof config !== "undefined" && config.timeFormat === 24);
    const time = (x) => (x ? x.at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", hour12: h12 }) : "None");
    const total = (label, x, note) => `<div class="pl-row pl-total"><span>${label}</span><b>${x ? F.duration(x.ms) : "None"}${note ? `<small>${note}</small>` : ""}</b></div>`;
    const row = (label, x) => `<div class="pl-row"><span>${label}</span><b>${time(x)}${x && x.tomorrow ? "<small>tomorrow</small>" : ""}</b></div>`;
    el.innerHTML = `
      <div class="pl-moonline">${F.moonSvg(f.moon.phase)}<div><div class="pl-phase">${f.moon.name}</div><div class="pl-lit">${Math.round(f.moon.fraction * 100)}% lit</div></div></div>
      <div class="pl-group">${row("Sunrise", f.sunrise)}${row("Sunset", f.sunset)}${total("Daylight", f.daylight, f.daylight && f.daylight.tomorrow ? "tomorrow" : "")}</div>
      <div class="pl-group">${row("Moonrise", f.moonrise)}${row("Moonset", f.moonset)}${total("Moonlight", f.moonlight, !f.moonlight ? "" : f.moonlight.upNow ? "up now" : f.moonlight.tomorrow ? "tomorrow" : "")}</div>`;
    el.hidden = false;
  },

  notificationReceived(n, payload) {
    if (n === "OPENSKY_SCREEN_SLEEP") { this.asleep = !!payload; this.wake(); }
  },

  suspend() { this.showing = false; this.wake(); },
  resume() { this.showing = true; this.wake(); }
});
