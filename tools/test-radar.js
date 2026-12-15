// The Flights page (key radar, MMM-OpenSky-Radar + its node helper) against a fake adsb.fi: aircraft near home reach the page, two
// pages share one feed, and the feed stops when nobody is looking (page gone, screen asleep, or a browser that went away).
// Run: node tools/test-radar.js
const http = require("http");
const path = require("path");
const Module = require("module");

let passed = 0, failed = 0;
const ok = (name, cond, info) => { if (cond) { passed++; console.log(`PASS  ${name}`); } else { failed++; console.log(`FAIL  ${name}${info !== undefined ? "  — " + JSON.stringify(info) : ""}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const HOME = { latitude: 40.5, longitude: -82.25 };
let hits = [];
const server = http.createServer((req, res) => {
  hits.push(req.url);
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ now: Date.now() / 1000, ac: [
    { hex: "a1b2c3", lat: 40.55, lon: -82.2, seen_pos: 1, flight: "TST123  ", r: "N123TS", t: "B738", alt_baro: 5000, gs: 250, track: 90 },
    { hex: "abcdef", lat: 40.48, lon: -82.26, seen_pos: 2, category: "A7", r: "N9HELI", t: "EC35", alt_baro: 900, gs: 90, track: 180 },
    { hex: "fff000", lat: 42.9, lon: -82.25, seen_pos: 1, flight: "FAR1", alt_baro: 30000 },      // 166 miles away
    { hex: "0f0f0f", lat: 40.51, lon: -82.24, seen_pos: 1, flight: "GND1", alt_baro: "ground" }    // on the ground
  ] }));
});

server.listen(0, "127.0.0.1", async () => {
  process.env.OPENSKY_ADSB_URL = `http://127.0.0.1:${server.address().port}`;
  const origLoad = Module._load;
  Module._load = function (req, ...rest) {
    if (req === "node_helper") return { create: (o) => o };
    if (/opensky-lib[\\/](.+)$/.test(req)) return origLoad.call(this, path.join(__dirname, "..", "lib", req.match(/opensky-lib[\\/](.+)$/)[1]), ...rest);
    return origLoad.call(this, req, ...rest);
  };
  const helper = require("../modules/MMM-OpenSky-Radar/node_helper.js");
  helper.start();
  const sent = [];
  helper.sendSocketNotification = (n, p) => sent.push({ n, p });
  const cfg = { ...HOME, rangeMiles: 25, updateInterval: 1500 };
  const wait = async (fn, ms = 4000) => { for (let t = 0; t < ms && !fn(); t += 50) await sleep(50); return fn(); };

  try {
    helper.socketNotificationReceived("LIVE_RADAR_SUBSCRIBE", { id: "page1", config: cfg });
    await wait(() => sent.some((s) => s.n === "LIVE_RADAR_DATA"));
    const d = sent.find((s) => s.n === "LIVE_RADAR_DATA");
    ok("R1 subscribe: the aircraft within 25 miles reach the page, nearest first, the helicopter marked; far away and on-the-ground ones left out; asked for home's spot",
      d && d.p.id === "page1" && d.p.aircraft.map((a) => a.callsign || a.registration).join() === "N9HELI,TST123"
      && d.p.aircraft[0].helicopter === true && d.p.aircraft[1].helicopter === false
      && /^\/api\/v3\/lat\/40\.5\/lon\/-82\.25\/dist\/21\.72$/.test(hits[0] || ""), { d: d && d.p.aircraft, hits });

    sent.length = 0;
    helper.socketNotificationReceived("LIVE_RADAR_SUBSCRIBE", { id: "page2", config: cfg });
    const hitsBefore = hits.length;
    ok("R2 a second page gets the last aircraft right away, and shares the same feed (no second one)",
      sent.some((s) => s.n === "LIVE_RADAR_DATA" && s.p.id === "page2") && hits.length === hitsBefore, sent.map((s) => s.n + ":" + s.p.id));
    sent.length = 0;
    helper.socketNotificationReceived("LIVE_RADAR_SUBSCRIBE", { id: "page2", config: cfg });   // (the page's every-minute hello)
    ok("R3 the every-minute hello from a page that already has the aircraft sends nothing again", sent.length === 0, sent);

    helper.socketNotificationReceived("LIVE_RADAR_SUBSCRIBE", { id: "page3", config: { ...cfg, latitude: 10 } });
    ok("R4 a page asking for a different place while another is watching is told so",
      sent.some((s) => s.n === "LIVE_RADAR_STATUS" && s.p.id === "page3" && s.p.state === "stopped"), sent);

    helper.socketNotificationReceived("LIVE_RADAR_UNSUBSCRIBE", { id: "page1" });
    ok("R5 one page goes: the feed keeps running for the other", helper.feed !== null && helper.clients.size === 1);
    helper.socketNotificationReceived("LIVE_RADAR_UNSUBSCRIBE", { id: "page2" });
    const n = hits.length;
    await sleep(2200);
    ok("R6 the last page goes: the feed stops (no more requests)", helper.feed === null && hits.length === n, { feed: !!helper.feed, more: hits.length - n });

    helper.socketNotificationReceived("LIVE_RADAR_SUBSCRIBE", { id: "page1", config: cfg });
    await wait(() => hits.length > n);
    helper.clients.set("page1", Date.now() - 4 * 60 * 1000);   // not heard from in 4 minutes: its browser went away
    const m = hits.length;
    await sleep(2200);
    ok("R7 a page not heard from in 3 minutes: the feed stops by itself", helper.feed === null && helper.clients.size === 0 && hits.length <= m + 1, { feed: !!helper.feed, more: hits.length - m });

    // the page: subscribes only while it's showing and the screen is awake
    let def;
    global.Module = { register: (name, d) => { def = d; } };
    require("../modules/MMM-OpenSky-Radar/MMM-OpenSky-Radar.js");
    const page = (config) => {
      const p = Object.assign(Object.create(def), { identifier: "module_9_MMM-OpenSky-Radar", config: { ...def.defaults, ...config }, root: {}, out: [] });
      p.sendSocketNotification = (k, v) => { if (k !== "FLIGHTS_HELLO") p.out.push(k); };   // (asking for the tracked flights: test-flights.js)
      p.initMap = () => {}; p.renderData = () => {};
      p.start();
      return p;
    };
    const p = page({ ...HOME });
    p.resume();
    p.notificationReceived("OPENSKY_SCREEN_SLEEP", true);
    p.notificationReceived("OPENSKY_SCREEN_SLEEP", false);
    p.suspend();
    p.suspend();
    ok("R8 the page: showing → subscribe, screen asleep → unsubscribe, awake → subscribe, page gone → unsubscribe (once)",
      p.out.join() === "LIVE_RADAR_SUBSCRIBE,LIVE_RADAR_UNSUBSCRIBE,LIVE_RADAR_SUBSCRIBE,LIVE_RADAR_UNSUBSCRIBE" && !p.clock && !p.ping, p.out);
    p.socketNotificationReceived("LIVE_RADAR_DATA", { id: p.identifier, aircraft: [] });
    ok("R9 aircraft arriving after the page has gone are ignored", p.packet === null);

    const q = page({ latitude: null, longitude: null });
    q.resume();
    ok("R10 no town set: the page asks for one and subscribes to nothing", q.out.length === 0 && /Town/.test(q.status.message), q.status);
    q.suspend();
  } catch (e) {
    ok("no exceptions", false, e.stack);
  }
  helper.stop();
  server.close();
  console.log(`SUMMARY pass=${passed} fail=${failed}`);
  process.exit(failed ? 1 : 0);
});
