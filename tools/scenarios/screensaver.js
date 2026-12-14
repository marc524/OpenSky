// The photo screensaver: after the quiet minutes the slideshow's photos fill the screen with the time; a touch closes
// it and does nothing else; not while a timer runs; Settings → "Photo screensaver" changes the minutes without a restart.
module.exports = async (page, h) => {
  const ok = (k, v, i) => h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`);
  const until = async (fn, tries = 60) => { for (let i = 0; i < tries && !(await fn()); i++) await h.sleep(500); return fn(); };
  const saver = () => page.evaluate(() => { const el = document.querySelector(".hd-saver"); if (!el) return null; const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), photos: [...el.querySelectorAll(".hd-ph-layer.shown img")].filter((i) => i.naturalWidth > 0).length, clock: el.querySelector(".hd-saver-clock b").textContent }; });
  const home = (js) => page.evaluate(js);

  ok("3 minutes by default", await home(() => MM.getModules().withClass("MMM-OpenSky-Home")[0].config.screensaverMinutes === 3));
  // Settings → Photo screensaver → After 1 minute: applied at once, no "restart" banner
  await home(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_SETTINGS_OPEN"));
  await until(() => home(() => !!document.querySelector("[data-pref=screensaver]")));
  await home(() => { const s = document.querySelector("[data-pref=screensaver]"); s.value = "1"; s.dispatchEvent(new Event("change")); });
  await h.sleep(800);
  ok("Settings: the screensaver time changes right away, without a restart", await home(() => MM.getModules().withClass("MMM-OpenSky-Home")[0].config.screensaverMinutes === 1 && !document.querySelector(".ost-restart")));
  await h.tap(".ost-x"); await h.sleep(400);

  // a short wait for the test (the same live notification Settings sends)
  await home(() => MM.getModules().withClass("MMM-OpenSky-Home")[0].notificationReceived("OPENSKY_SCREENSAVER", { minutes: 0.1 }));
  const on = await until(async () => { const s = await saver(); return s && s.photos >= 1; });
  const s = await saver();
  ok("after the quiet time: a photo fills the whole screen, with the time", on && s.w >= 1900 && s.h >= 1070 && /\d:\d\d/.test(s.clock), s);
  await h.shot("screensaver");

  // a tap closes it and doesn't reach the sidebar button underneath
  const before = await home(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].activeIndex);
  const tile = await h.box(".os-tile:nth-child(3)");
  await page.mouse.click(tile.x + tile.width / 2, tile.y + tile.height / 2);
  await h.sleep(800);
  ok("a touch closes it, and does nothing else (the page stays the same)", !(await saver()) && (await home(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].activeIndex)) === before);

  // a running timer keeps the screen as it is
  await home(() => { const sb = MM.getModules().withClass("MMM-OpenSky-Sidebar")[0]; sb.realTimerBusy = sb.timerBusy; sb.timerBusy = () => true; });
  await h.sleep(12000);
  ok("not while a timer runs", !(await saver()));
  await home(() => { const sb = MM.getModules().withClass("MMM-OpenSky-Sidebar")[0]; sb.timerBusy = sb.realTimerBusy; });

  // off
  await home(() => MM.getModules().withClass("MMM-OpenSky-Home")[0].notificationReceived("OPENSKY_SCREENSAVER", { minutes: 0 }));
  await h.sleep(12000);
  ok("\"Off\": no screensaver", !(await saver()));
};
module.exports.patchSettings = (st) => { delete st.screensaver; };
