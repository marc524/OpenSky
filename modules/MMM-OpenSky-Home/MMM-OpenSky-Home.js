/* MMM-OpenSky-Home
 * The Home page: the week ahead with the family's lists under it (left); dinner, countdowns and a photo card (right).
 *
 * Calendar card, two views (3-Days | 7-Days in its header; 3-Days at start, calendarView):
 *   - 3-Days: today and the next 2 days as full-height tiles, plus "Later This Week" (the 4 days after them)
 *   - 7-Days: today + the next 6 days as half-height tiles, plus a "Next Week" tile
 *   The arrows move by 3 or 7 days; tapping the last tile moves one step on.
 *   - events: any calendar source that broadcasts CALENDAR_EVENTS (MagicMirror's standard)
 *   - colors: window.OpenSkyEventColors (calendar.colors in opensky.json)
 *   - tap an event → CALENDAR_EVENT_CLICKED, a day → CALENDAR_DAY_CLICKED, "Add Event" → CALENDAR_ADD_EVENT
 *     (the event editor module answers these; "Add Event" only shows when one is installed)
 *   - daily high (and low, with weather.showLow) + icon from the header's shared forecast (OPENSKY_WEATHER)
 *   - curbside pickup icons next to the "N events" counter (pickup in opensky.json, lib/client/pickup.js)
 * Lists card: whatever list providers broadcast as OPENSKY_LISTS { source, lists: [{ id, title, color, items, loaded, error }] }
 *   (an item with done: true is shown checked — e.g. while its Undo is offered).
 *   "Add item" → OPENSKY_LIST_ADD {source, listId}; circle → OPENSKY_LIST_CHECK {source, listId, item, el};
 *   text → OPENSKY_LIST_EDIT {source, listId, item}. A list with home: false ("Show on Home" off on the phone) stays off the
 *   everyday Home; with personHome: false ("Show on their Home" off) off Home while one of its people is picked.
 *   No lists → the calendar takes the whole left side (full-height days).
 *   With a person picked in the top bar (OPENSKY_PROFILE_FILTER), their chores come first (from the Chores page module:
 *   OPENSKY_CHORES {board}); ticking one → OPENSKY_CHORE_TOGGLE {id, name}.
 *   Today's reminders (from the Reminders page module: OPENSKY_REMINDERS {board}) are the first column, far left: everyone's
 *   (one row per reminder, with whose it is), or only the picked person's. Nothing to tick; no reminders today → no column.
 * Countdowns card (above the lists): the nearest one from opensky.json → countdowns (lib/client/countdowns.js; only those with
 *   home !== false): photo, title, date, days to go; hidden when none is current. Tap one (or "See all") → the Countdowns page.
 *   The list comes from the config at start, then from the node helper (CD_STATE) after any change made on the screen.
 * Verse of the day card (top right, above dinner, with verse: {version}; Settings → Home & games): BibleGateway's verse of
 *   the day in that Bible version, from the node helper (lib/verse.js; after arthurgarzajr/MMM-DailyBibleVerse, MIT).
 *   Asked at start, every 3 hours and after midnight; hidden until a verse has come. Set as text, never as HTML.
 * Dinner card: "Dinner tonight" from the Meals module (OPENSKY_MEALS); tap a dish → OPENSKY_MEAL_OPEN (its recipe, or on the
 *   on-device plan the editor). Only with meals.home on and a dinner planned tonight; "See week" opens the Meals page.
 * Photo card: a folder / USB stick (default), Immich or Flickr, via the node helper (/opensky-photo/<id>).
 *   Crossfades every photos.intervalSeconds, tap = next, pauses while another page is shown.
 * Screensaver: after screensaverMinutes without a touch (Settings → "Photo screensaver"; 0 = off) the same photos
 *   fill the whole screen, with the time. A touch closes it (that touch does nothing else). Not while a timer runs,
 *   the screen sleeps at night, or the phone pairing card is up. OPENSKY_SCREENSAVER {minutes} changes it live.
 */
