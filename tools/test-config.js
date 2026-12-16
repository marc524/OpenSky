// Unit test for config/config.js (the settings → MagicMirror config builder): every setting reaches the right
// module, private things never appear in the built config (which MagicMirror serves to the network).
const fs = require("fs"), os = require("os"), path = require("path");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-cfg-"));
let passed = 0, failed = 0;
const ok = (n, c, i) => { c ? passed++ : failed++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };

function build(settings, secrets = {}) {
  fs.writeFileSync(path.join(tmp, "opensky.json"), JSON.stringify(settings));
  fs.writeFileSync(path.join(tmp, "secrets.json"), JSON.stringify(secrets));
  process.env.OPENSKY_SETTINGS = path.join(tmp, "opensky.json");
  process.env.OPENSKY_SECRETS = path.join(tmp, "secrets.json");
  global.root_path = path.join(__dirname, "..");
  const src = fs.readFileSync(path.join(__dirname, "..", "config", "config.js"), "utf8");
  const m = { exports: {} };
  new Function("module", "exports", "require", "__dirname", src)(m, m.exports, require, path.join(__dirname, "..", "config"));
  return m.exports;
}
const mod = (c, name) => c.modules.find((m) => m.module === name);
const errs = []; const origErr = console.error; console.error = (...a) => errs.push(a.join(" "));

const c = build({
  family: { name: "The Testers" }, locale: { timeFormat: 24, units: "metric", locale: "en-GB" },
  profiles: [{ name: "Mom", color: "pink" }, { name: " Zoe ", color: "#3b82f6" }, { name: "mom" }, { name: "Pic", photo: "data:image/jpeg;base64,AAAA" }, { name: "Bad", photo: "javascript:alert(1)" }, { name: "" }],
  pages: ["home", "calendar", "lists", "smarthome", "money", "wordgame", "timer", "nope"],
  calendar: { holidays: "GB", holidaysRegion: "GB-SCT", sources: [
    { name: "Family", type: "local", color: "blue" }, { name: "Shared", type: "caldav", color: "green" },
    { name: "Work", type: "google", calendarId: "primary" }, { name: "Club", type: "google", calendarId: "c@group.calendar.google.com", readOnly: true },
    { name: "Mom", profiles: ["mom", "Zoe", "Nobody"], colorFromProfile: true, color: "red" }, { name: "ZoeCal", profiles: ["zoe"], colorFromProfile: true, color: "red" }, { name: "ZoeOwn", profiles: ["zoe"], color: "red" }, { name: "Holidays", url: "https://x/evil.ics" }], service: { port: 5099 } },
  lists: { lists: [{ name: "Shopping", provider: "homeassistant", entity: "todo.shopping" }, { name: "Chores", profiles: ["Zoe"] }], columns: 3 },
  pickup: { trashDay: "monday", url: "secret" },
  embeds: { smarthome: { title: "Smart Home", url: "http://ha.local:8123" }, money: { title: "Money" } },
  wordgame: { source: "opensky", extraWords: ["emoji"] }, look: { accent: "teal" }, keyboard: { enabled: false }, header: {}
}, { embeds: { money: { url: "http://192.168.1.9/private", pin: "246810" } }, calendar: { sources: { Mom: "https://calendar.google.com/private-xyz/basic.ics" } } });
console.error = origErr;

const cals = mod(c, "MMM-OpenSky-Calendars").config.sources;
const byName = (n) => cals.find((s) => s.name === n);
ok("1 CalDAV source → the local calendar service on the chosen port", byName("Shared").url === "http://127.0.0.1:5099/Shared/calendar.ics");
ok("2 Google sources keep their calendarId; read-only kept", byName("Work").calendarId === "primary" && byName("Club").readOnly === true);
ok("3 holidays by country (+ region), no US Google feed; a user calendar can't take the name Holidays",
  byName("Holidays").type === "holidays" && byName("Holidays").country === "GB" && byName("Holidays").region === "GB-SCT" && cals.filter((s) => s.name === "Holidays").length === 1);
