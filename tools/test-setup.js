// Unit test for the phone setup server (modules/MMM-OpenSky-Setup/node_helper.js): pairing limits hold even when
// many guesses arrive at once, and only a paired phone keeps setup open. Fictional "Testers" family, fake secrets.
const fs = require("fs"), os = require("os"), path = require("path"), http = require("http"), net = require("net"), Module = require("module");
const REPO = path.join(__dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-setup-"));
// a stand-in for the MagicMirror folder (node helpers require the shared library from <MagicMirror>/modules/opensky-lib)
fs.mkdirSync(path.join(tmp, "mm", "modules"), { recursive: true });
fs.symlinkSync(path.join(REPO, "lib"), path.join(tmp, "mm", "modules", "opensky-lib"));
global.root_path = path.join(tmp, "mm");
process.env.OPENSKY_DRY_RUN = "1";
process.env.OPENSKY_SETTINGS = path.join(tmp, "opensky.json");
process.env.OPENSKY_SECRETS = path.join(tmp, "secrets.json");
process.env.OPENSKY_WELCOME_FILE = path.join(tmp, ".welcomed");
process.env.OPENSKY_CHORES = path.join(tmp, "chores.json");
process.env.OPENSKY_REMINDERS = path.join(tmp, "reminders.json");
// a stand-in for MagicMirror's node_helper
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (req, ...a) { return req === "node_helper" ? path.join(tmp, "nh.js") : origResolve.call(this, req, ...a); };
fs.writeFileSync(path.join(tmp, "nh.js"), "module.exports = { create: (o) => Object.assign({ sendSocketNotification() {} }, o) };");

let passed = 0, failed = 0;
const ok = (n, c, i) => { c ? passed++ : failed++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let port;
// one request; resolves { status, body, cookie }
function call(method, url, body, headers = {}) {
  return new Promise((resolve) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const r = http.request({ host: "127.0.0.1", port, path: url, method, headers: { Host: "localhost", ...(method === "POST" ? { "X-OpenSky": "1" } : {}), ...(data ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } : {}), ...headers } }, (res) => {
      let d = ""; res.on("data", (c) => { d += c; });
      res.on("end", () => { let j = null; try { j = JSON.parse(d); } catch (e) { /* not JSON */ } resolve({ status: res.statusCode, body: j, cookie: (res.headers["set-cookie"] || [""])[0].split(";")[0] }); });
    });
    r.on("error", () => resolve({ status: 0 }));
    if (data) r.write(data);
    r.end();
  });
}

// Many pairing guesses at once: every request's headers arrive first, the codes a moment later (what an attacker on
// the Wi-Fi would do). Returns how many guesses were really compared with the code (answered 401).
function burst(n) {
  return new Promise((resolve) => {
    const socks = []; let up = 0, closed = 0, checked = 0;
    for (let i = 0; i < n; i++) {
      const body = JSON.stringify({ code: String(100000 + i) });
      const s = net.connect(port, "127.0.0.1", () => {
        s.write(`POST /api/pair HTTP/1.1\r\nHost: localhost\r\nX-OpenSky: 1\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n`);
        if (++up === n) setTimeout(() => socks.forEach(([x, b]) => x.end(b)), 100);
      });
      let d = ""; s.on("data", (c) => { d += c; }); s.on("error", () => {});
      s.on("close", () => { if (/^HTTP\/1\.1 401/.test(d)) checked++; if (++closed === n) resolve(checked); });
      socks.push([s, body]);
    }
  });
}

