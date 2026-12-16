/* OpenSky — MagicMirror configuration builder.
 *
 * Don't edit this file to set up your family's screen: edit config/opensky.json (see opensky.example.json).
 * This file reads those settings and builds the module list MagicMirror needs.
 *
 * Secrets (API keys, tokens, PINs) are NEVER placed here: MagicMirror sends this whole config to every device on
 * the network (http://<pi>:8080/config). Modules read secrets from config/secrets.json on the Pi itself.
 */
const fs = require("fs");
const path = require("path");

// MagicMirror ≥ 2.38 evaluates this file from a string, so __dirname isn't the config folder: use its root path
const CONFIG_DIR = path.join(global.root_path || path.resolve(__dirname, ".."), "config");

function readSettings() {
  // OPENSKY_SETTINGS = another settings file (the test harness uses tools/fixtures/opensky.test.json)
  for (const file of [process.env.OPENSKY_SETTINGS, "opensky.json", "opensky.example.json"].filter(Boolean)) {
    const p = path.isAbsolute(file) ? file : path.join(CONFIG_DIR, file);
    if (!fs.existsSync(p)) continue;
    try {
      const settings = JSON.parse(fs.readFileSync(p, "utf8"));
      // (a file holding just null, a list or a number still gives a working screen)
      return { file, dir: path.dirname(p), settings: settings && typeof settings === "object" && !Array.isArray(settings) ? settings : {} };
    } catch (e) {
      console.error(`[OpenSky] ${file} is not valid JSON (${e.message}) — fix it or delete it to use the example settings`);
    }
  }
  return { file: null, settings: {} };
}

// look.accent: a palette color name, or a color code (#rgb / #rrggbb → "#rrggbb"); anything else → null (peach).
// The same rule as lib/accent.js (the Settings panel) and OpenSkyAccent (the screen and the phone page).
function accentOf(v) {
  const s = String(v == null ? "" : v).trim().toLowerCase();
  if (/^[a-z]+$/.test(s)) return s;
  const m = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  return m ? `#${m[1].length === 3 ? m[1].replace(/./g, "$&$&") : m[1]}` : null;
}

const { file: settingsFile, dir: settingsDir, settings: s } = readSettings();
const locale = s.locale || {};

// Sidebar label + icon for every page OpenSky knows (order of `pages` in opensky.json = order in the sidebar)
const PAGE_INFO = {
  home: { label: "Home" },
  calendar: { label: "Calendar" },
  lists: { label: "Lists" },
  countdowns: { label: "Countdowns", icon: "countdowns" },
  chores: { label: "Chores", icon: "chores" },
  reminders: { label: "Reminders", icon: "bell" },
  meals: { label: "Meals", icon: "food" },
  smarthome: { label: "Smart Home" },
  wordgame: { label: "Games", icon: "wordgame" },   // key kept for existing settings: Word Game, Connections, Strands, Quartiles
  weather: { label: "Weather", icon: "cloud" },
  surveillance: { label: "Cameras", icon: "video" },
  radar: { label: "Flights", icon: "plane" },   // (key radar; the family sees Flights)
  planetarium: { label: "Night Sky", icon: "sky" },
  timer: { label: "Timer" },
  music: { label: "Music" }
};

