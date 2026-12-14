// Unit test for countdowns: the list in opensky.json → countdowns (lib/countdowns.js: clean, add, remove, photos, the change
// signal) and which ones show and how many days to go (lib/client/countdowns.js). Run: node tools/test-countdowns.js
const fs = require("fs"), os = require("os"), path = require("path");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-cd-"));
process.env.OPENSKY_SETTINGS = path.join(tmp, "opensky.json");
process.env.OPENSKY_COUNTDOWN_PHOTOS = path.join(tmp, "countdown-photos");
const cd = require("../lib/countdowns.js");
const C = require("../lib/client/countdowns.js");
let passed = 0, failed = 0;
const ok = (n, c, i) => { c ? passed++ : failed++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${!c && i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
const settings = () => JSON.parse(fs.readFileSync(process.env.OPENSKY_SETTINGS, "utf8"));
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };

// 1 clean: bad ids, empty titles, impossible dates and duplicates are dropped; defaults filled in
const c1 = cd.clean({ countdowns: { keepDays: 900, items: [
  { id: "trip01", title: "  Beach trip ", date: "2027-07-04", color: "teal" },
  { id: "trip01", title: "Again", date: "2027-07-05" },
  { id: "../etc", title: "Bad id", date: "2027-07-05" },
  { id: "bday01", title: "Tess Tester", date: "2015-02-29", yearly: true },
  { id: "bday02", title: "Tom Tester", date: "2016-02-29", yearly: true, home: false, photo: true, color: "red;x" },
  { id: "empty1", title: "  ", date: "2027-01-01" }] } });
ok("1 clean keeps the good ones, trims, fixes colors, caps keepDays",
  c1.items.length === 2 && c1.items[0].title === "Beach trip" && c1.items[0].color === "teal" && c1.items[0].home === true
  && c1.items[1].id === "bday02" && c1.items[1].color === "orange" && c1.items[1].home === false && c1.items[1].photo === true && c1.keepDays === 365, c1);
ok("2 clean of nothing / an array → empty", cd.clean({}).items.length === 0 && cd.clean({ countdowns: [] }).items.length === 0 && cd.list().items.length === 0);

// 3-6 add / remove, written into opensky.json (other settings kept, a .bak made), the change signal fires
fs.writeFileSync(process.env.OPENSKY_SETTINGS, JSON.stringify({ family: { name: "The Testers" } }));
let changes = 0;
cd.bus.on("change", () => changes++);
const id = cd.add("  Zoo   day ", "2027-05-01", false);
const s3 = settings();
ok("3 add writes it to opensky.json, keeps the rest, makes a .bak, says it changed",
  cd.ID_RE.test(id) && s3.family.name === "The Testers" && s3.countdowns.items.length === 1 && s3.countdowns.items[0].title === "Zoo day"
  && fs.existsSync(`${process.env.OPENSKY_SETTINGS}.bak`) && changes === 1, s3);
ok("4 add refuses no name, a bad date", throws(() => cd.add(" ", "2027-01-01"), /name/) && throws(() => cd.add("X", "2027-02-30"), /date/) && changes === 1);
cd.add("Grandma's birthday", "1950-03-10", true);
ok("5 a yearly one is marked", settings().countdowns.items[1].yearly === true && cd.list().items.length === 2);
cd.remove(id);
ok("6 remove takes it out; an unknown id is refused", settings().countdowns.items.length === 1 && throws(() => cd.remove("nothere1"), /isn't there/) && changes === 3);

// 7 a damaged opensky.json is never replaced
fs.writeFileSync(process.env.OPENSKY_SETTINGS, '{ "family": { "name": "The Testers" }, }');
ok("7 damaged opensky.json → refused, file untouched", throws(() => cd.add("X", "2027-01-01"), /mistake/) && /, }$/.test(fs.readFileSync(process.env.OPENSKY_SETTINGS, "utf8")));

// 8 the room runs out at 24
fs.writeFileSync(process.env.OPENSKY_SETTINGS, JSON.stringify({ countdowns: { items: Array.from({ length: 24 }, (_, i) => ({ id: `item${i}x`, title: `T${i}`, date: "2027-01-01" })) } }));
ok("8 no more than 24", throws(() => cd.add("One more", "2027-01-01"), /24/));

// 9-12 photos
const jpeg = fs.readFileSync(path.join(__dirname, "fixtures", "photos", "landscape-1.jpg"));
cd.save("trip01", jpeg);
const img = cd.read("trip01");
ok("9 a JPEG is saved and read back", img && img.type === "image/jpeg" && img.body.length === jpeg.length);
ok("10 not a picture / a bad id / too big are refused",
  throws(() => cd.save("trip01", Buffer.from("just text, not a photo")), /JPEG, PNG or WebP/) && throws(() => cd.save("../x", jpeg), /photo slot/)
  && throws(() => cd.save("trip01", Buffer.alloc(cd.MAX_BYTES + 1, 0xff)), /too big/) && cd.read("../../opensky") === null);
cd.copyFrom("trip02", path.join(__dirname, "fixtures", "photos", "landscape-2.jpg"));
ok("11 a photo from the library is copied", cd.read("trip02") !== null);
fs.writeFileSync(process.env.OPENSKY_SETTINGS, JSON.stringify({ countdowns: { items: [{ id: "trip02", title: "Lake", date: "2027-08-01", photo: true }] } }));
cd.remove("trip02");
ok("12 removing a countdown removes its photo", cd.read("trip02") === null && cd.read("trip01") !== null);

// 13-16 days to go, which show (lib/client/countdowns.js)
const now = new Date(2026, 11, 14, 15, 0);
ok("13 days to go", C.daysTo({ date: "2026-12-25" }, now) === 11 && C.daysTo({ date: "2026-12-14" }, now) === 0 && C.daysTo({ date: "2026-12-10" }, now) === -4);
ok("14 a yearly one counts to the next one", C.daysTo({ date: "1990-12-10", yearly: true }, now) === 361 && C.daysTo({ date: "1990-12-15", yearly: true }, now) === 1);
const v = C.visible([{ id: "a", date: "2026-12-20" }, { id: "b", date: "2026-12-10" }, { id: "c", date: "2026-12-16" }, { id: "d", date: "2026-12-12" }], now, 2);
ok("15 past ones hide after keepDays; soonest first", v.map((x) => x.id).join() === "c,a,d", v);
ok("16 labels", C.label(0) === "Today!" && C.label(1) === "Tomorrow" && /3/.test(C.label(3)), [C.label(0), C.label(1), C.label(3)]);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`SUMMARY pass=${passed} fail=${failed}`);
process.exit(failed ? 1 : 0);
