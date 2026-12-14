/* MMM-OpenSky-Chores node helper: the chore list (lib/chores.js → chores.json next to opensky.json) and the parent PIN
 * (secrets.json → chores.pin, 4–8 digits; it never leaves the Pi). Ticking off is for everyone; adding, changing and
 * removing chores and adjusting points need the PIN (none set: anyone). 5 wrong PINs in a row → a 30-second pause.
 *   CH_GET {people, firstDay}              → CH_STATE {date, board, chores, pin: {set, length}}
 *   CH_TOGGLE {id, name}                   → CH_STATE to every screen | CH_ERROR {message}
 *   CH_UNLOCK {pin}                        → CH_UNLOCKED {token} | CH_DENIED {wait?, error?}
 *   CH_SAVE {token, chore} · CH_REMOVE {token, id} · CH_ADJUST {token, name, points, note}
 *                                          → CH_RESULT {ok, error?} (+ CH_STATE to every screen)
 *   CH_LOCK {token}                        forget the token
 * A token is good for 10 minutes after its last use; the page also locks itself when it's left or the screen goes idle.
 */
const NodeHelper = require("node_helper");
const path = require("path");
const crypto = require("crypto");
const chores = require(path.join(global.root_path, "modules", "opensky-lib", "chores.js"));
const { secret } = require(path.join(global.root_path, "modules", "opensky-lib", "secrets.js"));

const MAX_TRIES = 5, PAUSE_S = 30, TOKEN_MS = 10 * 60 * 1000;

module.exports = NodeHelper.create({
  start() {
    this.people = [];
    this.firstDay = 0;
    this.tokens = new Map();   // token → expires at
    this.tries = { wrong: 0, until: 0 };
    chores.bus.on("change", () => this.sendState());
  },

  pin() {
    const p = secret("chores.pin");
    return p != null && /^\d{4,8}$/.test(String(p)) ? String(p) : null;
  },

  state() {
    const data = chores.read(), date = chores.ymd(), pin = this.pin();
    return { date, board: chores.board(data, this.people, date, this.firstDay), chores: data.chores, pin: { set: !!pin, length: pin ? pin.length : 4 } };
  },
  sendState() { this.sendSocketNotification("CH_STATE", this.state()); },

  allowed(token) {
    const t = this.tokens.get(String(token || "")), now = Date.now();
    if (!t || t < now) { this.tokens.delete(String(token || "")); return false; }
    this.tokens.set(String(token), now + TOKEN_MS);
    return true;
  },

  socketNotificationReceived(n, p) {
    p = p || {};
    if (n === "CH_GET") {
      if (Array.isArray(p.people)) this.people = p.people.map((x) => String(x).trim()).filter(Boolean).slice(0, 12);
      if (p.firstDay === 1 || p.firstDay === 0) this.firstDay = p.firstDay;
      return this.sendState();
    }
    if (n === "CH_TOGGLE") {
      try { chores.change((d) => chores.toggle(d, String(p.id || ""), String(p.name || ""), chores.ymd(), this.firstDay)); }
      catch (e) { this.sendSocketNotification("CH_ERROR", { message: e.status ? e.message : "Couldn't save that" }); if (!e.status) console.error(`[OpenSky] chores: ${e.message}`); }
      return;
    }
    if (n === "CH_UNLOCK") {
      const pin = this.pin(), now = Date.now();
      const open = () => { const token = crypto.randomBytes(16).toString("hex"); this.tokens.set(token, now + TOKEN_MS); this.sendSocketNotification("CH_UNLOCKED", { token }); };
      if (!pin) return open();   // no PIN set: anyone can manage (the page says how to set one)
      if (this.tries.until > now) return this.sendSocketNotification("CH_DENIED", { wait: Math.ceil((this.tries.until - now) / 1000) });
      const given = Buffer.from(String(p.pin || "")), want = Buffer.from(pin);
      if (given.length === want.length && crypto.timingSafeEqual(given, want)) { this.tries.wrong = 0; return open(); }
      this.tries.wrong += 1;
      if (this.tries.wrong >= MAX_TRIES) { this.tries.wrong = 0; this.tries.until = now + PAUSE_S * 1000; }
      return this.sendSocketNotification("CH_DENIED", { wait: this.tries.until > now ? PAUSE_S : 0 });
    }
    if (n === "CH_LOCK") { this.tokens.delete(String(p.token || "")); return; }
    if (!["CH_SAVE", "CH_REMOVE", "CH_ADJUST"].includes(n)) return;
    if (!this.allowed(p.token)) return this.sendSocketNotification("CH_RESULT", { ok: false, locked: true, error: "Enter the parent PIN again" });
    try {
      if (n === "CH_SAVE") chores.change((d) => chores.save(d, p.chore || {}, this.people, chores.ymd()));
      if (n === "CH_REMOVE") chores.change((d) => chores.remove(d, String(p.id || "")));
      if (n === "CH_ADJUST") chores.change((d) => chores.adjustPoints(d, p.name, p.points, p.note, this.people));
      console.log(`[OpenSky] chores: ${n === "CH_SAVE" ? "a chore saved" : n === "CH_REMOVE" ? "a chore removed" : "points adjusted"} on the screen`);
      this.sendSocketNotification("CH_RESULT", { ok: true });
    } catch (e) {
      if (!e.status) console.error(`[OpenSky] chores: ${e.message}`);
      this.sendSocketNotification("CH_RESULT", { ok: false, error: e.status ? e.message : "Couldn't save that" });
    }
  }
});
