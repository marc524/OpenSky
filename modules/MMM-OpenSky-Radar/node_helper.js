"use strict";
// The Flights page's helper: asks adsb.fi for the aircraft near home (lib/feed.js, from MMM-LiveRadar unchanged) and passes
// them to the page. OpenSky's changes: the feed runs only while the page is showing and the screen is awake: the page
// says LIVE_RADAR_SUBSCRIBE when it shows (and again every minute while it does) and LIVE_RADAR_UNSUBSCRIBE when it
// goes; with nobody left, or nobody heard from in 3 minutes (a closed browser), the feed stops. OPENSKY_ADSB_URL points
// it at another server (tests).
// Tracked flights (lib/flights.js, FlightAware): FLIGHTS_HELLO → FLIGHTS {state} (again on every change);
// FLIGHT_ADD {id, ident, date, label} / FLIGHT_REMOVE {id, flight} / FLIGHT_CHECK {id, flight} → FLIGHT_DONE {id, ok, error?}.
const NodeHelper = require("node_helper");
const path = require("path");
const { Feed, config } = require("./lib/feed");
const flights = require(path.join(global.root_path || process.cwd(), "modules", "opensky-lib", "flights.js"));
const CHECK_AGAIN_MS = 2 * 60 * 1000;   // "Check now" at most this often per flight (each check costs half a cent)

const STALE_MS = 3 * 60 * 1000;
const ADSB = "https://opendata.adsb.fi";

module.exports = NodeHelper.create({
  start() {
    this.clients = new Map(); this.feed = null; this.lastPacket = null;
    this.onFlights = () => this.sendFlights();
    flights.bus.on("change", this.onFlights);
  },

  sendFlights() {
    try { this.sendSocketNotification("FLIGHTS", flights.state()); } catch (e) { console.error(`[OpenSky] flights: ${e.message}`); }
  },

  async flightRequest(notification, payload) {
    const done = (ok, error) => this.sendSocketNotification("FLIGHT_DONE", { id: payload.id, ok, ...(error ? { error } : {}) });
    try {
      if (notification === "FLIGHT_ADD") {
        flights.add({ ident: payload.ident, date: payload.date, label: payload.label });
        console.log("[OpenSky] flights: a flight was added on the screen");
      } else if (notification === "FLIGHT_REMOVE") flights.remove(String(payload.flight || ""));
      else {
        const f = flights.read().flights.find((x) => x.id === payload.flight);
        if (!f) return done(false, "That flight isn't tracked any more");
        if (f.checkedAt && Date.now() - f.checkedAt < CHECK_AGAIN_MS) return done(true);   // (just checked: nothing new yet)
        const checker = process.env.OPENSKY_FLIGHTS_CHECKER === "0" ? new flights.Checker() : flights.service();
        await checker.check(f.id);
      }
      done(true);
    } catch (e) { done(false, e.status === 400 ? e.message : "Something went wrong; try again"); }
  },

  socketNotificationReceived(notification, payload) {
    if (notification === "FLIGHTS_HELLO") return this.sendFlights();
    if (!payload || typeof payload.id !== "string") return;
    if (["FLIGHT_ADD", "FLIGHT_REMOVE", "FLIGHT_CHECK"].includes(notification)) return this.flightRequest(notification, payload);
    if (notification === "LIVE_RADAR_UNSUBSCRIBE") {
      this.clients.delete(payload.id);
      if (!this.clients.size) this.stopFeed();
      return;
    }
    if (notification !== "LIVE_RADAR_SUBSCRIBE") return;
    try {
      const settings = config(payload.config);
      const signature = JSON.stringify(settings);
      if (this.feed && this.signature !== signature) {
        if ([...this.clients.keys()].some((id) => id !== payload.id)) {
          this.sendSocketNotification("LIVE_RADAR_STATUS", { id: payload.id, state: "stopped", message: "Another screen shows the radar for a different place." });
          return;
        }
        this.stopFeed();   // (the same page with new settings)
      }
      const known = this.clients.has(payload.id);
      this.clients.set(payload.id, Date.now());
      if (!this.feed) {
        this.signature = signature;
        const base = process.env.OPENSKY_ADSB_URL;
        const request = base ? (url, opts) => fetch(url.replace(ADSB, base.replace(/\/+$/, "")), opts) : global.fetch;
        this.feed = new Feed(settings,
          (data) => { this.lastPacket = data; this.broadcast("LIVE_RADAR_DATA", data); },
          (status) => this.broadcast("LIVE_RADAR_STATUS", status), request);
        this.feed.start();
      } else if (this.lastPacket && !known) {
        this.sendSocketNotification("LIVE_RADAR_DATA", { id: payload.id, ...this.lastPacket });
      }
    } catch (error) {
      this.sendSocketNotification("LIVE_RADAR_STATUS", { id: payload.id, state: "stopped", message: error.message });
    }
  },

  broadcast(name, data) {
    const now = Date.now();
    for (const [id, seen] of this.clients) if (now - seen > STALE_MS) this.clients.delete(id);
    if (!this.clients.size) { this.stopFeed(); return; }
    for (const id of this.clients.keys()) this.sendSocketNotification(name, { id, ...data });
  },

  stopFeed() {
    if (this.feed) this.feed.stop();
    this.feed = null;
    this.lastPacket = null;
    this.signature = null;
  },

  stop() { this.stopFeed(); flights.bus.off("change", this.onFlights); }
});
