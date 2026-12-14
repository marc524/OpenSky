/* The Weather page's "Other cities": finding places and keeping the list in opensky.json → weather.cities.
 * Used by MMM-OpenSky-Weather (to show them) and MMM-OpenSky-Settings (Settings → Weather, to change them).
 *
 * An entry is "Name", "Name, State/Country" (looked up when shown) or a saved place
 * {name, region, country, countryCode, latitude, longitude} (what Settings saves). Up to MAX_CITIES are shown.
 * Lookups use Open-Meteo's geocoding (free, no key).
 */
const MAX_CITIES = 6;
const TIMEOUT = 20000;
// (the tests point it at a fake, like the phone page's /api/geocode)
const GEO_URL = process.env.OPENSKY_GEOCODE_URL || "https://geocoding-api.open-meteo.com/v1/search";

const US_STATES = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
  IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
  NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York",
  NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania",
  RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming"
};
const STATE_ABBR = Object.fromEntries(Object.entries(US_STATES).map(([abbr, name]) => [name.toLowerCase(), abbr]));

const isPlace = (c) => !!(c && typeof c === "object" && Number.isFinite(c.latitude) && Number.isFinite(c.longitude));
const cityOk = (c) => !!((typeof c === "string" && c.trim()) || (c && typeof c === "object" && (c.name || isPlace(c))));
// the bare name ("Portland"): shown on the tile and used to double-check a remove
const cityLabel = (c) => String((c && c.label) || (typeof c === "string" ? c.split(",")[0] : c && c.name) || "").trim();
// the valid entries of weather.cities, as many as are shown
const cityList = (v) => (Array.isArray(v) ? v.filter(cityOk).slice(0, MAX_CITIES) : []);

// What goes after the city's name: the state's abbreviation in the US ("IL"), else the country ("Italy").
// From a lookup result or a saved place (older saves: region "Oregon, United States").
function placeSuffix(p) {
  let region = String((p && p.region) || "").trim(), country = String((p && p.country) || "").trim();
  if (!country && region.includes(",")) { const parts = region.split(",").map((x) => x.trim()); country = parts.pop(); region = parts.join(", "); }
  const us = String((p && p.countryCode) || "").toUpperCase() === "US" || /^(united states|usa|us)$/i.test(country);
  if (us) return STATE_ABBR[region.toLowerCase()] || "";
  return country;
}

// "Portland, OR" for any entry: a typed one as it was typed, a saved one with its suffix
function cityTitle(c) {
  if (typeof c === "string") return c.trim();
  if (c && c.label) return String(c.label);
  const suffix = isPlace(c) ? placeSuffix(c) : "";
  return cityLabel(c) + (suffix ? `, ${suffix}` : "");
}

async function getJson(url, what, fetchImpl = fetch) {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`${what} answered HTTP ${res.status}`);
  return res.json();
}

const geoCache = new Map();   // "portland, or" → {name, latitude, longitude, region, country, countryCode}

// "Portland, OR" / "Paris, France" / "Tokyo" → a place. The part after the comma picks among same-named places
// (a US state abbreviation or name, a region, a country name or a 2-letter country code); without it, the biggest wins.
async function geocode(query, fetchImpl) {
  const key = String(query).toLowerCase().replace(/\s+/g, " ").trim();
  if (geoCache.has(key)) return geoCache.get(key);
  const [name, ...rest] = String(query).split(",").map((x) => x.trim());
  const hint = rest.join(", ").toLowerCase();
  const j = await getJson(`${GEO_URL}?name=${encodeURIComponent(name)}&count=20&language=en&format=json`, "city lookup", fetchImpl);
  const results = j.results || [];
  const state = US_STATES[hint.toUpperCase()];
  const hit = !hint ? results[0] : results.find((r) => {
    const admin = String(r.admin1 || "").toLowerCase(), country = String(r.country || "").toLowerCase(), cc = String(r.country_code || "").toLowerCase();
    return (state && r.country_code === "US" && admin === state.toLowerCase()) || admin === hint || country === hint || cc === hint;
  });
  if (!hit) throw new Error("not found");
  const place = { name: hit.name, latitude: hit.latitude, longitude: hit.longitude, region: hit.admin1 || "", country: hit.country || "", countryCode: hit.country_code || "" };
  geoCache.set(key, place);
  return place;
}

// places matching what was typed (Settings → Weather → Add a city): up to 6, the same place only once
async function searchPlaces(query, fetchImpl) {
  const name = String(query || "").replace(/\s+/g, " ").trim().slice(0, 80).split(",")[0].trim();
  if (name.length < 2) return [];
  const j = await getJson(`${GEO_URL}?name=${encodeURIComponent(name)}&count=10&language=en&format=json`, "city search", fetchImpl);
  const seen = new Set();
  return (j.results || []).map((r) => ({
    name: r.name,
    region: r.admin1 || "",
    country: r.country || "",
    countryCode: r.country_code || "",
    latitude: Math.round(r.latitude * 10000) / 10000,
    longitude: Math.round(r.longitude * 10000) / 10000
  })).filter((r) => { const k = `${r.name}|${r.region}|${r.country}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 6);
}

// A change to the list → the new list (a copy). Throws a message for the screen.
//   {add: place}  {remove: index, name}  {move: index, by: -1 | 1}
// index = position among the valid entries (what Settings lists); name double-checks a remove.
function changeCities(list, op) {
  const all = Array.isArray(list) ? list.slice() : [];
  const shown = all.map((c, i) => (cityOk(c) ? i : -1)).filter((i) => i >= 0);
  if (op && op.add) {
    const c = op.add, lat = Number(c.latitude), lon = Number(c.longitude);
    const clean = (v, n) => String(v || "").replace(/\s+/g, " ").trim().slice(0, n);
    const name = clean(c.name, 60);
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error("That place couldn't be added");
    if (shown.length >= MAX_CITIES) throw new Error(`There's room for ${MAX_CITIES} cities. Remove one first.`);
    if (all.some((x) => isPlace(x) && Math.abs(x.latitude - lat) < 0.01 && Math.abs(x.longitude - lon) < 0.01)) throw new Error(`${name} is already on the list`);
    const entry = { name };
    if (clean(c.region, 80)) entry.region = clean(c.region, 80);
    if (clean(c.country, 80)) entry.country = clean(c.country, 80);
    if (/^[A-Za-z]{2}$/.test(String(c.countryCode || ""))) entry.countryCode = String(c.countryCode).toUpperCase();
    entry.latitude = lat;
    entry.longitude = lon;
    return [...all, entry];
  }
  if (op && "remove" in op) {
    let at = shown[Number(op.remove)];
    const name = String(op.name || "");
    if (at === undefined || (name && cityLabel(all[at]) !== name)) at = name ? all.findIndex((c) => cityOk(c) && cityLabel(c) === name) : -1;
    if (at < 0) throw new Error(`${name || "That city"} isn't on the list any more`);
    return all.filter((_, i) => i !== at);
  }
  if (op && "move" in op) {
    const i = Number(op.move), j = i + (Number(op.by) < 0 ? -1 : 1);
    if (shown[i] === undefined || shown[j] === undefined) throw new Error("That city can't move further");
    [all[shown[i]], all[shown[j]]] = [all[shown[j]], all[shown[i]]];
    return all;
  }
  throw new Error("Unknown change to the cities");
}

module.exports = { MAX_CITIES, US_STATES, placeSuffix, cityOk, cityLabel, cityList, cityTitle, geocode, searchPlaces, changeCities, _geoCache: geoCache };