Module.register("MMM-OpenSky-Home", {
  defaults: {
    listsPage: null,
    remindersPage: null,         // MMM-pages index of the Reminders page ("View Full List" under the reminders); null = none
    choresPage: null,            // MMM-pages index of the Chores page ("View Full List" under someone's chores); null = none
    countdowns: { items: [], keepDays: 0, page: null },
    mealsPage: null,             // MMM-pages index of the Meals page ("See week"); null = no button
    tonight: false,              // show "Dinner tonight" (needs the Meals module)   // opensky.json → countdowns; page = MMM-pages index of the Countdowns page
    calendarAlertAfter: 2 * 60 * 1000,   // show "<calendar> isn't loading" after this long             // MMM-pages index of the Lists page ("See all"); null = no button
    canAddEvents: false,         // true when an event editor module is installed
    maxEventsPerDay: 4,          // 7-Days view (3-Days: as many as fit)
    calendarView: "3days",       // "3days" | "7days" at start (the header's switch changes it until a restart)
    eventColors: null,           // calendar.colors from opensky.json
    photos: { enabled: true, provider: "folder", folder: null, usb: true, url: null, intervalSeconds: 30 },
    pickup: null,                // resolved pickup schedule (see lib/client/pickup.js); null = no icons
    screensaverMinutes: 3,       // photo screensaver after this long without a touch; 0 = off
    verse: null                  // { version } → the Verse of the day card; null = no card
  },

  getStyles() { return ["modules/opensky-lib/client/list-columns.css", "MMM-OpenSky-Home.css"]; },
  getScripts() { return ["modules/opensky-lib/client/opensky-client.js", "modules/opensky-lib/client/pickup.js", "modules/opensky-lib/client/countdowns.js"]; },

  start() {
    setInterval(() => this.checkSaver(), 5 * 1000);
    this.pools = new Map();      // sender identifier → events
    this.lists = new Map();      // list provider → lists
    this.picked = null;          // the person picked in the top bar
    this.choreBoard = [];        // the Chores page's board (OPENSKY_CHORES)
    this.reminderBoard = [];     // the Reminders page's board (OPENSKY_REMINDERS)
    this.view = this.config.calendarView === "7days" ? "7days" : "3days";
    this.offset = 0;             // steps of 3 or 7 days (the view's) from today
    this.forecast = {};          // "YYYY-MM-DD" → { high, id }
    this.lastDay = new Date().toDateString();
    setInterval(() => {          // midnight: back to this week
      const today = new Date().toDateString();
      if (today !== this.lastDay) { this.lastDay = today; this.offset = 0; this.render(); this.renderCountdowns(); this.renderTonight(); this.askVerse(); }
      else if (this.overCount() !== this.drawnOver) this.renderCalendar();   // an event just ended: make room for the next
    }, 60 * 1000);
  },

  locale() { return (typeof config !== "undefined" && config.locale) || "en-US"; },

  resume() { this.startPhotos(); this.sendNotification("OPENSKY_LISTS_REFRESH"); if (this.config.tonight) this.sendNotification("OPENSKY_MEALS_REFRESH"); this.render(); },
  suspend() { clearInterval(this.photoTimer); this.photoTimer = null; },

  notificationReceived(n, payload, sender) {
    // a calendar that keeps failing (wrong link, expired password…) gets a small notice — after 2 minutes, so a
    // Wi-Fi blip at start-up doesn't flash one
    if (n === "OPENSKY_CALENDAR_STATUS" && payload && typeof payload === "object") {
      this.calProblems = this.calProblems || {};
      const now = Date.now();
      for (const [name, st] of Object.entries(payload)) {
        if (st === "ok") delete this.calProblems[name];
        else if (!this.calProblems[name]) this.calProblems[name] = { since: now, message: String(st) };
        else this.calProblems[name].message = String(st);
      }
      this.renderCalAlert();
      clearTimeout(this._alertTimer);
      if (Object.keys(this.calProblems).length) this._alertTimer = setTimeout(() => this.renderCalAlert(), this.config.calendarAlertAfter + 1000);
      return;
    }
    if (n === "OPENSKY_PICKUP_EVENTS" && Array.isArray(payload)) {
      const key = JSON.stringify(payload);
      if (key !== this._pickupKey) { this._pickupKey = key; this.pickupEvents = payload; this.renderCalendar(); }
      return;
    }
    if (n === "CALENDAR_EVENTS" && Array.isArray(payload) && sender) {
      this.pools.set(sender.identifier, payload);
      this.renderCalendar();
    } else if (n === "OPENSKY_WEATHER" && payload) {
      this.forecast = payload.daily || {};
      this.renderCalendar();
    } else if (n === "OPENSKY_MEALS" && payload) {
      this.meals = payload;
      this.renderTonight();
    } else if (n === "OPENSKY_PROFILE_FILTER" && payload) {
      this.picked = Array.isArray(payload.selected) && payload.selected.length ? payload.selected[0] : null;
      this.renderLists();
    } else if (n === "OPENSKY_CHORES" && payload && Array.isArray(payload.board)) {
      this.choreBoard = payload.board;
      if (this.picked) this.renderLists();
    } else if (n === "OPENSKY_REMINDERS" && payload && Array.isArray(payload.board)) {
      this.reminderBoard = payload.board;
      this.renderLists();
    } else if (n === "OPENSKY_LISTS" && payload && payload.source) {
      this.lists.set(payload.source, Array.isArray(payload.lists) ? payload.lists : []);
      this.renderLists();
    } else if (n === "DOM_OBJECTS_CREATED") {
      if (window.OpenSkyEventColors) window.OpenSkyEventColors.configure(this.config.eventColors);
      this.render();
      this.startPhotos();
      this.sendNotification("OPENSKY_LISTS_REFRESH");
    } else if (n === "OPENSKY_SCREENSAVER" && payload && Number.isFinite(Number(payload.minutes))) {
      this.config.screensaverMinutes = Number(payload.minutes);
    } else if (n === "OPENSKY_SCREEN_SLEEP" && payload) {
      this.closeSaver(true);
    } else if (n === "OPENSKY_IDLE_RESET") {
      if (this.offset !== 0) { this.offset = 0; this.renderCalendar(); }
    } else if (n === "PAGE_CHANGED") {
      setTimeout(() => { this.fitTitles(); this.fitLists(); }, 150);   // sizes are only measurable while the page is visible
    }
  },

  // Cut-off event names get a second line, but only while every pill (and "+N more") still fits
  // Fewer lines in a day that's too short for them (the days are half as tall with the lists under the calendar).
  // Sizes can only be measured while Home is showing: resume() draws again.
  fitDays() {
    if (!this.root) return;
    this.root.querySelectorAll(".hd-day:not(.hd-nextweek)").forEach((tile) => {
      if (!tile._fill || tile.getBoundingClientRect().height === 0) return;
      const inner = () => tile.getBoundingClientRect().bottom - parseFloat(getComputedStyle(tile).paddingBottom);
      const over = () => { const last = tile.querySelector(".hd-day-events").lastElementChild; return last && last.getBoundingClientRect().bottom > inner() + 0.5; };
      // one event fewer at a time (then a "+N more" line): 2 events that don't fit become 1 + "+1 more", not "+2 more"
      while (tile._shown > 0 && over()) tile._fillEvents(tile._shown - 1);
    });
    const nw = this.root.querySelector(".hd-nextweek");
    if (nw && nw._fillRows && nw.getBoundingClientRect().height) {   // next week / later this week: one row fewer at a time ("+N more")
      const bottom = () => nw.getBoundingClientRect().bottom - parseFloat(getComputedStyle(nw).paddingBottom);
      const over = () => { const l = nw.querySelector(".hd-nw-list").lastElementChild; return l && l.getBoundingClientRect().bottom > bottom() + 0.5; };
      while (nw._shown > 0 && over()) nw._fillRows(nw._shown - 1);
    }
  },

  fitTitles() {
    if (!this.root || !window.OpenSkyFit) return;
    this.root.querySelectorAll(".hd-day:not(.hd-nextweek)").forEach((tile) => {
      const pills = [...tile.querySelectorAll(".hd-event")];
      pills.forEach((p) => p.classList.remove("mf-two"));
      if (!pills.length || tile.getBoundingClientRect().height === 0) return;
      const inner = () => tile.getBoundingClientRect().bottom - parseFloat(getComputedStyle(tile).paddingBottom);
      const fits = () => { const last = tile.querySelector(".hd-day-events").lastElementChild; return last.getBoundingClientRect().bottom <= inner() + 0.5; };
      window.OpenSkyFit.grow(pills, ".hd-event-title", fits);
    });
  },

  getDom() {
    const root = document.createElement("div");
    root.className = "hd-root";
    root.innerHTML = `
      <div class="hd-left">
      <section class="hd-card hd-calendar">
        <header class="hd-card-head">
          <span class="hd-card-label">${this.icon("calendar")} Calendar</span>
          <span class="hd-week-range"></span>
          <button class="hd-cal-alert" hidden></button>
          <span class="hd-nav">
            ${this.config.canAddEvents ? `<button class="hd-nav-btn hd-add">${this.icon("plus")} Add Event</button>` : ""}
            <button class="hd-nav-btn hd-prev" aria-label="Earlier">${this.icon("left")}</button>
            <button class="hd-nav-btn hd-today">Today</button>
            <button class="hd-nav-btn hd-next" aria-label="Later">${this.icon("right")}</button>
            <span class="hd-seg" role="group" aria-label="Calendar view"><button class="hd-seg-btn" data-view="3days">3-Days</button><button class="hd-seg-btn" data-view="7days">7-Days</button></span>
          </span>
        </header>
        <div class="hd-week"></div>
      </section>
      <section class="hd-card hd-lists" hidden>
        <header class="hd-card-head">
          <span class="hd-card-label">${this.icon("list")} Lists</span>
          ${Number.isInteger(this.config.listsPage) ? `<button class="hd-see-all">See all ${this.icon("right")}</button>` : ""}
        </header>
        <div class="hd-list-columns"></div>
      </section>
      </div>
      <div class="hd-right">
        ${this.config.verse ? `<section class="hd-card hd-verse" aria-label="Verse of the day" hidden></section>` : ""}
        ${this.config.tonight ? `<section class="hd-card hd-tonight" aria-label="Dinner tonight" hidden></section>` : ""}
        <section class="hd-card hd-countdowns" aria-label="Countdowns" hidden></section>
        ${this.photosOn() ? `<section class="hd-photo" aria-label="Family photos">
          <div class="hd-photo-empty">${this.icon("image")}<span class="hd-photo-msg">Photos will appear here</span></div>
        </section>` : ""}
      </div>`;
    root.querySelector(".hd-prev").onclick = () => { this.offset--; this.renderCalendar(); };
    root.querySelector(".hd-next").onclick = () => { this.offset++; this.renderCalendar(); };
    root.querySelector(".hd-today").onclick = () => { this.offset = 0; this.renderCalendar(); };
    root.querySelectorAll(".hd-seg-btn").forEach((b) => { b.onclick = () => this.setView(b.dataset.view); });
    const add = root.querySelector(".hd-add");
    if (add) add.onclick = () => this.sendNotification("CALENDAR_ADD_EVENT", { date: new Date() });
    const seeAll = root.querySelector(".hd-lists .hd-see-all");
    if (seeAll) seeAll.onclick = () => this.sendNotification("PAGE_CHANGED", this.config.listsPage);
    const photo = root.querySelector(".hd-photo");
    if (photo) photo.onclick = () => { this.nextPhoto(); this.startPhotos(true); };   // tap = next (restarts the interval)
    this.root = root;
    this.sendSocketNotification("CD_GET");
    this.askVerse();
    if (this.config.verse && !this.verseTimer) this.verseTimer = setInterval(() => this.askVerse(), 3 * 60 * 60 * 1000);
    setTimeout(() => { this.render(); this.renderCountdowns(); this.renderTonight(); }, 0);
    return root;
  },

  render() { this.renderCalendar(); this.renderLists(); },

  /* ======================= photos ======================= */
  photosOn() { return !!(this.config.photos && this.config.photos.enabled !== false); },

  startPhotos(restart = false) {
    if (!this.photosOn()) return;
    if (!this.photoInit) {
      this.photoInit = true;
      const p = this.config.photos;
      this.sendSocketNotification("PHOTO_INIT", { provider: p.provider, folder: p.folder, usb: p.usb, url: p.url, albums: p.albums });
    }
    if (this.photoTimer && !restart) return;
    clearInterval(this.photoTimer);
    if (!restart) this.nextPhoto();
    this.photoTimer = setInterval(() => this.nextPhoto(), Math.max(5, this.config.photos.intervalSeconds || 30) * 1000);
  },

  nextPhoto() {
    if (this.photoPending && Date.now() - this.photoPending < 20000) return;   // one request at a time
    this.photoPending = Date.now();
    this.sendSocketNotification("PHOTO_NEXT");
  },

  socketNotificationReceived(n, p) {
    if (n === "VERSE" && p) { this.verse = p; return this.renderVerse(); }
    if (n === "CD_STATE" && p) {   // the countdowns changed on the screen (or Home just asked)
      this.config.countdowns = { ...this.config.countdowns, items: Array.isArray(p.items) ? p.items : [], keepDays: p.keepDays || 0 };
      return this.renderCountdowns();
    }
    if (p && p.to === "saver") {   // the screensaver's own photos (the card's keep their own turn)
      this.saverPending = 0;
      if (!this.saver) return;
      if (n === "PHOTO") this.showPhoto(p, this.saver.querySelector(".hd-saver-photos"));
      else if (n === "PHOTO_ERROR" && p.message && !this.saver.querySelector(".hd-ph-layer")) this.saver.querySelector(".hd-saver-msg").textContent = p.message;
      return;
    }
    if (n === "PHOTO") this.showPhoto(p);
    else if (n === "PHOTO_ERROR") {
      this.photoPending = 0;
      const msg = this.root && this.root.querySelector(".hd-photo-msg");
      if (msg && p && p.message) msg.textContent = p.message;   // e.g. "Add photos to ~/Pictures …"
    }
  },

  /* ======================= dinner tonight (the meal plan, via MMM-OpenSky-Meals; from chelming/OpenSky, MIT) ======================= */
  renderTonight() {
    const card = this.root && this.root.querySelector(".hd-tonight");
    if (!card) return;
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const dinners = ((this.meals && this.meals.entries) || []).filter((e) => e.date === today && e.type === "dinner").slice(0, 2);
    const key = JSON.stringify([dinners.map((e) => [e.id, e.title, e.hasImage, e.time]), Number.isInteger(this.config.mealsPage)]);
    if (key === this._tonightKey) return;   // (unchanged: don't redraw, the pictures would flicker)
    this._tonightKey = key;
    card.hidden = !dinners.length;
    const head = document.createElement("header");
    head.className = "hd-card-head";
    const label = document.createElement("span"); label.className = "hd-card-label"; label.innerHTML = this.icon("food");
    label.append(document.createTextNode(" Dinner tonight"));
    head.append(label);
    if (Number.isInteger(this.config.mealsPage)) {
      const b = document.createElement("button"); b.className = "hd-see-all"; b.innerHTML = `See week ${this.icon("right")}`;
      b.onclick = () => this.sendNotification("PAGE_CHANGED", this.config.mealsPage);
      head.append(b);
    }
    const rows = dinners.map((e) => {
      const r = document.createElement("button");
      r.type = "button"; r.className = `hd-tn-row${e.slug || e.local ? "" : " hd-tn-plain"}`;
      if (e.hasImage && e.recipeId) { const im = document.createElement("img"); im.className = "hd-tn-img"; im.alt = ""; im.src = `/opensky-meal-image/${encodeURIComponent(e.recipeId)}`; im.onerror = () => im.remove(); r.append(im); }
      const t = document.createElement("span"); t.className = "hd-tn-text";
      const name = document.createElement("b"); name.textContent = e.title;   // (text, never HTML)
      t.append(name);
      if (e.time) { const m = document.createElement("small"); m.textContent = e.time; t.append(m); }
      r.append(t);
      r.onclick = () => this.sendNotification("OPENSKY_MEAL_OPEN", { entry: e });   // (the recipe; on the on-device plan, the editor)
      return r;
    });
    card.replaceChildren(head, ...rows);
  },

  /* ======================= verse of the day ======================= */
  askVerse() { if (this.config.verse) this.sendSocketNotification("VERSE_GET", { version: this.config.verse.version }); },

  renderVerse() {
    const card = this.root && this.root.querySelector(".hd-verse"), v = this.verse;
    if (!card || !v || !v.text) return;
    const key = JSON.stringify([v.text, v.reference, v.version]);
    if (key === this._verseKey) return;
    this._verseKey = key;
    const head = document.createElement("header");
    head.className = "hd-card-head";
    const label = document.createElement("span"); label.className = "hd-card-label"; label.innerHTML = this.icon("book");
    label.append(document.createTextNode(" Verse of the day"));
    head.append(label);
    const text = document.createElement("p");
    text.className = "hd-verse-text" + (v.text.length > 260 ? " hd-verse-long" : "");
    text.textContent = v.text;   // (text, never HTML; italic, without added quote marks: many verses have their own)
    const ref = document.createElement("p");
    ref.className = "hd-verse-ref";
    ref.textContent = `${v.reference} \u00b7 ${v.version}`;
    card.replaceChildren(head, text, ref);
    card.hidden = false;
  },

  /* ======================= countdowns (a trip, a birthday… : days to go, title, photo) =======================
   (From chelming/OpenSky, MIT; here without the portrait banner.) */
  renderCountdowns() {
    const card = this.root && this.root.querySelector(".hd-countdowns");
    const C = window.OpenSkyCountdowns, E = window.OpenSkyEventColors;
    if (!card || !C) return;
    const cfg = this.config.countdowns || {}, now = new Date();
    const all = C.visible((cfg.items || []).filter((c) => c.home !== false), now, cfg.keepDays), shown = all.slice(0, 1);
    const page = Number.isInteger(cfg.page) ? cfg.page : null;
    const key = JSON.stringify([shown.map((c) => [c.id, c.title, c.days, c.photo, c.color]), all.length, page, now.toDateString()]);
    if (key === this._cdKey) return;   // (unchanged: don't redraw, the pictures would flicker)
    this._cdKey = key;
    card.hidden = !shown.length;
    const head = document.createElement("header");
    head.className = "hd-card-head";
    const label = document.createElement("span"); label.className = "hd-card-label"; label.innerHTML = this.icon("stopwatch");
    label.append(document.createTextNode(" Countdowns"));
    head.append(label);
    if (page !== null && all.length > shown.length) {
      const b = document.createElement("button"); b.className = "hd-see-all"; b.innerHTML = `See all ${this.icon("right")}`;
      b.onclick = () => this.sendNotification("PAGE_CHANGED", page);
      head.append(b);
    }
    const rows = shown.map((c) => {
      const r = document.createElement(page !== null ? "button" : "div");
      r.className = "hd-cd-row" + (c.days < 0 ? " hd-cd-past" : c.days === 0 ? " hd-cd-today" : "");
      if (page !== null) { r.type = "button"; r.onclick = () => this.sendNotification("PAGE_CHANGED", page); }
      const [bg, bar] = E ? E.pair(c.color) : ["#ffc9a3", "#ec7a2c"];
      r.style.setProperty("--evc-bg", bg); r.style.setProperty("--evc-bar", bar);
      const pic = document.createElement("span"); pic.className = "hd-cd-pic";
      pic.innerHTML = this.icon("stopwatch");
      if (c.photo) { const im = document.createElement("img"); im.alt = ""; im.src = `/opensky-countdown/${encodeURIComponent(c.id)}`; im.onerror = () => im.remove(); pic.append(im); }
      const t = document.createElement("span"); t.className = "hd-cd-text";
      const name = document.createElement("b"); name.textContent = c.title;   // (text, never HTML)
      const when = document.createElement("small");
      when.textContent = new Date(now.getFullYear(), now.getMonth(), now.getDate() + c.days, 12).toLocaleDateString(this.locale(), { weekday: "short", month: "short", day: "numeric" });
      t.append(name, when);
      const n = document.createElement("span"); n.className = "hd-cd-count";
      if (Math.abs(c.days) > 1) {
        const big = document.createElement("b"); big.textContent = String(Math.abs(c.days));
        const u = document.createElement("small"); u.textContent = c.days > 0 ? "days to go" : "days ago";
        n.append(big, u);
      } else n.textContent = C.label(c.days).replace(/!$/, "");
      r.append(pic, t, n);
      r.setAttribute("aria-label", `${c.title}, ${C.label(c.days)}`);
      return r;
    });
    card.replaceChildren(head, ...rows);
  },

  /* ======================= screensaver ======================= */
  saverMinutes() { const m = Number(this.config.screensaverMinutes); return Number.isFinite(m) && m >= 0 ? m : 3; },

  checkSaver() {
    if (this.saver || !this.photosOn() || !(this.saverMinutes() > 0)) return;
    const sb = MM.getModules().withClass("MMM-OpenSky-Sidebar")[0];
    if (!sb || sb.isAsleep() || sb.idleSeconds() < this.saverMinutes() * 60) return;
    if (sb.timerBusy()) return;                                   // a running timer stays in view
    if (document.querySelector(".osu-host .osu-overlay")) return;  // the phone pairing card is up (setting up from a phone)
    this.openSaver();
  },

  openSaver() {
    if (!this.photoInit) this.startPhotos();   // (sets up the photo source if Home hasn't yet)
    const el = document.createElement("div");
    el.className = "hd-saver";
    el.innerHTML = `<div class="hd-saver-photos"></div><div class="hd-saver-msg"></div><div class="hd-saver-clock"><b></b><span></span></div>`;
    document.body.appendChild(el);
    this.saver = el;
    // a touch closes it; the element stays a moment so the rest of that touch (the click) lands on nothing
    const close = (e) => { e.preventDefault(); e.stopPropagation(); this.closeSaver(); };
    ["pointerdown", "touchstart", "mousedown", "wheel"].forEach((ev) => el.addEventListener(ev, close, { passive: false }));
    this.saverKey = () => this.closeSaver();
    document.addEventListener("keydown", this.saverKey, true);
    this.sendNotification("HIDE_KEYBOARD");
    this.saverClock();
    this.saverTimers = [
      setInterval(() => this.saverClock(), 10 * 1000),
      setInterval(() => this.saverNext(), Math.max(5, this.config.photos.intervalSeconds || 30) * 1000)
    ];
    this.saverNext();
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add("on")));
  },

  saverNext() {
    if (this.saverPending && Date.now() - this.saverPending < 20000) return;   // one request at a time
    this.saverPending = Date.now();
    this.sendSocketNotification("PHOTO_NEXT", { to: "saver" });
  },

  saverClock() {
    if (!this.saver) return;
    const now = new Date(), loc = this.locale();
    this.saver.querySelector(".hd-saver-clock b").textContent = now.toLocaleTimeString(loc, { hour: "numeric", minute: "2-digit", hour12: !(typeof config !== "undefined" && config.timeFormat === 24) });
    this.saver.querySelector(".hd-saver-clock span").textContent = now.toLocaleDateString(loc, { weekday: "long", month: "long", day: "numeric" });
    const dim = document.querySelector(".ost-dim");   // the evening dim on screens without a backlight: keep it
    this.saver.style.setProperty("--hd-saver-dim", dim ? getComputedStyle(dim).opacity : "0");
  },

  closeSaver(now = false) {
    const el = this.saver;
    if (!el) return;
    this.saver = null; this.saverPending = 0;
    (this.saverTimers || []).forEach(clearInterval);
    document.removeEventListener("keydown", this.saverKey, true);
    el.classList.remove("on");
    setTimeout(() => el.remove(), now ? 0 : 450);
  },

  // Preload, then crossfade. Home's card: one photo, always shown whole (scaled down to fit, on a blurred copy of itself).
  // The screensaver: two portrait photos side by side, each filling its half; a single photo close to the screen's shape
  // fills it, any other is shown whole. target: the photo card, or the screensaver.
  showPhoto(p, target) {
    const saver = !!target;
    const card = target || (this.root && this.root.querySelector(".hd-photo"));
    const done = () => { if (saver) this.saverPending = 0; else this.photoPending = 0; };
    const photos = ((p && p.photos) || []).filter((ph) => ph && ph.id).slice(0, saver ? 2 : 1);
    if (!card || !photos.length) { done(); return; }
    const url = (ph) => `/opensky-photo/${encodeURIComponent(ph.id)}`;
    const load = (ph) => new Promise((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = reject; img.src = url(ph); });
    Promise.all(photos.map(load)).then((imgs) => {
      done();
      if (saver && !card.isConnected) return;   // closed while loading
      const box = card.getBoundingClientRect();
      const layer = document.createElement("div");
      layer.className = "hd-ph-layer" + (photos.length === 2 ? " pair" : "");
      photos.forEach((ph, k) => {
        const img = imgs[k];
        const cellRatio = photos.length === 2 ? (box.width / 2) / box.height : box.width / box.height;
        const cover = saver && box.height > 0 && Math.abs(img.naturalWidth / img.naturalHeight - cellRatio) < 0.45;
        const cell = document.createElement("div");
        cell.className = "hd-ph-cell" + (cover ? " cover" : "");
        cell.innerHTML = `<div class="hd-ph-blur"></div><img class="hd-ph-img" alt="">`;
        cell.querySelector(".hd-ph-blur").style.backgroundImage = `url("${url(ph)}")`;
        cell.querySelector(".hd-ph-img").src = url(ph);
        const caption = this.photoCaption(ph);
        const album = saver && typeof ph.album === "string" ? ph.album : "";   // Flickr: the album's title, screensaver only
        if (caption || album) {
          const tags = document.createElement("div"); tags.className = "hd-ph-tags";
          for (const [cls, text] of [["hd-ph-caption", caption], ["hd-ph-album", album]]) {
            if (!text) continue;
            const c = document.createElement("div"); c.className = cls; c.textContent = text; tags.appendChild(c);
          }
          cell.appendChild(tags);
        }
        layer.appendChild(cell);
      });
      card.appendChild(layer);
      requestAnimationFrame(() => requestAnimationFrame(() => layer.classList.add("shown")));
      setTimeout(() => { [...card.querySelectorAll(".hd-ph-layer")].slice(0, -1).forEach((l) => l.remove()); card.querySelector(".hd-photo-empty")?.remove(); }, 1200);
      if (saver && this.saver) this.saver.querySelector(".hd-saver-msg").textContent = "";
    }).catch(done);
  },

  photoCaption(p) {
    const d = p.date ? new Date(p.date) : null;
    const date = d && !isNaN(d) ? d.toLocaleDateString(this.locale(), { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "";
    return [date, p.place].filter(Boolean).join(" · ");
  },

  /* ======================= calendar ======================= */
  allEvents() {
    const seen = new Set(), out = [];
    for (const list of this.pools.values()) {
      for (const raw of list) {
        const ev = this.normalize(raw);
        const key = `${ev.title}|${ev.startDate}|${ev.calendarName}`;
        if (!seen.has(key)) { seen.add(key); out.push(ev); }
      }
    }
    return out;
  },

  normalize(ev) {
    const clean = (v) => (v && v !== "undefined" && v !== "false" ? String(v) : "");
    const start = Number(ev.startDate), end = Number(ev.endDate);
    return {
      title: String(ev.title || "").trim(), calendarName: ev.calendarName || "",
      startDate: start, endDate: Number.isFinite(end) && end > 0 ? end : start,
      allDay: ev.fullDayEvent === true || ev.fullDayEvent === "true",
      location: clean(ev.location), description: clean(ev.description), color: ev.color || "", colorName: ev.colorName || null
    };
  },

  dayStart(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); },

  eventsBetween(events, from, to) {
    return events
      .filter((ev) => { const end = ev.endDate > ev.startDate ? ev.endDate : ev.startDate + 1; return ev.startDate < to.getTime() && end > from.getTime(); })
      .sort((a, b) => (b.allDay - a.allDay) || (a.startDate - b.startDate));
  },

  isOver(ev) { return !ev.allDay && ev.endDate < Date.now(); },
  overCount() { return this.allEvents().filter((ev) => this.isOver(ev)).length; },

  // A day with more events than fit: what's still to come goes first, then the latest finished ones if there's room
  // (shown in the day's usual order).
  eventsThatFit(events, max) {
    if (events.length <= max) return events;
    return this.pickEvents(events, max - 1);               // the last line is "+N more"
  },

  // room events of a day: the coming ones first, then the latest of those that are over (kept in the day's order)
  pickEvents(events, room) {
    if (room >= events.length) return events;
    const coming = events.filter((ev) => !this.isOver(ev)).slice(0, room);
    const over = events.filter((ev) => this.isOver(ev)), spare = room - coming.length;
    const keep = new Set([...coming, ...(spare > 0 ? over.slice(-spare) : [])]);
    return events.filter((ev) => keep.has(ev));
  },

  renderCalAlert() {
    const el = this.root && this.root.querySelector(".hd-cal-alert");
    if (!el) return;
    const now = Date.now(), bad = Object.entries(this.calProblems || {}).filter(([, p]) => now - p.since >= this.config.calendarAlertAfter);
    el.hidden = !bad.length;
    if (!bad.length) return;
    el.textContent = bad.length === 1 ? `${bad[0][0]} isn't loading` : `${bad.length} calendars aren't loading`;
    el.onclick = () => window.OpenSkyToast(`${bad.map(([n, p]) => `${n}: ${p.message}`).join(" · ")} — fix it in Settings → Set up from your phone → Calendars`, "error");
  },

  // 3-Days | 7-Days (back to today on a switch)
  setView(view) {
    if (view !== "3days" && view !== "7days") return;
    if (view === this.view && this.offset === 0) return;
    this.view = view; this.offset = 0;
    this.renderCalendar();
  },

  renderCalendar() {
    if (!this.root) return;
    const week = this.root.querySelector(".hd-week");
    const events = this.allEvents();
    this.drawnOver = this.overCount();
    const n = this.view === "3days" ? 3 : 7;
    const first = this.dayStart(new Date());
    first.setDate(first.getDate() + this.offset * n);
    const todayKey = this.dayStart(new Date()).getTime();
    const last = new Date(first); last.setDate(last.getDate() + n - 1);
    const fmt = (d, o) => d.toLocaleDateString(this.locale(), o);
    this.root.querySelector(".hd-week-range").textContent =
      `${fmt(first, { month: "short", day: "numeric" })} – ${fmt(last, { month: first.getMonth() === last.getMonth() ? undefined : "short", day: "numeric" })}`;
    this.root.querySelector(".hd-today").classList.toggle("active", this.offset === 0);
    this.root.querySelectorAll(".hd-seg-btn").forEach((b) => { const on = b.dataset.view === this.view; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); });
    week.classList.toggle("hd-week-3", n === 3);
    week.innerHTML = "";
    for (let i = 0; i < n; i++) {
      const day = new Date(first); day.setDate(first.getDate() + i);
      const next = new Date(day); next.setDate(day.getDate() + 1);
      week.appendChild(this.dayTile(day, this.eventsBetween(events, day, next), day.getTime() === todayKey));
    }
    // after the days: "Later This Week" (the next 4 days) or "Next Week" (the next 7)
    const nwStart = new Date(first); nwStart.setDate(first.getDate() + n);
    const nwEnd = new Date(nwStart); nwEnd.setDate(nwStart.getDate() + (n === 3 ? 4 : 7));
    week.appendChild(this.nextWeekTile(nwStart, nwEnd, this.eventsBetween(events, nwStart, nwEnd), n === 3));
    this.fitDays();
    this.fitTitles();
  },

  dayTile(day, events, isToday) {
    const tile = document.createElement("div");
    tile.className = "hd-day" + (isToday ? " hd-is-today" : "");
    const weather = this.forecast[this.dateKey(day)];
    tile.innerHTML = `
      <div class="hd-day-head">
        <span class="hd-day-name">${day.toLocaleDateString(this.locale(), { weekday: "short" })}</span>
        <span class="hd-day-num">${day.getDate()}</span>
        <span class="hd-day-wx">${weather ? `${this.weatherIcon(weather.id)}<span>${weather.high}°</span>${this.config.weatherLow && Number.isFinite(weather.low) ? `<span class="hd-day-lo">${weather.low}°</span>` : ""}` : ""}</span>
      </div>
      <div class="hd-day-count"><span>${events.length ? `${events.length} event${events.length > 1 ? "s" : ""}` : ""}</span>${this.pickupIcons(day)}</div>
      <div class="hd-day-events"></div>`;
    const list = tile.querySelector(".hd-day-events");
    const show = (shown) => {
      list.innerHTML = "";
      shown.forEach((ev) => list.appendChild(this.eventPill(ev, day)));
      if (events.length > shown.length) {
        const more = document.createElement("button");
        more.className = "hd-more";
        more.textContent = `+${events.length - shown.length} more`;
        list.appendChild(more);
      }
      tile._shown = shown.length;
    };
    tile._fill = (max) => show(this.eventsThatFit(events, max));   // up to max lines (the last one "+N more" when they don't all fit)
    tile._fillEvents = (n) => show(this.pickEvents(events, n));     // n events (and "+N more" for the rest)
    tile._fill(this.view === "3days" ? Math.max(events.length, 1) : this.config.maxEventsPerDay);   // 3-Days: fitDays drops what doesn't fit
    tile.onclick = (e) => { if (!e.target.closest(".hd-event")) this.sendNotification("CALENDAR_DAY_CLICKED", { date: day.getTime(), events }); };
    return tile;
  },

  eventPill(ev, day) {
    const pill = document.createElement("button");
    pill.className = "hd-event" + (this.isOver(ev) ? " passed" : "");
    if (window.OpenSkyEventColors) pill.setAttribute("style", window.OpenSkyEventColors.vars(ev));
    pill.innerHTML = `<span class="hd-event-title"></span><span class="hd-event-time"></span>`;
    pill.querySelector(".hd-event-title").textContent = ev.title;
    pill.querySelector(".hd-event-time").textContent = this.when(ev, day);
    pill.onclick = () => this.sendNotification("CALENDAR_EVENT_CLICKED", ev);
    return pill;
  },

  when(ev, day) {
    if (ev.allDay) return "All day";
    const start = new Date(ev.startDate), end = new Date(ev.endDate);
    const twelve = !(typeof config !== "undefined" && config.timeFormat === 24);
    const t = (d) => d.toLocaleTimeString(this.locale(), { hour: "numeric", minute: "2-digit", hour12: twelve }).replace(/:00(?= ?[AP]M)/, "");
    const onDay = (d) => d.toDateString() === day.toDateString();
    if (!onDay(start) && !onDay(end)) return "All day";
    if (!onDay(start)) return `Until ${t(end)}`;
    if (end.getTime() === start.getTime()) return t(start);
    return onDay(end) ? `${t(start)} – ${t(end)}` : `${t(start)} →`;
  },

  // "Next Week" (7-Days) or "Later This Week" (3-Days, a full-height tile: each row also says when)
  nextWeekTile(from, to, events, later) {
    const tile = document.createElement("div");
    tile.className = "hd-day hd-nextweek" + (later ? " hd-later" : "");
    const last = new Date(to); last.setDate(last.getDate() - 1);
    const f = (d, o) => d.toLocaleDateString(this.locale(), o);
    const range = later ? `${f(from, { weekday: "short" })} – ${f(last, { weekday: "short" })}` : `${f(from, { month: "short", day: "numeric" })} – ${f(last, { month: "short", day: "numeric" })}`;
    tile.innerHTML = `
      <div class="hd-day-head"><span class="hd-day-name hd-nw-title"></span></div>
      <div class="hd-day-count">${range}${events.length ? ` · ${events.length} event${events.length === 1 ? "" : "s"}` : ""}</div>
      <div class="hd-nw-list"></div>`;
    tile.querySelector(".hd-nw-title").textContent = later ? "Later This Week" : "Next Week";
    const list = tile.querySelector(".hd-nw-list");
    // several days in one list: by day first (an all-day event on Friday comes after Thursday's), then all-day, then time
    const dayOf = (ev) => Math.max(from.getTime(), this.dayStart(new Date(ev.startDate)).getTime());
    events = [...events].sort((a, b) => (dayOf(a) - dayOf(b)) || (b.allDay - a.allDay) || (a.startDate - b.startDate));
    const show = (count) => {
      list.innerHTML = "";
      events.slice(0, count).forEach((ev) => {
        const row = document.createElement("div");
        row.className = "hd-nw-row";
        const bar = window.OpenSkyEventColors ? window.OpenSkyEventColors.bar(ev) : "#9ca3af";
        const day = new Date(ev.startDate);
        row.innerHTML = `<span class="hd-nw-dot" style="background:${bar}"></span><span class="hd-nw-day"></span><span class="hd-nw-text"><span class="hd-nw-name"></span>${later ? `<span class="hd-nw-when"></span>` : ""}</span>`;
        row.querySelector(".hd-nw-day").textContent = day.toLocaleDateString(this.locale(), { weekday: "short" });
        row.querySelector(".hd-nw-name").textContent = ev.title;
        if (later) row.querySelector(".hd-nw-when").textContent = this.when(ev, day < from ? from : this.dayStart(day));
        list.appendChild(row);
      });
      if (events.length > count) {
        const more = document.createElement("div");
        more.className = "hd-nw-more";
        more.textContent = `+${events.length - count} more`;
        list.appendChild(more);
      }
      tile._shown = count;
    };
    tile._fillRows = show;
    show(later ? events.length : Math.min(5, events.length));   // Later This Week: fitDays drops what doesn't fit
    tile.onclick = () => { this.offset++; this.renderCalendar(); };
    return tile;
  },

  /* ======================= weather ======================= */
  dateKey(d) { const pad = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; },

  weatherIcon(id) {
    const hd = MM.getModules().withClass("MMM-OpenSky-Header")[0];
    return hd && typeof hd._svgForWeatherId === "function" && id != null ? `<span class="hd-wx-icon">${hd._svgForWeatherId(id)}</span>` : "";
  },

  /* ======================= lists ======================= */
  renderLists() {
    if (!this.root) return;
    const all = [...this.lists.entries()].flatMap(([source, lists]) => lists.filter((l) => (this.picked ? l.personHome !== false : l.home !== false)).map((l) => ({ ...l, source })));
    const chores = this.picked ? this.choreBoard.find((b) => b.name === this.picked) : null;
    const reminders = this.todaysReminders();
    const first = (reminders.length ? 1 : 0) + (chores ? 1 : 0);
    const card = this.root.querySelector(".hd-lists");
    const count = Math.min(4, all.length + first);
    const before = card.hidden;
    card.hidden = !count;
    this.root.classList.toggle("hd-no-lists", !count);
    const cols = card.querySelector(".hd-list-columns");
    cols.style.setProperty("--list-count", Math.max(1, count));
    cols.innerHTML = "";
    if (reminders.length) cols.appendChild(this.remindersColumn(reminders));
    if (chores) cols.appendChild(this.choresColumn(chores));
    all.slice(0, 4 - first).forEach((list, idx) => {
      const send = (n, extra) => this.sendNotification(n, { source: list.source, listId: list.id, ...extra });
      cols.appendChild(window.OpenSkyListColumn.render(list, {
        add: () => send("OPENSKY_LIST_ADD"),
        check: (item, el) => send("OPENSKY_LIST_CHECK", { item, el }),
        edit: (item) => send("OPENSKY_LIST_EDIT", { item })
      }, { alt: idx % 2 === 1, compact: true }));
      cols.lastChild._page = this.config.listsPage;
    });
    if (reminders.length) cols.querySelector(".hd-rem-col")._page = this.config.remindersPage;
    if (chores) cols.querySelector(".hd-chores-col")._page = this.config.choresPage;
    this.fitLists();
    if (before !== card.hidden) this.renderCalendar();   // the days got taller or shorter: fit their events again
  },

  // A list longer than its column: the last row that fits becomes "View Full List" (→ the list's page), so nothing is
  // cut off half-way. Only measurable while Home is showing (PAGE_CHANGED and resume() fit again).
  fitLists() {
    if (!this.root) return;
    this.root.querySelectorAll(".hd-list-columns .lc-list").forEach((col) => {
      const box = col.querySelector(".lc-items");
      if (!box) return;
      box.querySelectorAll(".hd-full-list").forEach((b) => b.remove());
      const rows = [...box.querySelectorAll(".lc-item")];
      rows.forEach((r) => { r.style.display = ""; });
      box.classList.remove("hd-cut");
      if (!Number.isInteger(col._page) || !rows.length || box.getBoundingClientRect().height === 0) return;
      const bottom = () => box.getBoundingClientRect().bottom;
      const lastFits = () => { const l = box.lastElementChild; return !l || l.getBoundingClientRect().bottom <= bottom() + 0.5; };
      if (lastFits()) return;
      const btn = document.createElement("button");
      btn.className = "hd-full-list";
      btn.innerHTML = `View Full List ${this.icon("right")}`;
      btn.onclick = (e) => { e.stopPropagation(); this.sendNotification("PAGE_CHANGED", col._page); };
      box.classList.add("hd-cut");
      box.appendChild(btn);
      let shown = rows.length;
      while (shown > 0 && !lastFits()) rows[--shown].style.display = "none";   // one row fewer at a time
    });
  },

  // Today's reminders: the picked person's, or everyone's with one row per reminder ([{ id, title, who: [names] }])
  todaysReminders() {
    const rows = new Map();
    this.reminderBoard.filter((b) => !this.picked || b.name === this.picked).forEach((b) => (b.today || []).forEach((r) => {
      if (!rows.has(r.id)) rows.set(r.id, { id: r.id, title: r.title, who: [] });
      rows.get(r.id).who.push(b.name);
    }));
    return [...rows.values()];
  },

  // A list column to read (no circles to tick, no +): each row says whose it is in their color, unless a person is picked
  remindersColumn(items) {
    const col = window.OpenSkyListColumn.render({ id: "reminders", title: this.picked ? `${this.picked}'s reminders` : "Reminders", color: "purple",
      items: items.map((r) => ({ id: r.id, text: r.title })) }, { add: () => {}, check: () => {}, edit: () => {} }, { compact: true });
    col.classList.add("hd-rem-col");
    col.querySelectorAll(".lc-add-item, .lc-check").forEach((b) => b.remove());
    if (!this.picked) {
      const E = window.OpenSkyEventColors;
      col.querySelectorAll(".lc-item").forEach((row, i) => {
        const tags = document.createElement("span");
        tags.className = "hd-rem-who";
        items[i].who.forEach((name) => {
          const P = (this.config.people || []).find((p) => p.name === name) || {}, c = E && P.color ? E.colorOf(P.color) : null;
          const t = document.createElement("span");
          t.className = "hd-rem-tag";
          if (c) t.style.setProperty("--rem-c", E.pair(c)[1]);
          t.textContent = name;
          tags.appendChild(t);
        });
        row.appendChild(tags);
      });
    }
    return col;
  },

  // The picked person's chores still to do today, as a list column in their color; tap to tick one off
  choresColumn(b) {
    const P = (this.config.people || []).find((p) => p.name === b.name) || {};
    const open = b.items.filter((i) => !i.done);
    const col = window.OpenSkyListColumn.render({ id: "chores", title: `${b.name}'s chores`, color: P.color || null, items: open.map((i) => ({ id: i.id, text: i.title })) }, {
      add: () => {},
      check: (item) => this.sendNotification("OPENSKY_CHORE_TOGGLE", { id: item.id, name: b.name }),
      edit: (item) => this.sendNotification("OPENSKY_CHORE_TOGGLE", { id: item.id, name: b.name })
    }, { compact: true });
    col.classList.add("hd-chores-col");
    const add = col.querySelector(".lc-add-item");
    if (add) add.remove();   // (adding chores needs the parent PIN: the Chores page)
    // each chore says what it's worth; late ones and this week's say so
    col.querySelectorAll(".lc-item").forEach((row, i) => {
      const it = open[i], note = it.late ? "Late" : it.repeat === "weekly" ? "This week" : "";
      const pts = document.createElement("span");
      pts.className = "hd-chore-pts";
      pts.textContent = `${note ? note + " · " : ""}+${it.points}`;
      row.appendChild(pts);
    });
    if (!b.items.length) { const e = col.querySelector(".lc-empty"); if (e) e.lastChild.textContent = "No chores today"; }
    return col;
  },

  /* ======================= curbside pickup ======================= */
  // Small icons next to the "N events" counter: trash can (+ recycling) on trash day, leaf on yard-waste days.
  // From a pickup calendar (calendar link with "role": "pickup"): what its events on that day say, by keyword
  pickupFromCalendar(day) {
    const c = { trash: false, recycling: false, yard: false, expected: false, moved: null };
    const start = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime(), end = start + 86400000;
    for (const ev of this.pickupEvents || []) {
      const t = Number(ev.startDate);
      if (!(t >= start && t < end)) continue;
      const title = String(ev.title || "").toLowerCase();
      if (/recycl/.test(title)) c.recycling = true;
      if (/yard|leaf|leaves|garden|green ?waste|compost|organic|brush|christmas tree/.test(title)) c.yard = true;
      if (/trash|garbage|refuse|rubbish|black bin|general waste|landfill|solid waste/.test(title) || (/waste|bin|collection|pickup|pick-up/.test(title) && !c.recycling && !c.yard)) c.trash = true;
    }
    return c;
  },

  pickupIcons(day) {
    const fromCal = this.pickupEvents && this.pickupEvents.length ? this.pickupFromCalendar(day) : null;
    if ((!this.config.pickup || !window.OpenSkyPickup) && !fromCal) return "";
    const rules = this.config.pickup && window.OpenSkyPickup ? window.OpenSkyPickup.collectionsOn(day, this.config.pickup) : {};
    // both can be on: the calendar adds to the trash-day rules
    const c = fromCal ? { trash: !!(rules.trash || fromCal.trash), recycling: !!(rules.recycling || fromCal.recycling), yard: !!(rules.yard || fromCal.yard), expected: !!rules.expected && !fromCal.yard, moved: rules.moved || null } : rules;
    const why = c.moved ? ` (moved a day for ${c.moved})` : "";
    // recycling gets its own icon unless it always comes with the trash (weekly, in the trash-day rules)
    const weeklyRecycling = !fromCal && !(this.config.pickup && this.config.pickup.recycling && this.config.pickup.recycling.every === 2);
    const svg = (paths) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
    let html = "";
    if (c.trash) html += `<span class="hd-pickup hd-pickup-trash" title="${weeklyRecycling ? "Trash & recycling" : "Trash"}${why}">${svg(`<path d="M4 7h16M10 3.5h4M6 7l1 13a1.5 1.5 0 0 0 1.5 1.4h7A1.5 1.5 0 0 0 17 20l1-13"/><path d="M10 11v6M14 11v6"/>`)}</span>`;
    if (c.recycling && !weeklyRecycling) html += `<span class="hd-pickup hd-pickup-recycle" title="Recycling${why}">${svg(`<path d="M7 19H4.8a1.8 1.8 0 0 1-1.6-2.7L5.4 12.5"/><path d="M11 19h8.2a1.8 1.8 0 0 0 1.6-2.7l-1.2-2.1"/><path d="M14 16l-3 3 3 3"/><path d="M8.3 7.8 10.5 4a1.8 1.8 0 0 1 3.1 0l1.2 2.1"/><path d="M13.4 6.5l4.2-.9.9 4.2"/><path d="M8.6 12.3 5.4 12.5 4.2 9.3"/>`)}</span>`;
    if (c.yard) html += `<span class="hd-pickup hd-pickup-yard${c.expected ? " hd-pickup-expected" : ""}" title="Yard waste${c.expected ? " (expected — this year's schedule isn't published yet)" : why}">${svg(`<path d="M5 19c0-8 5-14 15-15 0 10-6 15-13 15"/><path d="M5 19c3-4 6-7 10-10"/>`)}</span>`;
    return html ? `<span class="hd-pickups">${html}</span>` : "";
  },

  /* ======================= icons ======================= */
  icon(name) {
    const p = {
      calendar: `<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>`,
      list: `<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 8h8M8 12h8M8 16h5"/>`,
      image: `<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>`,
      food: `<path d="M5 3v7a2 2 0 0 0 2 2h1v9M10 3v7M7.5 3v6"/><path d="M18 21V3c-2.2 0-4 2.2-4 6v4h4"/>`,
      book: `<path d="M3 19a9 9 0 0 1 9 0a9 9 0 0 1 9 0M3 6a9 9 0 0 1 9 0a9 9 0 0 1 9 0M3 6v13M12 6v13M21 6v13"/>`,   // (Tabler's book: the Verse of the day)
      stopwatch: `<circle cx="12" cy="13" r="7"/><path d="M14.5 10.5 12 13M17 8l1-1M14 3h-4"/>`,
      left: `<path d="M15 5l-7 7 7 7"/>`, right: `<path d="M9 5l7 7-7 7"/>`, plus: `<path d="M12 5v14M5 12h14"/>`
    }[name];
    return `<svg class="hd-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
  }
});
