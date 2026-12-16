/* OpenSky Flickr (server side): sign in to a Flickr account and read its photos, private ones included.
 *
 * Sign-in is Flickr's OAuth 1.0a, guided from the phone setup page (no address to copy, unlike Google):
 *   1. the family gets their own free API key at flickr.com/services/apps/create (docs/flickr.md);
 *   2. phone setup: paste its Key + Secret → "Get the Flickr sign-in" (requestToken, callback "oob") → the phone opens
 *      Flickr, the family allows OpenSky to *read* their photos → Flickr shows a code like 123-456-789 → type it on
 *      the phone (finishSignIn) → the access token is saved in secrets.json → photos.flickr.
 *   (Permission "read" only: OpenSky never changes anything on Flickr.)
 *
 * secrets.json → photos.flickr: { apiKey, apiSecret, token, tokenSecret, username }
 * opensky.json → photos: { provider: "flickr", albums: [{ id, title }] }   (no albums = the whole photostream)
 *
 * Tests point it at a fake Flickr with OPENSKY_FLICKR_OAUTH_URL and OPENSKY_FLICKR_API_URL.
 */
const crypto = require("crypto");

const OAUTH = () => process.env.OPENSKY_FLICKR_OAUTH_URL || "https://www.flickr.com/services/oauth";
const API = () => process.env.OPENSKY_FLICKR_API_URL || "https://api.flickr.com/services/rest";
const TIMEOUT = 20000;
// sizes for the screen, biggest useful first (2048, 1600, 1024, 800 px on the long side)
const SIZES = ["k", "h", "l", "c"];
const MAX_PHOTOS = 5000;   // per refresh: plenty for a slideshow, and quick to list (500 per request)

class FlickrError extends Error { constructor(m, status) { super(m); this.status = status; } }

/* ---------------- OAuth 1.0a signing (RFC 5849, HMAC-SHA1) ---------------- */
// RFC 3986 percent-encoding (encodeURIComponent leaves !'()* alone; OAuth wants them encoded)
const enc = (s) => encodeURIComponent(String(s)).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** The signature for a request: params = every query/body parameter plus the oauth_* ones (not oauth_signature). */
function sign(method, url, params, consumerSecret, tokenSecret = "") {
  const norm = Object.entries(params).map(([k, v]) => [enc(k), enc(v)]).sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1));
  const base = [method.toUpperCase(), enc(url), enc(norm.map(([k, v]) => `${k}=${v}`).join("&"))].join("&");
  return crypto.createHmac("sha1", `${enc(consumerSecret)}&${enc(tokenSecret)}`).update(base).digest("base64");
}

/** GET url with params, signed; returns the response text. */
async function signedGet(url, params, consumerKey, consumerSecret, token, tokenSecret) {
  const all = {
    ...params,
    oauth_consumer_key: consumerKey,
    oauth_nonce: crypto.randomBytes(16).toString("hex"),
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: String(Math.floor(Date.now() / 1000)),
    oauth_version: "1.0"
  };
  if (token) all.oauth_token = token;
  all.oauth_signature = sign("GET", url, all, consumerSecret, tokenSecret || "");
  const q = Object.entries(all).map(([k, v]) => `${enc(k)}=${enc(v)}`).join("&");
  let res;
  try { res = await fetch(`${url}?${q}`, { signal: AbortSignal.timeout(TIMEOUT) }); } catch (e) { throw new FlickrError("Couldn't reach Flickr — is the Pi online?", 502); }
  const text = await res.text();
  if (!res.ok) {
    // OAuth errors come back as "oauth_problem=signature_invalid&…"
    const problem = new URLSearchParams(text).get("oauth_problem");
    if (problem === "token_rejected" || problem === "token_expired" || problem === "verifier_invalid") throw new FlickrError("That code didn't work (it may have expired). Tap “Get the Flickr sign-in” and try again.", 400);
    if (problem === "signature_invalid" || problem === "consumer_key_unknown" || res.status === 401) throw new FlickrError("Flickr didn't accept the key — check the Key and Secret (flickr.com → You → Apps By You)", 401);
    throw new FlickrError(`Flickr answered HTTP ${res.status}${problem ? ` (${problem})` : ""}`, 502);
  }
  return text;
}

/* ---------------- sign-in ---------------- */
const keysOk = (key, secret) => /^[0-9a-f]{32}$/i.test(String(key || "")) && /^[0-9a-f]{16}$/i.test(String(secret || ""));

/** Start a sign-in: the address to open on the phone, plus what finishSignIn needs back (keep it on the Pi). */
async function requestToken(apiKey, apiSecret) {
  if (!keysOk(apiKey, apiSecret)) throw new FlickrError("That doesn't look like a Flickr key: the Key has 32 letters and digits, the Secret 16", 400);
  const r = new URLSearchParams(await signedGet(`${OAUTH()}/request_token`, { oauth_callback: "oob" }, apiKey, apiSecret));
  if (r.get("oauth_callback_confirmed") !== "true" || !r.get("oauth_token")) throw new FlickrError("Flickr didn't start the sign-in — try again", 502);
  const token = r.get("oauth_token"), tokenSecret = r.get("oauth_token_secret") || "";
  return { url: `${OAUTH()}/authorize?oauth_token=${enc(token)}&perms=read`, token, tokenSecret, at: Date.now() };
}

