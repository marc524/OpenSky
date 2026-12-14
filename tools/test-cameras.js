// Unit test for lib/synology.js and the Cameras page's node helper, against a fake Synology NAS with Surveillance Station:
// sign in (the password never in a URL), the camera list, the live stream (relayed, NAS address and session kept off
// the screen), a session that ran out, wrong logins, hidden cameras.
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const Module = require("module");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-cameras-"));
process.env.OPENSKY_SECRETS = path.join(tmp, "secrets.json");
process.env.OPENSKY_SETTINGS = path.join(tmp, "opensky.json");
const synology = require("../lib/synology.js");

let passed = 0, failed = 0;
const ok = (name, cond, info) => { cond ? passed++ : failed++; console.log(`${cond ? "PASS" : "FAIL"}  ${name}${info !== undefined ? "  — " + JSON.stringify(info) : ""}`); };
const fails = async (fn) => { try { await fn(); return null; } catch (e) { return e.message; } };

// the fake NAS: user "opensky" / "s3cret!"; cameras 1 Driveway, 2 Backyard, 3 Garage (turned off)
const NAS = { noSS: false, sids: new Set(), logins: 0, urls: [], streams: 0, open: 0 };
let port = 0;
const nas = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => { body += c; });
  req.on("end", () => {
    NAS.urls.push(req.url);
    const u = new URL(req.url, "http://x"), q = Object.fromEntries(u.searchParams), f = Object.fromEntries(new URLSearchParams(body));
    const send = (obj) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
    if (u.pathname === "/webapi/query.cgi") {
      const data = { "SYNO.API.Auth": { path: "entry.cgi", minVersion: 1, maxVersion: 7 } };
      if (!NAS.noSS) data["SYNO.SurveillanceStation.Camera"] = { path: "entry.cgi", minVersion: 1, maxVersion: 9 };
      return send({ success: true, data });
    }
    if (u.pathname === "/webapi/entry.cgi" && req.method === "POST" && f.api === "SYNO.API.Auth" && f.method === "login") {
      if (f.account !== "opensky" || f.passwd !== "s3cret!") return send({ success: false, error: { code: 400 } });
      const sid = `sid${++NAS.logins}`; NAS.sids.add(sid);
      return send({ success: true, data: { sid } });
    }
    if (u.pathname === "/webapi/entry.cgi" && q.api === "SYNO.API.Auth" && q.method === "logout") { NAS.sids.delete(q._sid); return send({ success: true }); }
    if (u.pathname === "/webapi/entry.cgi" && q.api === "SYNO.SurveillanceStation.Camera") {
      if (!NAS.sids.has(q._sid)) return send({ success: false, error: { code: 119 } });
      if (q.method === "List") return send({ success: true, data: { cameras: [{ id: 1, newName: "Driveway", enabled: true }, { id: 2, newName: "Backyard", enabled: true }, { id: 3, newName: "Garage", enabled: false }] } });
      if (q.method === "GetLiveViewPath") return send({ success: true, data: q.idList.split(",").map((id) => ({ id: Number(id), mjpegHttpPath: `http://10.9.9.9:5000/webapi/entry.cgi?api=SYNO.SurveillanceStation.Stream.VideoStreaming&method=Stream&cameraId=${id}&_sid=${q._sid}` })) });
    }
    if (u.pathname === "/webapi/entry.cgi" && q.api === "SYNO.SurveillanceStation.Stream.VideoStreaming") {
      if (!NAS.sids.has(q._sid)) return send({ success: false, error: { code: 119 } });
      NAS.streams++; NAS.open++;
      res.writeHead(200, { "Content-Type": "multipart/x-mixed-replace; boundary=frame" });
      res.write(`--frame\r\nContent-Type: image/jpeg\r\n\r\nCAM${q.cameraId}\r\n`);
      const t = setInterval(() => res.write("--frame\r\nContent-Type: image/jpeg\r\n\r\nMORE\r\n"), 50);
      res.on("close", () => { clearInterval(t); NAS.open--; });
      return;
    }
    res.writeHead(404); res.end();
  });
});

