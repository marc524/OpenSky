/* MMM-OpenSky-Reminders node helper: the reminders (lib/reminders.js → reminders.json next to opensky.json).
 * Adding, changing and removing need the parent PIN — the same one as Chores (secrets.json → chores.pin; none set:
 * anyone). 5 wrong PINs in a row → a 30-second pause.
 *   RM_GET {people, firstDay}              → RM_STATE {date, board, reminders, pin: {set, length}}
 *   RM_UNLOCK {pin}                        → RM_UNLOCKED {token} | RM_DENIED {wait?}
 *   RM_SAVE {token, reminder} · RM_REMOVE {token, id}
 *                                          → RM_RESULT {ok, error?, locked?} (+ RM_STATE to every screen)
 *   RM_LOCK {token}                        forget the token
 * A token is good for 10 minutes after its last use; the page also locks itself when it's left or the screen goes idle.
 */
const NodeHelper = require("node_helper");
const path = require("path");
const crypto = require("crypto");
const reminders = require(path.join(global.root_path, "modules", "opensky-lib", "reminders.js"));
const chores = require(path.join(global.root_path, "modules", "opensky-lib", "chores.js"));
const { secret } = require(path.join(global.root_path, "modules", "opensky-lib", "secrets.js"));

const MAX_TRIES = 5, PAUSE_S = 30, TOKEN_MS = 10 * 60 * 1000;

module.exports = NodeHelper.create({
  start() {
    this.people = [];
    this.firstDay = 0;
    this.tokens = new Map();   // token → expires at
    this.tries = { wrong: 0, until: 0 };
    reminders.bus.on("change", () => this.sendState());
  },

  pin() {
    const p = secret("chores.pin");
    return p != null && /^\d{4,8}$/.test(String(p)) ? String(p) : null;
  },

  state() {
    const data = reminders.read(), date = chores.ymd(), pin = this.pin();
    return { date, board: reminders.board(data, this.people, date, this.firstDay), reminders: data.reminders, pin: { set: !!pin, length: pin ? pin.length : 4 } };
  },
  sendState() { this.sendSocketNotification("RM_STATE", this.state()); },

  allowed(token) {
    const t = this.tokens.get(String(token || "")), now = Date.now();
    if (!t || t < now) { this.tokens.delete(String(token || "")); return false; }
    this.tokens.set(String(token), now + TOKEN_MS);
    return true;
  },

  socketNotificationReceived(n, p) {
    p = p || {};
    if (n === "RM_GET") {
      if (Array.isArray(p.people)) this.people = p.people.map((x) => String(x).trim()).filter(Boolean).slice(0, 12);
      if (p.firstDay === 1 || p.firstDay === 0) this.firstDay = p.firstDay;
      return this.sendState();
    }
    if (n === "RM_UNLOCK") {
      const pin = this.pin(), now = Date.now();
      const open = () => { const token = crypto.randomBytes(16).toString("hex"); this.tokens.set(token, now + TOKEN_MS); this.sendSocketNotification("RM_UNLOCKED", { token }); };
      if (!pin) return open();
      if (this.tries.until > now) return this.sendSocketNotification("RM_DENIED", { wait: Math.ceil((this.tries.until - now) / 1000) });
      const given = Buffer.from(String(p.pin || "")), want = Buffer.from(pin);
      if (given.length === want.length && crypto.timingSafeEqual(given, want)) { this.tries.wrong = 0; return open(); }
      this.tries.wrong += 1;
      if (this.tries.wrong >= MAX_TRIES) { this.tries.wrong = 0; this.tries.until = now + PAUSE_S * 1000; }
      return this.sendSocketNotification("RM_DENIED", { wait: this.tries.until > now ? PAUSE_S : 0 });
    }
    if (n === "RM_LOCK") { this.tokens.delete(String(p.token || "")); return; }
    if (!["RM_SAVE", "RM_REMOVE"].includes(n)) return;
    if (!this.allowed(p.token)) return this.sendSocketNotification("RM_RESULT", { ok: false, locked: true, error: "Enter the parent PIN again" });
    try {
      if (n === "RM_SAVE") reminders.change((d) => reminders.save(d, p.reminder || {}, this.people, chores.ymd()));
      if (n === "RM_REMOVE") reminders.change((d) => reminders.remove(d, String(p.id || "")));
      console.log(`[OpenSky] reminders: ${n === "RM_SAVE" ? "a reminder saved" : "a reminder removed"} on the screen`);
      this.sendSocketNotification("RM_RESULT", { ok: true });
    } catch (e) {
      if (!e.status) console.error(`[OpenSky] reminders: ${e.message}`);
      this.sendSocketNotification("RM_RESULT", { ok: false, error: e.status ? e.message : "Couldn't save that" });
    }
  }
});
