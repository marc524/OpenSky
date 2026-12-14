/* Verse of the day (Home's card): BibleGateway's verse of the day, in the Bible version chosen in Settings → Home & games
 * (opensky.json → verse { home, version }). The same source as arthurgarzajr/MMM-DailyBibleVerse (MIT), but the plain
 * text (rawtext) is used, never the HTML, and it's fetched once a day per version (kept in memory; a failed fetch is
 * tried again after 15 minutes and the last good verse is kept meanwhile).
 *   await verse.get("NIV") → { text, reference, version, date } | throws
 * OPENSKY_VERSE_URL overrides the address (tests).
 */
const URL_BASE = () => process.env.OPENSKY_VERSE_URL || "https://www.biblegateway.com/votd/get/";
const VERSIONS = ["NIV", "ESV", "KJV", "NKJV", "NLT", "CSB", "NASB", "NRSVUE", "MSG"];
const RETRY_MS = 15 * 60 * 1000;
const cache = new Map();   // version → { date, verse?, failedAt? }

const pad = (n) => String(n).padStart(2, "0");
const today = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// a version name as BibleGateway spells it (letters, digits, dashes); anything else → NIV
const cleanVersion = (v) => (/^[A-Za-z0-9-]{2,12}$/.test(String(v || "")) ? String(v).toUpperCase() : "NIV");
const tidy = (s) => String(s || "").replace(/\s+/g, " ").trim();

async function fetchVerse(version) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const res = await fetch(`${URL_BASE()}?format=json&version=${encodeURIComponent(version)}`, { signal: ctl.signal, headers: { "User-Agent": "OpenSky", Accept: "application/json" } });
    if (!res.ok) throw new Error(`BibleGateway answered HTTP ${res.status}`);
    const v = ((await res.json()) || {}).votd || {};
    const text = tidy(v.rawtext).slice(0, 1200), reference = tidy(v.display_ref || v.reference).slice(0, 80);
    if (!text || !reference) throw new Error("BibleGateway sent no verse");
    return { text, reference, version: tidy(v.version_id || version).slice(0, 12) || version };
  } catch (e) {
    throw new Error(e.name === "AbortError" ? "BibleGateway didn't answer" : e.message);
  } finally { clearTimeout(timer); }
}

async function get(version, now = new Date()) {
  const ver = cleanVersion(version), date = today(now), c = cache.get(ver);
  if (c && c.date === date && c.verse) return c.verse;
  if (c && c.failedAt && now - c.failedAt < RETRY_MS) { if (c.verse) return c.verse; throw new Error(c.error); }
  try {
    const verse = { ...(await fetchVerse(ver)), date };
    cache.set(ver, { date, verse });
    return verse;
  } catch (e) {
    cache.set(ver, { ...(c || {}), failedAt: +now, error: e.message });
    if (c && c.verse) return c.verse;   // yesterday's is better than nothing until it works again
    throw e;
  }
}

module.exports = { get, cleanVersion, VERSIONS, _cache: cache };
