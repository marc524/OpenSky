/* Synology Surveillance Station (server side only): sign in, list the cameras, open a camera's live MJPEG stream.
 * The same Web API calls as MMM-SynologySurveillance's MySynoSSClient (Tom Hirschberger, MIT:
 * https://github.com/Tom-Hirschberger/MMM-SynologySurveillance), written for OpenSky: the NAS address, user and password
 * come from secrets.json → cameras (never config.js), and the stream is passed on by the Cameras page's node helper, so
 * the NAS session id never reaches a browser.
 *   const st = station({ url: "http://192.168.1.20:5000", user, password });
 *   await st.cameras()        → [{ id, name, enabled }]
 *   await st.stream(id)       → an http.IncomingMessage (multipart/x-mixed-replace JPEG frames) to pipe on
 * The user needs the "Manager" role in Surveillance Station (Users → Edit → Permissions) since its version 9.2.
 */
const http = require("http");
const https = require("https");

const TIMEOUT_MS = 10000;
const SESSION_GONE = [105, 106, 107, 119];   // "no permission" after a NAS restart, timed out, duplicate login, bad sid → sign in again

const ERRORS = {
  400: "The user name or password is wrong",
  401: "That account is turned off on the NAS",
  402: "That account may not use Surveillance Station",
  403: "That account uses 2-step verification: make a separate user for OpenSky without it",
  404: "The 2-step verification code was wrong",
  407: "The NAS blocked this address after too many wrong passwords (Control Panel → Security → Protection)",
  105: "That account isn't allowed to see the cameras: give it the Manager role in Surveillance Station (Users → Edit → Permissions)",
  102: "This NAS has no Surveillance Station (or it isn't running)",
  103: "Surveillance Station doesn't know that request (an old version?)"
};

/** "192.168.1.20", "nas.local:5001", "https://nas:5001/" → "http(s)://host:port" (5000 = http, 5001 = https). */
function normalizeUrl(input) {
  let s = String(input || "").trim().replace(/\/+$/, "");
  if (!s) throw Object.assign(new Error("Type the NAS address, like http://192.168.1.20:5000"), { status: 400 });
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s) && !/^https?:\/\//i.test(s)) throw Object.assign(new Error("That isn't a web address, like http://192.168.1.20:5000"), { status: 400 });
  if (!/^https?:\/\//i.test(s)) s = (/:5001$/.test(s) ? "https://" : "http://") + s;
  let u;
  try { u = new URL(s); } catch (e) { throw Object.assign(new Error("That isn't a web address, like http://192.168.1.20:5000"), { status: 400 }); }
  if (!/^https?:$/.test(u.protocol) || !u.hostname) throw Object.assign(new Error("That isn't a web address, like http://192.168.1.20:5000"), { status: 400 });
  if (!u.port) u.port = u.protocol === "https:" ? "5001" : "5000";
  return `${u.protocol}//${u.host}`;
}

// One request to the NAS. `stream`: resolve with the response itself (for the video), else with parsed JSON.
// A NAS on the home network usually has a self-made certificate, so https isn't checked against a CA.
function request(url, { form = null, stream = false } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url), mod = u.protocol === "https:" ? https : http;
    const body = form ? new URLSearchParams(form).toString() : null;
    const req = mod.request(u, {
      method: body ? "POST" : "GET",
      rejectUnauthorized: false,
      headers: body ? { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": Buffer.byteLength(body) } : {}
    }, (res) => {
      if (stream) { req.setTimeout(0); return resolve(res); }
      let raw = "";
      res.setEncoding("utf8");
      res.on("data", (c) => { raw += c; if (raw.length > 4e6) req.destroy(new Error("too big")); });
      res.on("end", () => {
        if (res.statusCode !== 200) return reject(Object.assign(new Error(`The NAS answered ${res.statusCode}: is that the DSM address (port 5000 or 5001)?`), { status: 502 }));
        try { resolve(JSON.parse(raw)); } catch (e) { reject(Object.assign(new Error("That address didn't answer like a Synology NAS"), { status: 502 })); }
      });
    });
    req.setTimeout(TIMEOUT_MS, () => req.destroy(Object.assign(new Error("The NAS didn't answer in time"), { code: "ETIMEDOUT" })));
    req.on("error", (e) => reject(e.status ? e : Object.assign(new Error(
      e.code === "ECONNREFUSED" ? "Nothing answers at that address and port"
        : e.code === "ENOTFOUND" || e.code === "EAI_AGAIN" ? "That NAS name isn't known on this network: try its IP address"
          : e.code === "ETIMEDOUT" || e.code === "EHOSTUNREACH" ? "The NAS didn't answer: is the address right and the NAS on?"
            : `Couldn't reach the NAS (${e.code || e.message})`), { status: 502 })));
    if (body) req.write(body);
    req.end();
  });
}

