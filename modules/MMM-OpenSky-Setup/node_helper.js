/* MMM-OpenSky-Setup node helper — set OpenSky up from a phone.
 *
 * Runs a small web server on the Pi's network address (port 8090, opensky.json → setup.port) ONLY while setup is
 * open on the screen (or a paired phone is still busy with it); it stops by itself after 30 quiet minutes. The phone pairs with the 6-digit code shown on the
 * screen (good for 10 minutes; 5 wrong tries → a 1-minute pause) and gets a session cookie that dies with the server.
 *   - opensky.json is read and written whole (a copy of the previous one is kept as opensky.json.bak).
 *   - secrets.json is WRITE-ONLY from the phone: it learns which secrets are set, never their values.
 *   - "Done" restarts OpenSky (when it runs as the opensky service) so the screen shows the new settings.
 * OPENSKY_DRY_RUN=1 (tests): nothing is restarted.
 *
 * Screen ↔ helper:  OS_SETUP_INIT → OS_SETUP_WELCOME {show}   OS_SETUP_START → OS_SETUP_READY {urls, code, expiresAt}
 *   OS_SETUP_NEWCODE → OS_SETUP_READY   OS_SETUP_STOP   → events OS_SETUP_PAIRED, OS_SETUP_SAVED, OS_SETUP_STOPPED {reason}
 * Phone ↔ server (JSON; POSTs need the header "X-OpenSky: 1"):
 *   POST /api/pair {code} · GET /api/state · POST /api/save {settings, secrets} · GET /api/geocode?q= · POST /api/done
 *   Google Calendar sign-in: GET /api/google · POST /api/google/start {clientId?, clientSecret?} → {url}
 *     · POST /api/google/finish {address} → {calendars} · GET /api/google/calendars
 *   Flickr sign-in (photos): GET /api/flickr → {keySet, signedIn, username} · POST /api/flickr/start {apiKey?, apiSecret?}
 *     → {url} · POST /api/flickr/finish {code} → {username, albums} · GET /api/flickr/albums → {albums}
 *     · POST /api/flickr/signout   (key, secret and tokens stay in secrets.json → photos.flickr; the phone never sees them)
 *   GET /api/music/speakers → {speakers: [{id, name, state}]} (Home Assistant media players, for the Music page)
 *   Photos in the Pi's folder: GET /api/photos → {folder, photos: [{id, name, size}]} · GET /api/photos/<id> (the image)
 *     · POST /api/photos?name= (the raw image as the body) · POST /api/photos/delete {id}
 *   Mealie (meals, shopping lists): GET /api/mealie → {set, url} · POST /api/mealie/connect {url?, token?} → {shoppingLists, url}
 *   Cameras (Synology Surveillance Station): GET /api/cameras → {set, url, user} · POST /api/cameras/connect {url?, user?, password?}
 *     → {cameras: [{id, name, enabled}], url, user} (empty fields = the saved ones; new ones are saved when they work)
 *     (new address/token are checked and saved when they work; empty = the saved ones; the token never comes back)
 *   Countdown photos (lib/countdowns.js): POST /api/countdowns/photo?id=<countdown id> (the raw image as the body, or &from=
 *     <photo library id>) · POST /api/countdowns/photo/delete {id} · GET /api/countdowns/photo/<id>. The countdown itself is
 *     saved with the rest of opensky.json.
 *   Tracked flights (lib/flights.js, FlightAware): GET /api/flights → {keySet, flights, usage} · POST /api/flights/add
 *     {ident, date, label} · POST /api/flights/remove {id} (right away, not with Save; the key itself is saved with Save as
 *     secrets.json → flightaware.apiKey)
 *   GET /api/backup[?secrets=1] (a download: settings + on-device data, passwords only when asked) · POST /api/restore {backup}
 */
const NodeHelper = require("node_helper");
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");
const google = require(path.join(global.root_path || process.cwd(), "modules", "opensky-lib", "google-calendar.js"));
const flickr = require(path.join(global.root_path || process.cwd(), "modules", "opensky-lib", "flickr.js"));
const backup = require(path.join(global.root_path || process.cwd(), "modules", "opensky-lib", "backup.js"));
const photos = require(path.join(global.root_path || process.cwd(), "modules", "opensky-lib", "photos.js"));
const countdowns = require(path.join(global.root_path || process.cwd(), "modules", "opensky-lib", "countdowns.js"));
const mealie = require(path.join(global.root_path || process.cwd(), "modules", "opensky-lib", "mealie.js"));
const synology = require(path.join(global.root_path || process.cwd(), "modules", "opensky-lib", "synology.js"));
const chores = require(path.join(global.root_path || process.cwd(), "modules", "opensky-lib", "chores.js"));
const reminders = require(path.join(global.root_path || process.cwd(), "modules", "opensky-lib", "reminders.js"));
const music = require(path.join(global.root_path || process.cwd(), "modules", "opensky-lib", "music.js"));
const flights = require(path.join(global.root_path || process.cwd(), "modules", "opensky-lib", "flights.js"));

