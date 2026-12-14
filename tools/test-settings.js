// Unit test for the Settings node helper (modules/MMM-OpenSky-Settings/node_helper.js): a screen left off by a
// stopped run comes back on, and changes made on the screen never wipe a settings file
// that has a typo in it. Fictional "Testers" family, fake secrets. OPENSKY_DRY_RUN=1.
const fs = require("fs"), os = require("os"), path = require("path"), Module = require("module");
const REPO = path.join(__dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-settings-"));
fs.mkdirSync(path.join(tmp, "mm", "modules"), { recursive: true });
fs.symlinkSync(path.join(REPO, "lib"), path.join(tmp, "mm", "modules", "opensky-lib"));
global.root_path = path.join(tmp, "mm");
process.env.OPENSKY_DRY_RUN = "1";
process.env.OPENSKY_SETTINGS = path.join(tmp, "opensky.json");
process.env.OPENSKY_SECRETS = path.join(tmp, "secrets.json");
process.env.OPENSKY_SCREEN_STATE = path.join(tmp, "screen-off.json");
const logs = []; const origLog = console.log; console.log = (...a) => { logs.push(a.join(" ")); origLog(...a); };
const sent = [];
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (req, ...a) { return req === "node_helper" ? path.join(tmp, "nh.js") : origResolve.call(this, req, ...a); };
fs.writeFileSync(path.join(tmp, "nh.js"), "module.exports = { create: (o) => Object.assign({ sendSocketNotification(n, p) { global.__sent.push([n, p]); } }, o) };");
global.__sent = sent;

let passed = 0, failed = 0;
const ok = (n, c, i) => { c ? passed++ : failed++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
const read = (f) => fs.readFileSync(f, "utf8");
const notice = () => (sent.filter(([n]) => n === "OS_SET_NOTICE").pop() || [])[1];

(async () => {
  const goodSettings = JSON.stringify({ family: { name: "The Testers" }, pages: ["home", "timer"] });
  fs.writeFileSync(process.env.OPENSKY_SETTINGS, goodSettings);
  // the last run turned the screen's signal off and stopped before turning it on (a crash, an update…)
  fs.writeFileSync(process.env.OPENSKY_SCREEN_STATE, JSON.stringify({ method: "output", outputs: ["HDMI-A-1"], backlight: null }));
  const h = require(path.join(REPO, "modules", "MMM-OpenSky-Settings", "node_helper.js"));
  h.start();
  await h.ready;
  ok("1 a screen left off by the last run is turned back on at start",
    logs.some((l) => l.includes("wlr-randr --output HDMI-A-1 --on")) && !fs.existsSync(process.env.OPENSKY_SCREEN_STATE));
  const screen = require(path.join(REPO, "lib", "screen.js"));
  await screen.off("backlight", { outputs: [], backlight: "/sys/class/backlight/test/bl_power" });
  const kept = fs.existsSync(process.env.OPENSKY_SCREEN_STATE);
  await screen.on("backlight", { outputs: [], backlight: "/sys/class/backlight/test/bl_power" });
  ok("2 turning the screen off is remembered until it's on again", kept && !fs.existsSync(process.env.OPENSKY_SCREEN_STATE));

  // 3-4 a damaged secrets.json (a typo from editing it by hand) is never replaced by just the new web page
  const damaged = '{ "google": { "refreshToken": "rt-testers" }, "embeds": { } ';
  fs.writeFileSync(process.env.OPENSKY_SECRETS, damaged);
  await h.socketNotificationReceived("OS_SET_PREFS_SAVE", { patch: { webPage: { title: "Cameras", url: "http://192.168.1.50", pin: "2468" } } });
  ok("3 add a locked web page with a damaged secrets.json → refused, nothing lost", read(process.env.OPENSKY_SECRETS) === damaged && read(process.env.OPENSKY_SETTINGS) === goodSettings, notice());
  fs.writeFileSync(process.env.OPENSKY_SECRETS, JSON.stringify({ google: { refreshToken: "rt-testers" } }));
  await h.socketNotificationReceived("OS_SET_PREFS_SAVE", { patch: { webPage: { title: "Cameras", url: "http://192.168.1.50", pin: "2468" } } });
  const sec = JSON.parse(read(process.env.OPENSKY_SECRETS));
  ok("4 a good secrets.json: the page's address + PIN added, the Google sign-in kept",
    sec.google.refreshToken === "rt-testers" && sec.embeds.cameras.pin === "2468" && !read(process.env.OPENSKY_SETTINGS).includes("192.168.1.50"));

  // 5-6 a damaged opensky.json is never replaced by just the one setting changed on the screen
  const damagedSettings = '{ "family": { "name": "The Testers" }, "pages": ["home", "cameras", "timer"], "look": { "accent": "teal" }, }';
  fs.writeFileSync(process.env.OPENSKY_SETTINGS, damagedSettings);
  await h.socketNotificationReceived("OS_SET_PREFS_SAVE", { patch: { accent: "green" } });
  ok("5 change the accent with a damaged opensky.json → refused, the file is untouched",
    read(process.env.OPENSKY_SETTINGS) === damagedSettings && /mistake/.test((notice() || {}).message || ""), notice());
  fs.writeFileSync(process.env.OPENSKY_SETTINGS, damagedSettings.replace(", }", " }"));
  await h.socketNotificationReceived("OS_SET_PREFS_SAVE", { patch: { accent: "green" } });
  const now = JSON.parse(read(process.env.OPENSKY_SETTINGS));
  ok("6 fixed → the change is saved and everything else kept", now.look.accent === "green" && now.family.name === "The Testers" && now.pages.length === 3);

  // 7-9 the photo screensaver's minutes: 3 until changed, saved without a restart, nonsense refused
  sent.length = 0;
  await h.socketNotificationReceived("OS_SET_PREFS", {});
  const prefs = () => (sent.filter(([n]) => n === "OS_SET_PREFS").pop() || [])[1] || {};
  ok("7 screensaver: after 3 minutes until it's changed", prefs().prefs && prefs().prefs.screensaver === 3, prefs().prefs);
  sent.length = 0;
  await h.socketNotificationReceived("OS_SET_PREFS_SAVE", { patch: { screensaver: 10 } });
  ok("8 screensaver set to 10 minutes: saved, everything else kept, no restart asked for",
    JSON.parse(read(process.env.OPENSKY_SETTINGS)).screensaver.minutes === 10 && JSON.parse(read(process.env.OPENSKY_SETTINGS)).look.accent === "green" && prefs().prefs.screensaver === 10 && !prefs().restartNeeded, prefs().restartNeeded);
  await h.socketNotificationReceived("OS_SET_PREFS_SAVE", { patch: { screensaver: "soon" } });
  ok("9 screensaver set to nonsense → refused, the 10 minutes kept", JSON.parse(read(process.env.OPENSKY_SETTINGS)).screensaver.minutes === 10 && /0–240/.test((notice() || {}).message || ""), notice());

  // 10-13 the Weather page's other cities (Settings → Weather): added, moved, removed, without a restart
  const S = () => JSON.parse(read(process.env.OPENSKY_SETTINGS));
  const portland = { name: "Portland", region: "Oregon", country: "United States", countryCode: "US", latitude: 45.5234, longitude: -122.6762 };
  const rome = { name: "Rome", region: "Lazio", country: "Italy", countryCode: "IT", latitude: 41.8919, longitude: 12.5113 };
  sent.length = 0;
  await h.socketNotificationReceived("OS_SET_PREFS_SAVE", { patch: { city: { add: portland } } });
  await h.socketNotificationReceived("OS_SET_PREFS_SAVE", { patch: { city: { add: rome } } });
  ok("10 two cities added: saved in opensky.json → weather.cities, listed as \"Portland, OR\" / \"Rome, Italy\", no restart, the page told to refresh",
    S().weather.cities.length === 2 && S().look.accent === "green" && JSON.stringify(prefs().cities.map((c) => c.title)) === '["Portland, OR","Rome, Italy"]' && prefs().citiesChanged && !prefs().restartNeeded, prefs().cities);
  await h.socketNotificationReceived("OS_SET_PREFS_SAVE", { patch: { city: { add: { ...portland, latitude: 45.524 } } } });
  ok("11 the same place again → refused, the list unchanged", S().weather.cities.length === 2 && /already/.test((notice() || {}).message || ""), notice());
  await h.socketNotificationReceived("OS_SET_PREFS_SAVE", { patch: { city: { move: 1, by: -1 } } });
  ok("12 Rome moved up → first", S().weather.cities[0].name === "Rome" && S().weather.cities[1].name === "Portland", S().weather.cities.map((c) => c.name));
  await h.socketNotificationReceived("OS_SET_PREFS_SAVE", { patch: { city: { remove: 0, name: "Portland" } } });
  ok("13 a remove whose name doesn't match its place removes the named city (Portland), not the first (Rome)",
    S().weather.cities.length === 1 && S().weather.cities[0].name === "Rome", S().weather.cities.map((c) => c.name));

  // 14-15 the sidebar's More (opensky.json → nav.more): pages in, Home never, a restart asked for; emptied → no nav left
  sent.length = 0;
  await h.socketNotificationReceived("OS_SET_PREFS_SAVE", { patch: { more: ["timer", "home", "countdowns", "timer", "../x"] } });
  ok("14 More: Timer and Countdowns saved in nav.more (Home, repeats and bad keys dropped), restart asked for, sent back",
    JSON.stringify(S().nav) === '{"more":["timer","countdowns"]}' && prefs().restartNeeded === true && Array.isArray(prefs().more) && S().weather.cities.length === 1, { nav: S().nav, more: prefs().more });
  await h.socketNotificationReceived("OS_SET_PREFS_SAVE", { patch: { more: [] } });
  ok("15 nothing in More → nav removed from opensky.json", !("nav" in S()), S().nav);

  // 16-17 the Verse of the day card: off until switched on (then NIV), a version from the list; others refused
  sent.length = 0;
  await h.socketNotificationReceived("OS_SET_PREFS", {});
  const verseOff = prefs().prefs && prefs().prefs.verse === false && prefs().prefs.verseVersion === "NIV" && prefs().prefs.verseVersions.includes("ESV");
  sent.length = 0;
  await h.socketNotificationReceived("OS_SET_PREFS_SAVE", { patch: { verse: true } });
  await h.socketNotificationReceived("OS_SET_PREFS_SAVE", { patch: { verseVersion: "ESV" } });
  ok("16 verse: off at first; switched on and ESV chosen → saved, restart asked for",
    verseOff && JSON.stringify(S().verse) === '{"home":true,"version":"ESV"}' && prefs().restartNeeded === true && prefs().prefs.verse === true, S().verse);
  sent.length = 0;
  await h.socketNotificationReceived("OS_SET_PREFS_SAVE", { patch: { verseVersion: "<b>" } });
  ok("17 a version not in the list is refused, the saved one kept", S().verse.version === "ESV" && notice() && notice().type === "error", notice());

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`SUMMARY pass=${passed} fail=${failed}`);
  process.exit(failed ? 1 : 0);
})();