// Curbside pickup: trash day + an optional city preset (lib/pickup-presets/<name>.json) + the family's own overrides
const DAYS = { monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5 };
function pickupSchedule(p) {
  if (!p || !p.trashDay) return null;
  const trashDay = DAYS[String(p.trashDay).toLowerCase()] || Number(p.trashDay);
  if (!(trashDay >= 1 && trashDay <= 5)) { console.error(`[OpenSky] pickup.trashDay "${p.trashDay}" isn't a weekday — pickup icons off`); return null; }
  let preset = {};
  if (p.preset) {
    const f = path.join(global.root_path || path.resolve(__dirname, ".."), "modules", "opensky-lib", "pickup-presets", `${String(p.preset).replace(/[^a-z0-9-]/gi, "")}.json`);
    try { preset = JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { console.error(`[OpenSky] pickup preset "${p.preset}" not found (${f})`); }
  }
  const { _about, ...presetData } = preset;
  const own = { ...p }; delete own.preset; delete own.trashDay;
  return { ...presetData, ...own, trashDay };
}

// A folder setting may be relative to the settings file (e.g. the test fixture's "photos")
const folderPath = (f) => (!f ? null : /^[~/]/.test(f) ? f : path.join(settingsDir || CONFIG_DIR, f));

// Countdowns: a trip, a birthday or a big day with days to go, a title and a photo. opensky.json → countdowns:
// { keepDays, items: [{ id, title, date, yearly?, color?, photo?, home? }] }. A card on Home (the ones with home !== false)
// and the Countdowns page ("countdowns" in pages). These are the start-up values: after a change on the screen both get the
// new list from their node helpers, without a restart. The same rules as lib/countdowns.js clean() (test-config checks).
const countdowns = (() => {
  const cd = (s.countdowns && typeof s.countdowns === "object" && !Array.isArray(s.countdowns)) ? s.countdowns : {};
  const validDate = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || "")); if (!m) return false; const d = new Date(+m[1], +m[2] - 1, +m[3]); return d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3]; };
  const items = (Array.isArray(cd.items) ? cd.items : [])
    .filter((c) => c && /^[a-z0-9]{4,24}$/.test(String(c.id)) && String(c.title == null ? "" : c.title).trim() && validDate(c.date))
    .filter((c, i, all) => all.findIndex((q) => q.id === c.id) === i).slice(0, 24)
    .map((c) => ({ id: String(c.id), title: String(c.title).trim().slice(0, 60), date: String(c.date), yearly: c.yearly === true,
      photo: c.photo === true, color: /^[a-z]+$|^#[0-9a-f]{6}$/i.test(String(c.color || "")) ? String(c.color) : "orange", home: c.home !== false }));
  const keepDays = Number.isFinite(Number(cd.keepDays)) ? Math.min(365, Math.max(0, Math.round(Number(cd.keepDays)))) : 0;
  return { items, keepDays };
})();

// Meals: the Meals page, "Dinner tonight" on Home, the meals on the calendar, and (Mealie) a shopping list for a recipe's
// ingredients. opensky.json → meals: { provider: "local" | "mealie" | "both", types: ["dinner"], home: true, calendar: false,
// calendarColor, addToList: { id, name } }. "local" = a plan kept on this Pi (config/meals.json), edited on the Meals page;
// "mealie" = Mealie's meal plan; "both" = the two together (Mealie's entries read-only here). Mealie's address and token
// are in secrets.json → mealie, read by node helpers only. (From chelming/OpenSky, MIT.)
const mealSettings = (s.meals && typeof s.meals === "object" && !Array.isArray(s.meals)) ? s.meals : {};
const mealsOn = ["mealie", "local", "both"].includes(mealSettings.provider);
const mealsLocal = mealSettings.provider === "local" || mealSettings.provider === "both";
const mealsMealie = mealSettings.provider === "mealie" || mealSettings.provider === "both";
const mealTypes = (() => {
  const t = (Array.isArray(mealSettings.types) ? mealSettings.types : ["dinner"]).map((x) => String(x).toLowerCase()).filter((x) => ["breakfast", "lunch", "dinner", "side"].includes(x));
  return t.length ? [...new Set(t)] : ["dinner"];
})();
const mealList = mealsMealie && mealSettings.addToList && /^[0-9a-f-]{8,64}$/i.test(String(mealSettings.addToList.id || ""))
  ? { id: String(mealSettings.addToList.id), name: String(mealSettings.addToList.name || "the shopping list").slice(0, 40) } : null;
// Profiles (family members): name + color. Calendars and lists link to them by name ("profiles": ["Mom", "Family"]);
// the top bar shows one circle per profile and tapping it filters the calendars and lists.
const profiles = (Array.isArray(s.profiles) ? s.profiles : []).filter((p) => p && String(p.name || "").trim())
  .map((p) => ({ name: String(p.name).trim(), color: p.color || null, ...(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]{1,60000}$/.test(p.photo || "") ? { photo: p.photo } : {}) }))
  .filter((p, i, all) => all.findIndex((q) => q.name.toLowerCase() === p.name.toLowerCase()) === i);
