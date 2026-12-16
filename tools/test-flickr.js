// Unit test for lib/flickr.js and the Flickr photo source, against a fake Flickr that checks every OAuth signature.
// Run: node tools/test-flickr.js
const http = require("http");
const fs = require("fs");
const path = require("path");
let pass = 0, fail = 0; const ok = (k, v, i = "") => { v ? pass++ : fail++; console.log(`${v ? "PASS" : "FAIL"}  ${k} ${i}`); };

const KEY = "0123456789abcdef0123456789abcdef", SECRET = "fedcba9876543210";
const JPG = fs.readFileSync(path.join(__dirname, "fixtures", "photos", fs.readdirSync(path.join(__dirname, "fixtures", "photos")).find((f) => /\.jpe?g$/i.test(f))));
let revoked = false, calls = [];

(async () => {
  const fake = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x"), q = Object.fromEntries(u.searchParams);
    const base = `http://127.0.0.1:${fake.address().port}`;
    const send = (code, body, type = "text/plain") => { res.writeHead(code, { "Content-Type": type }); res.end(body); };
    if (u.pathname.startsWith("/img/")) return send(200, JPG, "image/jpeg");
    // every other request must be signed correctly: with the consumer secret, plus the token secret it was given
    const { sign } = require("../lib/flickr.js");
    const tokenSecret = { rt: "rts", at: "ats" }[q.oauth_token] || "";
    const { oauth_signature: sig, ...rest } = q;
    if (q.oauth_consumer_key !== KEY || sig !== sign("GET", `${base}${u.pathname}`, rest, SECRET, tokenSecret)) return send(401, "oauth_problem=signature_invalid");
    calls.push(q.method || u.pathname);
    if (u.pathname === "/oauth/request_token") return send(200, `oauth_callback_confirmed=${q.oauth_callback === "oob"}&oauth_token=rt&oauth_token_secret=rts`);
    if (u.pathname === "/oauth/access_token") {
      if (q.oauth_token !== "rt" || q.oauth_verifier !== "123-456-789") return send(401, "oauth_problem=token_rejected");
      return send(200, "fullname=The%20Testers&oauth_token=at&oauth_token_secret=ats&user_nsid=12345%40N00&username=testers");
    }
    if (u.pathname !== "/rest" || q.oauth_token !== "at") return send(404, "");
    const json = (o) => send(200, JSON.stringify(o), "application/json");
    if (revoked) return json({ stat: "fail", code: 98, message: "Invalid auth token" });
    const photo = (id, w, h, extra = {}) => ({ id, media: "photo", datetaken: "2024-07-04 15:22:10", datetakenunknown: "0", url_k: `${base}/img/${id}.jpg`, width_k: w, height_k: h, ...extra });
    if (q.method === "flickr.photosets.getList") return json({ stat: "ok", photosets: { page: 1, pages: 1, photoset: [{ id: "72157001", title: { _content: "Summer 2024" }, count_photos: 3 }, { id: "72157002", title: { _content: "Private: Grandma" }, count_photos: 1 }] } });
    if (q.method === "flickr.photosets.getPhotos") {
      if (q.photoset_id === "72157001") return json({ stat: "ok", photoset: { page: 1, pages: 1, photo: [photo("1001", 2048, 1365), photo("1002", 1365, 2048), photo("1003", 1365, 2048), { id: "1004", media: "video", url_k: `${base}/img/v.jpg` }] } });
      if (q.photoset_id === "72157002") return json({ stat: "ok", photoset: { page: 1, pages: 1, photo: [photo("2001", 2048, 1365, { datetakenunknown: "1" })] } });
      return json({ stat: "fail", code: 1, message: "Photoset not found" });
    }
    if (q.method === "flickr.people.getPhotos") {
      const page = Number(q.page);
      return json({ stat: "ok", photos: { page, pages: 2, photo: page === 1 ? [photo("1001", 2048, 1365), photo("2001", 2048, 1365)] : [photo("3001", 1600, 1067)] } });
    }
    return json({ stat: "fail", code: 112, message: "Method not found" });
  });
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${fake.address().port}`;
  process.env.OPENSKY_FLICKR_OAUTH_URL = `${base}/oauth`;
  process.env.OPENSKY_FLICKR_API_URL = `${base}/rest`;
  const flickr = require("../lib/flickr.js");
  const { createPhotoSource } = require("../lib/photos.js");

  // the classic OAuth 1.0a example (Twitter's documentation): the same inputs must give the same signature
  const sig = flickr.sign("POST", "https://api.twitter.com/1.1/statuses/update.json", {
    include_entities: "true", status: "Hello Ladies + Gentlemen, a signed OAuth request!",
    oauth_consumer_key: "xvz1evFS4wEEPTGEFPHBog", oauth_nonce: "kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg",
    oauth_signature_method: "HMAC-SHA1", oauth_timestamp: "1318622958",
    oauth_token: "370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb", oauth_version: "1.0"
  }, "kAcSOqF21Fu85e7zjz7ZN2U4ZRhfV3WpwPAoE3Z7kBw", "LswwdoUaIvS8ltyTt5jkRh4J50vUPVVHtR2YPi5kE");
  ok("1 OAuth signature matches the published OAuth 1.0a example", sig === "hCtSmYh+iHYCEqBWrE7C7hYmtUk=", sig);

  ok("2 a key that isn't a Flickr key → says what one looks like", await flickr.requestToken("abc", "def").then(() => false, (e) => e.status === 400 && /32 letters/.test(e.message)));
  ok("3 the wrong secret → Flickr refuses, the message says to check the key", await flickr.requestToken(KEY, "0000000000000000").then(() => false, (e) => e.status === 401 && /Key and Secret/.test(e.message)));
  const pending = await flickr.requestToken(KEY, SECRET);
  ok("4 sign-in starts: Flickr's page asks for read permission only", /\/oauth\/authorize\?oauth_token=rt&perms=read$/.test(pending.url) && pending.tokenSecret === "rts", pending.url);
  ok("5 a wrong code → explains, nothing saved", await flickr.finishSignIn("999-999-999", pending, KEY, SECRET).then(() => false, (e) => e.status === 400 && /didn't work/.test(e.message)));
  ok("6 not a code at all → asks for one like 123-456-789", await flickr.finishSignIn("hello", pending, KEY, SECRET).then(() => false, (e) => /123-456-789/.test(e.message)));
  const t = await flickr.finishSignIn(" 123-456-789 ", pending, KEY, SECRET);
  ok("7 the right code → access token + the account's name", t.token === "at" && t.tokenSecret === "ats" && t.username === "testers" && t.nsid === "12345@N00", JSON.stringify(t));

  const creds = { apiKey: KEY, apiSecret: SECRET, token: t.token, tokenSecret: t.tokenSecret };
  const albums = await flickr.listAlbums(creds);
  ok("8 albums listed, private ones too", albums.length === 2 && albums[0].title === "Summer 2024" && albums[0].count === 3 && albums[1].id === "72157002", JSON.stringify(albums));

  // the photo source, through OpenSky's usual picker
  const secrets = { "photos.flickr.apiKey": KEY, "photos.flickr.apiSecret": SECRET, "photos.flickr.token": "at", "photos.flickr.tokenSecret": "ats" };
  const src = createPhotoSource({ provider: "flickr", albums: [{ id: "72157001", title: "Summer 2024" }] }, (k) => secrets[k] || null);
  const seen = new Map(); let pairs = 0, lonely = false;
  for (let k = 0; k < 20; k++) { const n = await src.next(); n.photos.forEach((p) => seen.set(p.id, p)); if (n.photos.length === 2) pairs++; if (n.photos[0].portrait && n.photos.length !== 2) lonely = true; }
  ok("9 only the chosen album's photos, no video", [...seen.keys()].sort().join() === "1001,1002,1003", [...seen.keys()].join());
  ok("10 portraits detected and shown in pairs", seen.get("1002").portrait && !seen.get("1001").portrait && pairs > 0 && !lonely, `pairs ${pairs}`);
  ok("11 the date taken comes along", seen.get("1001").date === "2024-07-04T12:00:00Z");
  ok("11b the album's saved title comes along (the screensaver shows it)", seen.get("1001").album === "Summer 2024", seen.get("1001").album);
  const img = await src.image("1001");
  ok("12 the image comes through the Pi (the screen never sees a Flickr address or token)", img && img.type === "image/jpeg" && img.body.length === JPG.length);
  ok("13 an id that isn't in the list → nothing", (await src.image("9999")) === null && (await src.image("../../etc/passwd")) === null);

  const two = createPhotoSource({ provider: "flickr", albums: [{ id: "72157001" }, { id: "72157002" }, { id: "72157999" }] }, (k) => secrets[k] || null);
  const ids2 = new Set(); for (let k = 0; k < 30; k++) (await two.next()).photos.forEach((p) => ids2.add(p.id));
  ok("14 several albums together; an album deleted on Flickr is skipped", ["1001", "1002", "1003", "2001"].every((id) => ids2.has(id)) && ids2.size === 4, [...ids2].join());
  ok("15 \"date unknown\" on Flickr → no date shown", (await (async () => { for (let k = 0; k < 40; k++) { const p = (await two.next()).photos.find((x) => x.id === "2001"); if (p) return p.date === null; } return false; })()));

  const all = createPhotoSource({ provider: "flickr", albums: [] }, (k) => secrets[k] || null);
  const ids3 = new Set(); let noAlbum = true; for (let k = 0; k < 30; k++) (await all.next()).photos.forEach((p) => { ids3.add(p.id); if (p.album !== null) noAlbum = false; });
  ok("15b an album saved without a title → no album shown", (await two.next()).photos.every((p) => p.album === null));
  ok("16 no albums chosen → the whole photostream, every page", [...ids3].sort().join() === "1001,2001,3001" && noAlbum, [...ids3].join());

  const noSignIn = createPhotoSource({ provider: "flickr" }, (k) => (k.endsWith("apiKey") ? KEY : k.endsWith("apiSecret") ? SECRET : null));
  ok("17 not signed in → says where to sign in", await noSignIn.next().then(() => false, (e) => /isn't signed in.*Photos → Flickr/.test(e.message)));
  ok("18 nothing set up → says where to set it up", await createPhotoSource({ provider: "flickr" }, () => null).next().then(() => false, (e) => /isn't set up/.test(e.message)));

  revoked = true;
  const fresh = createPhotoSource({ provider: "flickr" }, (k) => secrets[k] || null);
  ok("19 access removed on Flickr → asks to sign in again", await fresh.next().then(() => false, (e) => /sign in again/.test(e.message)));
  calls = [];
  ok("20 a source that already has photos keeps showing them while Flickr fails", (await all.next()).photos.length >= 1 && calls.length === 0);

  fake.close();
  console.log(`SUMMARY pass=${pass} fail=${fail}`);
})();
