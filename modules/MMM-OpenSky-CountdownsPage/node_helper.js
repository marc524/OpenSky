/* MMM-OpenSky-CountdownsPage node helper: adding and removing countdowns from the page (lib/countdowns.js, written straight
 * into opensky.json → countdowns).
 *   CD_GET                          → CD_STATE {items, keepDays}
 *   CD_ADD {title, date, yearly}    → CD_RESULT {ok, error?}
 *   CD_REMOVE {id}                  → CD_RESULT {ok, error?}   (its photo goes too)
 * Every change is pushed to all screens as CD_STATE (and by Home's helper to Home).
 */
const NodeHelper = require("node_helper");
const path = require("path");
const countdowns = require(path.join(global.root_path, "modules", "opensky-lib", "countdowns.js"));

module.exports = NodeHelper.create({
  start() { countdowns.bus.on("change", () => this.sendSocketNotification("CD_STATE", countdowns.list())); },

  socketNotificationReceived(n, p) {
    if (n === "CD_GET") return this.sendSocketNotification("CD_STATE", countdowns.list());
    if (n !== "CD_ADD" && n !== "CD_REMOVE") return;
    try {
      if (n === "CD_ADD") countdowns.add(p && p.title, p && p.date, !!(p && p.yearly));
      else countdowns.remove(String((p && p.id) || ""));
      console.log(`[OpenSky] countdowns: one ${n === "CD_ADD" ? "added" : "removed"} on the screen`);
      this.sendSocketNotification("CD_RESULT", { ok: true });
    } catch (e) {
      if (!e.status) console.error(`[OpenSky] countdowns: ${e.message}`);
      this.sendSocketNotification("CD_RESULT", { ok: false, error: e.status ? e.message : "Couldn't save that" });
    }
  }
});