const linkedProfiles = (v) => {   // a calendar's / list's profile names → the matching profile names (any case), no repeats
  const names = (Array.isArray(v) ? v : []).map((n) => profiles.find((p) => p.name.toLowerCase() === String(n).trim().toLowerCase())).filter(Boolean).map((p) => p.name);
  return [...new Set(names)];
};

// Calendar sources (a module with no screen of its own; any page can use the events)
const cal = s.calendar || {};
// "colorFromProfile": a calendar for exactly one person takes that person's color (and follows it when it changes)
const profileColor = (c) => {
  const ps = c.colorFromProfile ? linkedProfiles(c.profiles) : [];
  const p = ps.length === 1 ? profiles.find((q) => q.name === ps[0]) : null;
  return p && p.color ? p.color : null;
};
const calendarSources = (Array.isArray(cal.sources) ? cal.sources : []).filter((c) => c && c.name)
  .filter((c) => c.name !== "Pickup" && c.name !== "Holidays" && !(mealsOn && (c.name === "Meals" || c.name === "Meals (Mealie)")))   // (names OpenSky uses itself)
  .map((c) => ({ name: String(c.name), type: ["local", "caldav", "google"].includes(c.type) ? c.type : "link", url: c.url || null, color: profileColor(c) || c.color || null, fetchMinutes: c.fetchMinutes || 5,
    profiles: linkedProfiles(c.profiles),
    ...(c.type === "google" ? { calendarId: String(c.calendarId || "primary"), readOnly: !!c.readOnly } : {}) }));
// calendar.colors.calendars (a color per calendar name) wins over a source's own color, so a synced color goes in there too
const syncedColors = Object.fromEntries((Array.isArray(cal.sources) ? cal.sources : []).filter((c) => c && c.name && profileColor(c)).map((c) => [String(c.name), profileColor(c)]));
const eventColors = Object.keys(syncedColors).length ? { ...(cal.colors || {}), calendars: { ...((cal.colors || {}).calendars || {}), ...syncedColors } } : (cal.colors || null);
// CalDAV calendars are read through OpenSky's calendar service on this Pi (the account stays in secrets.json)
const servicePort = (cal.service && cal.service.port) || 5747;
calendarSources.filter((c) => c.type === "caldav").forEach((c) => { c.url = `http://127.0.0.1:${servicePort}/${encodeURIComponent(c.name)}/calendar.ics`; });
if (cal.holidays === "US") calendarSources.push({ name: "Holidays", url: "https://calendar.google.com/calendar/ical/en.usa%23holiday%40group.v.calendar.google.com/public/basic.ics", color: "tan", fetchMinutes: 720 });
else if (/^[A-Za-z]{2}$/.test(cal.holidays || "")) calendarSources.push({ name: "Holidays", type: "holidays", url: null, country: cal.holidays.toUpperCase(), region: cal.holidaysRegion || null, color: "tan", fetchMinutes: 720 });
// the meal plan as all-day entries (meals.calendar)
if (mealsOn && mealSettings.calendar) {
  const mealCal = (name, type) => ({ name, type, url: null, meals: mealTypes, color: mealSettings.calendarColor || "orange", fetchMinutes: 5 });
  if (mealsLocal) calendarSources.push(mealCal("Meals", "localmeals"));
  if (mealsMealie) calendarSources.push(mealCal(mealsLocal ? "Meals (Mealie)" : "Meals", "mealie"));
}

