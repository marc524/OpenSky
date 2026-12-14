/* MMM-OpenSky-Surveillance node helper: the cameras of a Synology Surveillance Station (lib/synology.js).
 * - CAM_GET → CAM_LIST { set, cameras: [{ id, name }], error? }   (every camera the NAS has and isn't hidden, in its order)
 * - GET /opensky-camera/<id> → that camera's live MJPEG stream, passed through from the NAS: the browser never sees the
 *   NAS address, login or session id. Only cameras in the list are served.
 * Where: secrets.json → cameras { url, user, password } (phone setup → Cameras); opensky.json → cameras.hide [names].
 * Both are read again on every CAM_GET, so a change from the phone shows without a restart.
 * (The Synology calls follow MMM-SynologySurveillance by Tom Hirschberger, MIT.)
 */
const NodeHelper = require("node_helper");
const fs = require("fs");
const path = require("path");
const lib = (f) => require(path.join(global.root_path, "modules", "opensky-lib", f));
const { secret } = lib("secrets.js");
const { SETTINGS } = lib("backup.js");
const synology = lib("synology.js");

module.exports = NodeHelper.create({
  start() {
    this.st = null; this.key = ""; this.shown = new Set();
    this.expressApp.get("/opensky-camera/:id", async (req, res) => {
      const id = req.params.id;
      if (!/^\d{1,9}$/.test(id) || !this.shown.has(id) || !this.station()) return res.sendStatus(404);
      let up = null, closed = false;
      req.on("close", () => { closed = true; if (up) up.destroy(); });
      try {
        up = await this.station().stream(id);
        if (closed) return up.destroy();
        res.writeHead(200, { "Content-Type": up.headers["content-type"] || "multipart/x-mixed-replace", "Cache-Control": "no-store" });
        up.on("error", () => res.end());
        up.pipe(res);
      } catch (e) {
        if (!closed) res.sendStatus(e.status === 404 ? 404 : 502);
      }
    });
  },

  stop() { if (this.st) this.st.signOut(); },

  // the NAS from secrets.json; a new one (signed in afresh) when the address or login changed
  station() {
    const c = secret("cameras", {}) || {};
    if (!c.url || !c.user || !c.password) { if (this.st) this.st.signOut(); this.st = null; this.key = ""; return null; }
    const key = JSON.stringify([c.url, c.user, c.password]);
    if (key !== this.key) {
      if (this.st) this.st.signOut();
      try { this.st = synology.station(c); } catch (e) { this.st = null; }
      this.key = key;
    }
    return this.st;
  },

  hidden() {
    try { const s = JSON.parse(fs.readFileSync(SETTINGS, "utf8")) || {}; return new Set((s.cameras && Array.isArray(s.cameras.hide)) ? s.cameras.hide.map(String) : []); }
    catch (e) { return new Set(); }
  },

  async socketNotificationReceived(n) {
    if (n !== "CAM_GET") return;
    const st = this.station();
    if (!st) { this.shown = new Set(); return this.sendSocketNotification("CAM_LIST", { set: false, cameras: [] }); }
    try {
      const hide = this.hidden();
      const cameras = (await st.cameras()).filter((c) => c.enabled && !hide.has(c.name)).map((c) => ({ id: String(c.id), name: c.name }));
      this.shown = new Set(cameras.map((c) => c.id));
      this.sendSocketNotification("CAM_LIST", { set: true, cameras });
    } catch (e) {
      console.error(`[OpenSky] cameras: ${e.message}`);
      this.sendSocketNotification("CAM_LIST", { set: true, cameras: [], error: e.message });
    }
  }
});
