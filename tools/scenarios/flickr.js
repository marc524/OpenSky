// Photos from Flickr on the screen (against a fake Flickr that checks every OAuth signature): the chosen album's
// photos show on the Home photo card, portraits in pairs, and the screen never sees a Flickr address or token.
// (Signing in from the phone is tested in tools/test-setup.js and tools/test-flickr.js.)
const http = require("http"), fs = require("fs"), path = require("path");
const { sign } = require("../../lib/flickr.js");
const PORT = 8094, BASE = `http://127.0.0.1:${PORT}`;
const KEY = "0123456789abcdef0123456789abcdef", SECRET = "fedcba9876543210";
const DIR = path.join(__dirname, "..", "fixtures", "photos");
const files = fs.readdirSync(DIR).filter((f) => /\.jpe?g$/i.test(f));
const served = [];
const fake = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x"), q = Object.fromEntries(u.searchParams);
  const m = u.pathname.match(/^\/img\/(\d+)\.jpg$/);
  if (m) { served.push(m[1]); res.writeHead(200, { "Content-Type": "image/jpeg" }); return res.end(fs.readFileSync(path.join(DIR, files[Number(m[1]) % files.length]))); }
  const { oauth_signature: sig, ...rest } = q;
  const json = (o) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
  if (q.oauth_token !== "at" || sig !== sign("GET", `${BASE}${u.pathname}`, rest, SECRET, "ats")) { res.writeHead(401); return res.end("oauth_problem=signature_invalid"); }
  if (q.method === "flickr.photosets.getPhotos" && q.photoset_id === "72157001") {
    const photo = (i, w, h) => ({ id: String(1000 + i), media: "photo", datetaken: "2024-07-04 15:22:10", datetakenunknown: "0", url_k: `${BASE}/img/${1000 + i}.jpg`, width_k: w, height_k: h });
    return json({ stat: "ok", photoset: { page: 1, pages: 1, photo: [photo(0, 2048, 1365), photo(1, 1365, 2048), photo(2, 1365, 2048), photo(3, 2048, 1365)] } });
  }
  json({ stat: "fail", code: 1, message: "Photoset not found" });
});
fake.listen(PORT, "127.0.0.1"); fake.unref();   // (never keep the test run alive)

module.exports = async (page, h) => {
  const ok = (k, v, i) => h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`);
  const shown = () => page.evaluate(() => { const l = [...document.querySelectorAll(".hd-ph-layer.shown")].pop(); return l ? { imgs: [...l.querySelectorAll("img")].map((i) => ({ ok: i.naturalWidth > 0, src: i.getAttribute("src") })), caption: l.querySelector(".hd-ph-caption")?.textContent || "" } : null; });
  for (let i = 0; i < 30 && !((await shown()) || { imgs: [] }).imgs.length; i++) await h.sleep(1000);
  const ph = await shown();
  ok("a photo from the Flickr album is showing", ph && ph.imgs.length >= 1 && ph.imgs.every((x) => x.ok) && served.length >= 1, ph);
  ok("the screen loads it from the Pi (/opensky-photo/…), never from Flickr", ph && ph.imgs.every((x) => /^\/opensky-photo\/\d+/.test(x.src) && !/127\.0\.0\.1:8094|flickr|oauth/i.test(x.src)), ph && ph.imgs.map((x) => x.src));
  const cfg = await page.evaluate(() => JSON.stringify(window.config || {}));
  ok("the key and the sign-in never reach the screen's config", !cfg.includes(KEY) && !cfg.includes(SECRET) && !cfg.includes("\"ats\""));
  await h.shot("home-flickr");
};
module.exports.patchSettings = (s) => { s.photos = { provider: "flickr", albums: [{ id: "72157001", title: "Summer 2024" }], intervalSeconds: 30 }; };
module.exports.patchSecrets = (s) => { s.photos = { ...(s.photos || {}), flickr: { apiKey: KEY, apiSecret: SECRET, token: "at", tokenSecret: "ats", username: "testers" } }; };
module.exports.env = { OPENSKY_FLICKR_API_URL: `${BASE}/rest`, OPENSKY_FLICKR_OAUTH_URL: `${BASE}/oauth` };
