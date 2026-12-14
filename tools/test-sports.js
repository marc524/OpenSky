// Sports game-day pills (MMM-OpenSky-Header + its node helper) against a fake ESPN: several teams with priorities, at
// most sportsMax pills, a game between two of the teams once, one scoreboard fetch per league and day.
// Run: node tools/test-sports.js
const http = require("http");
const path = require("path");
const Module = require("module");

let passed = 0, failed = 0;
const ok = (name, cond, info) => { if (cond) { passed++; console.log(`PASS  ${name}`); } else { failed++; console.log(`FAIL  ${name}${info !== undefined ? "  — " + JSON.stringify(info) : ""}`); } };

const now = new Date(), at = (h) => new Date(now.getFullYear(), now.getMonth(), now.getDate(), h).toISOString();
const team = (abbr, homeAway, score) => ({ homeAway, score, team: { abbreviation: abbr, shortDisplayName: abbr, logo: "" } });
const game = (id, h, a, b) => ({ id, date: at(h), competitions: [{ status: { type: { state: "pre", name: "STATUS_SCHEDULED", shortDetail: "" } }, competitors: [team(a, "home", "0"), team(b, "away", "0")] }] });
const BOARDS = {
  "baseball/mlb": { events: [game("m1", 13, "CHC", "STL"), game("m2", 19, "CHW", "DET")] },
  "football/nfl": { events: [game("f1", 12, "CHI", "GB")] },
  "hockey/nhl": { events: [] }
};
let hits = [];
const server = http.createServer((req, res) => {
  const p = new URL(req.url, "http://x").pathname.replace(/^\/|\/scoreboard$/g, "");
  hits.push(p);
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify(BOARDS[p] || { events: [] }));
});

server.listen(0, "127.0.0.1", async () => {
  process.env.OPENSKY_ESPN_URL = `http://127.0.0.1:${server.address().port}`;
  // MagicMirror stand-ins: node_helper, Module.register, Log
  global.root_path = path.join(__dirname, "..");
  const origLoad = Module._load;
  Module._load = function (req, ...rest) {
    if (req === "node_helper") return { create: (o) => o };
    if (/opensky-lib[\\/](.+)$/.test(req)) return origLoad.call(this, path.join(__dirname, "..", "lib", req.match(/opensky-lib[\\/](.+)$/)[1]), ...rest);
    return origLoad.call(this, req, ...rest);
  };
  const helper = require("../modules/MMM-OpenSky-Header/node_helper.js");
  helper.start();
  let def;
  global.Module = { register: (n, d) => { def = d; } };
  global.Log = { warn() {}, info() {} };
  require("../modules/MMM-OpenSky-Header/MMM-OpenSky-Header.js");

  // a header with the given teams; its GAME_FETCHes go to the helper, the answers come back
  async function header(sports, sportsMax) {
    const m = Object.assign(Object.create(def), { config: { ...def.defaults, sports, sportsMax, time: { format12: true } }, sent: [] });
    m.teams = []; m.games = []; m._gameTimers = [];
    m.sendSocketNotification = (n, p) => m.sent.push(p);
    m.updateDom = () => {};
    // what start() does for the teams (without the clock and weather)
    const src = def.start.toString(), fn = src.slice(src.indexOf("this.teams ="), src.indexOf("this.teams.forEach"));
    new Function(fn).call(m);
    m.teams.forEach((_, i) => m.pollGame(i));
    helper.sendSocketNotification = (n, p) => m.socketNotificationReceived(n, p);
    for (const p of m.sent) await helper.socketNotificationReceived("GAME_FETCH", p);
    m._gameTimers.forEach((t) => clearTimeout(t));
    m.now = new Date();
    return m;
  }
  const shown = (m) => m.shownGames().map((g) => g.us.abbr);

  let m = await header([{ league: "nfl", team: "CHI", priority: 3 }, { league: "mlb", team: "CHW", priority: 2 }, { league: "mlb", team: "CHC", priority: 1 }], 2);
  ok("1 three teams play today: the two best priorities show (Cubs, White Sox), not the Bears", shown(m).join() === "CHC,CHW", shown(m));
  ok("2 one fetch per league and day: the Cubs and the White Sox share MLB's scoreboard", hits.filter((h) => h === "baseball/mlb").length === 1 && hits.filter((h) => h === "football/nfl").length === 1, hits);
  m = await header([{ league: "nfl", team: "CHI", priority: 1 }, { league: "mlb", team: "CHW", priority: 2 }, { league: "mlb", team: "CHC", priority: 3 }], 2);
  ok("3 priorities changed: Bears first, then the White Sox", shown(m).join() === "CHI,CHW", shown(m));
  m = await header([{ league: "nhl", team: "CHI", priority: 1 }, { league: "mlb", team: "CHC", priority: 2 }], 2);
  ok("4 a team without a game today takes no room", shown(m).join() === "CHC", shown(m));
  BOARDS["baseball/mlb"] = { events: [game("x9", 19, "CHW", "CHC")] };
  helper.boards.clear();
  m = await header([{ league: "mlb", team: "CHC", priority: 1 }, { league: "mlb", team: "CHW", priority: 2 }, { league: "nfl", team: "CHI", priority: 3 }], 2);
  ok("5 Cubs vs White Sox: one pill for that game (as the Cubs, priority 1), and the Bears get the second spot", shown(m).join() === "CHC,CHI", shown(m));
  m = await header({ league: "nfl", team: "CHI" }, undefined);
  ok("6 one team the old way ({ league, team }) still works", shown(m).join() === "CHI" && m.teams.length === 1, m.teams);
  m = await header([{ league: "mlb", team: "CHC", priority: 1 }, { league: "mlb", team: "CHW", priority: 2 }, { league: "nfl", team: "CHI", priority: 3 }], 1);
  ok("7 sportsMax 1: only the best one", shown(m).join() === "CHC", shown(m));

  server.close();
  console.log(`SUMMARY pass=${passed} fail=${failed}`);
  process.exit(failed ? 1 : 0);
});