// Calendars that can be changed from the screen: the on-device calendar(s) and CalDAV accounts
// Lists (groceries, to-dos…): on-device by default; Todoist with a token in secrets.json
const listSettings = s.lists || {};
const familyLists = (Array.isArray(listSettings.lists) ? listSettings.lists : []).filter((l) => l && l.name)
  .map((l) => ({ name: String(l.name), color: l.color || null, profiles: linkedProfiles(l.profiles), ...(l.home === false ? { home: false } : {}), ...(l.personHome === false ? { personHome: false } : {}), provider: ["todoist", "homeassistant", "mealie"].includes(l.provider) ? l.provider : "local",
    ...(l.project ? { project: String(l.project) } : {}), ...(l.projectId ? { projectId: String(l.projectId) } : {}),
    ...(l.shoppingList ? { shoppingList: String(l.shoppingList) } : {}), ...(l.shoppingListId ? { shoppingListId: String(l.shoppingListId) } : {}),
    ...(l.entity ? { entity: String(l.entity) } : {}) }));
// Trash / recycling days from a calendar link (many cities and ReCollect publish one): opensky.json → pickup.url,
// or a private one in secrets.json → calendar.sources.Pickup (with pickup.url: "secret")
const pk = s.pickup || {};
if (pk.url) calendarSources.push({ name: "Pickup", type: "link", role: "pickup", url: pk.url === "secret" ? null : pk.url, color: "gray", fetchMinutes: 720 });
const editableCalendars = calendarSources.filter((c) => c.type === "local" || c.type === "caldav" || (c.type === "google" && !c.readOnly))
  .map((c) => ({ name: c.name, type: c.type, ...(c.type === "google" ? { calendarId: c.calendarId } : {}) }));
const canAddEvents = editableCalendars.length > 0;

// Timer buttons: whole minutes; anything else (one number instead of a list, words) → the usual buttons
function quickMinutes(v) {
  const list = (Array.isArray(v) ? v : [v]).map(Number).filter((m) => Number.isInteger(m) && m > 0 && m <= 24 * 60);
  return list.length ? list : [5, 10, 15, 30, 45, 60];
}