// read a stream's first bytes, then hang up
const firstBytes = (url) => new Promise((resolve, reject) => {
  http.get(url, (res) => {
    let got = "";
    res.setEncoding("utf8");
    res.on("data", (c) => { got += c; if (got.includes("\r\n\r\n") && got.split("\r\n\r\n")[1].length >= 4) { res.destroy(); resolve({ status: res.statusCode, type: res.headers["content-type"], got }); } });
    res.on("end", () => resolve({ status: res.statusCode, type: res.headers["content-type"], got }));
  }).on("error", reject);
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  await new Promise((r) => nas.listen(0, "127.0.0.1", r));
  port = nas.address().port;
  const url = `http://127.0.0.1:${port}`;

  // 1 addresses
  const n = synology.normalizeUrl;
  ok("1 addresses: a bare IP gets http and 5000, :5001 gets https, a trailing / and a path go",
    n("192.168.1.20") === "http://192.168.1.20:5000" && n("nas.local:5001") === "https://nas.local:5001" && n("https://nas:5001/") === "https://nas:5001" && n("http://nas/") === "http://nas:5000" && n(" HTTP://Nas.Local:5000/webman/ ") === "http://nas.local:5000");
  ok("2 …and nonsense is refused with a hint", /http:\/\/192\.168\.1\.20:5000/.test(await fails(async () => n(""))) && /web address/.test(await fails(async () => n("ftp://nas"))));

  // 3-6 connect
  const r = await synology.connect({ url, user: "opensky", password: "s3cret!" });
  ok("3 connect: every camera, with its name and whether it's on", JSON.stringify(r.cameras) === JSON.stringify([{ id: 1, name: "Driveway", enabled: true }, { id: 2, name: "Backyard", enabled: true }, { id: 3, name: "Garage", enabled: false }]) && r.url === url, r);
  ok("4 the password is sent in the request body, never in a URL (NAS logs keep URLs)", !NAS.urls.some((x) => /s3cret|passwd/.test(decodeURIComponent(x))));
  ok("5 connect signs out again afterwards", NAS.sids.size === 0);
  ok("6 a wrong password says so", /user name or password is wrong/.test(await fails(() => synology.connect({ url, user: "opensky", password: "nope" }))));
  NAS.noSS = true;
  ok("7 a NAS without Surveillance Station says so", /no Surveillance Station/.test(await fails(() => synology.connect({ url, user: "opensky", password: "s3cret!" }))));
  NAS.noSS = false;
  ok("8 nothing at that address says so", /Nothing answers|didn't answer|reach/.test(await fails(() => synology.connect({ url: "http://127.0.0.1:1", user: "a", password: "b" }))));
  ok("9 no user or password says so", /user name and password/.test(await fails(() => synology.connect({ url, user: "", password: "" }))));

  // 10-16 the node helper
  fs.mkdirSync(path.join(tmp, "mm", "modules"), { recursive: true });
  fs.symlinkSync(path.join(__dirname, "..", "lib"), path.join(tmp, "mm", "modules", "opensky-lib"));
  global.root_path = path.join(tmp, "mm");
  fs.writeFileSync(path.join(tmp, "nh.js"), "module.exports = { create: (o) => Object.assign({ sendSocketNotification(n, p) { global.__sent.push([n, p]); } }, o) };");
  const origResolve = Module._resolveFilename;
  Module._resolveFilename = function (req, ...a) { return req === "node_helper" ? path.join(tmp, "nh.js") : origResolve.call(this, req, ...a); };
  const sent = (global.__sent = []);
  const last = () => (sent.filter(([x]) => x === "CAM_LIST").pop() || [])[1];
  const h = require("../modules/MMM-OpenSky-Surveillance/node_helper.js");
  let route = null;
  h.expressApp = { get: (p, fn) => { if (p === "/opensky-camera/:id") route = fn; } };
  h.start();
  // the screen's side: MagicMirror's web server, calling the helper's route
  const screen = http.createServer((req, res) => {
    const m = req.url.match(/^\/opensky-camera\/([^/?]+)/);
    res.sendStatus = (c) => { res.writeHead(c); res.end(String(c)); };
    if (!m) return res.sendStatus(404);
    req.params = { id: decodeURIComponent(m[1]) };
    route(req, res);
  });
  await new Promise((rs) => screen.listen(0, "127.0.0.1", rs));
  const cam = (id) => `http://127.0.0.1:${screen.address().port}/opensky-camera/${id}?t=1`;

  await h.socketNotificationReceived("CAM_GET");
  ok("10 not set up: the page says so, and no stream is served", last().set === false && last().cameras.length === 0 && (await firstBytes(cam(1))).status === 404);

  fs.writeFileSync(process.env.OPENSKY_SECRETS, JSON.stringify({ cameras: { url, user: "opensky", password: "s3cret!" } }));
  fs.writeFileSync(process.env.OPENSKY_SETTINGS, JSON.stringify({ cameras: { hide: ["Backyard"] } }));
  await wait(150);   // (secrets.json is re-read once its time settles)
  await h.socketNotificationReceived("CAM_GET");
  ok("11 set up: the cameras that are on and not hidden, ids as text", JSON.stringify(last()) === JSON.stringify({ set: true, cameras: [{ id: "1", name: "Driveway" }] }), last());
  ok("12 nothing about the NAS reaches the screen: no address, user, password or session", !/127\.0\.0\.1|opensky|s3cret|sid/.test(JSON.stringify(sent)));

  const s1 = await firstBytes(cam(1));
  ok("13 the stream is relayed (the NAS called it 10.9.9.9; its address from the settings was used)", s1.status === 200 && /multipart\/x-mixed-replace/.test(s1.type) && s1.got.includes("CAM1"), s1);
  ok("14 a hidden camera, one that's off, or an odd id isn't served", (await firstBytes(cam(2))).status === 404 && (await firstBytes(cam(3))).status === 404 && (await firstBytes(cam("..%2Fx"))).status === 404);
  await wait(200);
  ok("15 the browser hanging up closes the NAS stream too", NAS.open === 0, NAS.open);

  NAS.sids.clear();   // the NAS restarted: the session is gone
  const before = NAS.logins;
  const s2 = await firstBytes(cam(1));
  ok("16 a session that ran out: signs in again by itself", s2.status === 200 && s2.got.includes("CAM1") && NAS.logins === before + 1, { status: s2.status, logins: NAS.logins - before });

  fs.writeFileSync(process.env.OPENSKY_SECRETS, JSON.stringify({ cameras: { url, user: "opensky", password: "wrong" } }));
  await wait(150);
  await h.socketNotificationReceived("CAM_GET");
  ok("17 a changed login is used at once; a wrong one says why", last().set === true && /password is wrong/.test(last().error || ""), last());

  screen.close(); nas.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`SUMMARY pass=${passed} fail=${failed}`);
  process.exit(failed ? 1 : 0);
})();
