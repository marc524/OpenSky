// Verse of the day (lib/verse.js) against a fake BibleGateway: plain text only, once a day per version, a failed fetch
// keeps the last good verse and waits 15 minutes before trying again. Run: node tools/test-verse.js
const http = require("http");

let passed = 0, failed = 0;
const ok = (name, cond, info) => { if (cond) { passed++; console.log(`PASS  ${name}`); } else { failed++; console.log(`FAIL  ${name}${info !== undefined ? "  — " + JSON.stringify(info) : ""}`); } };

let hits = [], mode = "ok";
const server = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x"), v = u.searchParams.get("version");
  hits.push(v);
  if (mode === "down") { res.writeHead(503); return res.end(); }
  if (mode === "empty") { res.writeHead(200, { "Content-Type": "application/json" }); return res.end('{"votd":{}}'); }
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ votd: { text: "&ldquo;<b>For God</b> so loved&rdquo;", rawtext: "  For God so loved\n the world, <script>x</script> ",
    display_ref: "John 3:16", reference: "John 3:16", version_id: v, format: u.searchParams.get("format") } }));
});

server.listen(0, "127.0.0.1", async () => {
  process.env.OPENSKY_VERSE_URL = `http://127.0.0.1:${server.address().port}/votd/get/`;
  const V = require("../lib/verse.js");
  const day1 = new Date(2026, 11, 14, 8), later = new Date(2026, 11, 14, 20), day2 = new Date(2026, 11, 15, 8);

  const a = await V.get("esv", day1);
  ok("1 the plain text (spaces tidied, never the HTML), the reference and the version", a.text === "For God so loved the world, <script>x</script>" && a.reference === "John 3:16" && a.version === "ESV" && a.date === "2026-12-14", a);
  await V.get("ESV", later);
  ok("2 once a day per version: the same day asks nothing", hits.join() === "ESV", hits);
  await V.get("NIV", later);
  ok("3 another version is its own fetch", hits.join() === "ESV,NIV", hits);
  ok("4 version names: odd ones become NIV", V.cleanVersion("kjv") === "KJV" && V.cleanVersion("../x") === "NIV" && V.cleanVersion("") === "NIV" && V.VERSIONS.includes("NLT"));

  mode = "down"; hits = [];
  const b = await V.get("ESV", day2);
  ok("5 the next day the site is down: yesterday's verse is kept", b.text === a.text && hits.length === 1, hits);
  await V.get("ESV", new Date(+day2 + 5 * 60 * 1000));
  ok("6 and it waits 15 minutes before asking again", hits.length === 1, hits);
  mode = "ok";
  const c = await V.get("ESV", new Date(+day2 + 16 * 60 * 1000));
  ok("7 after that it asks again and gets today's", c.date === "2026-12-15" && hits.length === 2, c);

  mode = "down";
  let err = null;
  try { await V.get("KJV", day1); } catch (e) { err = e.message; }
  ok("8 nothing yet and the site is down: an error that says so", /HTTP 503/.test(err || ""), err);
  mode = "empty";
  err = null;
  try { await V.get("NLT", day1); } catch (e) { err = e.message; }
  ok("9 an answer without a verse: an error", /no verse/.test(err || ""), err);

  server.close();
  console.log(`SUMMARY pass=${passed} fail=${failed}`);
  process.exit(failed ? 1 : 0);
});