function apiError(code) {
  return Object.assign(new Error(ERRORS[code] || `The NAS said no (error ${code})`), { status: code === 400 || code === 401 || code === 402 || code === 403 ? 409 : 502, code });
}

function station({ url, user, password }) {
  const base = normalizeUrl(url);
  let apis = null, sid = null, signingIn = null;

  async function info() {
    if (apis) return apis;
    const r = await request(`${base}/webapi/query.cgi?api=SYNO.API.Info&method=Query&version=1&query=SYNO.API.Auth,SYNO.SurveillanceStation.Camera`);
    if (!r || !r.success || !r.data) throw Object.assign(new Error("That address didn't answer like a Synology NAS"), { status: 502 });
    if (!r.data["SYNO.SurveillanceStation.Camera"]) throw apiError(102);
    apis = r.data;
    return apis;
  }

  async function signIn() {
    if (!user || !password) throw Object.assign(new Error("Type the NAS user name and password"), { status: 400 });
    const a = (await info())["SYNO.API.Auth"];
    const r = await request(`${base}/webapi/${a.path}`, { form: {
      api: "SYNO.API.Auth", method: "login", version: Math.min(a.maxVersion, 6),
      account: user, passwd: password, session: "SurveillanceStation", format: "sid"
    } });
    if (!r.success) throw apiError(r.error && r.error.code);
    sid = r.data.sid;
    return sid;
  }
  const session = () => sid ? Promise.resolve(sid) : (signingIn = signingIn || signIn().finally(() => { signingIn = null; }));

  async function camApi(method, params = {}, again = true) {
    const c = (await info())["SYNO.SurveillanceStation.Camera"];
    const s = await session();
    const q = new URLSearchParams({ api: "SYNO.SurveillanceStation.Camera", method, version: c.maxVersion, ...params, _sid: s });
    const r = await request(`${base}/webapi/${c.path}?${q}`);
    if (r.success) return r.data;
    const code = r.error && r.error.code;
    if (again && SESSION_GONE.includes(code)) { if (sid === s) sid = null; return camApi(method, params, false); }
    throw apiError(code);
  }

  return {
    base,
    async cameras() {
      const d = await camApi("List");
      return (d.cameras || []).map((c) => ({ id: c.id, name: String(c.newName || c.name || `Camera ${c.id}`), enabled: c.enabled !== false }));
    },
    // The live MJPEG stream. The NAS may name itself by another address (an internal one): its address from the settings is used.
    async stream(id, again = true) {
      const d = await camApi("GetLiveViewPath", { idList: String(id) });
      const p = (Array.isArray(d) ? d : []).find((x) => String(x.id) === String(id));
      if (!p || !p.mjpegHttpPath) throw Object.assign(new Error("No such camera"), { status: 404 });
      const u = new URL(p.mjpegHttpPath, base), b = new URL(base);
      u.protocol = b.protocol; u.host = b.host;
      const res = await request(u.toString(), { stream: true });
      if (res.statusCode === 200 && !/json/i.test(res.headers["content-type"] || "")) return res;
      res.resume();
      if (again) { sid = null; return this.stream(id, false); }   // an old session: sign in again once
      throw Object.assign(new Error("The camera's stream didn't open"), { status: 502 });
    },
    async signOut() {
      if (!sid || !apis) return;
      const a = apis["SYNO.API.Auth"], s = sid;
      sid = null;
      try { await request(`${base}/webapi/${a.path}?${new URLSearchParams({ api: "SYNO.API.Auth", method: "logout", version: Math.min(a.maxVersion, 6), session: "SurveillanceStation", _sid: s })}`); } catch (e) { /* gone anyway */ }
    }
  };
}

/** Check an address + login: → { url, cameras } (the phone page's "Connect"). */
async function connect(creds) {
  const st = station(creds);
  try { return { url: st.base, cameras: await st.cameras() }; } finally { await st.signOut(); }
}

module.exports = { station, connect, normalizeUrl, ERRORS };
