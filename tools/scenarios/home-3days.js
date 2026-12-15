// Home's calendar views: 3-Days (the default) = today + 2 days as full-height tiles and "Later This Week" (the 4 days after);
// 7-Days = 7 half-height tiles and "Next Week". The arrows move by the view's days; a switch goes back to today.
module.exports = async (page, h) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const state = () => page.evaluate(() => {
    const days = [...document.querySelectorAll(".hd-week .hd-day:not(.hd-nextweek)")];
    const nw = document.querySelector(".hd-week .hd-nextweek");
    return {
      days: days.length, heights: days.map((d) => Math.round(d.getBoundingClientRect().height)), weekH: Math.round(document.querySelector(".hd-week").getBoundingClientRect().height),
      first: days[0] && days[0].querySelector(".hd-day-num").textContent, today: !!(days[0] && days[0].classList.contains("hd-is-today")),
      last: nw && nw.querySelector(".hd-nw-title").textContent, on: (document.querySelector(".hd-seg-btn.on") || {}).textContent
    };
  });
  const s3 = await state();
  ok("3-Days: three day tiles, starting today", s3.days === 3 && s3.today && s3.on === "3-Days", s3);
  ok("3-Days: the tiles are the full height of the week area", s3.heights.every((x) => x > s3.weekH * 0.9), s3);
  ok("3-Days: the fourth tile is Later This Week", s3.last === "Later This Week", s3.last);
  const later = await page.evaluate(() => { const t = new Date(); t.setHours(0, 0, 0, 0); const at = (d, hh) => String(new Date(t.getFullYear(), t.getMonth(), t.getDate() + d, hh).getTime());
    MM.getModules().withClass("MMM-OpenSky-Home")[0].notificationReceived("CALENDAR_EVENTS", [
      { title: "Day 3 thing", startDate: at(3, 9), endDate: at(3, 10) }, { title: "Day 6 thing", startDate: at(6, 14), endDate: at(6, 15) }, { title: "Day 7 thing", startDate: at(7, 9), endDate: at(7, 10) }],
      { identifier: "test-3days" });
    return null; });
  await h.sleep(500);
  const rows = await page.evaluate(() => [...document.querySelectorAll(".hd-later .hd-nw-name")].map((e) => e.textContent));
  ok("Later This Week holds days 3–6 (not day 7)", rows.includes("Day 3 thing") && rows.includes("Day 6 thing") && !rows.includes("Day 7 thing"), rows);
  ok("Later This Week rows say when", await page.evaluate(() => /9 AM/.test((document.querySelector(".hd-later .hd-nw-when") || {}).textContent || "")));
  await h.shot("home-3days");
  await h.tap(".hd-next");
  const n = await state();
  const want = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() + 3); return String(d.getDate()); });
  ok("the arrow moves 3 days", n.first === want && !n.today, { first: n.first, want });
  await h.tap('.hd-seg-btn[data-view="7days"]');
  const s7 = await state();
  ok("7-Days: seven tiles from today, two rows, and Next Week", s7.days === 7 && s7.today && s7.last === "Next Week" && s7.on === "7-Days" && s7.heights.every((x) => x < s7.weekH * 0.6), s7);
  await h.tap('.hd-seg-btn[data-view="3days"]');
  ok("back to 3-Days", (await state()).days === 3);
  const f = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.calendarView = "3days";