const DRY = process.env.OPENSKY_DRY_RUN === "1";
const MM_CONFIG = path.join(global.root_path || process.cwd(), "config");
const SETTINGS = process.env.OPENSKY_SETTINGS || path.join(MM_CONFIG, "opensky.json");
const SECRETS = process.env.OPENSKY_SECRETS || path.join(path.dirname(SETTINGS), "secrets.json");
const WELCOMED = process.env.OPENSKY_WELCOME_FILE || path.join(path.dirname(SETTINGS), ".welcomed");
const EXAMPLE = path.join(__dirname, "..", "..", "config", "opensky.example.json");
const PHONE = path.join(__dirname, "phone");
const STATIC = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/app.css": ["app.css", "text/css; charset=utf-8"],
  "/opensky-client.js": [path.join("..", "..", "..", "lib", "client", "opensky-client.js"), "text/javascript; charset=utf-8"],
  "/icon.png": [path.join("..", "..", "..", "lib", "client", "assets", "opensky-icon.png"), "image/png"],
  "/apple-touch-icon.png": [path.join("..", "..", "..", "lib", "client", "assets", "opensky-touch-icon.png"), "image/png"]
};
const CODE_MINUTES = 10, IDLE_MINUTES = 30;
// secrets the phone may set (dotted paths under these)
const SECRET_ROOTS = ["weather.openweathermap.", "lists.todoist.", "homeassistant.", "mealie.", "photos.immich.", "calendar.sources.", "calendar.caldav.", "embeds.", "chores.", "cameras.", "flightaware."];

// the Music add-on's speakers, installed by `opensky addon music` (tests: OPENSKY_MUSIC_INSTALLED=spotify,airplay)
function musicInstalled() {
  if (process.env.OPENSKY_MUSIC_INSTALLED != null) { const on = process.env.OPENSKY_MUSIC_INSTALLED.split(","); return { spotify: on.includes("spotify"), airplay: on.includes("airplay") }; }
  const units = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "systemd", "user");
  return { spotify: fs.existsSync(path.join(units, "opensky-spotify.service")), airplay: fs.existsSync(path.join(units, "opensky-airplay.service")) };
}
const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return fallback; } };
// secrets.json before a change: a damaged file (a typo from editing it by hand) is never replaced, or every other
// password in it would be lost
function secretsForChange() {
  try { return JSON.parse(fs.readFileSync(SECRETS, "utf8")); } catch (e) {
    if (e.code === "ENOENT") return {};
    throw Object.assign(new Error("secrets.json on the Pi has a mistake, so nothing was saved — fix it first (opensky check shows where)"), { status: 409 });
  }
}
function writeJson(file, data, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2) + "\n", mode ? { mode } : undefined);
  fs.renameSync(`${file}.tmp`, file);
  if (mode) fs.chmodSync(file, mode);
}