(async () => {
  fs.writeFileSync(process.env.OPENSKY_SETTINGS, JSON.stringify({ family: { name: "The Testers" }, setup: { port: 0 } }));
  fs.writeFileSync(process.env.OPENSKY_SECRETS, JSON.stringify({ lists: { todoist: { token: "tok-testers-123" } } }));
  const h = require(path.join(REPO, "modules", "MMM-OpenSky-Setup", "node_helper.js"));
  h.start();
  // listen on a free port
  process.env.OPENSKY_SETUP_PORT = String(await new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); }));
  port = Number(process.env.OPENSKY_SETUP_PORT);
  h.socketNotificationReceived("OS_SETUP_START");
  await sleep(200);

  // 1-3 pairing limits
  const checked = await burst(200);
  ok("1 200 guesses at once: only 5 are compared before the pause", checked === 5, checked);
  h.lockedUntil = 0;   // (skip the minute's wait)
  h.wrong = 14;
  const real = h.code;
  await call("POST", "/api/pair", { code: real === "000000" ? "000001" : "000000" });
  const after = await call("POST", "/api/pair", { code: h.code });
  ok("2 15 wrong codes → a new code AND the pause still holds", h.code !== real && after.status === 429, after.status);
  const idle = h.idleTimer;
  await call("GET", "/");
  await call("GET", "/api/state");
  ok("3 requests from a phone that isn't paired don't keep setup open", h.idleTimer === idle);

  // a paired phone
  h.lockedUntil = 0; h.codeUntil = Date.now() + 60000;
  const cookie = (await call("POST", "/api/pair", { code: h.code })).cookie;
  const as = { Cookie: cookie };
  ok("4 the right code pairs the phone", /^os_setup=[a-f0-9]{64}$/.test(cookie), cookie.slice(0, 12));

  // 5-7 a damaged secrets.json (a typo from editing it by hand) is never replaced by just the new value
  const damaged = '{ "lists": { "todoist": { "token": "tok-testers-123" } }, }';
  fs.writeFileSync(process.env.OPENSKY_SECRETS, damaged);
  const settings = { family: { name: "The Testers" }, pages: ["home"] };
  let r = await call("POST", "/api/save", { settings, secrets: { "weather.openweathermap.apiKey": "owm-testers" } }, as);
  ok("5 damaged secrets.json + a new password → refused, nothing lost", r.status === 409 && fs.readFileSync(process.env.OPENSKY_SECRETS, "utf8") === damaged, r.body);
  r = await call("POST", "/api/save", { settings: { ...settings, pages: ["home", "timer"] }, secrets: {} }, as);
  ok("6 damaged secrets.json + only settings changed → settings saved, secrets.json untouched",
    r.status === 200 && JSON.parse(fs.readFileSync(process.env.OPENSKY_SETTINGS, "utf8")).pages.length === 2 && fs.readFileSync(process.env.OPENSKY_SECRETS, "utf8") === damaged, r.status);
  r = await call("POST", "/api/google/start", { clientId: "123-testers.apps.googleusercontent.com", clientSecret: "cs-testers" }, as);
  ok("7 Google sign-in with a damaged secrets.json → refused, nothing lost", r.status === 409 && fs.readFileSync(process.env.OPENSKY_SECRETS, "utf8") === damaged, r.status);
  fs.writeFileSync(process.env.OPENSKY_SECRETS, JSON.stringify({ lists: { todoist: { token: "tok-testers-123" } } }));
  r = await call("POST", "/api/save", { settings, secrets: { "weather.openweathermap.apiKey": "owm-testers" } }, as);
  const sec = JSON.parse(fs.readFileSync(process.env.OPENSKY_SECRETS, "utf8"));
  ok("8 a good secrets.json: the new key is added, the others kept, the phone only learns names",
    r.status === 200 && sec.lists.todoist.token === "tok-testers-123" && sec.weather.openweathermap.apiKey === "owm-testers" && !JSON.stringify(r.body).includes("tok-testers"), r.body);

  // 9 a secret's name can't reach into JavaScript itself ("embeds.__proto__.x" passed the allowed-names check)
  r = await call("POST", "/api/save", { settings, secrets: { "embeds.__proto__.pin": "1234", "calendar.sources.constructor.prototype.url": "http://x" } }, as);
  ok("9 secret names like embeds.__proto__.pin are ignored (no change to every object on the Pi)", r.status === 200 && ({}).pin === undefined && ({}).url === undefined, ({}).pin);
  delete Object.prototype.pin;

  // 10 a damaged opensky.json: the phone is told, not shown the example settings (which Save would then write)
  fs.writeFileSync(process.env.OPENSKY_SETTINGS, '{ "family": { "name": "The Testers" }, }');
  r = await call("GET", "/api/state", undefined, as);
  ok("10 damaged opensky.json → the phone says so instead of offering the example settings", r.status === 409 && /mistake/.test(r.body.error), r.status);

  // 11-16 photos: add and delete from the phone
  const pics = path.join(tmp, "pics");
  fs.writeFileSync(process.env.OPENSKY_SETTINGS, JSON.stringify({ photos: { folder: pics } }));
  const jpeg = fs.readFileSync(path.join(REPO, "tools", "fixtures", "photos", fs.readdirSync(path.join(REPO, "tools", "fixtures", "photos")).find((f) => /\.jpe?g$/i.test(f))));
  const upload = (name, buf, hdr = as) => new Promise((resolve) => {
    const q = http.request({ host: "127.0.0.1", port, path: `/api/photos?name=${encodeURIComponent(name)}`, method: "POST", headers: { Host: "localhost", "X-OpenSky": "1", "Content-Length": buf.length, ...hdr } }, (res) => {
      let d = ""; res.on("data", (c) => { d += c; }); res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(d || "{}") }));
    });
    q.end(buf);
  });
  r = await upload("Lake.jpg", jpeg);
  ok("11 a phone adds a photo to the folder", r.status === 200 && fs.existsSync(path.join(pics, "Lake.jpg")), r.body);
  r = await upload("notes.jpg", Buffer.from("this is just text, not a picture"));
  ok("12 something that isn't a photo is refused", r.status === 400 && /JPEG, PNG and WebP/.test(r.body.error), r.body);
  ok("13 an unpaired phone can't add photos", (await upload("x.jpg", jpeg, {})).status === 401 && fs.readdirSync(pics).length === 1);
  r = await call("GET", "/api/photos", undefined, as);
  const first = r.body.photos[0];
  ok("14 the list shows the photo, without file paths", r.status === 200 && r.body.photos.length === 1 && first.name === "Lake.jpg" && !JSON.stringify(r.body.photos).includes(tmp), r.body);
  ok("15 the photo itself can be shown", (await call("GET", `/api/photos/${first.id}`, undefined, as)).status === 200 && (await call("GET", "/api/photos/..%2F..%2Fetc%2Fpasswd", undefined, as)).status === 404);
  r = await call("POST", "/api/photos/delete", { id: first.id }, as);
  ok("16 deleting removes the file", r.status === 200 && fs.readdirSync(pics).length === 0, r.body);

  // 17-22 Flickr sign-in from the phone (against a fake Flickr): key + tokens stay in secrets.json, the phone only
  // learns "signed in as …" and the album names
  const KEY = "0123456789abcdef0123456789abcdef", SEC = "fedcba9876543210";
  const fake = http.createServer((q, s) => {
    const u = new URL(q.url, "http://x"), t = u.searchParams.get("oauth_token");
    const reply = (code, body) => { s.writeHead(code); s.end(body); };
    if (u.pathname === "/oauth/request_token") return reply(200, "oauth_callback_confirmed=true&oauth_token=rt&oauth_token_secret=rts");
    if (u.pathname === "/oauth/access_token") return u.searchParams.get("oauth_verifier") === "123-456-789" && t === "rt" ? reply(200, "oauth_token=at-testers&oauth_token_secret=ats-testers&username=testers") : reply(401, "oauth_problem=token_rejected");
    if (u.pathname === "/rest" && t === "at-testers") return reply(200, JSON.stringify({ stat: "ok", photosets: { page: 1, pages: 1, photoset: [{ id: "72157001", title: { _content: "Beach 2025" }, count_photos: 12 }] } }));
    reply(404, "");
  });
  await new Promise((res) => fake.listen(0, "127.0.0.1", res));
  process.env.OPENSKY_FLICKR_OAUTH_URL = `http://127.0.0.1:${fake.address().port}/oauth`;
  process.env.OPENSKY_FLICKR_API_URL = `http://127.0.0.1:${fake.address().port}/rest`;
  fs.writeFileSync(process.env.OPENSKY_SECRETS, JSON.stringify({ lists: { todoist: { token: "tok-testers-123" } } }));
  r = await call("GET", "/api/flickr", undefined, as);
  ok("17 Flickr: not set up yet", r.status === 200 && !r.body.keySet && !r.body.signedIn, r.body);
  ok("18 Flickr: an unpaired phone can't start a sign-in", (await call("POST", "/api/flickr/start", { apiKey: KEY, apiSecret: SEC })).status === 401);
  r = await call("POST", "/api/flickr/start", { apiKey: "not-a-key", apiSecret: SEC }, as);
  ok("18b Flickr: a key with a typo → explained, nothing saved", r.status === 400 && /32 letters/.test(r.body.error) && !JSON.parse(fs.readFileSync(process.env.OPENSKY_SECRETS, "utf8")).photos, r.body);
  r = await call("POST", "/api/flickr/start", { apiKey: KEY, apiSecret: SEC }, as);
  let fsec = JSON.parse(fs.readFileSync(process.env.OPENSKY_SECRETS, "utf8"));
  ok("19 Flickr: sign-in starts; the key is saved, the other secrets kept, the phone gets only Flickr's address",
    r.status === 200 && /\/oauth\/authorize\?oauth_token=rt&perms=read$/.test(r.body.url) && fsec.photos.flickr.apiKey === KEY && fsec.lists.todoist.token === "tok-testers-123" && !JSON.stringify(r.body).includes(SEC), r.body);
  r = await call("POST", "/api/flickr/finish", { code: "111-222-333" }, as);
  ok("20 Flickr: a wrong code → explained, no token saved", r.status === 400 && /didn't work/.test(r.body.error) && !JSON.parse(fs.readFileSync(process.env.OPENSKY_SECRETS, "utf8")).photos.flickr.token, r.body);
  r = await call("POST", "/api/flickr/finish", { code: "123-456-789" }, as);
  fsec = JSON.parse(fs.readFileSync(process.env.OPENSKY_SECRETS, "utf8"));
  const st = await call("GET", "/api/state", undefined, as);
  ok("21 Flickr: the right code → token saved (private file), albums listed; no token or key ever reaches the phone",
    r.status === 200 && r.body.username === "testers" && r.body.albums[0].title === "Beach 2025" && fsec.photos.flickr.token === "at-testers" && fsec.photos.flickr.tokenSecret === "ats-testers"
    && (fs.statSync(process.env.OPENSKY_SECRETS).mode & 0o077) === 0 && !/at-testers|ats-testers|fedcba98/.test(JSON.stringify(r.body) + JSON.stringify(st.body)), r.body);
  r = await call("POST", "/api/flickr/signout", {}, as);
  fsec = JSON.parse(fs.readFileSync(process.env.OPENSKY_SECRETS, "utf8"));
  ok("22 Flickr: sign out forgets the tokens, keeps the key (signing in again is one tap)",
    r.status === 200 && !fsec.photos.flickr.token && !fsec.photos.flickr.tokenSecret && fsec.photos.flickr.apiKey === KEY && !(await call("GET", "/api/flickr", undefined, as)).body.signedIn, fsec.photos.flickr && Object.keys(fsec.photos.flickr));
  fake.close();

  // 23-26 countdown photos: set from the phone (raw or from the photo library), shown, removed
  process.env.OPENSKY_COUNTDOWN_PHOTOS = path.join(tmp, "countdown-photos");
  const cdPost = (q, buf, hdr = as) => new Promise((resolve) => {
    const rq = http.request({ host: "127.0.0.1", port, path: `/api/countdowns/photo?${q}`, method: "POST", headers: { Host: "localhost", "X-OpenSky": "1", "Content-Length": buf.length, ...hdr } }, (res) => {
      let d = ""; res.on("data", (c) => { d += c; }); res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(d || "{}") }));
    });
    rq.end(buf);
  });
  r = await cdPost("id=trip01", jpeg);
  ok("23 countdown photo: a phone sets one; it can be shown", r.status === 200 && (await call("GET", "/api/countdowns/photo/trip01", undefined, as)).status === 200, r.body);
  ok("24 countdown photo: not a picture, a bad id or an unpaired phone → refused",
    (await cdPost("id=trip01", Buffer.from("just text"))).status === 400 && (await cdPost("id=..%2Fx", jpeg)).status === 400 && (await cdPost("id=trip03", jpeg, {})).status === 401
    && (await call("GET", "/api/countdowns/photo/trip03", undefined, as)).status === 404);
  fs.mkdirSync(pics, { recursive: true });
  fs.copyFileSync(path.join(REPO, "tools", "fixtures", "photos", "landscape-2.jpg"), path.join(pics, "Lake.jpg"));
  fs.writeFileSync(process.env.OPENSKY_SETTINGS, JSON.stringify({ photos: { folder: pics } }));
  const lib1 = (await call("GET", "/api/photos", undefined, as)).body.photos[0];
  r = await cdPost(`id=trip02&from=${lib1.id}`, Buffer.alloc(0));
  ok("25 countdown photo: one from the photo library is copied (an unknown one → 404)",
    r.status === 200 && (await call("GET", "/api/countdowns/photo/trip02", undefined, as)).status === 200 && (await cdPost("id=trip02&from=00000000000000000000", Buffer.alloc(0))).status === 404, r.body);
  r = await call("POST", "/api/countdowns/photo/delete", { id: "trip01" }, as);
  ok("26 countdown photo: removed", r.status === 200 && (await call("GET", "/api/countdowns/photo/trip01", undefined, as)).status === 404);

  // 27-30 Mealie: connect with an address + token (checked first, then kept in secrets.json; the token never comes back)
  const mfake = http.createServer((q, s) => {
    const good = q.headers.authorization === "Bearer mealie-tok-testers";
    s.setHeader("Content-Type", "application/json");
    if (!good) { s.statusCode = 401; return s.end("{}"); }
    if (q.url === "/api/users/self") return s.end(JSON.stringify({ id: "u1" }));
    if (q.url.startsWith("/api/households/shopping/lists")) return s.end(JSON.stringify({ items: [{ id: "aaaaaaaa-1111", name: "Groceries" }] }));
    s.statusCode = 404; s.end("{}");
  });
  await new Promise((r) => mfake.listen(0, "127.0.0.1", r));
  const murl = `http://127.0.0.1:${mfake.address().port}`;
  fs.writeFileSync(process.env.OPENSKY_SECRETS, JSON.stringify({ lists: { todoist: { token: "tok-testers-123" } } }), { mode: 0o600 });
  r = await call("POST", "/api/mealie/connect", { url: murl, token: "wrong-token" }, as);
  ok("27 Mealie: a wrong token is refused (400, not 401) and nothing is saved",
    r.status === 400 && /refused the API token/.test(r.body.error) && !JSON.parse(fs.readFileSync(process.env.OPENSKY_SECRETS, "utf8")).mealie, r);
  r = await call("POST", "/api/mealie/connect", { url: `${murl}/`, token: "mealie-tok-testers" }, as);
  let msec = JSON.parse(fs.readFileSync(process.env.OPENSKY_SECRETS, "utf8"));
  ok("28 Mealie: the right token → its shopping lists; address and token kept (private file), other secrets kept",
    r.status === 200 && r.body.shoppingLists[0].name === "Groceries" && r.body.url === murl && msec.mealie.token === "mealie-tok-testers" && msec.mealie.url === murl
    && msec.lists.todoist.token === "tok-testers-123" && (fs.statSync(process.env.OPENSKY_SECRETS).mode & 0o077) === 0, r.body);
  const mst = await call("GET", "/api/mealie", undefined, as), st2 = await call("GET", "/api/state", undefined, as);
  ok("29 Mealie: the phone sees only that it's set and the address, never the token",
    mst.body.set === true && mst.body.url === murl && !/mealie-tok-testers/.test(JSON.stringify(mst.body) + JSON.stringify(st2.body) + JSON.stringify(r.body)), mst.body);
  r = await call("POST", "/api/mealie/connect", {}, as);
  ok("30 Mealie: connecting again with nothing typed uses the saved ones; an unpaired phone can't",
    r.status === 200 && r.body.shoppingLists.length === 1 && (await call("POST", "/api/mealie/connect", {}, {})).status === 401, r.body);
  mfake.close();

  // People renamed on the phone: their chores, ticks and points follow (only real renames count)
  const C = require("../lib/chores.js");
  const fam = (...n) => ({ family: { name: "The Testers" }, setup: { port: 0 }, profiles: n.map((name) => ({ name })) });
  fs.writeFileSync(process.env.OPENSKY_SETTINGS, JSON.stringify(fam("Tess", "Toby")));
  let cd = C.save(C.clean({}), { title: "Make bed", who: ["Tess", "Toby"], repeat: "daily", points: 2 }, ["Tess", "Toby"]);
  C.write(C.toggle(cd, cd.chores[0].id, "Tess"));
  const RM = require("../lib/reminders.js");
  RM.write(RM.save(RM.clean({}), { title: "Bring your trumpet", who: ["Tess"], repeat: "days", days: [1, 3] }, ["Tess", "Toby"]));
  const strandsFile = path.join(path.dirname(process.env.OPENSKY_SETTINGS), "strands.json");
  fs.writeFileSync(strandsFile, JSON.stringify({ players: { Tess: { stats: { solved: 4 } }, Toby: { stats: { solved: 1 } } } }));
  r = await call("POST", "/api/save", { settings: fam("Tessa", "Toby"), secrets: {}, renames: [["Tess", "Tessa"], ["Toby", "Bob"], ["Nobody", "Tessa"]] }, as);
  cd = C.read();
  const strands = JSON.parse(fs.readFileSync(strandsFile, "utf8")).players;
  ok("31 a renamed person's chores, ticks, points and game stats follow them; renames that didn't happen are ignored",
    strands.Tessa && strands.Tessa.stats.solved === 4 && !strands.Tess && strands.Toby.stats.solved === 1 &&
    r.status === 200 && cd.chores[0].who.join() === "Tessa,Toby" && C.points(cd, "Tessa") === 2 && C.points(cd, "Tess") === 0 && !cd.chores[0].who.includes("Bob"), cd.chores[0]);
  ok("33 a renamed person's reminders follow them too", RM.read().reminders[0].who.join() === "Tessa", RM.read().reminders);

  h.stopServer("test over");
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`SUMMARY pass=${passed} fail=${failed}`);
  process.exit(failed ? 1 : 0);
})();