// Each page = the modules that appear on it.
const PAGES = {
  calendar: () => [
    {
      module: "MMM-CalendarExt3",          // month view (community module, MIT, pinned + OpenSky patch)
      position: "fullscreen_above",
      config: {
        mode: "month", instanceId: "OPENSKY", animationSpeed: 0,
        firstDayOfWeek: locale.firstDayOfWeek === 1 ? 1 : 0,
        showHeader: true, customHeader: true, headerTitleOptions: { month: "long", year: "numeric" },
        maxEventLines: 3, showMore: true, fontSize: "20px", eventHeight: "38px",
        eventTimeOptions: { hour: "numeric", minute: "2-digit", hour12: locale.timeFormat !== 24 },
        cellDateOptions: { day: "numeric" }, displayEndTime: false, useSymbol: false, calendars: [],
        // CX3 puts an event's title, place and notes into the page as HTML. Anyone who can name an event (a Google
        // invitation, a shared calendar link) must not be able to run code on the screen, so they go in as plain
        // text (MMM-OpenSky-Calendar decodes them again). A copy: CX3 hands the same event objects in on every redraw.
        // Plus a color class from the shared palette (window.OpenSkyEventColors, loaded by MMM-OpenSky-Calendar).
        eventTransformer: (ev) => {
          const esc = (v) => (typeof v === "string" ? v.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`) : v);
          const out = { ...ev, title: esc(ev.title), description: esc(ev.description), location: esc(ev.location) };
          if (typeof window !== "undefined" && window.OpenSkyEventColors) {
            const c = window.OpenSkyEventColors.name(ev);
            // a palette name → its class; a color code → evc-custom, colored through CX3's --calendarColor (= out.color)
            if (c.startsWith("#")) { out.class = "evc-custom"; out.color = c; } else out.class = `evc-${c}`;
          }
          return out;
        }
      }
    },
    {
      module: "MMM-OpenSky-Calendar",
      position: "fullscreen_above",
      config: { instanceId: "OPENSKY", canAddEvents, eventColors }
    }
  ],
  home: () => [{
    module: "MMM-OpenSky-Home",
    position: "fullscreen_above",
    config: {
      listsPage: pages.indexOf("lists") >= 0 ? pages.indexOf("lists") : null,
      remindersPage: pages.indexOf("reminders") >= 0 ? pages.indexOf("reminders") : null,   // "View Full List" under a long reminders column
      choresPage: pages.indexOf("chores") >= 0 ? pages.indexOf("chores") : null,
      people: profiles,   // the picked person's chores show next to their lists (with the Chores page on), and the reminders' colors
      countdowns: { items: countdowns.items, keepDays: countdowns.keepDays, page: pages.indexOf("countdowns") >= 0 ? pages.indexOf("countdowns") : null },
      mealsPage: pages.indexOf("meals") >= 0 ? pages.indexOf("meals") : null,
      tonight: mealsOn && mealSettings.home !== false && mealTypes.includes("dinner"),
      canAddEvents,
      maxEventsPerDay: 4,
      eventColors,
      photos: {
        enabled: !(s.photos && s.photos.enabled === false),
        provider: (s.photos && s.photos.provider) || "folder",
        folder: folderPath(s.photos && s.photos.folder) || "~/Pictures",
        usb: !(s.photos && s.photos.usb === false),
        url: (s.photos && s.photos.url) || null,
        // Flickr: the chosen albums {id, title} (none = the whole photostream; the title goes under the date in the
        // screensaver); the key and sign-in stay in secrets.json
        albums: (s.photos && Array.isArray(s.photos.albums) ? s.photos.albums : [])
          .map((a) => ({ id: String((a && a.id) || a), title: a && typeof a.title === "string" ? a.title.slice(0, 200) : "" }))
          .filter((a) => /^\d{4,30}$/.test(a.id)),
        intervalSeconds: (s.photos && s.photos.intervalSeconds) || 30
      },
      pickup: pickupSchedule(s.pickup),
      weatherLow: !!(s.weather && s.weather.showLow),   // day tiles: "45° 32°" instead of "45°"
      // photo screensaver after this many minutes without a touch (0 = off); Settings → "Photo screensaver"
      screensaverMinutes: s.screensaver && Number.isFinite(s.screensaver.minutes) && s.screensaver.minutes >= 0 ? Math.min(240, s.screensaver.minutes) : 3,
      // the Verse of the day card (opensky.json → verse { home: true, version }; Settings → Home & games)
      verse: s.verse && s.verse.home === true ? { version: /^[A-Za-z0-9-]{2,12}$/.test(String(s.verse.version || "")) ? String(s.verse.version).toUpperCase() : "NIV" } : null
    }
  }],
  lists: () => [{
    module: "MMM-OpenSky-ListsPage",
    position: "fullscreen_above",
    config: { columns: (s.lists && s.lists.columns) || 4 }
  }],
  // the Games page (from chelming/OpenSky, MIT): a hub (who's playing + game tabs) and the four games on this one page;
  // each person has their own boards and stats
  wordgame: () => [
    { module: "MMM-OpenSky-Games", position: "fullscreen_above", config: { people: profiles } },
    {
      module: "MMM-OpenSky-WordGame",
      position: "fullscreen_above",
      config: {
        source: (s.wordgame && s.wordgame.source === "opensky") ? "opensky" : "nyt",
        extraWords: (s.wordgame && Array.isArray(s.wordgame.extraWords)) ? s.wordgame.extraWords : [],
        people: profiles   // each person plays their own board; none configured = one shared family board
      }
    },
    { module: "MMM-OpenSky-Connections", position: "fullscreen_above", config: { people: profiles } },
    { module: "MMM-OpenSky-Strands", position: "fullscreen_above", config: { people: profiles } },
    { module: "MMM-OpenSky-Quartiles", position: "fullscreen_above", config: { people: profiles } }
  ],
  meals: () => [{
    module: "MMM-OpenSky-MealsPage",
    position: "fullscreen_above",
    config: { firstDayOfWeek: locale.firstDayOfWeek === 1 ? 1 : 0, types: mealTypes, editable: mealsLocal }
  }],
  countdowns: () => [{
    module: "MMM-OpenSky-CountdownsPage",
    position: "fullscreen_above",
    config: { items: countdowns.items, keepDays: countdowns.keepDays, firstDayOfWeek: locale.firstDayOfWeek === 1 ? 1 : 0 }
  }],
  // a card per person (opensky.json → profiles) with today's chores, streaks and points; the chores themselves are in
  // chores.json (lib/chores.js), changed on the screen behind the parent PIN (secrets.json → chores.pin)
  chores: () => [{
    module: "MMM-OpenSky-Chores",
    position: "fullscreen_above",
    config: { people: profiles, firstDayOfWeek: locale.firstDayOfWeek === 1 ? 1 : 0 }
  }],
  // a card per person with today's and tomorrow's reminders (school: "Bring your trumpet" on Mondays); the reminders are
  // in reminders.json (lib/reminders.js), changed on the screen behind the parent PIN (the Chores one: secrets.json → chores.pin).
  // Home shows today's as the first column of its Lists card.
  reminders: () => [{
    module: "MMM-OpenSky-Reminders",
    position: "fullscreen_above",
    config: { people: profiles, firstDayOfWeek: locale.firstDayOfWeek === 1 ? 1 : 0 }
  }],
  // the full forecast + other cities; its settings (weather.page, weather.cities) are read by its node helper on every
  // fetch, so a change in Settings → Weather shows without a restart
  weather: () => [{
    module: "MMM-OpenSky-Weather",
    position: "fullscreen_above",
    config: {}
  }],
  // the cameras of a Synology Surveillance Station, live; the NAS login is in secrets.json → cameras and the helper reads
  // it (and opensky.json → cameras.hide) on every look, so phone setup → Cameras needs no restart
  surveillance: () => [{
    module: "MMM-OpenSky-Surveillance",
    position: "fullscreen_above",
    config: {}
  }],
  // live aircraft around home (adsb.fi) on a map centered on the weather's town; opensky.json → radar.rangeMiles (1–250,
  // default 25) is how far out it looks
  radar: () => [{
    module: "MMM-OpenSky-Radar",
    position: "fullscreen_above",
    config: {
      latitude: Number.isFinite((s.location || {}).latitude) ? s.location.latitude : null,
      longitude: Number.isFinite((s.location || {}).longitude) ? s.location.longitude : null,
      locationLabel: typeof (s.location || {}).name === "string" ? s.location.name.slice(0, 60) : "",
      rangeMiles: s.radar && Number.isFinite(s.radar.rangeMiles) && s.radar.rangeMiles >= 1 && s.radar.rangeMiles <= 250 ? s.radar.rangeMiles : 25
    }
  }],
  // the sky over home right now (VirtualSky, drawn in the browser; nothing fetched); opensky.json → planetarium.rotate
  // (default true) turns the slow turning off
  planetarium: () => [{
    module: "MMM-OpenSky-Planetarium",
    position: "fullscreen_above",
    config: {
      latitude: Number.isFinite((s.location || {}).latitude) ? s.location.latitude : null,
      longitude: Number.isFinite((s.location || {}).longitude) ? s.location.longitude : null,
      locationLabel: typeof (s.location || {}).name === "string" ? s.location.name.slice(0, 60) : "",
      rotate: !(s.planetarium && s.planetarium.rotate === false)
    }
  }],
  timer: () => [{
    module: "MMM-OpenSky-Timer",
    position: "fullscreen_below",
    config: {
      quickAddButtons: quickMinutes(s.timer && s.timer.quickAddMinutes)
        .map((m) => ({ label: m % 60 === 0 && m >= 60 ? `+${m / 60} hr` : `+${m} min`, seconds: m * 60 })),
      alarm: { volume: (s.timer && s.timer.chimeVolume) ?? 0.6, repeatEverySeconds: 2.5, maxRingSeconds: 180 }
    }
  }],
  // the Music add-on (opensky addon music): the speaker name phones show — same rule as services/music/render.js
  music: () => [{
    module: "MMM-OpenSky-Music",
    position: "fullscreen_above",
    config: {
      name: String((s.music && s.music.name) || (s.family && s.family.name) || "OpenSky").replace(/[\u0000-\u001f"\\]/g, "").trim().slice(0, 40) || "OpenSky",
      spotify: !(s.music && s.music.spotify === false),
      airplay: !(s.music && s.music.airplay === false),
      // other speakers to control: Home Assistant media players (address + token stay in secrets.json)
      speakers: (s.music && Array.isArray(s.music.speakers) ? s.music.speakers : []).filter((e) => /^media_player\.[a-z0-9_]+$/.test(e)).slice(0, 8)
    }
  }]
};

// Embed pages (a web page on the screen: Home Assistant, a camera…): any key in opensky.json → embeds, listed in pages.
// A PIN (secrets.json → embeds.<key>.pin) locks the page; only whether one is set (and its length) is used here.
const embeds = (s.embeds && typeof s.embeds === "object") ? s.embeds : {};
function embedPin(key) {
  try {
    const sec = JSON.parse(fs.readFileSync(process.env.OPENSKY_SECRETS || path.join(settingsDir || CONFIG_DIR, "secrets.json"), "utf8"));
    const pin = sec && sec.embeds && sec.embeds[key] && sec.embeds[key].pin;
    return pin != null && /^\d{4,8}$/.test(String(pin)) ? String(pin).length : 0;
  } catch (e) { return 0; }
}
for (const [key, e] of Object.entries(embeds)) {
  if (PAGES[key] || !/^[a-z][a-z0-9-]{0,30}$/.test(key) || !e) continue;
  const pinLength = embedPin(key);
  PAGE_INFO[key] = { label: String(e.title || (PAGE_INFO[key] || {}).label || key), icon: e.icon || (key === "smarthome" ? "smarthome" : "embed") };
  PAGES[key] = () => [{
    module: "MMM-OpenSky-Embed",
    classes: `opensky-embed-${key}`,   // MMM-pages tells embed pages apart by this class
    position: "fullscreen_above",
    config: { key, title: PAGE_INFO[key].label, url: pinLength ? null : (e.url || null), locked: pinLength > 0, pinLength: pinLength || 4, zoom: Number(e.zoom) || 1 }
  }];
}

const pages = (Array.isArray(s.pages) && s.pages.length ? s.pages : ["home", "timer"]).filter((p) => {
  if (p === "meals" && !mealsOn) { console.error(`[OpenSky] the "meals" page needs meals.provider "local", "mealie" or "both" in ${settingsFile} — skipped`); return false; }
  if (PAGES[p]) return true;
  console.error(`[OpenSky] unknown page "${p}" in ${settingsFile} — skipped`);
  return false;
});
const pageModules = pages.map((p) => PAGES[p]());
// The sidebar's More button (from chelming/OpenSky, MIT): opensky.json → nav.more = [page keys]. Those pages leave the strip and
// open from a pop-up grid that also holds Sleep and Settings. Home always stays on the strip; unknown or switched-off pages are
// ignored; the order is the order of `pages`. Nothing in More = the strip as before.
const navMore = pages.filter((p) => p !== "home" && s.nav && Array.isArray(s.nav.more) && s.nav.more.map(String).includes(p));
const familyName = String((s.family && s.family.name) || "").trim();

const loc = s.location || {};
const units = locale.units === "metric" ? "metric" : "imperial";
const header = s.header || {};


// Modules shown on every page
const fixed = [
  { module: "MMM-OpenSky-Settings", config: {} },
  { module: "MMM-OpenSky-Setup", config: {} },
  ...(s.keyboard && s.keyboard.enabled === false ? [] : [{ module: "MMM-OpenSky-Keyboard", config: { layout: (s.keyboard && s.keyboard.layout) || "en" } }]),
  ...(familyLists.length ? [{ module: "MMM-OpenSky-Lists", config: { lists: familyLists, refreshMinutes: listSettings.refreshMinutes || 2 } }] : []),
  ...(calendarSources.length ? [{ module: "MMM-OpenSky-EventEditor", config: { editable: editableCalendars, servicePort, firstDayOfWeek: locale.firstDayOfWeek === 1 ? 1 : 0 } }] : []),
  ...(calendarSources.length ? [{ module: "MMM-OpenSky-Calendars", config: { sources: calendarSources } }] : []),
  ...(mealsOn ? [{ module: "MMM-OpenSky-Meals", config: { types: mealTypes, addToList: mealList, local: mealsLocal, mealie: mealsMealie } }] : []),
  {
    module: "MMM-OpenSky-Header",
    position: "top_bar",
    config: {
      title: familyName || "Our Family",
      profiles,
      time: { format12: locale.timeFormat !== 24, showSeconds: false, updateInterval: 1000 },
      weather: {
        provider: (s.weather && s.weather.provider) || "open-meteo",
        latitude: Number.isFinite(loc.latitude) ? loc.latitude : null,
        longitude: Number.isFinite(loc.longitude) ? loc.longitude : null,
        units, refreshMinutes: 15
      },
      countdown: {
        // US: built-in list (with Mother's Day, Halloween…); other countries: from the Holidays calendar
        holidays: header.holidays === "none" ? "none" : (!cal.holidays || cal.holidays === "US") ? "US" : (cal.holidays === "none" ? "none" : "calendar"),
        custom: Array.isArray(header.occasions) ? header.occasions : [],
        birthdays: header.birthdaysFromCalendar !== false
      },
      // game-day pills: header.sports is one team { league, team } or a list of them, each with a priority (1 = first);
      // sportsMax (default 2) is how many show at once when more of them play the same day
      sports: (Array.isArray(header.sports) ? header.sports : [header.sports])
        .filter((t) => t && typeof t === "object" && /^[A-Za-z0-9]{2,5}$/.test(String(t.team || "").trim()))
        .map((t, i) => ({ league: t.league || "nfl", team: String(t.team).trim().toUpperCase(), priority: Number.isFinite(Number(t.priority)) && t.priority !== "" && t.priority !== null ? Number(t.priority) : 100 + i }))
        .map((t, i) => ({ ...t, i })).sort((a, b) => a.priority - b.priority || a.i - b.i).map(({ i, ...t }) => t)
        .slice(0, 12),
      sportsMax: Number.isInteger(header.sportsMax) && header.sportsMax >= 1 && header.sportsMax <= 4 ? header.sportsMax : 2,
      // tracked flights' pills open the Flights page (lib/flights.js; none when that page is off)
      flightsPage: pages.indexOf("radar") >= 0 ? pages.indexOf("radar") : null
    }
  },
  {
    module: "MMM-OpenSky-Sidebar",
    position: "fullscreen_above",
    config: {
      pages: pages.map((key, index) => ({ key, index, label: (PAGE_INFO[key] || {}).label || key, icon: (PAGE_INFO[key] || {}).icon || key })),
      familyInitial: (familyName.replace(/^the\s+/i, "")[0] || "H").toUpperCase(),
      idleReturnMinutes: (s.sidebar && Number.isFinite(s.sidebar.idleReturnMinutes)) ? s.sidebar.idleReturnMinutes : 5,
      screenServiceUrl: (s.screen && s.screen.serviceUrl) || null,
      showSettings: true,
      more: navMore,
      accent: accentOf(s.look && s.look.accent),
      scale: (s.look && s.look.scale) || "auto"
    }
  }
];

let config = {
  address: process.env.OPENSKY_ADDRESS || "localhost",
  port: Number(process.env.OPENSKY_PORT) || 8080,
  basePath: "/",
  ipWhitelist: ["127.0.0.1", "::ffff:127.0.0.1", "::1"],
  language: locale.language || "en",
  locale: locale.locale || "en-US",
  timeFormat: locale.timeFormat === 24 ? 24 : 12,
  units,
  customCss: "css/opensky.css",
  // embed pages show web pages in a <webview> (it can show sites that refuse to be framed, like Home Assistant)
  electronOptions: { webPreferences: { webviewTag: true } },

  modules: [
    {
      module: "MMM-pages",
      config: {
        timings: { default: 0 },
        animationTime: 0,
        modules: pageModules.map((mods) => mods.map((m) => m.classes || m.module)),
        fixed: fixed.map((m) => m.module)
      }
    },
    ...fixed,
    ...pageModules.flat()
  ]
};

/*************** DO NOT EDIT THE LINE BELOW ***************/
if (typeof module !== "undefined") { module.exports = config; }