ok("4 a private pickup link → a pickup-role source with no url in the config", byName("Pickup").role === "pickup" && byName("Pickup").url === null);
const ed = mod(c, "MMM-OpenSky-EventEditor").config;
ok("5 editable: on-screen, CalDAV, Google (not the read-only one, not links); service port", JSON.stringify(ed.editable.map((e) => e.name)) === '["Family","Shared","Work"]' && ed.servicePort === 5099, ed.editable);
ok("6 lists: Home Assistant entity passed on; Lists page columns", mod(c, "MMM-OpenSky-Lists").config.lists[0].entity === "todo.shopping" && mod(c, "MMM-OpenSky-ListsPage").config.columns === 3);
const hdr = mod(c, "MMM-OpenSky-Header").config;
ok("8a profiles: trimmed, blank and repeated names dropped; the top bar gets name + color",
  JSON.stringify(hdr.profiles.slice(0, 2)) === '[{"name":"Mom","color":"pink"},{"name":"Zoe","color":"#3b82f6"}]', hdr.profiles);
ok("8b profile photos: an image data URL is kept, anything else dropped",
  hdr.profiles.length === 4 && hdr.profiles[2].photo === "data:image/jpeg;base64,AAAA" && !("photo" in hdr.profiles[3]), hdr.profiles);
ok("9a calendars and lists link to profiles by name (any case); unknown names dropped; unlinked → []",
  JSON.stringify(byName("Mom").profiles) === '["Mom","Zoe"]' && byName("Family").profiles.length === 0
  && JSON.stringify(mod(c, "MMM-OpenSky-Lists").config.lists[1].profiles) === '["Zoe"]', byName("Mom").profiles);
const ec = mod(c, "MMM-OpenSky-Home").config.eventColors;
ok("10a a calendar for one person can take their color (colorFromProfile), also over a per-calendar color; for two people, or without the flag, it keeps its own",
  byName("ZoeCal").color === "#3b82f6" && ec.calendars.ZoeCal === "#3b82f6" && byName("ZoeOwn").color === "red" && !("ZoeOwn" in ec.calendars) && byName("Mom").color === "red" && !("Mom" in ec.calendars),
  { zoe: byName("ZoeCal").color, own: byName("ZoeOwn").color, mom: byName("Mom").color, ec });
const pages = mod(c, "MMM-pages").config.modules;
ok("7 pages in order; embed pages told apart by class; an unknown page skipped with a message",
  JSON.stringify(pages) === JSON.stringify([["MMM-OpenSky-Home"], ["MMM-CalendarExt3", "MMM-OpenSky-Calendar"], ["MMM-OpenSky-ListsPage"], ["opensky-embed-smarthome"], ["opensky-embed-money"], ["MMM-OpenSky-Games", "MMM-OpenSky-WordGame", "MMM-OpenSky-Connections", "MMM-OpenSky-Strands", "MMM-OpenSky-Quartiles"], ["MMM-OpenSky-Timer"]]) && errs.some((e) => /unknown page "nope"/.test(e)), pages);
const money = c.modules.find((m) => m.classes === "opensky-embed-money").config;
ok("8 a PIN page: locked, PIN length only, no address", money.locked === true && money.pinLength === 6 && money.url === null);
ok("9 word game source + extra words; accent; keyboard off; 24 h / metric", mod(c, "MMM-OpenSky-WordGame").config.source === "opensky" && mod(c, "MMM-OpenSky-WordGame").config.extraWords[0] === "emoji" &&
  mod(c, "MMM-OpenSky-Sidebar").config.accent === "teal" && !mod(c, "MMM-OpenSky-Keyboard") && c.timeFormat === 24 && c.units === "metric");
ok("10 header countdown follows the country's holiday calendar", mod(c, "MMM-OpenSky-Header").config.countdown.holidays === "calendar");
const served = JSON.stringify(c);
ok("11 nothing private in the built config (served to the network)", !/private|246810|192\.168\.1\.9|xyz/.test(served));
ok("12 security basics: localhost only, webview on", c.address === "localhost" && c.ipWhitelist.includes("127.0.0.1") && c.electronOptions.webPreferences.webviewTag === true);
const d = build({});
ok("13 empty settings → a working default (home + timer, no crash)", JSON.stringify(mod(d, "MMM-pages").config.modules) === JSON.stringify([["MMM-OpenSky-Home"], ["MMM-OpenSky-Timer"]]));
ok("13b forecast lows: off by default, on with weather.showLow (#25)", mod(d, "MMM-OpenSky-Home").config.weatherLow === false && mod(build({ weather: { showLow: true } }), "MMM-OpenSky-Home").config.weatherLow === true);

