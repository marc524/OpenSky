/* Sun and Moon facts for the Night Sky page's corner card (from SunCalc, vendor/suncalc.js; nothing fetched).
 * window.OpenSkySkyFacts in the browser, module.exports in Node (tools/test-planetarium.js).
 *   facts(SunCalc, now, lat, lng) → { sunrise, sunset, moonrise, moonset: {at: Date, tomorrow: bool} | null, moon: {phase, fraction, waxing, name} }
 *     each rise/set is the next one: today's, or tomorrow's once today's has passed (null: none today or tomorrow,
 *     which happens for the Moon about once a month)
 *     daylight: {ms, tomorrow} - today's sunrise to sunset, or tomorrow's once today's sunset has passed
 *     moonlight: {ms, upNow, tomorrow} - how long the Moon is above the horizon: from its last rise to its next set while
 *       it's up, otherwise its next rise to the set after it (null when no rise/set is found within two days)
 *   phaseName(phase) → "Waxing Crescent" …   moonSvg(phase) → a small drawing of the Moon's lit part
 *   duration(ms) → "9h 9m"
 */
(function () {
  const DAY = 24 * 60 * 60 * 1000;

  // SunCalc's day: the civil day at the screen's own UTC offset (minutes)
  const dayOf = (d) => -d.getTimezoneOffset();

  function next(today, tomorrow, key, now) {
    const t = today[key];
    if (t instanceof Date && !isNaN(t) && t >= now) return { at: t, tomorrow: false };
    const n = tomorrow[key];
    if (n instanceof Date && !isNaN(n)) return { at: n, tomorrow: true };
    return null;
  }

  // phase 0 → 1: 0 new, .25 first quarter, .5 full, .75 last quarter; the named quarters last about a day
  function phaseName(phase) {
    const p = ((phase % 1) + 1) % 1, near = (x) => Math.abs(p - x) < 0.034;
    if (near(0) || near(1)) return "New Moon";
    if (near(0.25)) return "First Quarter";
    if (near(0.5)) return "Full Moon";
    if (near(0.75)) return "Last Quarter";
    if (p < 0.25) return "Waxing Crescent";
    if (p < 0.5) return "Waxing Gibbous";
    if (p < 0.75) return "Waning Gibbous";
    return "Waning Crescent";
  }

  const valid = (t) => t instanceof Date && !isNaN(t);
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

  function daylight(sunT, sunN, now) {
    if (valid(sunT.sunrise) && valid(sunT.sunset) && now <= sunT.sunset) return { ms: sunT.sunset - sunT.sunrise, tomorrow: false };
    if (valid(sunN.sunrise) && valid(sunN.sunset)) return { ms: sunN.sunset - sunN.sunrise, tomorrow: true };
    return null;
  }

  // the Moon's rises and sets from yesterday to the day after tomorrow, then the stretch above the horizon now or next
  function moonlight(SunCalc, now, lat, lng) {
    const rises = [], sets = [];
    for (let i = -1; i <= 2; i++) {
      const d = new Date(now.getTime() + i * DAY), m = SunCalc.getMoonTimes(d, lat, lng, dayOf(d));
      if (valid(m.rise)) rises.push(m.rise);
      if (valid(m.set)) sets.push(m.set);
    }
    rises.sort((a, b) => a - b); sets.sort((a, b) => a - b);
    for (const r of rises) {
      const s = sets.find((x) => x > r);
      if (s && s > now) return { ms: s - r, upNow: r <= now, tomorrow: r > now && !sameDay(r, now) };
    }
    return null;
  }

  function duration(ms) {
    const m = Math.round(ms / 60000);
    return `${Math.floor(m / 60)}h ${m % 60}m`;
  }

  function facts(SunCalc, now, lat, lng) {
    const tmr = new Date(now.getTime() + DAY);
    const sunT = SunCalc.getTimes(now, lat, lng, 0, dayOf(now)), sunN = SunCalc.getTimes(tmr, lat, lng, 0, dayOf(tmr));
    const moonT = SunCalc.getMoonTimes(now, lat, lng, dayOf(now)), moonN = SunCalc.getMoonTimes(tmr, lat, lng, dayOf(tmr));
    const ill = SunCalc.getMoonIllumination(now);
    return {
      sunrise: next(sunT, sunN, "sunrise", now),
      sunset: next(sunT, sunN, "sunset", now),
      moonrise: next(moonT, moonN, "rise", now),
      moonset: next(moonT, moonN, "set", now),
      daylight: daylight(sunT, sunN, now),
      moonlight: moonlight(SunCalc, now, lat, lng),
      moon: { phase: ill.phase, fraction: ill.fraction, waxing: ill.phase < 0.5, name: phaseName(ill.phase) }
    };
  }

  // The Moon as seen from the north: lit on the right while waxing, on the left while waning
  function moonSvg(phase) {
    const p = ((phase % 1) + 1) % 1, waxing = p < 0.5;
    const f = (1 - Math.cos(2 * Math.PI * p)) / 2;          // lit fraction of the disc
    const r = 20, k = Math.abs(1 - 2 * f) * r;              // the terminator: an ellipse, rx from r (new/full) to 0 (quarters)
    // the lit half-disc on the right, back up along the terminator (bulging right for a crescent, left for gibbous)
    const lit = `M0,${-r} A${r},${r} 0 0 1 0,${r} A${k.toFixed(2)},${r} 0 0 ${f < 0.5 ? 0 : 1} 0,${-r}Z`;
    return `<svg class="pl-moon" viewBox="-22 -22 44 44" aria-hidden="true"><circle r="${r}" fill="#2a3346"/>`
      + `<path d="${lit}" fill="#f4efd8"${waxing ? "" : ' transform="scale(-1,1)"'}/><circle r="${r}" fill="none" stroke="rgba(255,255,255,.25)" stroke-width="1"/></svg>`;
  }

  const api = { facts, phaseName, moonSvg, duration };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else window.OpenSkySkyFacts = api;
})();
