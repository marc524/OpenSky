/* MMM-OpenSky-Home node helper: the photo card.
 * - PHOTO_INIT {provider, folder, usb, url, albums} → sets up the photo source (folder/USB by default, Immich or Flickr)
 * - PHOTO_NEXT {to?} → PHOTO {photos: [{id, date, place, portrait}], to} | PHOTO_ERROR {message, to}
 *   (to: "saver" for the screensaver's photos, so the photo card and the screensaver each get their own)
 * - GET /opensky-photo/<id> → the image (ids are opaque; file paths, Immich keys and Flickr tokens never reach the screen)
 * Countdowns card: CD_GET → CD_STATE {items, keepDays} (opensky.json → countdowns, lib/countdowns.js), and again after
 *   every change made on the screen (the Countdowns page), so Home shows it without a restart.
 * - GET /opensky-countdown/<id> → a countdown's photo (Home's card and the Countdowns page)
 * Verse of the day: VERSE_GET {version} → VERSE {text, reference, version, date} | VERSE_ERROR {message} (lib/verse.js)
 */
const NodeHelper = require("node_helper");
const path = require("path");
const lib = (f) => require(path.join(global.root_path, "modules", "opensky-lib", f));
const { createPhotoSource } = lib("photos.js");
const { secret } = lib("secrets.js");
const countdowns = lib("countdowns.js");
const verse = lib("verse.js");

module.exports = NodeHelper.create({
  start() {
    this.source = null;
    countdowns.bus.on("change", () => this.sendSocketNotification("CD_STATE", countdowns.list()));
    this.expressApp.get("/opensky-countdown/:id", (req, res) => {
      const img = countdowns.read(req.params.id);
      if (!img) return res.sendStatus(404);
      res.set("Content-Type", img.type);
      res.set("Cache-Control", "no-cache");   // (a new photo from the phone keeps its address)
      res.send(img.body);
    });
    this.expressApp.get("/opensky-photo/:id", async (req, res) => {
      if (!this.source || !/^[A-Za-z0-9-]{8,64}$/.test(req.params.id)) return res.sendStatus(404);
      try {
        const img = await this.source.image(req.params.id);
        if (!img) return res.sendStatus(404);
        res.set("Content-Type", img.type);
        res.set("Cache-Control", "max-age=3600");
        res.send(img.body);
      } catch (e) {
        res.sendStatus(504);
      }
    });
  },

  async socketNotificationReceived(n, p) {
    if (n === "CD_GET") return this.sendSocketNotification("CD_STATE", countdowns.list());
    if (n === "VERSE_GET") {
      try { this.sendSocketNotification("VERSE", await verse.get(p && p.version)); }
      catch (e) { console.error(`[OpenSky] verse of the day: ${e.message}`); this.sendSocketNotification("VERSE_ERROR", { message: e.message }); }
      return;
    }
    if (n === "PHOTO_INIT") {
      this.settings = p || {};
      this.source = createPhotoSource(this.settings, secret);
    } else if (n === "PHOTO_NEXT") {
      const to = p && p.to === "saver" ? "saver" : undefined;
      if (!this.source) return this.sendSocketNotification("PHOTO_ERROR", { message: "Photos aren't set up", to });
      try {
        // Home's card shows one photo at a time; the full-screen screensaver can put two portraits side by side
        this.sendSocketNotification("PHOTO", { ...(await this.source.next({ single: to !== "saver" })), to });
      } catch (e) {
        const folder = ["immich", "flickr"].includes(this.settings.provider) ? null : (this.settings.folder || "~/Pictures");
        const message = /no photos/.test(e.message) && folder
          ? `Add photos from your phone\nSettings → Set up from your phone → Photos\nor put them in ${folder} on the Pi${this.settings.usb !== false ? ", or a folder named OpenSky on a USB stick" : ""}`
          : e.message;
        this.sendSocketNotification("PHOTO_ERROR", { message, to });
      }
    }
  }
});
