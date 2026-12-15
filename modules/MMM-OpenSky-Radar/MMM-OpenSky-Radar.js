/* global Module, L */
/* MMM-OpenSky-Radar: the Flights page (key radar). Live aircraft and helicopters around home on a map, with a list beside it.
 * From MMM-LiveRadar (MIT, https://github.com/Dresch360/MMM-LiveRadar; data from adsb.fi, map from OpenStreetMap,
 * Leaflet 1.9.4 in vendor/). OpenSky's changes: the map centers on opensky.json → location (the weather's town; config.js
 * passes it), landscape and filling the page area; the feed, the map and the clock run only while the page is showing
 * and the screen is awake; tapping an aircraft shows its card once (no second popup).
 * Tracked flights (lib/flights.js, FlightAware's API, checked on the Pi): "Track specific flight" above the map opens a
 * panel over the aircraft list with a card per flight (status, times, gates, progress) and a box to add one; a tracked
 * flight that comes within range is highlighted on the map and first in the list (adsb.fi's callsign is its ICAO ident).
 */
Module.register("MMM-OpenSky-Radar", {
  defaults: {
    latitude: null, longitude: null, locationLabel: "",   // (config.js: opensky.json → location)
    rangeMiles: 25, updateInterval: 2000, maxPositionAge: 60, staleAfter: 15,
    width: 460, mapHeight: 380, maxFlights: 12, helicoptersOnly: false,
    showTrails: true, trailMinutes: 3, showLabels: true, maxLabels: 8,
    useMapTiles: true, includeGround: false,
    layout: "landscape", fullscreen: true, infoSide: "right", sidebarWidth: 430,
    fullscreenPadding: 22, startupZoomOffset: 1, zoomLevel: null
  },
  getScripts() { return [this.file("vendor/leaflet.js")]; },
  getStyles() { return [this.file("vendor/leaflet.css"), this.file("MMM-OpenSky-Radar.css")]; },

  start() {
    this.packet = null;
    this.status = { state: "loading", message: "Connecting to live feed…" };
    this.markers = new Map();
    this.histories = new Map();
    this.trails = new Map();
    this.hoveredHex = null;
    this.pinnedHex = null;
    this.scrollSelection = false;
    this.helicoptersOnly = this.config.helicoptersOnly;
    this.showing = false;      // page on screen
    this.asleep = false;
    this.subscribed = false;
    this.clock = this.ping = null;
    this.flightState = { flights: [], usage: null, keySet: true };
    this.flightsOpen = false;
    this.flightDay = "today";
    this.flightBusy = false;
    this.flightError = "";
    this.sendSocketNotification("FLIGHTS_HELLO");
  },

  live() { return this.showing && !this.asleep; },
  hasPlace() { return Number.isFinite(this.config.latitude) && Number.isFinite(this.config.longitude); },

  // start or stop the feed, the clock and the map to match live()
  wake() {
    clearInterval(this.clock); clearInterval(this.ping); this.clock = this.ping = null;
    if (!this.live()) {
      if (this.subscribed) this.sendSocketNotification("LIVE_RADAR_UNSUBSCRIBE", { id: this.identifier });
      this.subscribed = false;
      return;
    }
    if (!this.root) return;
    if (!this.hasPlace()) {
      this.status = { state: "stopped", message: "Set your town first: phone setup → Your family → Town." };
      this.renderData();
      return;
    }
    this.initMap();
    if (this.map) this.map.invalidateSize({ animate: false });
    if (!this.subscribed) { this.status = { state: "loading", message: "Connecting to live feed…" }; this.packet = null; }
    const hello = () => this.sendSocketNotification("LIVE_RADAR_SUBSCRIBE", { id: this.identifier, config: this.config });
    hello();
    this.subscribed = true;
    this.ping = setInterval(hello, 60000);   // (the helper stops a feed nobody has asked for in 3 minutes)
    this.clock = setInterval(() => { if (this.root) this.renderData(); }, 1000);
    this.renderData();
  },

  notificationReceived(notification, payload) {
    if (notification === "LIVE_RADAR_HELICOPTERS" || notification === "LIVE_RADAR_ALL") {
      if (this.root) this.setFilter(notification === "LIVE_RADAR_HELICOPTERS");
      return;
    }
    if (notification === "OPENSKY_SCREEN_SLEEP") { this.asleep = !!payload; this.wake(); }
    if (notification === "OPENSKY_FLIGHTS_OPEN") this.openFlights(payload && payload.id);
    if (notification === "OPENSKY_IDLE_RESET" && this.flightsOpen) this.closeFlights();
  },

  socketNotificationReceived(notification, payload) {
    if (notification === "FLIGHTS") {
      this.flightState = payload || this.flightState;
      this.tracked = new Map((this.flightState.flights || []).filter((f) => !f.info || !["arrived", "cancelled"].includes(f.info.phase))
        .map((f) => [String(f.icao || "").toUpperCase(), f.label || f.ident]));
      if (this.root) { this.renderFlights(); this.renderData(); }
      return;
    }
    if (notification === "FLIGHT_DONE") {
      if (!payload || payload.id !== this.identifier) return;
      this.flightBusy = false;
      this.flightError = payload.ok ? "" : payload.error || "That didn't work";
      if (payload.ok && this.addedNow && this.flightInput) { this.flightInput.value = ""; this.nameInput.value = ""; this.sendNotification("HIDE_KEYBOARD"); }
      this.addedNow = false;
      if (this.root) this.renderFlights();
      return;
    }
    if (!payload || payload.id !== this.identifier || !this.subscribed) return;
    if (notification === "LIVE_RADAR_DATA") {
      this.packet = payload;
      this.recordTrails(payload.aircraft);
    } else if (notification === "LIVE_RADAR_STATUS") {
      this.status = payload;
    } else return;
    if (this.root) this.renderData();
  },

  element(tag, className, content) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (content !== undefined) el.textContent = content;
    return el;
  },

  getDom() {
    // Keep the Leaflet node alive across ordinary MagicMirror DOM refreshes.
    if (this.root) return this.root;
    const root = this.element("section", "lr-root");
    const landscape = this.config.layout === "landscape";
    root.classList.add(landscape ? "lr-layout-landscape" : "lr-layout-portrait");
    if (landscape && this.config.infoSide === "left") root.classList.add("lr-info-left");
    root.style.setProperty("--lr-sidebar-width", `${Math.max(340, Math.min(700, Number(this.config.sidebarWidth) || 430))}px`);
    if (this.config.fullscreen) {
      root.classList.add("lr-fullscreen");
      root.style.setProperty("--lr-fullscreen-padding", `${Math.max(0, Math.min(100, Number(this.config.fullscreenPadding) || 0))}px`);
    } else {
      root.style.width = `${Math.max(landscape ? 760 : 300, Math.min(2400, Number(this.config.width) || 460))}px`;
    }
    const top = this.element("div", "lr-top");
    top.append(this.element("div", "lr-eyebrow", this.config.locationLabel), this.element("div", "lr-title", "LOCAL AIRSPACE"));
    this.badge = this.element("span", "lr-badge", "CONNECTING");
    // (OpenSky: the flight button sits top right, where MMM-LiveRadar has the feed badge; the badge is in the bar below)
    this.trackButton = this.element("button", "lr-filter lr-track", "TRACK SPECIFIC FLIGHT");
    this.trackButton.type = "button";
    this.trackButton.onclick = () => (this.flightsOpen ? this.closeFlights() : this.openFlights());
    top.append(this.trackButton);
    root.append(top);

    const toolbar = this.element("div", "lr-toolbar");
    this.filterButton = this.element("button", "lr-filter", this.helicoptersOnly ? "HELICOPTERS ONLY" : "ALL AIRCRAFT");
    this.filterButton.type = "button";
    this.filterButton.setAttribute("aria-pressed", String(this.helicoptersOnly));
    this.filterButton.title = "Switch between all aircraft and helicopters";
    this.filterButton.onclick = () => this.setFilter(!this.helicoptersOnly);
    const right = this.element("div", "lr-toolbar-right");
    right.append(this.element("span", "lr-range", `${this.config.rangeMiles} MI RANGE`), this.badge);
    toolbar.append(this.filterButton, right);
    root.append(toolbar);

    const content = this.element("div", "lr-content");
    const mapPanel = this.element("div", "lr-map-panel");
    const infoPanel = this.element("div", "lr-info-panel");
    content.append(mapPanel, infoPanel);
    root.append(content);

    this.mapNode = this.element("div", "lr-map");
    if (!this.config.fullscreen) this.mapNode.style.height = `${Math.max(240, Math.min(1600, Number(this.config.mapHeight) || 380))}px`;
    this.mapNode.setAttribute("aria-label", "Live local aircraft map. North is up.");
    mapPanel.append(this.mapNode);
    const legend = this.element("div", "lr-legend");
    legend.append(this.element("span", "lr-plane-key", "● AIRCRAFT"), this.element("span", "lr-heli-key", "● HELICOPTER"), this.element("span", "lr-stale-key", "FADED = OLDER POSITION"));
    infoPanel.append(legend);
    this.summary = this.element("div", "lr-summary");
    infoPanel.append(this.summary);
    this.rows = this.element("div", "lr-rows");
    infoPanel.append(this.rows);
    this.note = this.element("div", "lr-note", this.status.message);
    infoPanel.append(this.note);
    const credit = this.element("div", "lr-credit");
    const link = this.element("a", "", "Aircraft data: adsb.fi");
    link.href = "https://adsb.fi/";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    credit.append(link, document.createTextNode(" · Positions are received reports"));
    infoPanel.append(credit);
    infoPanel.append(this.buildFlights());
    this.root = root;
    setTimeout(() => { if (!this.hidden && !this.showing) { this.showing = true; this.wake(); } }, 0);   // (the first page shown gets no resume())
    return root;
  },

  initMap() {
    if (this.map || !this.mapNode || !this.mapNode.isConnected) return;
    if (typeof L === "undefined") {
      this.status = { state: "stopped", message: "Map library missing. Copy the complete module folder including vendor/." };
      this.renderData();
      return;
    }
    const center = [Number(this.config.latitude), Number(this.config.longitude)];
    this.map = L.map(this.mapNode, { zoomControl: false, attributionControl: true, scrollWheelZoom: false, preferCanvas: true });
    this.map.on("click", () => {
      this.pinnedHex = null;
      this.hoveredHex = null;
      this.renderData();
    });
    if (this.config.useMapTiles) {
      const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
        maxZoom: 19, referrerPolicy: "strict-origin-when-cross-origin"
      });
      tiles.on("add", () => {
        // Style only the basemap. Aircraft, trails and attribution retain their colors.
        const container = tiles.getContainer();
        if (container) container.style.filter = "grayscale(1) invert(1) brightness(0.75) contrast(1.1)";
      });
      tiles.on("tileerror", () => { this.tileError = true; });
      tiles.addTo(this.map);
    }
    for (const fraction of [0.25, 0.5, 0.75, 1]) {
      L.circle(center, { radius: this.config.rangeMiles * 1609.344 * fraction, weight: 1, color: "#63b1ac", opacity: fraction === 1 ? 0.5 : 0.22, fill: false, interactive: false }).addTo(this.map);
    }
    L.circleMarker(center, { radius: 4, color: "#ffffff", weight: 1, fillColor: "#a9fff1", fillOpacity: 1, interactive: false }).addTo(this.map);
    this.bounds = L.latLng(center).toBounds(this.config.rangeMiles * 1609.344 * 2);
    this.fitMapRange(10);
    L.control.zoom({ position: "topright" }).addTo(this.map);
    L.control.scale({ imperial: true, metric: false, position: "bottomleft" }).addTo(this.map);
    this.resizeObserver = new ResizeObserver(() => {
      this.map.invalidateSize({ animate: false });
      if (this.config.fullscreen) this.fitMapRange(16);
    });
    this.resizeObserver.observe(this.mapNode);
    this.renderData();
  },

  fitMapRange(padding = 16) {
    this.map.fitBounds(this.bounds, { padding: [padding, padding], animate: false });
    const zoom = Number(this.config.zoomLevel);
    if (this.config.zoomLevel != null && this.config.zoomLevel !== "" && Number.isFinite(zoom)) {
      this.map.setZoom(Math.max(1, Math.min(19, Math.round(zoom))), { animate: false });
      return;
    }
    const value = Number(this.config.startupZoomOffset);
    const offset = Number.isFinite(value) ? Math.max(-3, Math.min(3, Math.round(value))) : 1;
    if (offset) this.map.setZoom(this.map.getZoom() + offset, { animate: false });
  },

  setFilter(helicoptersOnly) {
    this.helicoptersOnly = helicoptersOnly;
    this.filterButton.textContent = helicoptersOnly ? "HELICOPTERS ONLY" : "ALL AIRCRAFT";
    this.filterButton.setAttribute("aria-pressed", String(helicoptersOnly));
    this.renderData();
  },

  recordTrails(aircraft) {
    const cutoff = Date.now() - (Number(this.config.trailMinutes) || 3) * 60000;
    for (const a of aircraft) {
      const history = this.histories.get(a.hex) || [];
      const previous = history[history.length - 1];
      if (!previous || (a.positionAt > previous.at && (a.lat !== previous.lat || a.lon !== previous.lon))) {
        history.push({ lat: a.lat, lon: a.lon, at: a.positionAt });
      }
      this.histories.set(a.hex, history);
    }
    for (const [hex, points] of this.histories) {
      const recent = points.filter(p => p.at >= cutoff);
      if (recent.length) this.histories.set(hex, recent);
      else this.histories.delete(hex);
    }
  },

  icon(aircraft, stale) {
    const heading = aircraft.heading ?? 0;
    const shape = aircraft.helicopter
      ? '<path d="M12 9V2M3 5h18M9 18h6M12 17v5M7 21h10"/><ellipse cx="12" cy="13" rx="3.2" ry="5"/><path d="M7 12h10"/>'
      : '<path d="M12 2l2 8 7 5v2l-7-2v5l2 2H8l2-2v-5l-7 2v-2l7-5z"/>';
    return L.divIcon({ className: `lr-icon ${aircraft.helicopter ? "lr-helicopter" : "lr-aircraft"}${stale ? " lr-old" : ""}`,
      html: `<svg viewBox="0 0 24 24" style="transform:rotate(${heading}deg)" aria-hidden="true">${shape}</svg>`, iconSize: [28, 28], iconAnchor: [14, 14] });
  },

  label(aircraft) { return aircraft.callsign || aircraft.registration || aircraft.hex.toUpperCase(); },

  setHoveredAircraft(hex) {
    if (this.hoveredHex === hex) return;
    this.hoveredHex = hex;
    this.scrollSelection = Boolean(hex);
    this.renderData();
  },

  /* ---------- tracked flights (the panel over the aircraft list) ---------- */
  buildFlights() {
    const panel = this.element("div", "lr-flights");
    panel.hidden = true;
    const head = this.element("div", "lr-fl-head");
    const close = this.element("button", "lr-fl-close");
    close.type = "button";
    close.setAttribute("aria-label", "Close");
    close.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    close.onclick = () => this.closeFlights();
    head.append(this.element("div", "lr-fl-title", "Tracked flights"), close);
    this.flightCards = this.element("div", "lr-fl-cards");
    // the add form is built once (so typing survives the updates that come in while the panel is open)
    const form = this.element("div", "lr-fl-form");
    this.flightInput = this.element("input", "lr-fl-input");
    Object.assign(this.flightInput, { type: "text", placeholder: "Flight number, like AA100", autocomplete: "off", spellcheck: false, maxLength: 10 });
    this.flightInput.setAttribute("aria-label", "Flight number");
    this.nameInput = this.element("input", "lr-fl-input lr-fl-name");
    Object.assign(this.nameInput, { type: "text", placeholder: "Who (optional)", autocomplete: "off", maxLength: 20 });
    this.nameInput.setAttribute("aria-label", "Who is flying (optional)");
    const enter = (e) => { if (e.key === "Enter") this.addFlight(); };
    this.flightInput.addEventListener("keydown", enter);
    this.nameInput.addEventListener("keydown", enter);
    this.dayButtons = this.element("div", "lr-fl-days");
    for (const [key, text] of [["today", "Today"], ["tomorrow", "Tomorrow"]]) {
      const b = this.element("button", "lr-fl-day", text);
      b.type = "button";
      b.dataset.day = key;
      b.onclick = () => { this.flightDay = key; this.renderFlights(); };
      this.dayButtons.append(b);
    }
    this.addButton = this.element("button", "lr-fl-add", "Track");
    this.addButton.type = "button";
    this.addButton.onclick = () => this.addFlight();
    const row = this.element("div", "lr-fl-row");
    row.append(this.dayButtons, this.addButton);
    this.formError = this.element("div", "lr-fl-error");
    form.append(this.element("div", "lr-fl-label", "Add a flight"), this.flightInput, this.nameInput, row, this.formError);
    this.flightForm = form;
    this.flightNote = this.element("div", "lr-fl-note");
    const scroll = this.element("div", "lr-fl-scroll");
    scroll.append(this.flightCards, form);
    panel.append(head, scroll, this.flightNote);
    this.flightPanel = panel;
    this.renderFlights();
    return panel;
  },

  openFlights(id) {
    if (!this.flightPanel) return;
    this.flightsOpen = true;
    this.flightPanel.hidden = false;
    this.focusFlight = id || null;
    this.renderFlights();
  },

  closeFlights() {
    if (!this.flightPanel) return;
    this.flightsOpen = false;
    this.flightPanel.hidden = true;
    this.flightError = "";
    this.sendNotification("HIDE_KEYBOARD");
    this.renderFlights();
  },

  addFlight() {
    if (this.flightBusy) return;
    const ident = this.flightInput.value.trim();
    if (!ident) { this.flightError = "Type the flight number first"; this.renderFlights(); return; }
    this.flightBusy = true; this.addedNow = true; this.flightError = "";
    this.sendSocketNotification("FLIGHT_ADD", { id: this.identifier, ident, date: this.flightDay, label: this.nameInput.value.trim() });
    this.renderFlights();
  },

  flightAction(kind, flight) {
    if (this.flightBusy) return;
    this.flightBusy = true; this.flightError = "";
    this.sendSocketNotification(kind, { id: this.identifier, flight });
    this.renderFlights();
  },

  ago(ms) {
    const m = Math.floor((Date.now() - ms) / 60000);
    return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ago`;
  },

  flightCard(f) {
    const s = f.info, card = this.element("div", `lr-fl-card lr-fl-${s ? s.tone : "wait"}`);
    card.dataset.flight = f.id;
    const top = this.element("div", "lr-fl-top");
    const who = this.element("div", "lr-fl-who");
    who.append(this.element("span", "lr-fl-name", f.label || f.ident));
    const day = f.date === this.flightState.today ? "" : f.date > this.flightState.today ? (this.dayName(f.date)) : "Yesterday";
    who.append(this.element("span", "lr-fl-ident", [f.label ? f.ident : "", s && s.aircraft, day].filter(Boolean).join(" · ")));
    const remove = this.element("button", "lr-fl-remove", "Remove");
    remove.type = "button";
    remove.onclick = () => this.flightAction("FLIGHT_REMOVE", f.id);
    top.append(who, remove);
    card.append(top);
    if (!s) {
      card.append(this.element("div", "lr-fl-headline", f.error ? "Not found yet" : "Waiting for FlightAware"));
      card.append(this.element("div", "lr-fl-sub", f.error || (f.nextAt ? `First check ${this.when(f.nextAt)}` : "Checking…")));
    } else {
      card.append(this.element("div", "lr-fl-headline", s.headline));
      const route = this.element("div", "lr-fl-route");
      const end = (side, a, cls) => {
        const box = this.element("div", `lr-fl-end ${cls}`);
        box.append(this.element("div", "lr-fl-code", a.code || "?"), this.element("div", "lr-fl-city", a.city));
        const t = this.element("div", "lr-fl-time", a.time);
        box.append(t);
        if (a.scheduled && a.scheduled !== a.time) box.append(this.element("div", "lr-fl-was", `was ${a.scheduled}`));
        const where = [a.terminal ? `Terminal ${a.terminal}` : "", a.gate ? `Gate ${a.gate}` : "", a.baggage ? `Bags ${a.baggage}` : ""].filter(Boolean).join(" · ");
        if (where) box.append(this.element("div", "lr-fl-gate", where));
        return box;
      };
      const line = this.element("div", "lr-fl-line");
      const bar = this.element("div", "lr-fl-bar");
      const fill = this.element("div", "lr-fl-fill");
      fill.style.width = `${s.progress}%`;
      const plane = this.element("div", "lr-fl-plane");
      plane.style.left = `${s.progress}%`;
      plane.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l2 8 7 5v2l-7-2v5l2 2H8l2-2v-5l-7 2v-2l7-5z"/></svg>';
      bar.append(fill, plane);
      line.append(bar);
      route.append(end("from", s.from, "lr-fl-from"), line, end("to", s.to, "lr-fl-to"));
      card.append(route);
      if (f.error) card.append(this.element("div", "lr-fl-sub lr-fl-warn", f.error));
    }
    const foot = this.element("div", "lr-fl-foot");
    foot.append(this.element("span", "", f.checkedAt ? `Checked ${this.ago(f.checkedAt)}` : "Not checked yet"));
    if (this.flightState.keySet && !(s && ["arrived", "cancelled"].includes(s.phase))) {
      const now = this.element("button", "lr-fl-check", "Check now");
      now.type = "button";
      now.disabled = !!(f.checkedAt && Date.now() - f.checkedAt < 2 * 60000);
      now.onclick = () => this.flightAction("FLIGHT_CHECK", f.id);
      foot.append(now);
    }
    card.append(foot);
    return card;
  },

  dayName(date) {
    const [y, m, d] = date.split("-").map(Number);
    const t = this.flightState.today.split("-").map(Number);
    const days = Math.round((new Date(y, m - 1, d) - new Date(t[0], t[1] - 1, t[2])) / 86400000);
    return days === 1 ? "Tomorrow" : new Date(y, m - 1, d).toLocaleDateString(config.locale || "en-US", { weekday: "long", month: "short", day: "numeric" });
  },

  when(ms) {
    const d = new Date(ms), today = new Date();
    const time = d.toLocaleTimeString(config.locale || "en-US", { hour: "numeric", minute: "2-digit" });
    return d.toDateString() === today.toDateString() ? `at ${time}` : `${d.toLocaleDateString(config.locale || "en-US", { weekday: "long" })} at ${time}`;
  },

  renderFlights() {
    if (!this.flightPanel) return;
    const st = this.flightState, list = st.flights || [];
    const n = list.length;
    this.trackButton.textContent = n ? `TRACKED FLIGHTS (${n})` : "TRACK SPECIFIC FLIGHT";
    this.trackButton.setAttribute("aria-pressed", String(this.flightsOpen));
    if (!this.flightsOpen) return;
    this.flightCards.replaceChildren(...list.map((f) => this.flightCard(f)));
    if (!st.keySet) this.flightCards.prepend(this.element("div", "lr-fl-hint", "Add your FlightAware API key on the phone first: Settings → Set up from your phone → Flights."));
    this.flightForm.hidden = n >= 3;
    for (const b of this.dayButtons.children) b.setAttribute("aria-pressed", String(b.dataset.day === this.flightDay));
    this.addButton.disabled = this.flightBusy;
    this.addButton.textContent = this.flightBusy && this.addedNow ? "Adding…" : "Track";
    this.formError.textContent = this.flightError;
    const u = st.usage;
    this.flightNote.textContent = u ? `This month: ${u.calls} check${u.calls === 1 ? "" : "s"}, $${u.dollars.toFixed(2)} of your $${u.limit.toFixed(2)} limit${u.capped ? " (used up: checks wait for next month)" : ""} · Flight data: FlightAware` : "";
    if (this.focusFlight) {
      const card = this.flightCards.querySelector(`[data-flight="${this.focusFlight}"]`);
      if (card) { card.scrollIntoView({ block: "nearest" }); card.classList.add("lr-fl-focus"); }
      this.focusFlight = null;
    }
  },

  trackedName(a) { return this.tracked && a.callsign ? this.tracked.get(a.callsign.toUpperCase()) || null : null; },

  aircraftCard(a, age) {
    const card = this.element("div", "lr-aircraft-card");
    card.append(this.element("strong", "lr-card-registration", a.registration || this.label(a)));
    if (a.callsign && a.callsign !== a.registration) card.append(this.element("div", "lr-card-callsign", `Callsign: ${a.callsign}`));
    card.append(this.element("div", "lr-card-model", a.description || a.type || (a.helicopter ? "Helicopter" : "Aircraft")));
    card.append(this.element("div", "lr-card-category", `${a.helicopter ? "Helicopter" : "Aircraft"}${a.type ? ` · ${a.type}` : ""}`));
    const alt = a.altitude === null ? "Altitude unavailable" : `${Math.round(a.altitude).toLocaleString()} ft`;
    const speed = a.speed === null ? "Speed unavailable" : `${Math.round(a.speed)} kt`;
    card.append(this.element("div", "lr-card-flight", `${alt} · ${speed} · ${a.distance.toFixed(1)} mi`));
    const movement = [];
    if (a.heading !== null) movement.push(`Track ${Math.round(a.heading)}°`);
    if (Number.isFinite(a.verticalRate)) movement.push(`${a.verticalRate > 0 ? "+" : ""}${Math.round(a.verticalRate)} ft/min`);
    if (movement.length) card.append(this.element("div", "lr-card-movement", movement.join(" · ")));
    if (a.operator) card.append(this.element("div", "lr-card-operator", `Listed owner/operator: ${a.operator}`));
    if (a.year) card.append(this.element("div", "lr-card-year", `Built: ${a.year}`));
    if (a.squawk) card.append(this.element("div", "lr-card-squawk", `Squawk: ${a.squawk}`));
    card.append(this.element("div", "lr-card-age", `Position ${Math.floor(age)}s old · ${a.positionSource}`));
    return card;
  },

  renderData() {
    const now = Date.now();
    const all = (this.packet?.aircraft || []).filter(a => (now - a.positionAt) / 1000 <= this.config.maxPositionAge);
    const visible = all.filter(a => !this.helicoptersOnly || a.helicopter || this.trackedName(a))
      .sort((a, b) => (this.trackedName(b) ? 1 : 0) - (this.trackedName(a) ? 1 : 0));   // (tracked flights first; the rest stay nearest first)
    const visibleIds = new Set(visible.map(a => a.hex));
    if (this.hoveredHex && !visibleIds.has(this.hoveredHex)) this.hoveredHex = null;
    if (this.pinnedHex && !visibleIds.has(this.pinnedHex)) this.pinnedHex = null;
    const selectedHex = this.hoveredHex || this.pinnedHex;
    const feedAge = this.packet ? Math.max(0, (now - this.packet.sourceTime) / 1000) : Infinity;
    const connected = this.status.state === "connected";
    const live = connected && feedAge <= this.config.staleAfter;
    this.badge.textContent = live ? "LIVE FEED" : (this.status.state === "stopped" ? "STOPPED" : this.packet ? "FEED DELAYED" : "CONNECTING");
    this.badge.className = `lr-badge${live ? " lr-live" : " lr-delayed"}`;
    const helicount = all.filter(a => a.helicopter).length;
    this.summary.textContent = `${visible.length} ${this.helicoptersOnly ? "HELICOPTERS" : "AIRCRAFT"} IN RANGE${this.helicoptersOnly ? "" : ` · ${helicount} HELICOPTERS`}`;

    this.rows.replaceChildren();
    const maxRows = Math.max(0, Number(this.config.maxFlights) || 0);
    const tableAircraft = visible.slice(0, maxRows);
    const selectedAircraft = visible.find(a => a.hex === selectedHex);
    if (maxRows > 0 && selectedAircraft && !tableAircraft.some(a => a.hex === selectedHex)) {
      tableAircraft[maxRows - 1] = selectedAircraft;
    }
    for (const a of tableAircraft) {
      const age = Math.max(0, Math.floor((now - a.positionAt) / 1000));
      const mine = this.trackedName(a);
      const row = this.element("div", `lr-row${a.helicopter ? " lr-row-heli" : ""}${mine ? " lr-row-tracked" : ""}${age > this.config.staleAfter ? " lr-row-old" : ""}${a.hex === selectedHex ? " lr-row-selected" : ""}`);
      row.dataset.aircraft = a.hex;
      const identity = this.element("div", "lr-identity");
      identity.append(this.element("span", "lr-callsign", mine ? `${mine} · ${this.label(a)}` : this.label(a)), this.element("span", "lr-type", `${a.helicopter ? "HELI · " : ""}${a.type || "TYPE UNKNOWN"}`));
      const alt = a.altitude === null ? "—" : `${Math.round(a.altitude).toLocaleString()} ft`;
      const speed = a.speed === null ? "—" : `${Math.round(a.speed)} kt`;
      row.append(identity, this.element("span", "lr-altitude", alt), this.element("span", "lr-speed", speed), this.element("span", "lr-distance", `${a.distance.toFixed(1)} mi`), this.element("span", "lr-age", `${age}s`));
      this.rows.append(row);
      if (a.hex === selectedHex && this.scrollSelection) {
        const rowTop = row.offsetTop - this.rows.offsetTop;
        if (rowTop < this.rows.scrollTop) this.rows.scrollTop = rowTop;
        else if (rowTop + row.offsetHeight > this.rows.scrollTop + this.rows.clientHeight) this.rows.scrollTop = Math.max(0, rowTop + row.offsetHeight - this.rows.clientHeight);
      }
    }
    this.scrollSelection = false;
    if (!visible.length) this.rows.append(this.element("div", "lr-empty", !this.packet ? "Waiting for aircraft data…" : "No recent positions in range"));
    const ageText = this.packet ? `Feed age ${Math.floor(feedAge)}s · Latest fetch ${Math.max(0, Math.floor((now - this.packet.receivedAt) / 1000))}s ago` : this.status.message;
    this.note.textContent = connected ? ageText : `${this.status.message}${this.packet ? ` · ${ageText}` : ""}`;
    if (this.tileError) this.note.textContent += " · Background map tiles unavailable";
    if (!this.map) return;

    const active = new Set(visible.map(a => a.hex));
    for (const [hex, marker] of this.markers) if (!active.has(hex)) { marker.remove(); this.markers.delete(hex); }
    for (const [hex, line] of this.trails) if (!active.has(hex)) { line.remove(); this.trails.delete(hex); }
    visible.forEach((a, index) => {
      const age = Math.max(0, (now - a.positionAt) / 1000);
      const stale = age > this.config.staleAfter;
      let marker = this.markers.get(a.hex);
      if (!marker) {
        marker = L.marker([a.lat, a.lon], { icon: this.icon(a, stale), keyboard: true }).addTo(this.map);
        marker.lrHelicopter = a.helicopter;
        this.markers.set(a.hex, marker);
        marker.on("mouseover", () => this.setHoveredAircraft(a.hex));
        marker.on("mouseout", () => { if (this.hoveredHex === a.hex) this.setHoveredAircraft(null); });
        marker.on("click", () => {
          this.pinnedHex = this.pinnedHex === a.hex ? null : a.hex;
          this.scrollSelection = Boolean(this.pinnedHex);
          this.renderData();
        });
      } else {
        marker.setLatLng([a.lat, a.lon]);
        if (marker.lrHelicopter !== a.helicopter) {
          marker.setIcon(this.icon(a, stale));
          marker.lrHelicopter = a.helicopter;
        }
      }
      const selected = a.hex === selectedHex;
      const markerNode = marker.getElement();
      if (markerNode) {
        markerNode.classList.toggle("lr-old", stale);
        markerNode.classList.toggle("lr-selected", selected);
        markerNode.classList.toggle("lr-tracked", !!this.trackedName(a));
        const svg = markerNode.querySelector("svg");
        if (svg) svg.style.transform = `rotate(${a.heading ?? 0}deg) scale(${selected ? 1.25 : 1})`;
      }
      marker.setZIndexOffset(selected ? 2000 : this.trackedName(a) ? 1000 : 0);
      const mine = this.trackedName(a);
      if (selected || mine || (this.config.showLabels && index < this.config.maxLabels)) {
        const content = selected ? this.aircraftCard(a, age) : this.element("span", mine ? "lr-label-tracked" : "", mine ? `${mine} · ${this.label(a)}` : this.label(a));
        if (!marker.getTooltip()) marker.bindTooltip(content, { permanent: true, direction: "auto", offset: [10, 0], className: "lr-label" });
        else marker.setTooltipContent(content);
        const tooltipNode = marker.getTooltip().getElement();
        if (tooltipNode) {
          tooltipNode.classList.toggle("lr-old", stale);
          tooltipNode.classList.toggle("lr-hover-label", selected);
          tooltipNode.style.zIndex = selected ? "1000" : "";
        }
        const point = this.map.latLngToContainerPoint([a.lat, a.lon]);
        const edge = Math.max(180, (tooltipNode?.offsetHeight || 0) / 2 + 16);
        marker.getTooltip().options.direction = selected && point.y < edge ? "bottom" : selected && point.y > this.map.getSize().y - edge ? "top" : "auto";
        marker.getTooltip().update();
      } else if (marker.getTooltip()) marker.unbindTooltip();
      const points = (this.histories.get(a.hex) || []).filter(p => p.at >= now - (Number(this.config.trailMinutes) || 3) * 60000);
      if (this.config.showTrails && points.length > 1) {
        const coordinates = points.map(p => [p.lat, p.lon]);
        let line = this.trails.get(a.hex);
        if (!line) { line = L.polyline(coordinates, { weight: selected ? 3 : 1.5, color: a.helicopter ? "#ffbf69" : "#8cf1df", opacity: selected ? 0.9 : stale ? 0.2 : 0.5, interactive: false }).addTo(this.map); this.trails.set(a.hex, line); }
        else { line.setLatLngs(coordinates); line.setStyle({ weight: selected ? 3 : 1.5, opacity: selected ? 0.9 : stale ? 0.2 : 0.5 }); }
      } else if (this.trails.has(a.hex)) { this.trails.get(a.hex).remove(); this.trails.delete(a.hex); }
    });
  },

  suspend() { this.showing = false; this.wake(); },
  resume() { this.showing = true; this.wake(); }
});
