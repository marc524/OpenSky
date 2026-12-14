// Chores (lib/chores.js): repeats, taking turns, ticking off, points, streaks, renames, the file. The Testers family.
// Run: node tools/test-chores.js
const fs = require("fs");
const os = require("os");
const path = require("path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-chores-"));
process.env.OPENSKY_CHORES = path.join(tmp, "chores.json");
const C = require("../lib/chores.js");
const Module = require("module");

let passed = 0, failed = 0;
const ok = (name, cond, info) => { if (cond) { passed++; console.log(`PASS  ${name}`); } else { failed++; console.log(`FAIL  ${name}${info !== undefined ? "  — " + JSON.stringify(info) : ""}`); } };
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return e.status === 400 && re.test(e.message); } };

const people = ["Tess", "Toby", "Mom"];
// 2026-12-14 is a Monday
const MON = "2026-12-14", TUE = "2026-12-15", WED = "2026-12-16", SUN = "2026-12-20", NEXTMON = "2026-12-21";
let d = C.clean({});
d = C.save(d, { title: "Make bed", who: ["Tess", "Toby"], repeat: "daily", points: 1 }, people, MON);
d = C.save(d, { title: "Dishes", who: ["Tess", "Toby"], repeat: "daily", turns: true, points: 3 }, people, MON);
d = C.save(d, { title: "Trash out", who: ["Toby"], repeat: "days", days: [1, 4], points: 2 }, people, MON);
d = C.save(d, { title: "Vacuum", who: ["Tess"], repeat: "weekly", points: 5 }, people, MON);
d = C.save(d, { title: "Clean garage", who: ["Mom", "Toby"], repeat: "once", date: TUE, points: 10 }, people, MON);
const id = (t) => d.chores.find((c) => c.title === t).id;
const titles = (name, date) => C.listFor(d, name, date).map((i) => i.title + (i.done ? "✓" : "") + (i.late ? "!" : ""));

// 1-2 cleaning
ok("1 save: id, start = today, points kept, days sorted; nonsense refused with a sentence",
  d.chores.length === 5 && d.chores.every((c) => /^[a-z0-9]{12}$/.test(c.id) && c.start === MON) && d.chores[2].days.join() === "1,4"
  && throws(() => C.save(d, { title: "", who: ["Tess"], repeat: "daily" }, people, MON), /name/)
  && throws(() => C.save(d, { title: "X", who: ["Stranger"], repeat: "daily" }, people, MON), /who/)
  && throws(() => C.save(d, { title: "X", who: ["Tess"], repeat: "days", days: [] }, people, MON), /days/)
  && throws(() => C.save(d, { title: "X", who: ["Tess"], repeat: "once", date: "2026-02-30" }, people, MON), /day/), d.chores);
ok("2 clean: bad chores, ticks and adjustments dropped; turns only with two or more people",
  (() => { const x = C.clean({ chores: [{ id: "abcd", title: "A", who: ["Tess"], repeat: "daily", turns: true, start: MON }, { title: "B", who: [], repeat: "daily" }, { title: "C", who: ["Tess"], repeat: "hourly" }],
    done: { abcd: { [MON]: { Tess: 2 }, nope: { Tess: 1 } }, "../x": {} }, adjust: [{ name: "Tess", points: 5 }, { name: "", points: 1 }, { name: "Toby", points: "lots" }] });
    return x.chores.length === 1 && !x.chores[0].turns && JSON.stringify(x.done) === `{"abcd":{"${MON}":{"Tess":2}}}` && x.adjust.length === 1; })());

// 3-6 who has what
ok("3 Monday: Tess makes her bed, does the dishes (her turn first), vacuums this week; Toby makes his bed and takes the trash out",
  titles("Tess", MON).join() === "Dishes,Make bed,Vacuum" && titles("Toby", MON).join() === "Make bed,Trash out", { tess: titles("Tess", MON), toby: titles("Toby", MON) });
ok("4 taking turns: Tuesday is Toby's dishes, Wednesday Tess's again; trash only Mondays and Thursdays",
  C.assignees(d.chores[1], TUE).join() === "Toby" && C.assignees(d.chores[1], WED).join() === "Tess" && C.assignees(d.chores[2], TUE).length === 0 && C.assignees(d.chores[2], "2026-12-17").join() === "Toby");
