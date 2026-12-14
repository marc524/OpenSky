/* MMM-OpenSky-Surveillance: the Cameras page. Every camera of a Synology Surveillance Station, live, in a grid; tap one to
 * see it large (arrows go to the next one), tap "All cameras" to go back. A camera added in Surveillance Station shows
 * up by itself; phone setup → Cameras has the NAS login and can hide some.
 * The video comes from the node helper (GET /opensky-camera/<id>, passed through from the NAS), and only while the page
 * is showing and the screen is awake: a hidden page or a sleeping screen holds no stream open.
 * A camera that can't be reached says so and is tried again every 10 seconds.
 * (After MMM-SynologySurveillance by Tom Hirschberger, MIT: https://github.com/Tom-Hirschberger/MMM-SynologySurveillance)
 */
Module.register("MMM-OpenSky-Surveillance", {
  defaults: {
    retrySeconds: 10,
    refreshMinutes: 10   // the camera list again (a camera added on the NAS) while the page is showing
  },

  getStyles() { return ["MMM-OpenSky-Surveillance.css"]; },
  getScripts() { return ["modules/opensky-lib/client/opensky-client.js"]; },

  start() {
    this.list = null;        // CAM_LIST
    this.big = null;         // the id shown large, or null for the grid
    this.showing = false;    // page on screen
    this.asleep = false;
    this.timers = new Map(); // id → retry timer
    this.sendSocketNotification("CAM_GET");
    setInterval(() => { if (this.live()) this.sendSocketNotification("CAM_GET"); }, this.config.refreshMinutes * 60 * 1000);
  },

  live() { return this.showing && !this.asleep; },

  getDom() {
    if (!this.root) {
      this.root = document.createElement("div");
      this.root.className = "cam-root";
      this.root.innerHTML = `
        <header class="cam-head">
          <span class="cam-title">${window.OpenSkyIcons ? window.OpenSkyIcons.svg("video") : ""}<span class="cam-heading">Cameras</span></span>
          <button type="button" class="cam-back" hidden>All cameras</button>
        </header>
        <div class="cam-msg" hidden></div>
        <div class="cam-grid"></div>`;
      this.root.querySelector(".cam-back").onclick = () => { this.big = null; this.render(); };
      setTimeout(() => { if (!this.hidden) { this.showing = true; this.render(); } }, 0);   // (the first page shown gets no resume())
    }
    this.render();
    return this.root;
  },

  resume() { this.showing = true; this.sendSocketNotification("CAM_GET"); this.render(); },
  suspend() { this.showing = false; this.big = null; this.stopAll(); },

  notificationReceived(n, p) {
    if (n === "OPENSKY_SCREEN_SLEEP") {
      this.asleep = !!p;
      if (this.asleep) this.stopAll(); else if (this.showing) this.render();
    }
  },

  socketNotificationReceived(n, p) {
    if (n !== "CAM_LIST" || !p) return;
    const before = this.list ? JSON.stringify(this.list) : "";
    this.list = p;
    if (this.big && !p.cameras.some((c) => c.id === this.big)) this.big = null;
    if (JSON.stringify(p) !== before) this.render();
  },

  stopAll() {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    if (!this.root) return;
    // an <img> keeps its stream open until its src goes: drop them all
    this.root.querySelectorAll(".cam-video").forEach((img) => { img.onerror = null; img.removeAttribute("src"); img.remove(); });
  },

  esc(t) { return String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]); },

  render() {
    if (!this.root) return;
    this.stopAll();
    const grid = this.root.querySelector(".cam-grid"), msg = this.root.querySelector(".cam-msg"), back = this.root.querySelector(".cam-back");
    const L = this.list, cams = (L && L.cameras) || [];
    const note = !L ? "Looking for the cameras…"
      : !L.set ? "No cameras yet. Connect your Synology NAS from your phone: Settings → Set up from your phone → Cameras."
        : L.error ? `Can't reach the cameras: ${L.error}.`
          : !cams.length ? "Surveillance Station has no cameras to show (or they are all hidden: phone setup → Cameras)." : "";
    msg.textContent = note;
    msg.hidden = !note;
    const shown = this.big ? cams.filter((c) => c.id === this.big) : cams;
    back.hidden = !this.big;
    grid.dataset.count = String(Math.min(shown.length, 9));
    grid.classList.toggle("cam-one", !!this.big);
    grid.innerHTML = shown.map((c) => `
      <div class="cam-tile" data-id="${this.esc(c.id)}">
        <div class="cam-off">Connecting…</div>
        <span class="cam-name">${this.esc(c.name)}</span>
        ${this.big && cams.length > 1 ? `<button type="button" class="cam-arrow cam-prev" aria-label="Previous camera">‹</button><button type="button" class="cam-arrow cam-next" aria-label="Next camera">›</button>` : ""}
      </div>`).join("");
    grid.querySelectorAll(".cam-tile").forEach((tile) => {
      const id = tile.dataset.id;
      tile.onclick = (e) => {
        if (e.target.closest(".cam-arrow")) return;
        if (!this.big && cams.length > 1) { this.big = id; this.render(); }
      };
      const step = (by) => { const i = cams.findIndex((c) => c.id === id); this.big = cams[(i + by + cams.length) % cams.length].id; this.render(); };
      const prev = tile.querySelector(".cam-prev"), next = tile.querySelector(".cam-next");
      if (prev) prev.onclick = () => step(-1);
      if (next) next.onclick = () => step(1);
      if (this.live()) this.play(tile);
    });
  },

  // start one camera's stream in its tile; on an error say so and try again later (while the page is still up)
  play(tile) {
    const id = tile.dataset.id, off = tile.querySelector(".cam-off");
    const img = document.createElement("img");
    img.className = "cam-video";
    img.alt = "";
    img.onload = () => { off.hidden = true; };   // (an MJPEG stream fires load with its first picture)
    img.onerror = () => {
      img.onerror = null; img.removeAttribute("src"); img.remove();
      off.hidden = false;
      off.textContent = "Can't reach this camera, trying again…";
      clearTimeout(this.timers.get(id));
      this.timers.set(id, setTimeout(() => { this.timers.delete(id); if (this.live() && tile.isConnected) this.play(tile); }, this.config.retrySeconds * 1000));
    };
    img.src = `/opensky-camera/${encodeURIComponent(id)}?t=${Date.now()}`;   // (a new address each time: no cached picture)
    tile.prepend(img);
  }
});
