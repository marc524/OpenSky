// Reminders (lib/reminders.js): how often, who, today and tomorrow, renames, the file. The Testers family.
// Run: node tools/test-reminders.js
const fs = require("fs");
const os = require("os");
const path = require("path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-reminders-"));
process.env.OPENSKY_REMINDERS = path.join(tmp, "reminders.json");
const R = require("../lib/reminders.js");

let passed = 0, failed = 0;
const ok = (name, cond, info) => { if (cond) { passed++; console.log(`PASS  ${name}`); } else { failed++; console.log(`FAIL  ${name}${info !== undefined ? "  — " + JSON.stringify(info) : ""}`); } };
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return e.status === 400 && re.test(e.message); } };

const people = ["Tess", "Toby", "Mom"];
// 2026-12-14 is a Monday
const MON = "2026-12-14", TUE = "2026-12-15", WED = "2026-12-16", THU = "2026-12-17", SUN = "2026-12-20", NEXTMON = "2026-12-21";
let d = R.clean({});
d = R.save(d, { title: "Bring your trumpet", who: ["Tess"], repeat: "days", days: [3, 1] }, people, MON);
d = R.save(d, { title: "Library day", who: ["Tess", "Toby"], repeat: "days", days: [4] }, people, MON);
d = R.save(d, { title: "Vitamins", who: ["Toby"], repeat: "daily" }, people, MON);
d = R.save(d, { title: "Spirit week", who: ["Toby"], repeat: "weekly" }, people, MON);
d = R.save(d, { title: "Field trip form", who: ["Tess"], repeat: "once", date: WED }, people, MON);
const titles = (name, date) => R.listFor(d, name, date).map((i) => i.title).join(",");

ok("1 save: id, start = today, days sorted; no points, no turns, nothing to tick",
  d.reminders.length === 5 && d.reminders.every((r) => /^[a-z0-9]{12}$/.test(r.id) && r.start === MON && !("points" in r) && !("turns" in r))
  && d.reminders[0].days.join() === "1,3", d.reminders);
ok("2 nonsense refused with a sentence",
  throws(() => R.save(d, { title: "", who: ["Tess"], repeat: "daily" }, people, MON), /write/)
  && throws(() => R.save(d, { title: "X", who: ["Stranger"], repeat: "daily" }, people, MON), /who/)
  && throws(() => R.save(d, { title: "X", who: ["Tess"], repeat: "days", days: [] }, people, MON), /days/)
  && throws(() => R.save(d, { title: "X", who: ["Tess"], repeat: "once", date: "2026-02-30" }, people, MON), /day/)
  && throws(() => R.save(d, { id: "abcdef123456", title: "X", who: ["Tess"], repeat: "daily" }, people, MON), /isn't there/));
ok("3 clean: bad reminders and doubles dropped",
  R.clean({ reminders: [{ id: "abcd", title: "A", who: ["Tess"], repeat: "daily", start: MON }, { id: "abcd", title: "dup", who: ["Tess"], repeat: "daily" },
    { title: "B", who: [], repeat: "daily" }, { title: "C", who: ["Tess"], repeat: "hourly" }, { title: "D", who: ["Tess"], repeat: "once" }] }).reminders.map((r) => r.title).join() === "A");

ok("4 some days: trumpet Monday and Wednesday, library Thursday for both",
  titles("Tess", MON) === "Bring your trumpet" && titles("Tess", TUE) === "" && titles("Tess", WED) === "Bring your trumpet,Field trip form"
  && titles("Tess", THU) === "Library day" && titles("Toby", THU) === "Library day,Vitamins,Spirit week" && titles("Tess", NEXTMON) === "Bring your trumpet",
  [titles("Tess", WED), titles("Toby", THU)]);
ok("5 every day, all week, once: once is only on its day (not late after it)",
  titles("Toby", SUN) === "Vitamins,Spirit week" && !titles("Tess", THU).includes("Field trip") && !titles("Tess", TUE).includes("Field trip"));
ok("6 nothing before it was made", (() => { const x = R.save(R.clean({}), { title: "Gym", who: ["Mom"], repeat: "daily" }, people, WED); return R.listFor(x, "Mom", TUE).length === 0 && R.listFor(x, "Mom", WED).length === 1; })());
ok("7 board: today and tomorrow per person, in profiles order; people with none left out",
  (() => { const b = R.board(d, people, WED); return b.map((x) => x.name).join() === "Tess,Toby" && b[0].today.map((i) => i.title).join() === "Bring your trumpet,Field trip form"
    && b[0].tomorrow.map((i) => i.title).join() === "Library day" && b[1].today.every((i) => i.id && i.repeat); })());

// 8-9 change, remove, rename
const trumpet = d.reminders[0].id;
d = R.save(d, { id: trumpet, title: "Bring your trumpet + music", who: ["Tess"], repeat: "days", days: [1, 3, 5] }, people, THU);
ok("8 change keeps id and start; remove", d.reminders[0].id === trumpet && d.reminders[0].start === MON && titles("Tess", "2026-12-18") === "Bring your trumpet + music"
  && R.remove(R.clean(JSON.parse(JSON.stringify(d))), trumpet).reminders.length === 4 && throws(() => R.remove(d, "nope1234"), /isn't there/));
d = R.rename(d, "Tess", "Tessa");
ok("9 rename: the reminders follow", R.listFor(d, "Tessa", THU).length === 1 && R.listFor(d, "Tess", THU).length === 0 && d.reminders[1].who.join() === "Tessa,Toby");

// 10 the file
let changed = 0;
R.bus.on("change", () => changed++);
R.write(d);
R.change((x) => R.save(x, { title: "Picture day", who: ["Toby"], repeat: "once", date: TUE }, ["Tessa", "Toby"], MON));
ok("10 file: written, read back cleaned, a .bak kept, every write announced",
  R.read().reminders.length === 6 && fs.existsSync(`${process.env.OPENSKY_REMINDERS}.bak`) && changed === 2);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`SUMMARY pass=${passed} fail=${failed}`);