// Secrets that are only an address, not a credential: the phone page shows these instead of hiding them. An address
// that carries a login or a key (http://user:password@…, ?token=…) stays hidden like any other secret.
function shownSecrets(obj) {
  const u = obj && obj.homeassistant && obj.homeassistant.url;
  return typeof u === "string" && u && !/[@?#]/.test(u) ? { "homeassistant.url": u } : {};
}

// which secrets are set: their dotted paths only (values never leave the Pi, except shownSecrets)
function secretPaths(obj, prefix = "", out = []) {
  for (const [k, v] of Object.entries(obj || {})) {
    if (k.startsWith("_")) continue;
    if (v && typeof v === "object" && !Array.isArray(v)) secretPaths(v, `${prefix}${k}.`, out);
    else if (v !== "" && v != null) out.push(`${prefix}${k}`);
  }
  return out;
}

// set (string), merge (object; empty fields left as they were) or remove (null / "") a secret by dotted path
function applySecret(root, dotted, value) {
  const keys = dotted.split(".");
  let o = root;
  for (const k of keys.slice(0, -1)) { if (!o[k] || typeof o[k] !== "object") o[k] = {}; o = o[k]; }
  const last = keys[keys.length - 1];
  if (value === null || value === "") delete o[last];
  else if (typeof value === "object") {
    const cur = o[last] && typeof o[last] === "object" ? o[last] : {};
    for (const [k, v] of Object.entries(value)) if (v !== "" && v != null) cur[k] = String(v).trim();
    o[last] = cur;
  } else o[last] = String(value).trim();
}

module.exports = NodeHelper.create({
  // People renamed on the phone ([[from, to]], sent with Save): their chores, ticks, points and reminders move to the new name,
  // and so do their game boards and stats (wordgame / connections / strands / quartiles .json → players.<name>).
  // Only a real rename counts: from was a person before and isn't now, to is one now and wasn't before.
  followRenames(before, after, renames) {
    if (!Array.isArray(renames) || !renames.length) return;
    const names = (s) => new Set((Array.isArray(s && s.profiles) ? s.profiles : []).map((p) => String((p && p.name) || "").trim()).filter(Boolean));
    const was = names(before), now = names(after);
    const real = renames.slice(0, 20).filter((r) => Array.isArray(r) && r.length === 2 && typeof r[0] === "string" && typeof r[1] === "string")
      .map(([a, b]) => [a.trim(), b.trim()]).filter(([a, b]) => a && b && a !== b && was.has(a) && !now.has(a) && now.has(b) && !was.has(b));
    if (!real.length) return;
    try {
      chores.change((d) => { real.forEach(([a, b]) => chores.rename(d, a, b)); return d; });
    } catch (e) { console.error(`[OpenSky] phone setup: couldn't move chores to a new name: ${e.message}`); }
    try {
      if (reminders.read().reminders.length) reminders.change((d) => { real.forEach(([a, b]) => reminders.rename(d, a, b)); return d; });
    } catch (e) { console.error(`[OpenSky] phone setup: couldn't move reminders to a new name: ${e.message}`); }
    for (const key of ["wordgame", "connections", "strands", "quartiles"]) {
      const file = backup.DATA[key];
      try {
        const g = readJson(file, null);
        if (!g || !g.players || typeof g.players !== "object") continue;
        let moved = false;
        for (const [a, b] of real) if (g.players[a] && !g.players[b]) { g.players[b] = g.players[a]; delete g.players[a]; moved = true; }
        if (moved) writeJson(file, g);
      } catch (e) { console.error(`[OpenSky] phone setup: couldn't move ${key} boards to a new name: ${e.message}`); }
    }
    console.log(`[OpenSky] phone setup: ${real.length === 1 ? "a person was" : `${real.length} people were`} renamed; their chores, reminders and game boards moved too`);
  },

  start() {
    this.server = null;
    this.sessions = new Set();
  },

  socketNotificationReceived(n) {
    if (n === "OS_SETUP_INIT") this.sendSocketNotification("OS_SETUP_WELCOME", { show: !fs.existsSync(WELCOMED) });
    else if (n === "OS_SETUP_START") this.startServer();
    else if (n === "OS_SETUP_NEWCODE") { this.newCode(); this.ready(); }
    else if (n === "OS_SETUP_STOP") {
      this.markWelcomed();
      // a phone that is still connected keeps working (closing the card on the screen mid-edit made its next Save
      // fail); it stops with the phone's Finish or after 30 quiet minutes
      if (this.server && this.sessions.size) return console.log("[OpenSky] phone setup: card closed on the screen; the connected phone can still finish");
      this.stopServer("closed on the screen");
    }
  },

  /* ---------------- pairing ---------------- */
  newCode() {
    this.code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
    this.codeUntil = Date.now() + CODE_MINUTES * 60 * 1000;
    this.wrong = 0;
    this.lockedUntil = 0;
  },

  addresses() {
    const ips = Object.values(os.networkInterfaces()).flat().filter((a) => a && a.family === "IPv4" && !a.internal).map((a) => a.address);
    return { ips, host: `${os.hostname()}.local` };
  },

  ready() {
    const { ips, host } = this.addresses();
    this.sendSocketNotification("OS_SETUP_READY", {
      urls: [...ips.map((ip) => `http://${ip}:${this.port}`), `http://${host}:${this.port}`],
      code: this.code, expiresAt: this.codeUntil
    });
  },

  markWelcomed() { try { if (!fs.existsSync(WELCOMED)) fs.writeFileSync(WELCOMED, new Date().toISOString() + "\n"); } catch (e) { /* not important */ } },

  startServer() {
    this.markWelcomed();
    this.newCode();
    if (this.server) { this.touch(); return this.ready(); }
    const s = readJson(SETTINGS, {});
    this.port = Number(process.env.OPENSKY_SETUP_PORT) || (s.setup && Number(s.setup.port)) || 8090;
    this.sessions = new Set();
    this.server = http.createServer((req, res) => this.handle(req, res).catch((e) => {
      console.error(`[OpenSky] setup: ${e.message}`);
      this.send(res, 500, { error: "Something went wrong on the Pi" });
    }));
    this.server.on("error", (e) => {
      console.error(`[OpenSky] setup server: ${e.message}`);
      this.server = null;
      this.sendSocketNotification("OS_SETUP_STOPPED", { reason: e.code === "EADDRINUSE" ? `Port ${this.port} is busy` : "Couldn't start" });
    });
    this.server.listen(this.port, "0.0.0.0", () => { console.log(`[OpenSky] phone setup open on port ${this.port}`); this.touch(); this.ready(); });
  },

  stopServer(reason) {
    clearTimeout(this.idleTimer);
    if (!this.server) return;
    this.server.close();
    if (this.server.closeAllConnections) this.server.closeAllConnections();
    this.server = null;
    this.sessions = new Set();
    console.log(`[OpenSky] phone setup closed (${reason})`);
    this.sendSocketNotification("OS_SETUP_STOPPED", { reason });
  },

  touch() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.stopServer("no activity for 30 minutes"), IDLE_MINUTES * 60 * 1000);
  },

  /* ---------------- HTTP ---------------- */
  send(res, status, body, headers = {}) {
    const base = {
      "Cache-Control": "no-store", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'"
    };
    if (Buffer.isBuffer(body) || typeof body === "string") {
      res.writeHead(status, { ...base, ...headers });
      return res.end(body);
    }
    res.writeHead(status, { ...base, "Content-Type": "application/json", ...headers });
    res.end(JSON.stringify(body));
  },

  // only names that point at this Pi (a web page elsewhere can't use DNS tricks to reach this server)
  hostOk(req) {
    const h = String(req.headers.host || "").replace(/:\d+$/, "").toLowerCase();
    const { ips, host } = this.addresses();
    return [...ips, host.toLowerCase(), "localhost", "127.0.0.1", os.hostname().toLowerCase()].includes(h);
  },

  authed(req) {
    const m = String(req.headers.cookie || "").match(/(?:^|;\s*)os_setup=([a-f0-9]{64})/);
    return !!(m && this.sessions.has(m[1]));
  },

  body(req, limit = 256 * 1024) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on("data", (c) => { size += c.length; if (size > limit) { reject(new Error("That's too big")); req.destroy(); } else chunks.push(c); });
      req.on("end", () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}); } catch (e) { reject(new Error("bad JSON")); } });
      req.on("error", reject);
    });
  },

  rawBody(req, limit) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on("data", (c) => { size += c.length; if (size > limit) { reject(Object.assign(new Error(`That photo is too big (${Math.round(limit / 1048576)} MB at most)`), { status: 413 })); req.destroy(); } else chunks.push(c); });
      req.on("end", () => resolve(Buffer.concat(chunks)));
      req.on("error", reject);
    });
  },

  async handle(req, res) {
    if (!this.hostOk(req)) return this.send(res, 421, { error: "Wrong address" });
    const url = new URL(req.url, "http://x");
    if (req.method === "GET" && STATIC[url.pathname]) {
      const [file, type] = STATIC[url.pathname];
      return this.send(res, 200, fs.readFileSync(path.join(PHONE, file)), { "Content-Type": type });
    }
    if (!url.pathname.startsWith("/api/")) return this.send(res, 404, { error: "Not found" });
    if (req.method === "POST" && req.headers["x-opensky"] !== "1") return this.send(res, 403, { error: "Refused" });

    if (url.pathname === "/api/pair" && req.method === "POST") {
      const { code } = await this.body(req);
      // checked once the code has arrived: many requests can be waiting for their bodies at the same moment
      const now = Date.now();
      if (this.lockedUntil > now) return this.send(res, 429, { error: `Too many tries — wait ${Math.ceil((this.lockedUntil - now) / 1000)} s` });
      if (now > this.codeUntil) return this.send(res, 410, { error: "That code has expired — tap \"New code\" on the screen" });
      const a = Buffer.from(String(code || "").replace(/\D/g, "")), b = Buffer.from(this.code);
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        const token = crypto.randomBytes(32).toString("hex");
        this.sessions.add(token);
        this.touch();
        this.sendSocketNotification("OS_SETUP_PAIRED", { phones: this.sessions.size });
        return this.send(res, 200, { ok: true }, { "Set-Cookie": `os_setup=${token}; HttpOnly; SameSite=Strict; Path=/` });
      }
      this.wrong += 1;
      if (this.wrong % 5 === 0) this.lockedUntil = now + 60 * 1000;
      if (this.wrong >= 15) {   // a new code, and the pause still holds
        this.newCode(); this.lockedUntil = now + 60 * 1000; this.ready();
        return this.send(res, 401, { error: "Too many wrong codes — the screen shows a new one" });
      }
      return this.send(res, 401, { error: "That's not the code on the screen" });
    }

    if (!this.authed(req)) return this.send(res, 401, { error: "Not paired", pair: true });
    this.touch();   // only a paired phone keeps setup open (anyone else on the Wi-Fi can't hold it open forever)

    if (url.pathname === "/api/state" && req.method === "GET") {
      const settings = readJson(SETTINGS, null);
      // a damaged opensky.json: showing the example instead would let Save replace the family's settings with it
      if (!settings && fs.existsSync(SETTINGS)) return this.send(res, 409, { error: "opensky.json on the Pi has a mistake — fix it first (opensky check shows where)" });
      let presets = [];
      try { presets = fs.readdirSync(path.join(__dirname, "..", "..", "lib", "pickup-presets")).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)); } catch (e) { /* none */ }
      return this.send(res, 200, {
        settings: settings || readJson(EXAMPLE, {}), secretsSet: secretPaths(readJson(SECRETS, {})), shown: shownSecrets(readJson(SECRETS, {})), presets,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, service: !!process.env.INVOCATION_ID || DRY,
        addons: { music: musicInstalled() }
      });
    }

    if (url.pathname === "/api/save" && req.method === "POST") {
      const { settings, secrets, renames } = await this.body(req);
      if (!settings || typeof settings !== "object" || Array.isArray(settings)) return this.send(res, 400, { error: "Nothing to save" });
      if (settings.pages && !Array.isArray(settings.pages)) return this.send(res, 400, { error: "Pages must be a list" });
      const changes = secrets && typeof secrets === "object" ? Object.entries(secrets) : [];
      let cur = null;
      if (changes.length) { try { cur = secretsForChange(); } catch (e) { return this.send(res, e.status, { error: e.message }); } }
      const before = readJson(SETTINGS, {});
      if (fs.existsSync(SETTINGS)) fs.copyFileSync(SETTINGS, `${SETTINGS}.bak`);
      writeJson(SETTINGS, settings);
      this.followRenames(before, settings, renames);
      if (cur) {
        for (const [k, v] of changes) {
          if (!SECRET_ROOTS.some((r) => k.startsWith(r)) || !/^[\w .'&()-]+(\.[\w .'&()-]+)*$/.test(k)) continue;
          if (k.split(".").some((p) => ["__proto__", "constructor", "prototype"].includes(p.trim()))) continue;   // (would change every object on the Pi)
          applySecret(cur, k, v);
        }
        writeJson(SECRETS, cur, 0o600);
      }
      // a new FlightAware key or a higher monthly limit: flights that stopped on an error are checked again
      if (changes.some(([k]) => k.startsWith("flightaware.")) || JSON.stringify((before.flights || {}).monthlyLimit) !== JSON.stringify((settings.flights || {}).monthlyLimit)) {
        try { flights.retryErrors(); } catch (e) { console.error(`[OpenSky] phone setup: flights: ${e.message}`); }
      }
      console.log("[OpenSky] phone setup: settings saved");
      this.sendSocketNotification("OS_SETUP_SAVED", {});
      return this.send(res, 200, { ok: true, secretsSet: secretPaths(readJson(SECRETS, {})), shown: shownSecrets(readJson(SECRETS, {})) });
    }

    if (url.pathname === "/api/geocode" && req.method === "GET") {
      const q = String(url.searchParams.get("q") || "").slice(0, 80);
      if (!q.trim()) return this.send(res, 200, { results: [] });
      try {
        const base = process.env.OPENSKY_GEOCODE_URL || "https://geocoding-api.open-meteo.com/v1/search";
        const r = await fetch(`${base}?name=${encodeURIComponent(q)}&count=6&language=en&format=json`, { signal: AbortSignal.timeout(10000) });
        const d = await r.json();
        return this.send(res, 200, { results: (d.results || []).map((x) => ({ name: x.name, admin1: x.admin1 || "", country: x.country || "", country_code: x.country_code || "", latitude: x.latitude, longitude: x.longitude, timezone: x.timezone || "" })) });
      } catch (e) {
        return this.send(res, 502, { error: "Couldn't look that up — is the Pi online?" });
      }
    }

    if (url.pathname === "/api/google" && req.method === "GET") {
      const g = readJson(SECRETS, {}).google || {};
      return this.send(res, 200, { clientSet: !!(g.clientId && g.clientSecret), signedIn: !!g.refreshToken, redirect: google.REDIRECT });
    }
    if (url.pathname === "/api/google/start" && req.method === "POST") {
      const { clientId, clientSecret } = await this.body(req);
      let cur;
      try { cur = secretsForChange(); } catch (e) { return this.send(res, e.status, { error: e.message }); }
      if (clientId || clientSecret) {
        applySecret(cur, "google", { clientId: String(clientId || "").trim(), clientSecret: String(clientSecret || "").trim() });
        writeJson(SECRETS, cur, 0o600);
      }
      const g = cur.google || {};
      if (!g.clientId || !g.clientSecret) return this.send(res, 400, { error: "Paste the Client ID and Client secret first" });
      try { this.googlePending = google.authUrl(g.clientId); } catch (e) { return this.send(res, e.status || 400, { error: e.message }); }
      return this.send(res, 200, { url: this.googlePending.url });
    }
    if (url.pathname === "/api/google/finish" && req.method === "POST") {
      const { address } = await this.body(req);
      let cur;
      try { cur = secretsForChange(); } catch (e) { return this.send(res, e.status, { error: e.message }); }
      const g = cur.google || {};
      try {
        const { refreshToken } = await google.finishSignIn(address, this.googlePending, g.clientId, g.clientSecret);
        applySecret(cur, "google", { refreshToken });
        writeJson(SECRETS, cur, 0o600);
        this.googlePending = null;
        console.log("[OpenSky] phone setup: signed in to Google Calendar");
        return this.send(res, 200, { calendars: await google.listCalendars() });
      } catch (e) { return this.send(res, e.status && e.status < 500 ? e.status : 502, { error: e.message }); }
    }
    if (url.pathname === "/api/google/calendars" && req.method === "GET") {
      try { return this.send(res, 200, { calendars: await google.listCalendars() }); }
      catch (e) { return this.send(res, e.status && e.status < 500 ? e.status : 502, { error: e.message }); }
    }

    if (url.pathname.startsWith("/api/flickr")) {
      const creds = () => { const f = (readJson(SECRETS, {}).photos || {}).flickr || {}; return { apiKey: f.apiKey, apiSecret: f.apiSecret, token: f.token, tokenSecret: f.tokenSecret, username: f.username || "" }; };
      const fail = (e) => this.send(res, e.status && e.status < 500 ? e.status : 502, { error: e.message });
      if (url.pathname === "/api/flickr" && req.method === "GET") {
        const c = creds();
        return this.send(res, 200, { keySet: !!(c.apiKey && c.apiSecret), signedIn: !!(c.token && c.tokenSecret), username: c.username });
      }
      if (url.pathname === "/api/flickr/start" && req.method === "POST") {
        const { apiKey, apiSecret } = await this.body(req);
        let cur;
        try { cur = secretsForChange(); } catch (e) { return this.send(res, e.status, { error: e.message }); }
        // a new key is saved only once Flickr accepts it (a typo never replaces a working key)
        const fresh = !!(apiKey || apiSecret), f = (cur.photos && cur.photos.flickr) || {};
        const key = fresh ? String(apiKey || "").trim() : f.apiKey, sec = fresh ? String(apiSecret || "").trim() : f.apiSecret;
        if (!key || !sec) return this.send(res, 400, { error: "Paste the Key and Secret first" });
        try { this.flickrPending = await flickr.requestToken(key, sec); } catch (e) { return fail(e); }
        if (fresh) {
          // another key means another sign-in: the old one's tokens don't belong to it
          ["token", "tokenSecret", "username"].forEach((k) => applySecret(cur, `photos.flickr.${k}`, null));
          applySecret(cur, "photos.flickr", { apiKey: key, apiSecret: sec });
          writeJson(SECRETS, cur, 0o600);
        }
        return this.send(res, 200, { url: this.flickrPending.url });
      }
      if (url.pathname === "/api/flickr/finish" && req.method === "POST") {
        const { code } = await this.body(req);
        let cur;
        try { cur = secretsForChange(); } catch (e) { return this.send(res, e.status, { error: e.message }); }
        const f = (cur.photos && cur.photos.flickr) || {};
        try {
          const t = await flickr.finishSignIn(code, this.flickrPending, f.apiKey, f.apiSecret);
          applySecret(cur, "photos.flickr", { token: t.token, tokenSecret: t.tokenSecret, username: t.username });
          writeJson(SECRETS, cur, 0o600);
          this.flickrPending = null;
          console.log("[OpenSky] phone setup: signed in to Flickr");
          return this.send(res, 200, { username: t.username, albums: await flickr.listAlbums(creds()) });
        } catch (e) { return fail(e); }
      }
      if (url.pathname === "/api/flickr/albums" && req.method === "GET") {
        try { return this.send(res, 200, { albums: await flickr.listAlbums(creds()) }); } catch (e) { return fail(e); }
      }
      if (url.pathname === "/api/flickr/signout" && req.method === "POST") {
        let cur;
        try { cur = secretsForChange(); } catch (e) { return this.send(res, e.status, { error: e.message }); }
        ["token", "tokenSecret", "username"].forEach((k) => applySecret(cur, `photos.flickr.${k}`, null));
        writeJson(SECRETS, cur, 0o600);
        this.flickrPending = null;
        return this.send(res, 200, { ok: true });
      }
      return this.send(res, 404, { error: "Not found" });
    }

    if (url.pathname.startsWith("/api/photos")) {
      const P = readJson(SETTINGS, {}).photos || {};
      if (url.pathname === "/api/photos" && req.method === "GET") {
        return this.send(res, 200, { folder: P.folder || "~/Pictures", photos: photos.listFolder(P).map(({ id, name, size }) => ({ id, name, size })) });
      }
      if (url.pathname === "/api/photos" && req.method === "POST") {
        try {
          const saved = photos.savePhoto(P, url.searchParams.get("name"), await this.rawBody(req, photos.MAX_UPLOAD));
          console.log("[OpenSky] phone setup: a photo was added");
          return this.send(res, 200, { ok: true, photo: saved });
        } catch (e) { if (!e.status) console.error(`[OpenSky] setup: photo not saved: ${e.message}`); return this.send(res, e.status || 500, { error: e.status ? e.message : "Couldn't save that photo on the Pi" }); }
      }
      if (url.pathname === "/api/photos/delete" && req.method === "POST") {
        const { id } = await this.body(req);
        try { photos.deletePhoto(P, String(id || "")); } catch (e) { return this.send(res, e.status || 500, { error: e.status ? e.message : "Couldn't delete that photo" }); }
        console.log("[OpenSky] phone setup: a photo was deleted");
        return this.send(res, 200, { ok: true });
      }
      const m = url.pathname.match(/^\/api\/photos\/([0-9a-f]{20})$/);
      if (m && req.method === "GET") {
        const p = photos.findInFolder(P, m[1]);
        if (!p) return this.send(res, 404, { error: "Not found" });
        const ext = path.extname(p.file).toLowerCase();
        return this.send(res, 200, await fs.promises.readFile(p.file), { "Content-Type": ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg", "Cache-Control": "private, max-age=300" });
      }
    }

    // Mealie: check an address + token (new ones are saved when they work; empty = the saved ones) → its shopping lists
    // (from chelming/OpenSky, MIT)
    if (url.pathname === "/api/mealie" && req.method === "GET") {
      const m = readJson(SECRETS, {}).mealie || {};
      return this.send(res, 200, { set: !!(m.url && m.token), url: m.url || "" });
    }
    if (url.pathname === "/api/mealie/connect" && req.method === "POST") {
      const b = await this.body(req);
      const given = { url: String((b && b.url) || "").trim(), token: String((b && b.token) || "").trim() };
      try {
        const saved = readJson(SECRETS, {}).mealie || {};
        const creds = { url: given.url || saved.url, token: given.token || saved.token };
        const r = await mealie.connect(creds);
        if (given.url || given.token) {   // it works: keep it, so nothing has to be saved first
          const cur = secretsForChange();
          applySecret(cur, "mealie", { url: creds.url.replace(/\/+$/, ""), token: creds.token });
          writeJson(SECRETS, cur, 0o600);
          console.log("[OpenSky] phone setup: connected to Mealie");
        }
        return this.send(res, 200, { ...r, url: creds.url.replace(/\/+$/, "") });
      } catch (e) { return this.send(res, e.status === 502 ? 502 : e.status === 409 ? 409 : 400, { error: e.message }); }   // (never 401: the phone reads that as "not paired")
    }

    // Cameras: check a Synology NAS address + login (new ones are saved when they work; empty = the saved ones) → its cameras
    if (url.pathname === "/api/cameras" && req.method === "GET") {
      const c = readJson(SECRETS, {}).cameras || {};
      return this.send(res, 200, { set: !!(c.url && c.user && c.password), url: c.url || "", user: c.user || "" });
    }
    if (url.pathname === "/api/cameras/connect" && req.method === "POST") {
      const b = (await this.body(req)) || {};
      const given = { url: String(b.url || "").trim(), user: String(b.user || "").trim(), password: String(b.password || "") };
      try {
        const saved = readJson(SECRETS, {}).cameras || {};
        const creds = { url: given.url || saved.url, user: given.user || saved.user, password: given.password || saved.password };
        const r = await synology.connect(creds);
        if (given.url || given.user || given.password) {   // it works: keep it, so nothing has to be saved first
          const cur = secretsForChange();
          applySecret(cur, "cameras", { url: r.url, user: creds.user, password: creds.password });
          writeJson(SECRETS, cur, 0o600);
          console.log("[OpenSky] phone setup: connected to the cameras' NAS");
        }
        return this.send(res, 200, { cameras: r.cameras, url: r.url, user: creds.user });
      } catch (e) { return this.send(res, e.status === 502 ? 502 : e.status === 409 ? 409 : 400, { error: e.message }); }   // (never 401: the phone reads that as "not paired")
    }

    // Tracked flights: listed, added and removed right away (the FlightAware key and the monthly limit go with Save)
    if (url.pathname === "/api/flights" && req.method === "GET") return this.send(res, 200, flights.state());
    if ((url.pathname === "/api/flights/add" || url.pathname === "/api/flights/remove") && req.method === "POST") {
      const b = (await this.body(req)) || {};
      try {
        if (url.pathname.endsWith("/add")) { flights.add({ ident: b.ident, date: b.date, label: b.label }); console.log("[OpenSky] phone setup: a flight was added"); }
        else flights.remove(String(b.id || ""));
        return this.send(res, 200, flights.state());
      } catch (e) { return this.send(res, e.status === 400 ? 400 : 500, { error: e.status === 400 ? e.message : "Couldn't save the flight" }); }
    }

    // a countdown's photo: set right away (the countdown itself is saved with everything else on Finish)
    if (url.pathname.startsWith("/api/countdowns/photo")) {
      const id = String(url.searchParams.get("id") || "");
      if (url.pathname === "/api/countdowns/photo" && req.method === "POST") {
        try {
          const from = url.searchParams.get("from");
          if (from) {
            const p = /^[0-9a-f]{20}$/.test(from) ? photos.findInFolder(readJson(SETTINGS, {}).photos || {}, from) : null;
            if (!p) return this.send(res, 404, { error: "That photo isn't in the photo library any more" });
            countdowns.copyFrom(id, p.file);
          } else countdowns.save(id, await this.rawBody(req, countdowns.MAX_BYTES));
          console.log("[OpenSky] phone setup: a countdown photo was set");
          return this.send(res, 200, { ok: true });
        } catch (e) {
          if (!e.status) console.error(`[OpenSky] setup: countdown photo not saved: ${e.message}`);
          return this.send(res, e.status || 500, { error: e.status ? e.message : "Couldn't save that photo on the Pi" });
        }
      }
      if (url.pathname === "/api/countdowns/photo/delete" && req.method === "POST") {
        const b = await this.body(req);
        countdowns.removePhoto(String((b && b.id) || ""));
        return this.send(res, 200, { ok: true });
      }
      const m = url.pathname.match(/^\/api\/countdowns\/photo\/([a-z0-9]{4,24})$/);
      if (m && req.method === "GET") {
        const img = countdowns.read(m[1]);
        if (!img) return this.send(res, 404, { error: "Not found" });
        return this.send(res, 200, img.body, { "Content-Type": img.type, "Cache-Control": "private, no-cache" });
      }
      return this.send(res, 404, { error: "Not found" });
    }

    if (url.pathname === "/api/backup" && req.method === "GET") {
      const withSecrets = url.searchParams.get("secrets") === "1";
      console.log(`[OpenSky] phone setup: backup downloaded${withSecrets ? " (with passwords)" : ""}`);
      const n = new Date(), day = `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
      return this.send(res, 200, JSON.stringify(backup.make(withSecrets), null, 2), { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="opensky-backup-${day}.json"` });
    }

    if (url.pathname === "/api/restore" && req.method === "POST") {
      const { backup: b } = await this.body(req, 20 * 1024 * 1024);
      let restored;
      try { restored = backup.restore(b); } catch (e) { return this.send(res, e.status || 500, { error: e.message }); }
      console.log(`[OpenSky] phone setup: restored a backup (${restored.join(", ")})`);
      this.sendSocketNotification("OS_SETUP_SAVED", {});
      return this.send(res, 200, { ok: true, restored });
    }

    // the Music page's other speakers: every media player Home Assistant has (address + token from secrets.json)
    if (url.pathname === "/api/music/speakers" && req.method === "GET") {
      try { return this.send(res, 200, { speakers: await music.listSpeakers() }); }
      catch (e) { return this.send(res, 502, { error: e.message }); }
    }

    // automatic backups: where they can go, how the last one went, and "back up now"
    if (url.pathname === "/api/backup/places" && req.method === "GET") {
      return this.send(res, 200, { places: backup.destinations(), status: backup.status() });
    }
    if (url.pathname === "/api/backup/run" && req.method === "POST") {
      const st = backup.run();
      return this.send(res, st.ok ? 200 : 400, st.ok ? { ok: true, status: st } : { error: st.error, status: st });
    }

    if (url.pathname === "/api/done" && req.method === "POST") {
      this.send(res, 200, { ok: true, restarting: !!process.env.INVOCATION_ID && !DRY });
      setTimeout(() => {
        this.stopServer("setup finished");
        if (DRY) return console.log("[OpenSky] phone setup: restart (dry run — nothing done)");
        if (process.env.INVOCATION_ID) {
          const restart = () => execFile("systemctl", ["--user", "--no-block", "restart", "opensky-calendar.service", "opensky.service"], () => {});
          // the Music add-on's speakers first, and only what changed (a new name; AirPlay / Spotify switched on or off)
          const m = musicInstalled();
          if (m.airplay || m.spotify) execFile(path.join(__dirname, "..", "..", "tools", "addons", "music.sh"), ["apply"], { timeout: 30000 }, restart);
          else restart();
        }
      }, 300);
      return;
    }
    return this.send(res, 404, { error: "Not found" });
  }
});