const turns = C.save(C.clean({}), { title: "Feed cat", who: ["Tess", "Toby", "Mom"], repeat: "days", days: [1, 3, 5], turns: true }, people, MON).chores[0];
ok("5 taking turns on some days: Mon Tess, Wed Toby, Fri Mom, next Mon Tess (counts only its own days)",
  [MON, WED, "2026-12-18", NEXTMON].map((x) => C.assignees(turns, x)[0]).join() === "Tess,Toby,Mom,Tess");
ok("6 a one-off: not before its day; on its day for both (no turns); not ticked → still there the next day, as late",
  titles("Mom", MON).length === 0 && titles("Mom", TUE).join() === "Clean garage" && titles("Mom", WED).join() === "Clean garage!");

// 7-10 ticking off and points
d = C.toggle(d, id("Make bed"), "Tess", MON);
d = C.toggle(d, id("Dishes"), "Tess", MON);
ok("7 ticked: done, at the bottom; points kept with the tick", titles("Tess", MON).join() === "Vacuum,Dishes✓,Make bed✓" && C.points(d, "Tess") === 4 && d.done[id("Dishes")][MON].Tess === 3, titles("Tess", MON));
ok("8 only what's on their list today can be ticked", throws(() => C.toggle(d, id("Dishes"), "Toby", MON), /isn't on Toby's list/) && throws(() => C.toggle(d, "zzzz", "Tess", MON), /isn't there/));
d = C.toggle(d, id("Make bed"), "Tess", MON);
ok("9 a second tap undoes it: the point goes too", C.points(d, "Tess") === 3 && !(d.done[id("Make bed")]));
d = C.toggle(d, id("Make bed"), "Tess", MON);
d = C.toggle(d, id("Vacuum"), "Tess", WED);
const SAT = "2026-12-19";
ok("10 weekly (weeks from Sunday): done on Wednesday counts through Saturday; from Sunday it's back; with Monday weeks, through Sunday",
  C.listFor(d, "Tess", SAT).find((i) => i.title === "Vacuum").done === true && C.listFor(d, "Tess", SUN).find((i) => i.title === "Vacuum").done === false
  && C.weekPoints(d, "Tess", SAT) === 9 && C.weekPoints(d, "Tess", SUN) === 0 && C.periodOf(d.chores[3], WED, 1) === MON && C.periodOf(d.chores[3], WED, 0) === "2026-12-13");

// 11-13 streaks
const s = C.save(C.clean({}), { title: "Read", who: ["Tess"], repeat: "days", days: [1, 2, 3, 4, 5] }, people, MON);
const r = s.chores[0].id;
["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"].forEach((x) => C.toggle(s, r, "Tess", x));
ok("11 streak: five weekdays done, the weekend has nothing → still 5 on Sunday and on Monday before it's done", C.streak(s, "Tess", SUN) === 5 && C.streak(s, "Tess", NEXTMON) === 5);
C.toggle(s, r, "Tess", NEXTMON);
ok("12 Monday done → 6", C.streak(s, "Tess", NEXTMON) === 6);
ok("13 a missed day breaks it (Tuesday not done → Wednesday's streak counts from Wednesday)", C.streak(s, "Tess", "2026-12-23") === 0
  && (C.toggle(s, r, "Tess", "2026-12-23"), C.streak(s, "Tess", "2026-12-23") === 1));

// 14-15 board, adjustments
d = C.adjustPoints(d, "Tess", -5, "Movie night", people);
const b = C.board(d, people, MON);
ok("14 board: people with chores in profiles order, open count, done count, points with adjustments, streak",
  b.map((p) => p.name).join() === "Tess,Toby,Mom" && b[0].open === 0 && b[0].doneCount === 3 && b[0].points === 4 + 5 - 5 && b[1].open === 2 && b[0].streak === 1, b.map(({ items, ...x }) => x));
ok("15 adjust: a person and a number are needed", throws(() => C.adjustPoints(d, "Nobody", 5, "", people), /person/) && throws(() => C.adjustPoints(d, "Tess", 0, "", people), /how many/));

// 16-18 change, remove, rename
const before = C.points(d, "Tess");
d = C.save(d, { id: id("Dishes"), title: "Dishes", who: ["Tess", "Toby"], repeat: "daily", turns: true, points: 50 }, people, TUE);
ok("16 changing a chore's points doesn't change what was already earned; it keeps its start (turns carry on)", C.points(d, "Tess") === before && d.chores[1].start === MON && C.assignees(d.chores[1], TUE).join() === "Toby");
d = C.remove(d, id("Dishes"));
ok("17 removing a chore keeps the points earned with it", d.chores.length === 4 && C.points(d, "Tess") === before);
d = C.rename(d, "Tess", "Tessa");
ok("18 a renamed person keeps their chores, ticks and points", C.points(d, "Tessa") === before && C.points(d, "Tess") === 0 && d.chores[0].who.join() === "Tessa,Toby" && d.adjust[0].name === "Tessa");

// 19 the file
C.write(d);
const back = C.read();
ok("19 written next to the settings (OPENSKY_CHORES here), a .bak kept, read back the same", JSON.stringify(back) === JSON.stringify(C.clean(d)) && (C.write(back), fs.existsSync(`${process.env.OPENSKY_CHORES}.bak`)));

// 20-23 the node helper: the parent PIN (secrets.json → chores.pin), checked on the Pi
fs.mkdirSync(path.join(tmp, "mm", "modules"), { recursive: true });
fs.symlinkSync(path.join(__dirname, "..", "lib"), path.join(tmp, "mm", "modules", "opensky-lib"));
global.root_path = path.join(tmp, "mm");
process.env.OPENSKY_SECRETS = path.join(tmp, "secrets.json");
fs.writeFileSync(path.join(tmp, "nh.js"), "module.exports = { create: (o) => Object.assign({ sendSocketNotification(n, p) { global.__sent.push([n, p]); } }, o) };");
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (req, ...a) { return req === "node_helper" ? path.join(tmp, "nh.js") : origResolve.call(this, req, ...a); };
const sent = (global.__sent = []);
const last = (n) => (sent.filter(([x]) => x === n).pop() || [])[1];
const h = require("../modules/MMM-OpenSky-Chores/node_helper.js");
h.start();
h.socketNotificationReceived("CH_GET", { people: ["Tessa", "Toby", "Mom"], firstDay: 0 });
h.socketNotificationReceived("CH_UNLOCK", {});
const freeToken = last("CH_UNLOCKED") && last("CH_UNLOCKED").token;
ok("20 no PIN set: the screen says so and anyone can manage", last("CH_STATE").pin.set === false && /^[0-9a-f]{32}$/.test(freeToken || ""));
fs.writeFileSync(process.env.OPENSKY_SECRETS, JSON.stringify({ chores: { pin: "4826" } }));
const t0 = Date.now(); while (Date.now() - t0 < 150) {}   // (secrets.json is re-read once its time settles)
h.socketNotificationReceived("CH_GET", {});
sent.length = 0;
h.socketNotificationReceived("CH_UNLOCK", { pin: "1111" });
ok("21 a PIN set: only its length reaches the screen, never the PIN; a wrong one is refused",
  last("CH_STATE") === undefined && JSON.stringify(h.state().pin) === '{"set":true,"length":4}' && !JSON.stringify(h.state()).includes("4826") && last("CH_DENIED").wait === 0 && !last("CH_UNLOCKED"));
for (let i = 0; i < 4; i++) h.socketNotificationReceived("CH_UNLOCK", { pin: "2222" });
h.socketNotificationReceived("CH_UNLOCK", { pin: "4826" });
ok("22 five wrong tries → a 30-second pause, even for the right PIN", last("CH_DENIED").wait === 30 && !last("CH_UNLOCKED"));
h.tries.until = 0;
h.socketNotificationReceived("CH_UNLOCK", { pin: "4826" });
const token = last("CH_UNLOCKED") && last("CH_UNLOCKED").token;
h.socketNotificationReceived("CH_SAVE", { token: "nope", chore: { title: "Sneaky", who: ["Toby"], repeat: "daily" } });
const refused = last("CH_RESULT");
h.socketNotificationReceived("CH_SAVE", { token, chore: { title: "Water plants", who: ["Toby"], repeat: "weekly", points: 4 } });
h.socketNotificationReceived("CH_TOGGLE", { id: C.read().chores.find((c) => c.title === "Water plants").id, name: "Toby" });
ok("23 managing needs the token from the right PIN; ticking off doesn't",
  refused.ok === false && refused.locked === true && last("CH_RESULT").ok === true && !C.read().chores.some((c) => c.title === "Sneaky")
  && C.read().chores.find((c) => c.title === "Water plants").points === 4 && last("CH_STATE").board.find((b) => b.name === "Toby").items.find((i) => i.title === "Water plants").done === true);
h.socketNotificationReceived("CH_LOCK", { token });
h.socketNotificationReceived("CH_REMOVE", { token, id: "aaaa" });
ok("24 Done (CH_LOCK) forgets the token", last("CH_RESULT").locked === true);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`SUMMARY pass=${passed} fail=${failed}`);
process.exit(failed ? 1 : 0);
