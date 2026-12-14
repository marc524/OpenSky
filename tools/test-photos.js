// Unit test for lib/photos.js (folder provider) with the synthetic photos in tools/fixtures/photos.
// Run: node tools/test-photos.js
const path = require("path");
const { createPhotoSource, readInfo } = require("../lib/photos.js");
let pass = 0, fail = 0; const ok = (k, v, i = "") => { v ? pass++ : fail++; console.log(`${v ? "PASS" : "FAIL"}  ${k} ${i}`); };
const DIR = path.join(__dirname, "fixtures", "photos");
(async () => {
  const r = readInfo(path.join(DIR, "rotated-portrait.jpg"));
  ok("1 JPEG size + EXIF orientation + date taken", r.width === 1400 && r.height === 900 && r.orientation === 6 && /^2024:07:04/.test(r.taken || ""), JSON.stringify(r));
  const src = createPhotoSource({ provider: "folder", folder: DIR, usb: false }, () => null);
  const seen = new Map();
  for (let k = 0; k < 40; k++) { const n = await src.next(); n.photos.forEach((p) => seen.set(p.id, p)); if (n.photos.length === 2) ok.pairs = (ok.pairs || 0) + 1; if (n.photos[0].portrait && n.photos.length !== 2) ok.lonelyPortrait = true; }
  ok("2 finds all 5 photos", seen.size === 5, `(${seen.size})`);
  const portraits = [...seen.values()].filter((p) => p.portrait).length;
  ok("3 portrait detection incl. the rotated one (3 portraits)", portraits === 3, `(${portraits})`);
  ok("4 portraits come in pairs", ok.pairs > 0 && !ok.lonelyPortrait, `(pairs ${ok.pairs})`);
  let singles = 0, portraitAlone = 0;
  for (let k = 0; k < 20; k++) { const n = await src.next({ single: true }); if (n.photos.length === 1) singles++; if (n.photos[0].portrait && n.photos.length === 1) portraitAlone++; }
  ok("4b next({ single: true }) (Home's card): always one photo, portraits too", singles === 20 && portraitAlone > 0, `(${singles} single, ${portraitAlone} portraits)`);
  const rot = [...seen.values()].find((p) => p.date && p.date.startsWith("2024-07-04"));
  ok("5 date from EXIF", !!rot);
  const img = await src.image([...seen.keys()][0]);
  ok("6 serves image bytes by opaque id", img && img.body.length > 1000 && /image\//.test(img.type));
  ok("7 unknown id → nothing (no path tricks)", (await src.image("../../etc/passwd")) === null);
  const empty = createPhotoSource({ provider: "folder", folder: "/nonexistent-folder", usb: false }, () => null);
  ok("8 empty folder → clear error", await empty.next().then(() => false, (e) => /no photos/.test(e.message)));
  const im = createPhotoSource({ provider: "immich", url: "" }, () => null);
  ok("9 Immich without settings → explains what's missing", await im.next().then(() => false, (e) => /photos\.url/.test(e.message)));
  // upload + delete (the phone page)
  const fs = require("fs"), os = require("os");
  const { listFolder, savePhoto, deletePhoto } = require("../lib/photos.js");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "os-photos-")), o = { folder: tmp };
  const jpg = fs.readFileSync(path.join(DIR, fs.readdirSync(DIR).find((f) => /\.jpe?g$/i.test(f))));
  const a = savePhoto(o, "Beach day.JPG", jpg), b = savePhoto(o, "Beach day.jpg", jpg);
  ok("10 upload saves into the folder, never overwriting", a.name === "Beach day.jpg" && b.name === "Beach day (2).jpg" && listFolder(o).length === 2, `${a.name} / ${b.name}`);
  ok("11 the name can't escape the folder", fs.existsSync(path.join(tmp, savePhoto(o, "../../evil.jpg", jpg).name)) && fs.readdirSync(os.tmpdir()).indexOf("evil.jpg") < 0);
  ok("12 not a photo → refused (checked by content, not name)", (() => { try { savePhoto(o, "x.jpg", Buffer.from("<html>not an image at all</html>")); } catch (e) { return e.status === 400; } })());
  deletePhoto(o, a.id);
  ok("13 delete removes only that photo", listFolder(o).length === 2 && !listFolder(o).some((p) => p.id === a.id));
  ok("14 delete with an unknown id → 404, nothing removed", (() => { try { deletePhoto(o, "../../etc/passwd"); } catch (e) { return e.status === 404 && listFolder(o).length === 2; } })());
  // a photo added from the phone is in the slideshow at its next turn (no 10-minute wait); a deleted one is gone from it
  for (const f of fs.readdirSync(tmp)) fs.rmSync(path.join(tmp, f));
  const show = createPhotoSource({ provider: "folder", folder: tmp, usb: false });
  const made = []; for (let i = 0; i < 6; i++) made.push(savePhoto(o, `P${i}.jpg`, jpg).id);
  const turns = async (n) => { const out = []; for (let i = 0; i < n; i++) out.push(...(await show.next()).photos.map((x) => x.id)); return out; };
  await turns(1);                                  // several photos are lined up now
  const gone = made.slice(0, 5); gone.forEach((id) => deletePhoto(o, id));
  const left = await turns(6);
  ok("15 deleted photos never come up again, even ones already lined up", left.length >= 6 && left.every((id) => id === made[5]), left.length);
  const added = savePhoto(o, "New.jpg", jpg).id;
  ok("16 an added photo is in the slideshow right away (no 10-minute wait)", (await turns(8)).includes(added) && !!(await show.image(added)));
  const shot = savePhoto(o, "Screenshot_20261201.png", jpg);
  ok("16b a screenshot added on purpose is renamed, so the slideshow shows it", !/screen/i.test(shot.name) && (await turns(20)).includes(shot.id), shot.name);
  process.env.OPENSKY_KEEP_FREE_MB = "999999999"; const n = fs.readdirSync(tmp).length;
  ok("17 storage almost full → refused, nothing left behind", (() => { try { savePhoto(o, "Full.jpg", jpg); } catch (e) { return e.status === 507 && /almost full/.test(e.message) && fs.readdirSync(tmp).length === n; } })());
  delete process.env.OPENSKY_KEEP_FREE_MB;
  ok("18 no half-written files left in the folder", !fs.readdirSync(tmp).some((f) => f.startsWith(".")));
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`SUMMARY pass=${pass} fail=${fail}`);
})();