// Event names come from anyone who can send an invitation: the month view (CX3 draws them as HTML) gets plain text,
// and a tapped event reads back exactly as it was named
const cx3 = mod(c, "MMM-CalendarExt3").config;
const evil = { title: `Party <img src=x onerror="alert(1)"> & 'cake'`, location: "<b>Gym</b>", description: "<script>x()</script>", startDate: "1", endDate: "2" };
const shown = cx3.eventTransformer(evil);
ok("14 month view: event title, place and notes can't carry HTML", !/[<>"']/.test(shown.title + shown.location + shown.description) && evil.title.startsWith("Party <img"),
  shown.title);
let calModule = null;
global.Module = { register: (n, o) => { calModule = o; } };
require(path.join(__dirname, "..", "modules", "MMM-OpenSky-Calendar", "MMM-OpenSky-Calendar.js"));
const back = calModule.eventFromElement.call(calModule, { dataset: { ...shown, startDate: "1", endDate: "2", fullDayEvent: "false" } });
ok("15 tapping that event gives back the real title, place and notes (the editor finds it by title)",
  back.title === evil.title && back.location === evil.location && back.description === evil.description, back.title);

// Odd but plausible hand edits give a working screen, never a crash (MagicMirror can't start without its config)
const timerOf = (cfg) => mod(cfg, "MMM-OpenSky-Timer").config.quickAddButtons.map((b) => b.seconds / 60).join(",");
let odd = null;
try {
  odd = [build(null), build({ family: { name: 1990 }, pages: ["timer", "cams"], timer: { quickAddMinutes: 10 }, embeds: { cams: { title: 7, url: "http://x" } } }),
    build({ pages: ["timer"], timer: { quickAddMinutes: ["5", "soon", -3] } })];
} catch (e) { odd = e.message; }
ok("16 odd settings (a null file, a number for the family name / a page name, one timer minute) → no crash", Array.isArray(odd) &&
  mod(odd[1], "MMM-OpenSky-Header").config.title === "1990" && timerOf(odd[1]) === "10" && timerOf(odd[2]) === "5" &&
  mod(odd[1], "MMM-OpenSky-Embed").config.title === "7", typeof odd === "string" ? odd : undefined);

// accent color: a palette name or any color code; the config, the Pi (lib/accent.js) and the screen + phone
// (OpenSkyAccent in opensky-client.js) follow the same rule
const accentIn = (v) => mod(build({ look: { accent: v } }), "MMM-OpenSky-Sidebar").config.accent;
const cases = [["teal", "teal"], [" Teal ", "teal"], ["#3B82F6", "#3b82f6"], ["#abc", "#aabbcc"], ["3b82f6", null], ["#12345", null],
  ["red;background:url(x)", null], ["#3b82f6\"><b>", null], ["", null], [7, null]];
const got = cases.map(([v]) => accentIn(v));
ok("17 accent: names and color codes (#rrggbb, #rgb, any case) reach the screen; anything else → peach (null)",
  got.every((g, i) => g === cases[i][1]), got);
const libAccent = require(path.join(__dirname, "..", "lib", "accent.js"));
global.window = {}; global.document = { addEventListener() {} };   // (just enough of a page for opensky-client.js)
require(path.join(__dirname, "..", "lib", "client", "opensky-client.js"));
const SA = global.window.OpenSkyAccent;
const same = cases.filter(([v]) => typeof v === "string").every(([v, want]) => libAccent.normalize(v) === want && SA.normalize(v) === want);
ok("18 the Pi's rule (lib/accent.js) and the screen/phone's (OpenSkyAccent) agree; a typed code may leave out the #; light colors are flagged",
  same && SA.code("3B82F6") === "#3b82f6" && SA.code("teal") === null && SA.hex("teal") === "#11998e" && SA.hex("peach") === "#e8663f" &&
  SA.light("#fff4cc") && SA.light("#ffffff") && !SA.light("#e8663f") && !SA.light("#1d4ed8"));
delete global.window; delete global.document;

// the photo screensaver: 3 minutes unless set; 0 = off; nonsense → 3; capped at 4 hours
const saverIn = (v) => mod(build(v === undefined ? {} : { screensaver: { minutes: v } }), "MMM-OpenSky-Home").config.screensaverMinutes;
ok("20 screensaver minutes reach the Home module (3 by default, 0 = off, nonsense → 3, at most 240)",
  saverIn(undefined) === 3 && saverIn(10) === 10 && saverIn(0) === 0 && saverIn("x") === 3 && saverIn(-5) === 3 && saverIn(9999) === 240, [saverIn(undefined), saverIn(10), saverIn(0), saverIn("x"), saverIn(-5), saverIn(9999)]);

// Flickr: the chosen albums' ids and titles reach the Home module; the key and the sign-in never do
const fl = mod(build({ photos: { provider: "flickr", albums: [{ id: "72157001", title: "Beach" }, "72157002", { id: "x/../y" }] } },
  { photos: { flickr: { apiKey: "flk-key-testers", apiSecret: "flk-sec-testers", token: "flk-tok-testers", tokenSecret: "flk-ts-testers" } } }), "MMM-OpenSky-Home").config.photos;
ok("19 Flickr: album ids reach the photo card (anything else dropped); the key and tokens stay out of the config",
  fl.provider === "flickr" && JSON.stringify(fl.albums) === '[{"id":"72157001","title":"Beach"},{"id":"72157002","title":""}]' && !/flk-/.test(JSON.stringify(build({ photos: { provider: "flickr" } }, { photos: { flickr: { token: "flk-tok-testers" } } }))), fl.albums);


// the Weather page: a page like the others (its place in the sidebar = its place in pages), with the cloud icon
const wx = build({ pages: ["home", "weather", "timer"] });
const wxTile = mod(wx, "MMM-OpenSky-Sidebar").config.pages.find((p) => p.key === "weather");
ok("21 Weather page: its module on page 2 and the sidebar button 2nd, labelled Weather with the cloud icon",
  JSON.stringify(mod(wx, "MMM-pages").config.modules) === JSON.stringify([["MMM-OpenSky-Home"], ["MMM-OpenSky-Weather"], ["MMM-OpenSky-Timer"]]) &&
  wxTile && wxTile.index === 1 && wxTile.label === "Weather" && wxTile.icon === "cloud", wxTile);

// Countdowns: one list (opensky.json → countdowns) for Home's card and the page; config.js cleans it like lib/countdowns.js
const cdSettings = { pages: ["home", "countdowns"], countdowns: { keepDays: 3, items: [
  { id: "trip01", title: " Beach trip ", date: "2027-07-04", color: "teal", photo: true },
  { id: "bday01", title: "Tess Tester", date: "2016-02-29", yearly: true, home: false },
  { id: "../x", title: "Bad", date: "2027-01-01" }, { id: "bad002", title: "Bad date", date: "2027-02-30" }] } };
const cdc = build(cdSettings);
const cdHome = mod(cdc, "MMM-OpenSky-Home").config.countdowns, cdPage = mod(cdc, "MMM-OpenSky-CountdownsPage");
const cdTile = mod(cdc, "MMM-OpenSky-Sidebar").config.pages.find((p) => p.key === "countdowns");
ok("22 Countdowns: Home gets the list, keepDays and the page's index; the page its module and gift icon",
  cdHome.page === 1 && cdHome.keepDays === 3 && cdPage && JSON.stringify(cdPage.config.items) === JSON.stringify(cdHome.items) && cdTile && cdTile.icon === "countdowns", cdHome);
ok("23 config.js cleans the list exactly like lib/countdowns.js (bad ids and dates dropped)",
  JSON.stringify(cdHome.items) === JSON.stringify(require("../lib/countdowns.js").clean(cdSettings).items) && cdHome.items.length === 2 && cdHome.items[0].title === "Beach trip", cdHome.items);
ok("24 without the page: no See all target, no page module", (() => { const c = build({ pages: ["home"], countdowns: cdSettings.countdowns }); return mod(c, "MMM-OpenSky-Home").config.countdowns.page === null && !mod(c, "MMM-OpenSky-CountdownsPage"); })());

// Meals (from chelming/OpenSky): on this screen, Mealie or both; the page, "Dinner tonight", the calendar, Mealie lists
const ml = build({ pages: ["home", "meals"], meals: { provider: "local", types: ["dinner", "lunch", "snack"] } });
ok("25 Meals on this screen: the Meals module (local), the page editable, Dinner tonight on Home with See week",
  mod(ml, "MMM-OpenSky-Meals").config.local === true && mod(ml, "MMM-OpenSky-Meals").config.mealie === false && mod(ml, "MMM-OpenSky-MealsPage").config.editable === true
  && JSON.stringify(mod(ml, "MMM-OpenSky-Meals").config.types) === '["dinner","lunch"]' && mod(ml, "MMM-OpenSky-Home").config.tonight === true && mod(ml, "MMM-OpenSky-Home").config.mealsPage === 1
  && mod(ml, "MMM-OpenSky-Sidebar").config.pages.find((p) => p.key === "meals").icon === "food");
const mOff = build({ pages: ["home", "meals"] });
ok("26 no meal plan: the Meals page is skipped, no Meals module, no Dinner tonight",
  !mod(mOff, "MMM-OpenSky-MealsPage") && !mod(mOff, "MMM-OpenSky-Meals") && mod(mOff, "MMM-OpenSky-Home").config.tonight === false);
const mb = build({ pages: ["home"], calendar: { sources: [{ name: "Meals", url: "https://example.com/x.ics" }, { name: "Mom", url: "https://example.com/m.ics" }] },
  meals: { provider: "both", calendar: true, calendarColor: "green", home: false, addToList: { id: "aaaaaaaa-1111", name: "Groceries" } },
  lists: { lists: [{ name: "Store", provider: "mealie", shoppingList: "Groceries", shoppingListId: "bbbbbbbb-2222" }] } },
  { mealie: { url: "http://mealie.testers.lan:9925", token: "mealie-tok-testers" } });
const mbSrc = mod(mb, "MMM-OpenSky-Calendars").config.sources;
ok("27 both + calendar: on-device Meals and Meals (Mealie) sources (a calendar of the user's named Meals is dropped); Dinner tonight off",
  mbSrc.map((c) => `${c.name}:${c.type || "link"}`).join() === "Mom:link,Meals:localmeals,Meals (Mealie):mealie" && mbSrc[1].color === "green"
  && mod(mb, "MMM-OpenSky-Home").config.tonight === false && mod(mb, "MMM-OpenSky-Meals").config.addToList.name === "Groceries", mbSrc);
ok("28 a Mealie shopping list keeps its list id; Mealie's address and token never reach the config",
  mod(mb, "MMM-OpenSky-Lists").config.lists[0].provider === "mealie" && mod(mb, "MMM-OpenSky-Lists").config.lists[0].shoppingListId === "bbbbbbbb-2222"
  && !/mealie-tok-testers|testers\.lan/.test(JSON.stringify(mb)));

// The sidebar's More (from chelming/OpenSky): nav.more → the Sidebar's `more`, in the order of pages
const nv = mod(build({ pages: ["home", "lists", "timer", "countdowns"], nav: { more: ["countdowns", "home", "timer", "weather", "nope"] } }), "MMM-OpenSky-Sidebar").config;
ok("29 More: only pages that are on (not Home, not unknown or switched off), in the order of pages; no nav → empty",
  JSON.stringify(nv.more) === '["timer","countdowns"]' && nv.pages.length === 4 && JSON.stringify(mod(build({ pages: ["home", "timer"] }), "MMM-OpenSky-Sidebar").config.more) === "[]", nv.more);

// Chores: the page gets the people (profiles) and the first day of the week; the parent PIN never reaches the config
const ch = build({ pages: ["home", "chores"], locale: { firstDayOfWeek: 1 }, profiles: [{ name: "Tess", color: "pink" }, { name: "Toby" }] }, { chores: { pin: "97531" } });
const chm = mod(ch, "MMM-OpenSky-Chores");
ok("30 Chores page: its module with the people and Monday weeks; the PIN isn't in the config",
  !!chm && chm.config.people.map((p) => p.name).join() === "Tess,Toby" && chm.config.firstDayOfWeek === 1 && !/97531/.test(JSON.stringify(ch)), chm && chm.config);

// Home: which lists show there ("Show on Home" off → home: false), and the people for the picked person's chores
const hl = build({ pages: ["home", "lists"], profiles: [{ name: "Tess", color: "pink" }], lists: { lists: [{ name: "Groceries" }, { name: "Garage", home: false }, { name: "Tess", home: true, personHome: false }, { name: "Tess's", profiles: ["Tess"], home: false }] } });
const hlLists = mod(hl, "MMM-OpenSky-Lists").config.lists;
ok("31 Home lists: Show on Home off → home: false, Show on their Home off → personHome: false; the others say nothing; Home gets the people",
  hlLists.map((l) => `${l.name}:${l.home === false ? "off" : "on"}/${l.personHome === false ? "off" : "on"}`).join() === "Groceries:on/on,Garage:off/on,Tess:on/off,Tess's:off/on"
  && !("home" in hlLists[2]) && !("personHome" in hlLists[3])
  && mod(hl, "MMM-OpenSky-Home").config.people.map((p) => p.name).join() === "Tess", hlLists);

// Cameras: a page after Weather, labelled Cameras with the video camera icon; the NAS login stays in secrets.json
const cam = build({ pages: ["home", "weather", "surveillance", "timer"] }, { cameras: { url: "http://192.0.2.7:5000", user: "testers-cam", password: "cam-pw-97531" } });
const camTile = mod(cam, "MMM-OpenSky-Sidebar").config.pages.find((p) => p.key === "surveillance");
ok("32 Cameras page: its module on page 3, the button labelled Cameras with the video camera icon, and no NAS address or login in the config",
  JSON.stringify(mod(cam, "MMM-pages").config.modules[2]) === '["MMM-OpenSky-Surveillance"]' && camTile && camTile.index === 2 && camTile.label === "Cameras" && camTile.icon === "video"
  && !/192\.0\.2\.7|testers-cam|cam-pw/.test(JSON.stringify(cam)), camTile);

// Reminders: a page with the people and the first day of the week, labelled Reminders with the bell; the PIN stays out
const rm = build({ pages: ["home", "chores", "reminders"], locale: { firstDayOfWeek: 1 }, profiles: [{ name: "Tess", color: "pink" }, { name: "Toby" }] }, { chores: { pin: "97531" } });
const rmm = mod(rm, "MMM-OpenSky-Reminders"), rmTile = mod(rm, "MMM-OpenSky-Sidebar").config.pages.find((p) => p.key === "reminders");
ok("33 Reminders page: its module on page 3 with the people and Monday weeks, the button labelled Reminders with the bell; no PIN in the config",
  !!rmm && JSON.stringify(mod(rm, "MMM-pages").config.modules[2]) === '["MMM-OpenSky-Reminders"]' && rmm.config.people.map((p) => p.name).join() === "Tess,Toby"
  && rmm.config.firstDayOfWeek === 1 && rmTile && rmTile.label === "Reminders" && rmTile.icon === "bell" && !/97531/.test(JSON.stringify(rm)), rmm && rmm.config);

// Verse of the day: Home gets { version } only with verse.home on (odd versions → NIV); off or missing → null
const vh = (v) => mod(build({ pages: ["home"], verse: v }), "MMM-OpenSky-Home").config.verse;
ok("34 Verse of the day: on → Home gets the version (ESV, an odd one → NIV); off or not set → no card",
  JSON.stringify(vh({ home: true, version: "esv" })) === '{"version":"ESV"}' && JSON.stringify(vh({ home: true, version: "<x>" })) === '{"version":"NIV"}'
  && vh({ home: false, version: "ESV" }) === null && vh(undefined) === null, [vh({ home: true, version: "esv" })]);

// Sports: one team (the old way) still works; a list is sorted by priority (no priority → after, in their order);
// empty or odd team codes are dropped; sportsMax 2 unless 1–4 is set
const sp = (sports, max) => mod(build({ pages: ["home"], header: { sports, ...(max !== undefined ? { sportsMax: max } : {}) } }), "MMM-OpenSky-Header").config;
const spList = sp([{ league: "nfl", team: "chi" }, { league: "mlb", team: "CHW", priority: 2 }, { league: "mlb", team: "CHC", priority: 1 }, { league: "nba", team: "" }, { league: "nhl", team: "<x>" }]);
ok("35 sports: a list sorted by priority (CHC, CHW, then the Bears without one), empty and odd codes dropped, 2 at a time; one team still works; none → []",
  spList.sports.map((t) => `${t.league}:${t.team}`).join() === "mlb:CHC,mlb:CHW,nfl:CHI" && spList.sportsMax === 2
  && JSON.stringify(sp({ league: "nfl", team: "NE" }).sports) === '[{"league":"nfl","team":"NE","priority":100}]'
  && JSON.stringify(sp({ league: "nfl", team: "" }).sports) === "[]" && sp(undefined).sports.length === 0
  && sp([{ team: "GB" }], 3).sportsMax === 3 && sp([{ team: "GB" }], 9).sportsMax === 2 && sp([{ team: "GB" }]).sports[0].league === "nfl", spList);

// Radar: a page after Cameras, labelled Flights with the plane; centered on the weather's town; rangeMiles from radar.rangeMiles
const rd = build({ pages: ["home", "weather", "radar"], location: { name: "Testville, Ohio", latitude: 40.5, longitude: -82.25 }, radar: { rangeMiles: 40 } });
const rdm = mod(rd, "MMM-OpenSky-Radar"), rdTile = mod(rd, "MMM-OpenSky-Sidebar").config.pages.find((p) => p.key === "radar");
const rdNone = mod(build({ pages: ["home", "radar"], radar: { rangeMiles: 900 } }), "MMM-OpenSky-Radar");
ok("36 Flights page (key radar): its module on page 3 with the town's latitude/longitude and name, 40 miles; the button labelled Flights with the plane; no town → null, a range out of 1–250 → 25",
  JSON.stringify(mod(rd, "MMM-pages").config.modules[2]) === '["MMM-OpenSky-Radar"]' && rdTile && rdTile.label === "Flights" && rdTile.icon === "plane"
  && rdm.config.latitude === 40.5 && rdm.config.longitude === -82.25 && rdm.config.locationLabel === "Testville, Ohio" && rdm.config.rangeMiles === 40
  && rdNone.config.latitude === null && rdNone.config.longitude === null && rdNone.config.rangeMiles === 25, rdm);

// Tracked flights (lib/flights.js): the top bar's flight pills open the Flights page; with that page off they open nothing
ok("37 flight pills: the header knows the Flights page's index (2 here), null without that page",
  mod(rd, "MMM-OpenSky-Header").config.flightsPage === 2 && mod(build({ pages: ["home"] }), "MMM-OpenSky-Header").config.flightsPage === null,
  mod(rd, "MMM-OpenSky-Header").config.flightsPage);

// Night Sky (key planetarium): a page with the town's place; it turns unless planetarium.rotate is false
const pl = build({ pages: ["home", "radar", "planetarium"], location: { name: "Testville, Ohio", latitude: 40.5, longitude: -82.25 } });
const plm = mod(pl, "MMM-OpenSky-Planetarium"), plTile = mod(pl, "MMM-OpenSky-Sidebar").config.pages.find((p) => p.key === "planetarium");
const plStill = mod(build({ pages: ["home", "planetarium"], planetarium: { rotate: false } }), "MMM-OpenSky-Planetarium");
ok("38 Night Sky page (key planetarium): its module on page 3 with the town's latitude/longitude and name, turning; the button labelled Night Sky with the sky icon; no town → null; rotate: false → still",
  JSON.stringify(mod(pl, "MMM-pages").config.modules[2]) === '["MMM-OpenSky-Planetarium"]' && plTile && plTile.label === "Night Sky" && plTile.icon === "sky"
  && plm.config.latitude === 40.5 && plm.config.longitude === -82.25 && plm.config.locationLabel === "Testville, Ohio" && plm.config.rotate === true
  && plStill.config.latitude === null && plStill.config.rotate === false, plm);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`SUMMARY pass=${passed} fail=${failed}`);