/** Finish it with the code Flickr showed ("123-456-789"). → { token, tokenSecret, username, nsid } */
async function finishSignIn(code, pending, apiKey, apiSecret) {
  if (!pending || !pending.token) throw new FlickrError("Tap “Get the Flickr sign-in” first", 400);
  const verifier = String(code || "").replace(/\s+/g, "").trim();
  if (!/^[0-9-]{6,20}$/.test(verifier)) throw new FlickrError("Type the code Flickr showed, like 123-456-789", 400);
  const r = new URLSearchParams(await signedGet(`${OAUTH()}/access_token`, { oauth_verifier: verifier }, apiKey, apiSecret, pending.token, pending.tokenSecret));
  if (!r.get("oauth_token") || !r.get("oauth_token_secret")) throw new FlickrError("Flickr didn't finish the sign-in — try again", 502);
  return { token: r.get("oauth_token"), tokenSecret: r.get("oauth_token_secret"), username: r.get("username") || r.get("fullname") || "", nsid: r.get("user_nsid") || "" };
}

/* ---------------- the API ---------------- */
/** creds: { apiKey, apiSecret, token, tokenSecret } (from secrets.json → photos.flickr) */
async function api(creds, method, params = {}) {
  if (!creds || !creds.apiKey || !creds.apiSecret) throw new FlickrError("Flickr isn't set up: Settings → Set up from your phone → Photos → Flickr", 400);
  if (!creds.token || !creds.tokenSecret) throw new FlickrError("Flickr isn't signed in: Settings → Set up from your phone → Photos → Flickr", 400);
  const text = await signedGet(API(), { ...params, method, format: "json", nojsoncallback: "1" }, creds.apiKey, creds.apiSecret, creds.token, creds.tokenSecret);
  let j; try { j = JSON.parse(text); } catch (e) { throw new FlickrError("Flickr sent something unexpected", 502); }
  if (j.stat !== "ok") {
    // 98 = invalid auth token (signed out on Flickr, or the app's access removed); 100 = invalid API key
    if (j.code === 98 || j.code === 99) throw new FlickrError("The Flickr sign-in stopped working — sign in again on the phone page (Photos → Flickr)", 401);
    if (j.code === 100) throw new FlickrError("Flickr didn't accept the API key — check it on the phone page (Photos → Flickr)", 401);
    throw new FlickrError(`Flickr: ${j.message || "error " + j.code}`, 502);
  }
  return j;
}

/** The account's albums, private ones included: [{ id, title, count }] */
async function listAlbums(creds) {
  const out = [];
  for (let page = 1; page <= 10; page++) {
    const j = await api(creds, "flickr.photosets.getList", { per_page: "500", page: String(page) });
    const sets = (j.photosets && j.photosets.photoset) || [];
    for (const s of sets) out.push({ id: String(s.id), title: String((s.title && s.title._content) || "Untitled"), count: Number(s.count_photos ?? s.photos) || 0 });
    if (page >= Number((j.photosets && j.photosets.pages) || 1)) break;
  }
  return out;
}

// one photo from a list call → { id, url, portrait, date } (null without a usable size, e.g. a video)
function toPhoto(p) {
  if (!p || !/^\d{4,20}$/.test(String(p.id)) || (p.media && p.media !== "photo")) return null;
  const size = SIZES.find((s) => p[`url_${s}`]);
  if (!size) return null;
  const w = Number(p[`width_${size}`]), h = Number(p[`height_${size}`]);
  const known = p.datetaken && String(p.datetakenunknown) !== "1" && /^\d{4}-\d\d-\d\d/.test(p.datetaken);
  return { id: String(p.id), url: p[`url_${size}`], portrait: !!(w && h && h > w), date: known ? `${p.datetaken.slice(0, 10)}T12:00:00Z` : null };
}

/** Photos from the chosen albums (each with `album`: the album's id), or the whole photostream when none are chosen (private photos included). */
async function listPhotos(creds, albums) {
  const extras = ["media", "date_taken", ...SIZES.map((s) => `url_${s}`)].join(",");
  const out = [], seen = new Set();
  const add = (list, album) => { for (const p of list) { const x = toPhoto(p); if (x && !seen.has(x.id)) { seen.add(x.id); if (album) x.album = album; out.push(x); } } };
  const ids = (Array.isArray(albums) ? albums : []).map((a) => String((a && a.id) || a)).filter((id) => /^\d{4,30}$/.test(id));
  if (ids.length) {
    for (const id of ids) {
      for (let page = 1; page <= 20 && out.length < MAX_PHOTOS; page++) {
        let j;
        try { j = await api(creds, "flickr.photosets.getPhotos", { photoset_id: id, extras, media: "photos", per_page: "500", page: String(page) }); }
        catch (e) { if (e.status === 502 && /not found/i.test(e.message)) break; throw e; }   // an album deleted on Flickr: skip it
        add((j.photoset && j.photoset.photo) || [], id);   // the photo remembers its album (the first chosen one it's in)
        if (page >= Number((j.photoset && j.photoset.pages) || 1)) break;
      }
    }
  } else {
    for (let page = 1; page <= 20 && out.length < MAX_PHOTOS; page++) {
      const j = await api(creds, "flickr.people.getPhotos", { user_id: "me", extras, media: "photos", per_page: "500", page: String(page) });
      add((j.photos && j.photos.photo) || []);
      if (page >= Number((j.photos && j.photos.pages) || 1)) break;
    }
  }
  return out;
}

module.exports = { requestToken, finishSignIn, listAlbums, listPhotos, sign, FlickrError };
