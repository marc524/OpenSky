/* OpenSky phone setup — the page the phone opens (served by MMM-OpenSky-Setup's node helper on the Pi).
 * Pair with the code on the screen, then edit the family's settings. Secrets (links, passwords, tokens) are
 * write-only: the Pi says which are set, never what they are. No libraries; everything is built with el().
 */
(() => {
  "use strict";
  const $app = document.getElementById("app");
  let S = null;              // opensky.json being edited
  let shown = {};            // saved secrets that are only addresses, shown as plain text
  let secretsSet = new Set(); // dotted paths of secrets already saved on the Pi
  let pending = {};          // secret changes to send: path → value | null (remove)
  let renames = [];          // people renamed since the last save: [[from, to]] (their chores follow them on the Pi)
  let info = {};             // { presets, timezone, service }
  let dirty = false, saved = false, busy = false;

  /* ---------------- tiny helpers ---------------- */
  function el(tag, attrs = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") e.className = v;
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else if (k === "html") e.innerHTML = v;   // only ever used with fixed markup (icons)
      else if (k === "style") String(v).split(";").forEach((d) => { const i = d.indexOf(":"); if (i > 0) e.style.setProperty(d.slice(0, i).trim(), d.slice(i + 1).trim()); });   // (CSP: no style attributes)
      else e.setAttribute(k, v === true ? "" : v);
    }
    for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
    return e;
  }
  // When the screen can't be reached the browser only says "Load failed" / "Failed to fetch": say what to check instead
  const OFFLINE = "Can't reach the screen. Check this phone is on the same Wi-Fi as the screen and that setup is still open there (Settings → Set up from your phone), then try again.";
  const api = async (method, url, body) => {
    let r;
    try { r = await fetch(url, { method, credentials: "same-origin", headers: { "Content-Type": "application/json", "X-OpenSky": "1" }, body: body ? JSON.stringify(body) : undefined }); }
    catch (e) { throw new Error(OFFLINE); }
    const d = await r.json().catch(() => ({}));
    if (r.status === 401 && d.pair) { showPair(); throw new Error("Please pair again"); }
    if (!r.ok) throw new Error(d.error || `Error ${r.status}`);
    return d;
  };
  const palette = () => (window.OpenSkyEventColors && window.OpenSkyEventColors.PALETTE) || { blue: ["#b9ddff", "#2e8bd6"] };
  const COLORS = ["blue", "pink", "green", "orange", "purple", "teal", "red", "yellow", "emerald", "indigo", "tan", "gray"];
  const hex = (name) => name === "peach" ? "#e8663f" : /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(name || "") ? name : (palette()[name] || palette().blue)[1];   // (a color code shows as itself)
  const ICON = {
    logo: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.5"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4"/></svg>`,
    family: `<svg viewBox="0 0 24 24"><path d="M3 10.5L12 3l9 7.5"/><path d="M5 9v11h14V9"/><path d="M10 20v-5h4v5"/></svg>`,
    calendar: `<svg viewBox="0 0 24 24"><rect x="3" y="4.5" width="18" height="16.5" rx="3"/><path d="M8 2.5v4M16 2.5v4M3 9.5h18"/></svg>`,
    lists: `<svg viewBox="0 0 24 24"><path d="M3.5 6.5l1.5 1.5 3-3M3.5 12.5l1.5 1.5 3-3M3.5 18.5l1.5 1.5 3-3"/><path d="M12 7h8.5M12 13h8.5M12 19h8.5"/></svg>`,
    photos: `<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/></svg>`,
    pages: `<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="18" rx="2"/><rect x="14" y="3" width="7" height="8" rx="2"/><rect x="14" y="15" width="7" height="6" rx="2"/></svg>`,
    web: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>`,
    extras: `<svg viewBox="0 0 24 24"><path d="M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6-4.5-4.2 6.1-.7z"/></svg>`,
    meals: `<svg viewBox="0 0 24 24"><path d="M5 3v7a2 2 0 0 0 2 2h1v9M10 3v7M7.5 3v6"/><path d="M18 21V3c-2.2 0-4 2.2-4 6v4h4"/></svg>`,
    countdowns: `<svg viewBox="0 0 24 24"><circle cx="12" cy="13" r="7"/><path d="M14.5 10.5 12 13M17 8l1-1M14 3h-4"/></svg>`,
    plane: `<svg viewBox="0 0 24 24"><path d="M14.5 6.5l3 -2.9a2.05 2.05 0 0 1 2.9 2.9l-2.9 3l2.5 7.5l-2.5 2.55l-3.5 -6.55l-3 3v3l-2 2l-1.5 -4.5l-4.5 -1.5l2 -2h3l3 -3l-6.5 -3.5l2.5 -2.5z"/></svg>`,
    cameras: `<svg viewBox="0 0 24 24"><path d="M15 10l4.553-2.276A1 1 0 0 1 21 8.618v6.764a1 1 0 0 1-1.447.894L15 14v-4z"/><rect x="3" y="6" width="12" height="12" rx="2"/></svg>`,
    chores: `<svg viewBox="0 0 24 24"><rect x="5" y="4" width="14" height="17.5" rx="2.5"/><path d="M9 2.5h6v3H9z"/><path d="M8.5 13l2.5 2.5 4.5-5"/></svg>`,
    bell: `<svg viewBox="0 0 24 24"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>`,
    plus: `<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>`,
    up: `<svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg>`,
    down: `<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>`,
    trash: `<svg viewBox="0 0 24 24"><path d="M4 7h16M10 3.5h4M6 7l1 13h10l1-13"/></svg>`,
    check: `<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`,
    lock: `<svg viewBox="0 0 24 24"><rect x="4" y="10.5" width="16" height="11" rx="2.5"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/></svg>`,
    chevron: `<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>`,
    backup: `<svg viewBox="0 0 24 24"><path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>`
  };
  const icon = (n, cls = "ic") => el("span", { class: cls, html: ICON[n] });
  const change = () => { dirty = true; saved = false; renderBar(); };
  const setSecret = (p, v) => { pending[p] = v; change(); };
  const isSet = (p) => (p in pending ? pending[p] !== null && pending[p] !== "" : secretsSet.has(p) || [...secretsSet].some((x) => x.startsWith(p + ".")));

  let toastTimer;
  function toast(msg, kind = "") {
    let t = document.querySelector(".toast");
    if (!t) { t = el("div", { class: "toast", role: "status" }); document.body.append(t); }
    t.textContent = msg; t.className = `toast show ${kind}`;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = `toast ${kind}`; }, kind === "bad" ? 8000 : 2600);   // problems stay long enough to read
  }

  /* ---------------- form controls ---------------- */
  const field = (label, input, hint) => el("label", { class: "field" }, el("span", { class: "label" }, label), input, hint ? el("span", { class: "hint" }, hint) : null);
  function text(value, onchange, attrs = {}) {
    return el("input", { type: "text", class: "input", value: value || "", autocomplete: "off", ...attrs, oninput: (e) => onchange(e.target.value) });
  }
  // An address (not a credential): plain text showing what is saved
  function addressInput(path, placeholder) {
    return el("input", { type: "url", class: "input", autocomplete: "off", autocapitalize: "off", inputmode: "url",
      placeholder: isSet(path) && !shown[path] && !(path in pending) ? "Saved ✓ — type to replace" : placeholder,   // (kept hidden: it has a login in it)
      value: path in pending ? (pending[path] || "") : (shown[path] || ""), oninput: (e) => setSecret(path, e.target.value.trim()) });
  }
  function secretInput(path, placeholder) {
    return el("input", { type: "password", class: "input", autocomplete: "off", placeholder: isSet(path) ? "Saved ✓ — type to replace" : placeholder, oninput: (e) => setSecret(path, e.target.value) });
  }
  function seg(options, value, onpick) {
    const box = el("div", { class: "seg", role: "radiogroup" });
    options.forEach(([v, label]) => box.append(el("button", { type: "button", class: v === value ? "on" : "", role: "radio", "aria-checked": String(v === value), onclick: () => { [...box.children].forEach((b) => { b.className = ""; b.setAttribute("aria-checked", "false"); }); const b = box.children[options.findIndex((o) => o[0] === v)]; b.className = "on"; b.setAttribute("aria-checked", "true"); onpick(v); } }, label)));
    return box;
  }
  function toggle(on, onflip, label) {
    const b = el("button", { type: "button", class: `toggle${on ? " on" : ""}`, role: "switch", "aria-checked": String(!!on), "aria-label": label }, el("span"));
    b.onclick = () => { const v = !b.classList.contains("on"); b.classList.toggle("on", v); b.setAttribute("aria-checked", String(v)); onflip(v); };
    return b;
  }
  function chips(value, onpick, colors = COLORS) {
    const box = el("div", { class: "chips" });
    colors.forEach((c) => box.append(el("button", { type: "button", class: `chip${c === value ? " on" : ""}`, style: `--c:${hex(c)}`, "aria-label": c, onclick: (e) => { box.querySelectorAll(".chip").forEach((x) => x.classList.remove("on")); e.currentTarget.classList.add("on"); onpick(c); } })));
    return box;
  }
  // a calendar's or list's color: a palette chip, or any color as a code (the phone's color picker or typed)
  function colorField(value, onpick) {
    const A = window.OpenSkyAccent, custom = /^#/.test(value || "") ? value : "";
    const box = chips(custom ? "" : value, (c) => { code.value = ""; code.classList.remove("bad"); picker.value = A.hex(c); onpick(c); });
    const useCode = (c) => { box.querySelectorAll(".chip").forEach((x) => x.classList.remove("on")); onpick(c); };
    const picker = el("input", { type: "color", class: "color-pick", value: custom || A.hex(value || "blue"), "aria-label": "Pick any color",
      oninput: (e) => { code.value = e.target.value; code.classList.remove("bad"); useCode(e.target.value); } });
    const code = el("input", { type: "text", class: "input hex-input", value: custom, placeholder: "#8cbfc4", maxlength: "7", autocomplete: "off", autocapitalize: "off", spellcheck: "false", "aria-label": "Color code",
      oninput: (e) => { const c = A.code(e.target.value); e.target.classList.remove("bad"); if (c) { picker.value = c; useCode(c); } },
      onblur: (e) => { e.target.classList.toggle("bad", !!e.target.value.trim() && !A.code(e.target.value)); } });
    return el("div", { class: "field" }, el("span", { class: "label" }, "Color"), box, el("div", { class: "hex-row" }, picker, code));
  }
  // the same icons as the screen's sidebar (OpenSkyIcons in opensky-client.js)
  function iconPicker(value, onpick) {
    const box = el("div", { class: "icon-grid" });
    const names = (window.OpenSkyIcons && window.OpenSkyIcons.webPage) || ["embed"];
    names.forEach((n) => box.append(el("button", { type: "button", class: `icon-pick${n === value ? " on" : ""}`, "aria-label": n, html: window.OpenSkyIcons ? window.OpenSkyIcons.svg(n) : "",
      onclick: (e) => { box.querySelectorAll(".icon-pick").forEach((x) => x.classList.remove("on")); e.currentTarget.classList.add("on"); onpick(n); } })));
    return box;
  }

  function select(options, value, onpick) {
    const s = el("select", { class: "input", onchange: (e) => onpick(e.target.value) });
    options.forEach(([v, label]) => s.append(el("option", { value: v, selected: v === value }, label)));
    return s;
  }
  const section = (id, iconName, title, sub, ...body) => el("section", { class: "card", id }, el("header", { class: "card-head" }, icon(iconName, "card-ic"), el("div", {}, el("h2", {}, title), sub ? el("p", {}, sub) : null)), ...body);
  const row = (dotColor, title, sub, onclick, extra) => el("button", { type: "button", class: "row", onclick }, el("span", { class: "dot", style: `--c:${dotColor}` }), el("span", { class: "row-main" }, el("b", {}, title), sub ? el("small", {}, sub) : null), extra || icon("chevron", "row-go"));

  /* ---------------- bottom sheet ---------------- */
  function sheet(title, build, actions) {
    const close = () => { back.classList.remove("show"); setTimeout(() => back.remove(), 250); document.body.classList.remove("noscroll"); };
    const body = el("div", { class: "sheet-body" });
    const foot = el("div", { class: "sheet-foot" });
    const back = el("div", { class: "sheet-back", onclick: (e) => { if (e.target === back) close(); } },
      el("div", { class: "sheet", role: "dialog", "aria-label": title }, el("div", { class: "grab" }), el("h3", {}, title), body, foot));
    build(body);
    actions.forEach(([label, cls, fn]) => foot.append(el("button", { type: "button", class: `btn ${cls}`, onclick: () => { if (fn() !== false) close(); } }, label)));
    document.body.append(back);
    document.body.classList.add("noscroll");
    requestAnimationFrame(() => back.classList.add("show"));
    return close;
  }

  /* ---------------- pairing ---------------- */
  function showPair(err) {
    $app.innerHTML = "";
    const input = el("input", { class: "code-input", inputmode: "numeric", pattern: "[0-9]*", maxlength: "6", autocomplete: "one-time-code", "aria-label": "Pairing code" });
    const boxes = el("div", { class: "code-boxes", onclick: () => input.focus() });
    const draw = () => { boxes.innerHTML = ""; for (let i = 0; i < 6; i++) boxes.append(el("span", { class: i === input.value.length ? "cur" : "" }, input.value[i] || "")); };
    const msg = el("p", { class: "pair-msg" }, err || "");
    const go = el("button", { type: "button", class: "btn primary big", disabled: true }, "Connect");
    const submit = async () => {
      if (input.value.length !== 6 || busy) return;
      busy = true; go.textContent = "Connecting…"; go.disabled = true;
      try { await api("POST", "/api/pair", { code: input.value }); busy = false; load(); }
      catch (e) { busy = false; msg.textContent = e.message; msg.className = "pair-msg bad"; input.value = ""; draw(); go.textContent = "Connect"; boxes.classList.remove("shake"); void boxes.offsetWidth; boxes.classList.add("shake"); }
    };
    input.addEventListener("input", () => { input.value = input.value.replace(/\D/g, "").slice(0, 6); draw(); go.disabled = input.value.length !== 6; msg.textContent = ""; if (input.value.length === 6) submit(); });
    go.onclick = submit;
    $app.append(el("div", { class: "pair" },
      el("img", { class: "brand-icon", src: "icon.png", alt: "OpenSky" }),
      el("h1", {}, "Connect to your OpenSky"),
      el("p", { class: "lead" }, "Type the 6-digit code shown on the screen."),
      el("div", { class: "code-wrap" }, boxes, input), msg, go,
      el("p", { class: "fine" }, "Only phones that know the code can change your screen. The code changes every time setup opens.")));
    draw();
    setTimeout(() => input.focus(), 300);
  }

  /* ---------------- main ---------------- */
  async function load() {   // (returns a promise; the backup restore waits on it)
    try {
      const d = await api("GET", "/api/state");
      S = d.settings; secretsSet = new Set(d.secretsSet || []); shown = d.shown || {}; pending = {}; renames = []; info = d; dirty = false; saved = false;
      for (const k of ["family", "locale", "location", "weather", "header", "calendar", "lists", "photos", "pickup", "wordgame", "embeds"]) if (!S[k] || typeof S[k] !== "object") S[k] = {};
      if (!Array.isArray(S.pages)) S.pages = ["home", "calendar", "lists", "timer"];
      if (!Array.isArray(S.profiles)) S.profiles = [];
      if (!Array.isArray(S.calendar.sources)) S.calendar.sources = [];
      if (!Array.isArray(S.lists.lists)) S.lists.lists = [];
      render();
    } catch (e) { if (!/pair/i.test(e.message)) $app.replaceChildren(el("div", { class: "pair" }, el("h1", {}, "Couldn't load"), el("p", { class: "lead" }, e.message), el("button", { class: "btn primary big", onclick: load }, "Try again"))); }
  }

  function render() {
    const y = window.scrollY;
    $app.innerHTML = "";
    $app.append(
      el("header", { class: "top" }, el("div", { class: "brand" }, el("img", { class: "brand-icon sm", src: "icon.png", alt: "" }), el("div", {}, el("b", {}, "OpenSky"), el("small", {}, S.family.name || "Setup")))),
      el("nav", { class: "jump" }, ...[["family", "Family"], ["calendars", "Calendars"], ["lists", "Lists"], ["meals", "Meals"], ["countdowns", "Countdowns"], ["chores", "Chores"], ["reminders", "Reminders"], ["photos", "Photos"], ["cameras", "Cameras"], ["flights", "Flights"], ["pages", "Pages"], ["web", "Web pages"], ["extras", "Extras"], ["backup", "Backup"]].map(([id, t]) => el("a", { href: `#${id}` }, t))),
      familyCard(), calendarsCard(), listsCard(), mealsCard(), countdownsCard(), choresCard(), remindersCard(), photosCard(), camerasCard(), flightsCard(), pagesCard(), webCard(), extrasCard(), backupCard(),
      el("p", { class: "fine end" }, "Changes reach the screen when you tap Finish."),
      el("div", { class: "bar" }));
    renderBar();
    window.scrollTo(0, y);
  }

  function renderBar() {
    const bar = document.querySelector(".bar");
    if (!bar) return;
    bar.innerHTML = "";
    if (dirty) bar.append(el("span", { class: "bar-note" }, "Unsaved changes"), el("button", { type: "button", class: "btn primary", onclick: save }, "Save"));
    else bar.append(el("span", { class: "bar-note" }, saved ? "Saved ✓" : "All saved"), el("button", { type: "button", class: "btn primary", onclick: finish }, "Finish"));
  }

  async function save() {
    if (busy) return;
    busy = true;
    const btn = document.querySelector(".bar .btn"); if (btn) { btn.textContent = "Saving…"; btn.disabled = true; }
    try {
      const r = await api("POST", "/api/save", { settings: S, secrets: pending, renames });
      secretsSet = new Set(r.secretsSet || []); shown = r.shown || {}; pending = {}; renames = []; dirty = false; saved = true; busy = false;
      flUi.st = null;   // (the flights card asks again: the key may be set now)
      toast("Saved", "good"); render();
    } catch (e) { busy = false; toast(e.message, "bad"); renderBar(); }
  }

  async function finish() {
    if (busy) return;
    busy = true;
    try {
      const r = await api("POST", "/api/done");
      $app.innerHTML = "";
      $app.append(el("div", { class: "pair done" }, el("div", { class: "logo good" }, icon("check")),
        el("h1", {}, "All set!"),
        el("p", { class: "lead" }, r.restarting ? "Your screen is restarting with the new settings — give it about half a minute." : "Saved. Restart OpenSky on the Pi to see the changes (opensky restart)."),
        el("p", { class: "fine" }, "To change things later: Settings → Set up from your phone.")));
    } catch (e) { busy = false; toast(e.message, "bad"); }
  }

  /* ---------------- sections ---------------- */
  function familyCard() {
    const loc = S.location, place = el("div", { class: "place" });
    const drawPlace = () => {
      place.innerHTML = "";
      place.append(el("div", { class: "place-now" }, el("b", {}, loc.name || "Not set"), el("small", {}, loc.latitude != null ? "Weather, °F/°C and clock follow this" : "Needed for the weather")),
        el("button", { type: "button", class: "btn small", onclick: pickPlace }, loc.name ? "Change" : "Choose"));
    };
    const pickPlace = () => {
      let results = el("div", { class: "results" });
      const q = text("", () => {}, { placeholder: "Town or city, e.g. Boston", enterkeyhint: "search" });
      const search = async () => {
        results.replaceChildren(el("p", { class: "hint" }, "Looking…"));
        try {
          const d = await api("GET", `/api/geocode?q=${encodeURIComponent(q.value)}`);
          results.replaceChildren(...(d.results.length ? d.results.map((r) => el("button", { type: "button", class: "row", onclick: () => { applyPlace(r); close(); } },
            el("span", { class: "row-main" }, el("b", {}, r.name), el("small", {}, [r.admin1, r.country].filter(Boolean).join(", "))), icon("chevron", "row-go"))) : [el("p", { class: "hint" }, "Nothing found — try a nearby bigger town.")]));
        } catch (e) { results.replaceChildren(el("p", { class: "hint bad" }, e.message)); }
      };
      q.addEventListener("keydown", (e) => { if (e.key === "Enter") search(); });
      const close = sheet("Where are you?", (b) => { b.append(el("div", { class: "search" }, q, el("button", { type: "button", class: "btn primary", onclick: search }, "Search")), results); setTimeout(() => q.focus(), 300); }, [["Cancel", "", () => {}]]);
    };
    const applyPlace = (r) => {
      const us = r.country_code === "US";
      loc.name = us && r.admin1 ? `${r.name}, ${r.admin1}` : [r.name, r.country].filter(Boolean).join(", ");
      loc.latitude = Math.round(r.latitude * 10000) / 10000; loc.longitude = Math.round(r.longitude * 10000) / 10000;
      S.locale.units = ["US", "LR", "MM"].includes(r.country_code) ? "imperial" : "metric";
      if (r.country_code) { S.locale.country = r.country_code; if (S.calendar.holidays !== "none") S.calendar.holidays = r.country_code; }
      S.locale.timeFormat = ["US", "CA", "AU", "NZ", "PH", "IN", "MX"].includes(r.country_code) ? 12 : 24;
      if (r.timezone && info.timezone && r.timezone !== info.timezone) toast(`Heads-up: the Pi's clock is set to ${info.timezone}`, "");
      change(); render();
    };
    drawPlace();
    return section("family", "family", "Your family", "Shown at the top of the screen",
      field("Family name", text(S.family.name, (v) => { S.family.name = v; change(); }, { placeholder: "e.g. The Smiths", maxlength: "40" })),
      peopleCard(),
      el("div", { class: "field" }, el("span", { class: "label" }, "Town (for the weather)"), place),
      el("div", { class: "two" },
        field("Temperature", seg([["imperial", "°F"], ["metric", "°C"]], S.locale.units || "imperial", (v) => { S.locale.units = v; change(); })),
        field("Clock", seg([[12, "12-hour"], [24, "24-hour"]], S.locale.timeFormat === 24 ? 24 : 12, (v) => { S.locale.timeFormat = v; change(); }))),
      field("Week starts on", seg([[0, "Sunday"], [1, "Monday"]], S.locale.firstDayOfWeek === 1 ? 1 : 0, (v) => { S.locale.firstDayOfWeek = v; change(); })));
  }

  /* ---------------- people (profiles): name + color; calendars and lists link to them by name ---------------- */
  const linked = (x) => (Array.isArray(x.profiles) ? x.profiles : []);
  const countFor = (name) => [S.calendar.sources.filter((c) => linked(c).includes(name)).length, S.lists.lists.filter((l) => linked(l).includes(name)).length];
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  // "Who is it for?": one round button per person (initial on their color); several can be on. Nothing shown until there are people.
  function whoField(selected, onchange) {
    if (!S.profiles.length) return document.createDocumentFragment();
    const on = new Set(selected), box = el("div", { class: "people-pick" });
    S.profiles.forEach((p) => {
      const b = el("button", { type: "button", class: `person${on.has(p.name) ? " on" : ""}`, "aria-label": p.name, "aria-pressed": String(on.has(p.name)), onclick: () => {
        if (on.has(p.name)) on.delete(p.name); else on.add(p.name);
        b.classList.toggle("on", on.has(p.name)); b.setAttribute("aria-pressed", String(on.has(p.name)));
        onchange(S.profiles.map((q) => q.name).filter((n) => on.has(n)));
      } }, el("span", { class: "initial", style: `--c:${hex(p.color || "blue")}` }, Array.from(p.name)[0].toUpperCase()), p.name);
      box.append(b);
    });
    return el("div", { class: "field" }, el("span", { class: "label" }, "Who is it for?"), box, el("span", { class: "hint" }, "Tapping a person's circle at the top of the screen shows only their calendars and lists."));
  }
  function whoColor(st) {
    const syncBox = el("div"), colorBox = el("div");
    const onePerson = () => (st.who.length === 1 ? S.profiles.find((q) => q.name === st.who[0]) : null);
    const drawColor = () => colorBox.replaceChildren(...(st.sync && onePerson() ? [] : [colorField(st.color, (v) => { st.color = v; })]));
    const drawSync = () => {
      const p = onePerson();
      syncBox.replaceChildren(...(p ? [el("div", { class: "line top" }, el("span", {}, el("b", {}, `Use ${p.name}'s color`), el("small", {}, "The calendar's color follows theirs")),
        toggle(st.sync, (v) => { st.sync = v; drawColor(); }, `Use ${p.name}'s color`))]
        : S.profiles.length ? [el("p", { class: "hint" }, "Choose one person to use their color for this calendar.")] : []));
      drawColor();
    };
    drawSync();
    return el("div", {}, whoField(st.who, (n) => { st.who = n; drawSync(); }), syncBox, colorBox);
  }
  const setLinks = (x, names) => { if (names.length) x.profiles = names; else delete x.profiles; };

  function peopleCard() {
    const rows = el("div", { class: "rows" });
    S.profiles.forEach((p, i) => { const [c, l] = countFor(p.name); rows.append(row(hex(p.color || "blue"), p.name, `${plural(c, "calendar")} · ${plural(l, "list")}`, () => editPerson(i))); });
    if (!S.profiles.length) rows.append(el("p", { class: "empty" }, "No one yet."));
    return el("div", { class: "field", id: "people" }, el("span", { class: "label" }, "People"),
      el("span", { class: "hint" }, "A circle for each person at the top of the screen; tap it to see just their calendars and lists."),
      rows, el("button", { type: "button", class: "add", onclick: addPerson }, icon("plus"), "Add a person"),
      S.profiles.length ? el("span", { class: "hint" }, "Choose who each calendar and list is for when you add or change it below.") : null);
  }

  // A person's photo: chosen on the phone, cropped to a square and shrunk to 128px so it stays small in opensky.json
  function photoField(current, onchange) {
    let photo = current || "";
    const prev = el("span", { class: "photo-prev" }), msg = el("span", { class: "hint" });
    const paint = () => { prev.style.backgroundImage = photo ? `url("${photo}")` : ""; rm.hidden = !photo; };
    const file = el("input", { type: "file", accept: "image/*", class: "hidden-file", onchange: async (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!f) return;
      try {
        const bmp = await createImageBitmap(f), side = Math.min(bmp.width, bmp.height), c = document.createElement("canvas");
        c.width = c.height = 128;
        c.getContext("2d").drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 128, 128);
        photo = c.toDataURL("image/jpeg", 0.85); msg.textContent = ""; onchange(photo); paint();
      } catch (x) { msg.textContent = "That file isn't a picture this phone can read."; }
    } });
    const rm = el("button", { type: "button", class: "btn", onclick: () => { photo = ""; onchange(""); paint(); } }, "Remove photo");
    paint();
    return el("div", { class: "field" }, el("span", { class: "label" }, "Photo"),
      el("div", { class: "photo-row" }, prev, el("button", { type: "button", class: "btn", onclick: () => file.click() }, "Choose a photo"), rm, file), msg);
  }

  function addPerson() {
    const d = { name: "", color: COLORS[S.profiles.length % COLORS.length], photo: "" };
    const err = el("p", { class: "err" });
    sheet("Add a person", (b) => b.append(field("Name", text("", (v) => { d.name = v.trim(); }, { placeholder: "e.g. Mom, Zoe", maxlength: "20" })), colorField(d.color, (c) => { d.color = c; }), photoField("", (v) => { d.photo = v; }), err),
      [["Cancel", "", () => {}], ["Add", "primary", () => {
        const bad = nameOk(d.name, S.profiles.map((p) => p.name));
        if (bad) { err.textContent = bad; return false; }
        S.profiles.push(d.photo ? { name: d.name, color: d.color, photo: d.photo } : { name: d.name, color: d.color }); change(); render();
      }]]);
  }

  function editPerson(i) {
    const p = S.profiles[i], was = p.name;
    let name = p.name, color = p.color || "blue", photo = p.photo || "";
    const err = el("p", { class: "err" });
    sheet(p.name, (b) => b.append(field("Name", text(p.name, (v) => { name = v.trim(); }, { maxlength: "20" })), colorField(color, (c) => { color = c; }), photoField(photo, (v) => { photo = v; }), err),
      [["Remove", "danger", () => {   // their calendars and lists stay; they just aren't linked to this person any more
        S.profiles.splice(i, 1);
        renames = renames.filter(([, to]) => to !== was);   // (a rename to someone now removed is moot)
        [...S.calendar.sources, ...S.lists.lists].forEach((x) => { setLinks(x, linked(x).filter((n) => n !== was)); if (linked(x).length !== 1) delete x.colorFromProfile; });
        change(); render();
      }], ["Done", "primary", () => {
        const bad = nameOk(name, S.profiles.filter((_, j) => j !== i).map((q) => q.name));
        if (bad) { err.textContent = bad; return false; }
        p.name = name; p.color = color;
        if (photo) p.photo = photo; else delete p.photo;
        if (name !== was) {
          [...S.calendar.sources, ...S.lists.lists].forEach((x) => setLinks(x, linked(x).map((n) => (n === was ? name : n))));
          // remember it for Save: Tess → Tessa → T is one rename, Tess → T; back to the old name is none
          const r = renames.find(([, to]) => to === was);
          if (r) r[1] = name; else renames.push([was, name]);
          renames = renames.filter(([from, to]) => from !== to);
        }
        change(); render();
      }]]);
  }

  const shownColor = (c) => { const p = c.colorFromProfile && linked(c).length === 1 ? S.profiles.find((q) => q.name === linked(c)[0]) : null; return (p && p.color) || c.color; };

  function calendarsCard() {
    const cal = S.calendar, list = el("div", { class: "rows" });
    const kind = (c) => c.type === "local" ? "On this screen · add & edit on the screen" : c.type === "caldav" ? "iCloud / CalDAV · add & edit" : c.type === "google" ? `Google${c.readOnly ? " · view only" : " · add & edit"}` : "Calendar link · read-only";
    cal.sources.forEach((c, i) => list.append(row(hex(shownColor(c) || "blue"), c.name, kind(c), () => editCalendar(i))));
    if (!cal.sources.length) list.append(el("p", { class: "empty" }, "No calendars yet."));
    return section("calendars", "calendar", "Calendars", "Each with its own color",
      list,
      el("button", { type: "button", class: "add", onclick: addCalendar }, icon("plus"), "Add a calendar"),
      el("div", { class: "line" }, el("span", {}, el("b", {}, "Public holidays"), el("small", {}, `${S.locale.country || (cal.holidays && cal.holidays !== "none" ? cal.holidays : "US")} · on the calendar and the countdown`)),
        toggle(!!cal.holidays && cal.holidays !== "none", (v) => { cal.holidays = v ? (S.locale.country || "US") : "none"; change(); }, "Public holidays")));
  }

  function nameOk(name, taken) {
    if (!name) return "Please give it a name";
    if (/[.]/.test(name)) return "Names can't contain a dot";
    if (taken.some((t) => t.toLowerCase() === name.toLowerCase())) return "That name is already used";
    return null;
  }

  function addCalendar() {
    const d = { kind: "link", name: "", link: "", server: "icloud", url: "", user: "", pass: "", remote: "",
      g: null, gcals: null, gcal: "", gurl: "", cid: "", csec: "", gaddr: "", gbusy: false, gerr: "" };
    d.st = { color: COLORS[S.calendar.sources.length % COLORS.length], who: [], sync: false };
    const err = el("p", { class: "err" });
    sheet("Add a calendar", (b) => {
      const parts = el("div");
      const draw = () => {
        parts.replaceChildren(
          ...(d.kind === "google" ? [googleBox()] : []),
          ...(d.kind !== "google" || d.gcals ? [
            field("Name", text(d.name, (v) => { d.name = v.trim(); d.named = true; }, { placeholder: d.kind === "local" ? "e.g. Family" : "e.g. Mom, School, Soccer" })),
            whoColor(d.st)] : []),
          ...(d.kind === "link" ? [
            field("Calendar link", el("textarea", { class: "input", rows: "3", placeholder: "https://… or webcal://…", oninput: (e) => { d.link = e.target.value.trim(); } }), "Kept private on the Pi."),
            el("details", { class: "help" }, el("summary", {}, "Where do I find the link?"),
              el("p", {}, el("b", {}, "Google: "), "on a computer, Settings → your calendar → Integrate calendar → Secret address in iCal format."),
              el("p", {}, el("b", {}, "Outlook: "), "Settings → Calendar → Shared calendars → Publish a calendar → the ICS link."),
              el("p", {}, el("b", {}, "iCloud (read-only): "), "Calendar app → ⓘ next to the calendar → Public Calendar → Share link."),
              el("p", {}, "School and team calendars usually have an “iCal”, “ICS” or “Subscribe” link."))
          ] : []),
          ...(d.kind === "caldav" ? [
            field("Service", select([["icloud", "iCloud"], ["fastmail", "Fastmail"], ["other", "Nextcloud / other CalDAV"]], d.server, (v) => { d.server = v; draw(); })),
            ...(d.server === "other" ? [field("Server address", text(d.url, (v) => { d.url = v.trim(); }, { placeholder: "https://your-server/remote.php/dav/", inputmode: "url" }))] : []),
            field(d.server === "icloud" ? "Apple ID (email)" : "Username", text(d.user, (v) => { d.user = v.trim(); }, { inputmode: "email", autocapitalize: "off" })),
            field(d.server === "icloud" ? "App-specific password" : "Password (an app password if you have one)", el("input", { type: "password", class: "input", autocomplete: "off", oninput: (e) => { d.pass = e.target.value.trim(); } }),
              d.server === "icloud" ? "Not your Apple ID password: make one at appleid.apple.com → Sign-In and Security → App-Specific Passwords." : null),
            field("Calendar's name in your calendar app", text(d.remote, (v) => { d.remote = v.trim(); }, { placeholder: "Same as the name above if empty" }))
          ] : []),
          ...(d.kind === "local" ? [el("p", { class: "hint" }, "Events are kept on the Pi — no account needed. Add and edit them right on the screen.")] : []),
          err);
      };
      // Google: sign in once (guided), then pick one of the account's calendars
      const googleBox = () => {
        const box = el("div", { class: "gbox" });
        const run = async (fn) => { d.gbusy = true; d.gerr = ""; draw(); try { await fn(); } catch (e) { d.gerr = e.message; } d.gbusy = false; draw(); };
        if (!d.g) { box.append(el("p", { class: "hint" }, "Checking Google…")); api("GET", "/api/google").then((g) => { d.g = g; draw(); }, (e) => { d.gerr = e.message; d.g = { clientSet: false, signedIn: false }; draw(); }); return box; }
        if (d.g.signedIn) {
          if (!d.gcals && !d.gbusy && !d.gerr) run(async () => { d.gcals = (await api("GET", "/api/google/calendars")).calendars; });
          if (d.gcals) {
            const pick = (id) => { d.gcal = id; const c = d.gcals.find((x) => x.id === id); if (c && !d.named) d.name = c.primary ? "Family" : c.name.slice(0, 30); };
            if (!d.gcal && d.gcals.length) pick(d.gcals[0].id);
            box.append(el("p", { class: "good-note" }, "Signed in to Google ✓"),
              field("Which Google calendar?", select(d.gcals.map((c) => [c.id, `${c.primary ? "Main calendar" : c.name}${c.canEdit ? "" : " (view only)"}`]), d.gcal, (v) => { pick(v); draw(); })));
          }
        } else {
          box.append(el("details", { class: "help", open: !d.g.clientSet },
            el("summary", {}, "First: your own Google key (once, about 5 minutes)"),
            el("p", {}, "Google asks every MagicMirror screen to have its own key. On a computer, open console.cloud.google.com and:"),
            el("ol", { class: "steps" },
              el("li", {}, "Create a project (any name, e.g. OpenSky)."),
              el("li", {}, "APIs & Services → Library → “Google Calendar API” → Enable."),
              el("li", {}, "APIs & Services → OAuth consent screen (Google also calls it “Google Auth platform”) → Get started: app name “OpenSky”, your email, audience “External”."),
              el("li", {}, "OAuth consent screen → Branding: app name, support email, home page and privacy policy links (any web address, e.g. https://github.com/CosmoJM/OpenSky), add that domain (github.com) under Authorized domains, and your email → Save. Google won't let you publish without these."),
              el("li", {}, "APIs & Services → OAuth consent screen → Audience → Publish app → In production (otherwise the sign-in stops working after 7 days)."),
              el("li", {}, "OAuth consent screen → Clients → Create client → type “Desktop app” → copy the Client ID and Client secret below.")),
            el("p", {}, "More detail: ", el("a", { href: "https://github.com/CosmoJM/OpenSky/blob/main/docs/google-calendar.md", target: "_blank", rel: "noopener" }, "the Google Calendar setup guide"), ".")));
          if (!d.g.clientSet) box.append(
            field("Client ID", text(d.cid, (v) => { d.cid = v.trim(); }, { placeholder: "….apps.googleusercontent.com", autocapitalize: "off" })),
            field("Client secret", el("input", { type: "password", class: "input", autocomplete: "off", value: d.csec, oninput: (e) => { d.csec = e.target.value.trim(); } })));
          if (!d.gurl) box.append(el("button", { type: "button", class: "btn primary block", disabled: d.gbusy, onclick: () => run(async () => { d.gurl = (await api("POST", "/api/google/start", d.g.clientSet ? {} : { clientId: d.cid, clientSecret: d.csec })).url; d.g.clientSet = true; }) }, d.gbusy ? "One moment…" : "Get the Google sign-in"));
          else box.append(
            el("a", { class: "btn primary block", href: d.gurl, target: "_blank", rel: "noopener" }, "Sign in with Google"),
            el("p", { class: "hint" }, "Google may say it hasn't verified the app — it's your own key: tap Advanced → Go to OpenSky, then allow both permissions. At the end your browser shows a page that can't be reached (http://127.0.0.1…). That's expected: copy that whole address and paste it here."),
            el("textarea", { class: "input", rows: "3", placeholder: "http://127.0.0.1:53682/?code=…", oninput: (e) => { d.gaddr = e.target.value.trim(); } }, d.gaddr),
            el("button", { type: "button", class: "btn primary block", disabled: d.gbusy, onclick: () => run(async () => { const r = await api("POST", "/api/google/finish", { address: d.gaddr }); d.gcals = r.calendars; d.g.signedIn = true; }) }, d.gbusy ? "Signing in…" : "Finish sign-in"));
        }
        if (d.gerr) box.append(el("p", { class: "err" }, d.gerr));
        return box;
      };
      b.append(seg([["link", "Link"], ["google", "Google"], ["caldav", "iCloud & co."], ["local", "On screen"]], d.kind, (v) => { d.kind = v; draw(); }), parts);
      draw();
    }, [["Cancel", "", () => {}], ["Add", "primary", () => {
      const bad = nameOk(d.name, S.calendar.sources.map((c) => c.name)) ||
        (d.kind === "link" && !/^(https?|webcal):\/\/\S+$/i.test(d.link) ? "Paste the calendar's link (it starts with https:// or webcal://)" : null) ||
        (d.kind === "caldav" && (!d.user || !d.pass) ? "Please fill in the username and password" : null) ||
        (d.kind === "google" && !d.gcal ? "Sign in to Google and pick a calendar first" : null) ||
        (d.kind === "caldav" && d.server === "other" && !/^https?:\/\//.test(d.url) ? "Please add the server address" : null);
      if (bad) { err.textContent = bad; return false; }
      const src = { name: d.name, color: d.st.color };
      setLinks(src, d.st.who);
      if (d.st.sync && d.st.who.length === 1) src.colorFromProfile = true;
      if (d.kind === "local") src.type = "local";
      if (d.kind === "google") { src.type = "google"; src.calendarId = d.gcal; const c = (d.gcals || []).find((x) => x.id === d.gcal); if (c && !c.canEdit) src.readOnly = true; }
      if (d.kind === "caldav") {
        src.type = "caldav";
        const url = d.server === "icloud" ? "https://caldav.icloud.com/" : d.server === "fastmail" ? "https://caldav.fastmail.com/" : d.url;
        pending[`calendar.caldav.${d.name}`] = { url, username: d.user, password: d.pass, calendar: d.remote || d.name };
      }
      if (d.kind === "link") pending[`calendar.sources.${d.name}`] = d.link;
      S.calendar.sources.push(src);
      change(); render();
    }]]);
  }

  function editCalendar(i) {
    const c = S.calendar.sources[i];
    const st = { color: c.color || "blue", who: linked(c), sync: !!c.colorFromProfile };
    sheet(c.name, (b) => {
      b.append(whoColor(st));
      if (c.type !== "local" && c.type !== "caldav" && c.type !== "google") b.append(field("Replace the link", el("textarea", { class: "input", rows: "2", placeholder: isSet(`calendar.sources.${c.name}`) ? "Saved ✓ — paste a new link to replace it" : "https://… or webcal://…", oninput: (e) => { if (e.target.value.trim()) pending[`calendar.sources.${c.name}`] = e.target.value.trim(); } })));
      if (c.type === "caldav") b.append(field("New password", el("input", { type: "password", class: "input", placeholder: "Saved ✓ — type to replace", oninput: (e) => { if (e.target.value.trim()) pending[`calendar.caldav.${c.name}`] = { password: e.target.value.trim() }; } })));
      if (c.type === "local") b.append(el("p", { class: "hint" }, "Removing it here takes it off the screen. Its events stay saved on the Pi."));
    }, [["Remove", "danger", () => {
      S.calendar.sources.splice(i, 1);
      if (isSet(`calendar.sources.${c.name}`)) pending[`calendar.sources.${c.name}`] = null;
      if (isSet(`calendar.caldav.${c.name}`)) pending[`calendar.caldav.${c.name}`] = null;
      change(); render();
    }], ["Done", "primary", () => { c.color = st.color; setLinks(c, st.who); if (st.sync && st.who.length === 1) c.colorFromProfile = true; else delete c.colorFromProfile; change(); render(); }]]);
  }

  function listsCard() {
    const L = S.lists, rows = el("div", { class: "rows" });
    const where = (l) => l.provider === "todoist" ? `Todoist${l.project && l.project !== l.name ? ` · project “${l.project}”` : ""}` : l.provider === "homeassistant" ? `Home Assistant · ${l.entity || "?"}` : l.provider === "mealie" ? `Mealie · ${l.shoppingList || "shopping list"}` : "On this screen";
    L.lists.forEach((l, i) => rows.append(row(hex(l.color || "blue"), l.name, where(l) + (l.home === false && (l.personHome === false || !linked(l).length) ? " · not on Home" : l.home === false ? " · only on their Home" : l.personHome === false && linked(l).length ? " · not on their Home" : ""), () => editList(i))));
    if (!L.lists.length) rows.append(el("p", { class: "empty" }, "No lists yet."));
    const usesTodoist = L.lists.some((l) => l.provider === "todoist"), usesHA = L.lists.some((l) => l.provider === "homeassistant");
    return section("lists", "lists", "Lists", "Groceries, to-dos… choose which show on Home",
      rows,
      el("button", { type: "button", class: "add", onclick: addList }, icon("plus"), "Add a list"),
      usesTodoist ? field("Todoist API token", secretInput("lists.todoist.token", "Paste your token"), "Todoist → Settings → Integrations → Developer → API token.") : null,
      usesHA ? field("Home Assistant address", addressInput("homeassistant.url", "http://homeassistant.local:8123")) : null,
      usesHA ? field("Home Assistant token", secretInput("homeassistant.token", "Paste a long-lived access token"), "In Home Assistant: your profile → Security → Long-lived access tokens → Create token.") : null);
  }

  function addList() {
    const d = { name: "", color: COLORS[(S.lists.lists.length + 3) % COLORS.length], who: [], provider: "local", project: "", entity: "", mlist: "" };
    const err = el("p", { class: "err" });
    sheet("Add a list", (b) => {
      const extra = el("div");
      const draw = () => extra.replaceChildren(...(d.provider === "todoist" ? [field("Todoist project", text(d.project, (v) => { d.project = v.trim(); }, { placeholder: "Same as the list's name if empty" }))]
        : d.provider === "homeassistant" ? [field("Home Assistant to-do list", text(d.entity, (v) => { d.entity = v.trim().toLowerCase(); }, { placeholder: "todo.shopping_list", autocapitalize: "off" }), "Its entity ID (Settings → Entities in Home Assistant). Address and token go below the lists.")]
        : d.provider === "mealie" ? [mealieBox(d, draw), ...(d.mlists ? [d.mlists.length ? field("Which shopping list?", select([["", "Choose…"], ...d.mlists.map((x) => [x.id, x.name])], d.mlist, (v) => { d.mlist = v; const x = d.mlists.find((y) => y.id === v); if (x && !d.name) { d.name = x.name.slice(0, 30); nameBox.value = d.name; } })) : el("p", { class: "hint" }, "Mealie has no shopping lists yet — make one in Mealie first (Shopping Lists).")] : [])]
        : [el("p", { class: "hint" }, "Kept on the Pi — no account needed.")]));
      const nameBox = text("", (v) => { d.name = v.trim(); }, { placeholder: "e.g. Groceries" });
      b.append(field("Name", nameBox),
        colorField(d.color, (c) => { d.color = c; }), whoField(d.who, (n) => { d.who = n; }),
        field("Kept in", seg([["local", "This screen"], ["todoist", "Todoist"], ["homeassistant", "Home Assistant"], ["mealie", "Mealie"]], d.provider, (v) => { d.provider = v; draw(); })), extra, err);
      draw();
    }, [["Cancel", "", () => {}], ["Add", "primary", () => {
      const bad = nameOk(d.name, S.lists.lists.map((l) => l.name)) || (d.provider === "homeassistant" && !/^todo\.[a-z0-9_]+$/.test(d.entity) ? "The list's entity ID looks like todo.shopping_list" : null) ||
        (d.provider === "mealie" && !d.mlist ? "Connect to Mealie and choose a shopping list" : null);
      if (bad) { err.textContent = bad; return false; }
      const l = { name: d.name, color: d.color };
      setLinks(l, d.who);
      if (d.provider === "todoist") { l.provider = "todoist"; if (d.project && d.project !== d.name) l.project = d.project; }
      if (d.provider === "homeassistant") { l.provider = "homeassistant"; l.entity = d.entity; }
      if (d.provider === "mealie") { const x = d.mlists.find((y) => y.id === d.mlist); l.provider = "mealie"; l.shoppingList = x.name; l.shoppingListId = x.id; }
      S.lists.lists.push(l);
      if (!S.pages.includes("lists") && S.lists.lists.length > 3) S.pages.splice(Math.min(3, S.pages.length), 0, "lists");
      change(); render();
    }]]);
  }

  function editList(i) {
    const l = S.lists.lists[i];
    let color = l.color || "blue", who = linked(l), home = l.home !== false, personHome = l.personHome !== false;
    sheet(l.name, (b) => {
      b.append(colorField(color, (v) => { color = v; }), whoField(who, (n) => { who = n; }),
        el("div", { class: "line" }, el("span", {}, el("b", {}, "Show on Home"), el("small", {}, "The everyday Home, under the calendar (up to four lists). The Lists page always has every list.")), toggle(home, (v) => { home = v; }, "Show on Home")),
        el("div", { class: "line" }, el("span", {}, el("b", {}, "Show on their Home"), el("small", {}, "Home when a person this list is for is picked at the top, next to their chores. Needs “Who is it for?” above.")), toggle(personHome, (v) => { personHome = v; }, "Show on their Home")));
      if (l.provider !== "todoist" && l.provider !== "mealie") b.append(el("p", { class: "hint" }, "Removing the list takes it off the screen; its items stay saved on the Pi."));
    }, [["Remove", "danger", () => { S.lists.lists.splice(i, 1); change(); render(); }], ["Done", "primary", () => { l.color = color; setLinks(l, who); if (home) delete l.home; else l.home = false; if (personHome) delete l.personHome; else l.personHome = false; change(); render(); }]]);
  }

  // Upload to / delete from the Pi's photo folder (the folder as last saved)
  function photoManager() {
    const box = el("div", { class: "pm" }), grid = el("div", { class: "pm-grid" }), msg = el("p", { class: "hint" }), count = el("p", { class: "hint" }, "Looking…");
    const file = el("input", { type: "file", accept: "image/jpeg,image/png,image/webp", multiple: true, hidden: true, onchange: async (e) => {
      const files = [...e.target.files]; e.target.value = "";
      if (!files.length) return;
      let done = 0, failed = 0, why = "";
      add.disabled = true;
      for (const f of files) {
        msg.className = "hint"; msg.textContent = `Adding ${done + failed + 1} of ${files.length}…`;
        try {
          let r;
          try { r = await fetch(`/api/photos?name=${encodeURIComponent(f.name)}`, { method: "POST", credentials: "same-origin", headers: { "X-OpenSky": "1", "Content-Type": "application/octet-stream" }, body: f }); }
          catch (x) { throw new Error(OFFLINE); }
          if (r.status === 401) { showPair(); return; }
          if (!r.ok) throw new Error(((await r.json().catch(() => ({}))).error) || `Error ${r.status}`);
          done++;
        } catch (x) { failed++; why = why || `${f.name}: ${x.message}`; }
      }
      msg.className = failed ? "hint bad" : "hint";
      const added = `Added ${done} photo${done === 1 ? "" : "s"}${done ? " to the slideshow" : ""}.`;
      msg.textContent = failed ? `${added} ${failed} couldn't be added — ${why}` : added;
      add.disabled = false;
      load();
    } });
    const ask = (p) => sheet("Delete this photo?", (b) => b.append(el("img", { class: "pm-big", src: `/api/photos/${p.id}`, alt: "" }), el("p", { class: "hint" }, `${p.name} will be deleted from the Pi. It can't be brought back.`)), [
      ["Keep it", "", () => {}],
      ["Delete", "danger", () => { api("POST", "/api/photos/delete", { id: p.id }).then(load).catch((x) => { msg.className = "hint bad"; msg.textContent = x.message; }); }]]);
    // Thumbnails are the photos themselves (full size), so only a few at a time: hundreds would choke the phone
    const PAGE = 24;
    let showing = PAGE;
    const add = el("button", { type: "button", class: "btn primary block", onclick: () => file.click() }, "Add photos from this phone");
    const more = el("button", { type: "button", class: "btn block", hidden: true, onclick: () => { showing += PAGE; load(); } }, "Show more");
    async function load() {
      try {
        const d = await api("GET", "/api/photos");
        more.hidden = d.photos.length <= showing;
        grid.replaceChildren(...d.photos.slice(0, showing).map((p) => el("button", { type: "button", class: "pm-item", "aria-label": `Delete ${p.name}`, onclick: () => ask(p) },
          el("img", { src: `/api/photos/${p.id}`, loading: "lazy", alt: "" }), icon("trash", "pm-x"))));
        const where = d.folder ? ` in ${d.folder}` : "";
        count.textContent = d.photos.length ? `${d.photos.length} photo${d.photos.length === 1 ? "" : "s"}${where} — tap one to delete it` : `No photos${where} yet`;
      } catch (x) { count.textContent = x.message; }
    }
    box.append(add, file, msg, count, grid, more, el("p", { class: "hint" }, "Shows the folder as last saved. Photos on a USB stick are managed on the stick."));
    load();
    return box;
  }

  // Flickr: sign in once (guided; the key, secret and tokens stay on the Pi), then all photos or chosen albums
  const flickrState = { s: null, url: "", key: "", secret: "", code: "", busy: false, err: "", albums: null, which: null };
  function flickrBox(P, redraw) {
    const F = flickrState;
    const box = el("div", { class: "gbox" });
    const run = async (fn) => { F.busy = true; F.err = ""; redraw(); try { await fn(); } catch (e) { F.err = e.message; } F.busy = false; redraw(); };
    if (!F.s) {
      box.append(el("p", { class: "hint" }, "Checking Flickr…"));
      api("GET", "/api/flickr").then((st) => { F.s = st; redraw(); }, (e) => { F.err = e.message; F.s = { keySet: false, signedIn: false }; redraw(); });
      return box;
    }
    if (F.s.signedIn) {
      if (!F.albums && !F.busy && !F.err) run(async () => { F.albums = (await api("GET", "/api/flickr/albums")).albums; });
      const chosen = Array.isArray(P.albums) ? P.albums : [];
      const which = F.which || (chosen.length ? "albums" : "all");
      box.append(el("p", { class: "good-note" }, `Signed in to Flickr${F.s.username ? ` as ${F.s.username}` : ""} ✓`),
        field("Show", seg([["all", "All my photos"], ["albums", "Chosen albums"]], which, (v) => { F.which = v; if (v === "all") { P.albums = []; change(); } redraw(); }),
          "Private photos and albums too. OpenSky can only look; it never changes anything on Flickr."));
      if (which === "albums") {
        if (!F.albums) box.append(el("p", { class: "hint" }, F.busy ? "Loading your albums…" : ""));
        else if (!F.albums.length) box.append(el("p", { class: "hint" }, "This Flickr account has no albums yet. “All my photos” shows everything."));
        else {
          F.albums.forEach((a) => {
            const on = chosen.some((c) => String((c && c.id) || c) === a.id);
            box.append(el("div", { class: "line" }, el("span", {}, el("b", {}, a.title), el("small", {}, `${a.count} photo${a.count === 1 ? "" : "s"}`)),
              toggle(on, (v) => { const rest = (P.albums || []).filter((c) => String((c && c.id) || c) !== a.id); P.albums = v ? [...rest, { id: a.id, title: a.title }] : rest; change(); }, a.title)));
          });
          if (!chosen.length) box.append(el("p", { class: "hint" }, "Switch on one or more albums. Until you do, all your photos show."));
        }
      }
      box.append(el("button", { type: "button", class: "btn small", disabled: F.busy, onclick: () => run(async () => { await api("POST", "/api/flickr/signout", {}); F.s = { ...F.s, signedIn: false, username: "" }; F.url = ""; F.albums = null; }) }, "Sign out of Flickr"));
    } else {
      box.append(el("details", { class: "help", open: !F.s.keySet },
        el("summary", {}, "First: your own Flickr key (once, about 2 minutes)"),
        el("ol", { class: "steps" },
          el("li", {}, "Sign in to Flickr and open ", el("a", { href: "https://www.flickr.com/services/apps/create/apply/", target: "_blank", rel: "noopener" }, "flickr.com/services/apps/create"), "."),
          el("li", {}, "Choose “Apply for a non-commercial key”. Name it OpenSky, describe it as a family photo slideshow, and submit."),
          el("li", {}, "Copy the Key and the Secret it shows into the boxes below.")),
        el("p", {}, "More detail: ", el("a", { href: "https://github.com/CosmoJM/OpenSky/blob/main/docs/flickr.md", target: "_blank", rel: "noopener" }, "the Flickr setup guide"), ".")));
      if (!F.s.keySet) box.append(
        field("Key", text(F.key, (v) => { F.key = v.trim(); }, { placeholder: "32 letters and digits", autocapitalize: "off" })),
        field("Secret", el("input", { type: "password", class: "input", autocomplete: "off", value: F.secret, oninput: (e) => { F.secret = e.target.value.trim(); } })));
      if (!F.url) {
        box.append(el("button", { type: "button", class: "btn primary block", disabled: F.busy, onclick: () => run(async () => { F.url = (await api("POST", "/api/flickr/start", F.s.keySet ? {} : { apiKey: F.key, apiSecret: F.secret })).url; F.s.keySet = true; }) }, F.busy ? "One moment…" : "Get the Flickr sign-in"));
        if (F.s.keySet) box.append(el("button", { type: "button", class: "btn small", onclick: () => { F.s = { ...F.s, keySet: false }; redraw(); } }, "Use a different key"));
      } else box.append(
        el("a", { class: "btn primary block", href: F.url, target: "_blank", rel: "noopener" }, "Sign in with Flickr"),
        el("p", { class: "hint" }, "Flickr asks whether OpenSky may read your photos: tap “OK, I'll authorize it”. Flickr then shows a code like 123-456-789. Come back here and type it:"),
        text(F.code, (v) => { F.code = v.trim(); }, { placeholder: "123-456-789", inputmode: "numeric", autocapitalize: "off" }),
        el("button", { type: "button", class: "btn primary block", disabled: F.busy, onclick: () => run(async () => { const r = await api("POST", "/api/flickr/finish", { code: F.code }); F.s = { keySet: true, signedIn: true, username: r.username }; F.albums = r.albums; F.url = ""; F.code = ""; }) }, F.busy ? "Signing in…" : "Finish sign-in"));
    }
    if (F.err) box.append(el("p", { class: "err" }, F.err));
    return box;
  }

  function photosCard() {
    const P = S.photos, body = el("div");
    const mode = P.enabled === false ? "off" : P.provider === "immich" ? "immich" : P.provider === "flickr" ? "flickr" : "folder";
    const draw = (m) => body.replaceChildren(...(m === "folder" ? [
      field("Folder on the Pi", text(P.folder || "~/Pictures", (v) => { P.folder = v.trim(); change(); }), "Add photos below, copy them over the network — or use a USB stick:"),
      el("div", { class: "line" }, el("span", {}, el("b", {}, "USB stick"), el("small", {}, "Photos in a folder named “OpenSky” on a stick")), toggle(P.usb !== false, (v) => { P.usb = v; change(); }, "USB stick")),
      photoManager()
    ] : m === "immich" ? [
      field("Immich address", text(P.url, (v) => { P.url = v.trim(); change(); }, { placeholder: "http://192.168.1.20:2283", inputmode: "url", autocapitalize: "off" })),
      field("Immich API key", secretInput("photos.immich.apiKey", "Paste the key"), "In Immich: Account Settings → API Keys.")
    ] : m === "flickr" ? [
      flickrBox(P, () => draw("flickr"))
    ] : [el("p", { class: "hint" }, "No photo card — the lists get more room.")]));
    draw(mode);
    return section("photos", "photos", "Photos", "A slideshow on the Home page",
      seg([["folder", "On the Pi"], ["immich", "Immich"], ["flickr", "Flickr"], ["off", "Off"]], mode, (m) => { P.enabled = m !== "off"; if (m !== "off") P.provider = m; change(); draw(m); }),
      body,
      field("Change photo every", select([[15, "15 seconds"], [30, "30 seconds"], [60, "1 minute"], [300, "5 minutes"]], Number(P.intervalSeconds) || 30, (v) => { P.intervalSeconds = Number(v); change(); })));
  }

  // Countdowns: a trip, a birthday or a big day with days to go, a title and a photo. Home shows them as a card; a Countdowns
  // page shows them large (and can add and remove them on the screen: the same list, opensky.json → countdowns). After the date they hide by themselves (a yearly one counts to its next day).
  // The photo is kept on the Pi (countdown-photos/): uploaded from this phone (shrunk first) or taken from the photo library.
  // (From chelming/OpenSky, MIT: https://github.com/chelming/OpenSky)
  const newId = () => "c" + Math.random().toString(36).slice(2, 10).padEnd(7, "0");
  const prettyDate = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ""); return m ? new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" }) : ""; };
  const KEEP = [[0, "The day after"], [1, "2 days after"], [3, "4 days after"], [7, "A week after"], [30, "A month after"]];
  // Chores: the Chores page shows a card per person (People, above) with today's chores, streaks and points. The chores
  // themselves are added on the screen (Chores → Manage), behind this parent PIN (secrets.json → chores.pin; it stays on the Pi).
  function choresCard() {
    const hasPage = S.pages.includes("chores"), people = (S.profiles || []).length, pinSet = isSet("chores.pin");
    let typed = "";
    const pinBox = el("input", { type: "password", class: "input", inputmode: "numeric", maxlength: "8", autocomplete: "off",
      placeholder: pinSet ? "Saved ✓ — type to replace" : "4–8 digits",
      oninput: (e) => {
        typed = e.target.value.replace(/\D/g, ""); e.target.value = typed;
        if (/^\d{4,8}$/.test(typed)) setSecret("chores.pin", typed); else if ("chores.pin" in pending && pending["chores.pin"] !== null) { delete pending["chores.pin"]; change(); }
      } });
    const body = [
      people ? null : el("p", { class: "hint" }, "Add your family under People first: chores are given to a person."),
      el("div", { class: "line" }, el("span", {}, el("b", {}, "Chores page"), el("small", {}, "A card per person: today's chores, streaks and points")), toggle(hasPage, (v) => {
        if (v && !S.pages.includes("chores")) { const at = S.pages.indexOf("lists"); S.pages.splice(at >= 0 ? at + 1 : S.pages.length, 0, "chores"); }
        else if (!v && S.pages.length > 1) S.pages.splice(S.pages.indexOf("chores"), 1);
        change(); render();
      }, "Chores page")),
      field("Parent PIN", pinBox, pinSet ? "Needed on the screen to add, change or remove chores and to give or take away points. Ticking chores off needs no PIN."
        : "Without one, anyone at the screen can add and change chores. Ticking chores off never needs a PIN.")
    ];
    if (pinSet) body.push(el("button", { type: "button", class: "btn block", onclick: () => { setSecret("chores.pin", null); render(); } }, "Remove the PIN"));
    return section("chores", "chores", "Chores", "Who does what, with streaks and points", ...body.filter(Boolean));
  }

  // Reminders: what each person has to remember on which days (school: "Bring your trumpet" on Mondays). They're added
  // on the screen (Reminders page → Manage, behind the Chores parent PIN); here only the page is switched on or off.
  function remindersCard() {
    const hasPage = S.pages.includes("reminders"), people = (S.profiles || []).length, pinSet = isSet("chores.pin");
    const body = [
      people ? null : el("p", { class: "hint" }, "Add your family under People first: reminders are for a person."),
      el("div", { class: "line" }, el("span", {}, el("b", {}, "Reminders page"), el("small", {}, "A card per person with today's and tomorrow's reminders; today's also show on Home")), toggle(hasPage, (v) => {
        if (v && !S.pages.includes("reminders")) { const at = S.pages.indexOf("chores") >= 0 ? S.pages.indexOf("chores") : S.pages.indexOf("lists"); S.pages.splice(at >= 0 ? at + 1 : S.pages.length, 0, "reminders"); }
        else if (!v && S.pages.length > 1) S.pages.splice(S.pages.indexOf("reminders"), 1);
        change(); render();
      }, "Reminders page")),
      el("p", { class: "hint" }, pinSet ? "Reminders are added on the screen: Reminders page → Manage, with the parent PIN (under Chores)."
        : "Reminders are added on the screen: Reminders page → Manage. Set a parent PIN under Chores to keep the kids from changing them.")
    ];
    return section("reminders", "bell", "Reminders", "What to remember on which days, per person", ...body.filter(Boolean));
  }

  function countdownsCard() {
    if (!S.countdowns || typeof S.countdowns !== "object" || Array.isArray(S.countdowns)) S.countdowns = {};
    const CD = S.countdowns;
    if (!Array.isArray(CD.items)) CD.items = [];
    const hasPage = S.pages.includes("countdowns");
    const line = (title, sub, flag, onflip) => el("div", { class: "line" }, el("span", {}, el("b", {}, title), sub ? el("small", {}, sub) : null), toggle(flag, onflip, title));
    const body = [];
    CD.items.forEach((c, i) => body.push(row(hex(c.color || "orange"), c.title || "Countdown",
      `${prettyDate(c.date)}${c.yearly ? " · every year" : ""}${c.home === false ? " · not on Home" : ""}${c.photo ? " · photo" : ""}`, () => editCountdown(i))));
    if (!CD.items.length) body.push(el("p", { class: "hint" }, "Nothing yet. Add a trip, a birthday or a big day and the screen counts the days down."));
    body.push(el("button", { type: "button", class: "btn block", onclick: () => editCountdown(-1) }, icon("plus"), " Add a countdown"));
    if (CD.items.length || hasPage) {
      body.push(
        line("Countdowns page", "A page with every countdown, large", hasPage, (v) => {
          if (v && !S.pages.includes("countdowns")) { const at = S.pages.indexOf("home"); S.pages.splice(at >= 0 ? at + 1 : S.pages.length, 0, "countdowns"); }
          else if (!v && S.pages.length > 1) S.pages.splice(S.pages.indexOf("countdowns"), 1);
          change(); render();
        }),
        field("After the date has passed, hide it", select(KEEP, Number(CD.keepDays) || 0, (v) => { CD.keepDays = Number(v); change(); }), "Birthdays and other yearly ones never hide; they count to the next one."));
    }
    return section("countdowns", "countdowns", "Countdowns", "Days to go until a trip, a birthday or a big day", ...body);
  }

  function editCountdown(i) {
    const CD = S.countdowns, isNew = i < 0;
    const c = isNew ? { id: newId(), title: "", date: "", yearly: false, color: "orange", home: true } : { ...CD.items[i] };
    let photo = c.photo ? "keep" : "none";           // "keep" = the one on the Pi · "none" · { blob, url } = a new upload · { from } = a library photo
    let prevUrl = c.photo ? `/api/countdowns/photo/${c.id}?v=${Date.now()}` : "";
    const err = el("p", { class: "err" }), msg = el("span", { class: "hint" });
    const prev = el("span", { class: "cd-prev" });
    const paint = () => { prev.style.backgroundImage = prevUrl ? `url("${prevUrl}")` : ""; rm.hidden = !prevUrl; };
    const upload = el("input", { type: "file", accept: "image/*", class: "hidden-file", onchange: async (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!f) return;
      try {
        const bmp = await createImageBitmap(f), k = Math.min(1, 1280 / Math.max(bmp.width, bmp.height)), cv = document.createElement("canvas");
        cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
        cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
        const blob = await new Promise((ok) => cv.toBlob(ok, "image/jpeg", 0.85));
        if (!blob) throw new Error("no image");
        photo = { blob }; prevUrl = cv.toDataURL("image/jpeg", 0.4); msg.textContent = ""; paint();
      } catch (x) { msg.textContent = "That file isn't a picture this phone can read."; }
    } });
    const rm = el("button", { type: "button", class: "btn", onclick: () => { photo = "none"; prevUrl = ""; paint(); } }, "Remove photo");
    const library = el("div", { class: "pm-grid" });
    const pick = async () => {
      library.replaceChildren(el("p", { class: "hint" }, "Looking…"));
      try {
        const d = await api("GET", "/api/photos");
        if (!d.photos.length) return library.replaceChildren(el("p", { class: "hint" }, "No photos in the photo library yet (see Photos below)."));
        library.replaceChildren(...d.photos.slice(0, 60).map((p) => el("button", { type: "button", class: "pm-item", "aria-label": `Use ${p.name}`, onclick: () => {
          photo = { from: p.id }; prevUrl = `/api/photos/${p.id}`; library.replaceChildren(); msg.textContent = ""; paint();
        } }, el("img", { src: `/api/photos/${p.id}`, loading: "lazy", alt: "" }))));
      } catch (x) { library.replaceChildren(el("p", { class: "hint bad" }, x.message)); }
    };
    paint();
    let close;
    const send = async () => {   // the photo goes to the Pi first; the countdown itself is saved with the rest on Finish
      if (photo === "none") { if (c.photo) await api("POST", "/api/countdowns/photo/delete", { id: c.id }); c.photo = false; return; }
      if (photo === "keep") return;
      let r;
      try {
        r = photo.from ? await fetch(`/api/countdowns/photo?id=${c.id}&from=${photo.from}`, { method: "POST", credentials: "same-origin", headers: { "X-OpenSky": "1" } })
          : await fetch(`/api/countdowns/photo?id=${c.id}`, { method: "POST", credentials: "same-origin", headers: { "X-OpenSky": "1", "Content-Type": "application/octet-stream" }, body: photo.blob });
      } catch (x) { throw new Error(OFFLINE); }
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))).error) || `Error ${r.status}`);
      c.photo = true;
    };
    const done = async () => {
      if (!c.title.trim()) { err.textContent = "Give it a name, like “Beach trip”."; return; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(c.date)) { err.textContent = "Pick the date."; return; }
      err.textContent = "";
      try { await send(); } catch (x) { err.textContent = x.message; return; }
      const item = { id: c.id, title: c.title.trim(), date: c.date, color: c.color, ...(c.yearly ? { yearly: true } : {}), ...(c.photo ? { photo: true } : {}), ...(c.home === false ? { home: false } : {}) };
      if (isNew) CD.items.push(item); else CD.items[i] = item;
      change(); render(); close();
    };
    close = sheet(isNew ? "Add a countdown" : c.title || "Countdown", (b) => b.append(
      field("Name", text(c.title, (v) => { c.title = v; }, { placeholder: "e.g. Beach trip, Zoe's birthday", maxlength: "60" })),
      field("Date", el("input", { type: "date", class: "input", value: c.date, oninput: (e) => { c.date = e.target.value; }, onchange: (e) => { c.date = e.target.value; } })),
      el("div", { class: "line" }, el("span", {}, el("b", {}, "Every year"), el("small", {}, "A birthday or anniversary: counts to the next one")), toggle(!!c.yearly, (v) => { c.yearly = v; }, "Every year")),
      el("div", { class: "line" }, el("span", {}, el("b", {}, "Show on Home"), el("small", {}, "Off: only on the Countdowns page")), toggle(c.home !== false, (v) => { c.home = v; }, "Show on Home")),
      colorField(c.color, (v) => { c.color = v; }),
      el("div", { class: "field" }, el("span", { class: "label" }, "Photo"),
        el("div", { class: "photo-row" }, prev, el("button", { type: "button", class: "btn", onclick: () => upload.click() }, "From this phone"), el("button", { type: "button", class: "btn", onclick: pick }, "From the photo library"), rm, upload), msg, library),
      err),
      [isNew ? ["Cancel", "", () => {}] : ["Remove", "danger", () => {
        api("POST", "/api/countdowns/photo/delete", { id: c.id }).catch(() => {});
        CD.items.splice(i, 1); change(); render();
      }], ["Done", "primary", () => { done(); return false; }]]);
  }

  // Meals: kept on this screen (added on the Meals page, no account) or from Mealie. The meal plan on a Meals page, "Dinner tonight" on Home, on the calendar, and a recipe's ingredients
  // sent to a shopping list. (The connection is the same box as for a Mealie shopping list.) (From chelming/OpenSky, MIT.)
  const mealUi = {};   // the Mealie connection, kept while the page redraws

  // Cameras: a Synology NAS with Surveillance Station. Its address, user and password are checked and kept on the Pi
  // (secrets.json → cameras) as soon as they work; every camera it has shows on the Cameras page, unless hidden here
  // (opensky.json → cameras.hide, by name). (After MMM-SynologySurveillance by Tom Hirschberger, MIT.)
  const camUi = {};   // { c: {set, url, user}, list, busy, err, url, user, pass, tried }
  function camerasCard() {
    const d = camUi, hasPage = S.pages.includes("surveillance");
    const ensure = () => { if (!S.cameras || typeof S.cameras !== "object" || Array.isArray(S.cameras)) S.cameras = {}; return S.cameras; };
    const hide = S.cameras && Array.isArray(S.cameras.hide) ? S.cameras.hide : [];
    const run = async (body) => {
      d.busy = true; d.err = ""; render();
      try { const r = await api("POST", "/api/cameras/connect", body); d.list = r.cameras; d.c = { set: true, url: r.url, user: r.user }; d.pass = ""; }
      catch (e) { d.err = e.message; }
      d.busy = false; render();
    };
    const pageLine = el("div", { class: "line" }, el("span", {}, el("b", {}, "Cameras page"), el("small", {}, "Every camera, live; tap one to see it large")), toggle(hasPage, (v) => {
      if (v && !S.pages.includes("surveillance")) { const at = S.pages.indexOf("weather"); S.pages.splice(at >= 0 ? at + 1 : S.pages.length, 0, "surveillance"); }
      else if (!v && S.pages.length > 1) S.pages.splice(S.pages.indexOf("surveillance"), 1);
      change(); render();
    }, "Cameras page"));
    const body = [pageLine];
    if (!d.c) {
      body.push(el("p", { class: "hint" }, "Checking…"));
      api("GET", "/api/cameras").then((c) => { d.c = c; render(); }, (e) => { d.err = e.message; d.c = { set: false }; render(); });
      return section("cameras", "cameras", "Cameras", "Live cameras from Synology Surveillance Station", ...body);
    }
    if (d.c.set && !d.list && !d.busy && !d.err && !d.tried) { d.tried = true; run({}); }
    if (d.list) {
      body.push(el("p", { class: "good-note" }, `Connected to ${d.c.url} as ${d.c.user} ✓`));
      if (!d.list.length) body.push(el("p", { class: "hint" }, "Surveillance Station has no cameras yet. Add them there; they show up here by themselves."));
      else body.push(el("p", { class: "label" }, "Show on the screen"), ...d.list.map((c) => el("div", { class: "line" },
        el("span", {}, el("b", {}, c.name), c.enabled ? null : el("small", {}, "Turned off in Surveillance Station")),
        toggle(!hide.includes(c.name), (v) => {
          const h = ensure(), now = (Array.isArray(h.hide) ? h.hide : []).filter((n) => n !== c.name);
          if (!v) now.push(c.name);
          if (now.length) h.hide = now; else delete h.hide;
          if (!Object.keys(h).length) delete S.cameras;
          change(); render();
        }, c.name))),
        el("p", { class: "hint" }, "A camera you add in Surveillance Station shows up on the screen by itself."));
      body.push(el("button", { type: "button", class: "btn block", onclick: () => { d.list = null; d.tried = true; d.url = d.c.url; d.user = d.c.user; render(); } }, "Change the NAS or login"));
    } else {
      body.push(
        field("NAS address", text(d.url || "", (v) => { d.url = v.trim(); }, { placeholder: d.c.url || "http://192.168.1.20:5000", inputmode: "url", autocapitalize: "off" }),
          "The address you open DSM (the NAS's web page) at: port 5000, or 5001 for https."),
        field("User name", text(d.user || "", (v) => { d.user = v.trim(); }, { placeholder: d.c.user || "opensky", autocapitalize: "off" }),
          "Best a user just for OpenSky. Surveillance Station 9.2 and later need it to have the Manager role: Surveillance Station → User → Edit → Permissions. No 2-step verification."),
        field("Password", el("input", { type: "password", class: "input", autocomplete: "off", value: d.pass || "", placeholder: d.c.set ? "Saved ✓ — type to replace" : "", oninput: (e) => { d.pass = e.target.value; } })),
        el("button", { type: "button", class: "btn primary block", disabled: d.busy, onclick: () => run({ url: d.url || "", user: d.user || "", password: d.pass || "" }) }, d.busy ? "Connecting…" : "Connect"));
    }
    if (d.err) body.push(el("p", { class: "err" }, d.err));
    return section("cameras", "cameras", "Cameras", "Live cameras from Synology Surveillance Station", ...body);
  }
  // Flights: the Flights page (live aircraft near home) and flight tracking with FlightAware's API (the family's own key,
  // secrets.json → flightaware.apiKey, saved with Save). Flights are added and removed right away (/api/flights*).
  const flUi = {};   // { st: {keySet, flights, usage, today}, busy, err, ident, label, date }
  function flightsCard() {
    const d = flUi, hasPage = S.pages.includes("radar");
    const ensure = () => { if (!S.flights || typeof S.flights !== "object" || Array.isArray(S.flights)) S.flights = {}; return S.flights; };
    const limit = S.flights && Number.isFinite(S.flights.monthlyLimit) ? S.flights.monthlyLimit : 4;
    const call = async (p, body) => {
      d.busy = true; d.err = ""; render();
      try { d.st = await api("POST", p, body); if (p.endsWith("/add")) { d.ident = ""; d.label = ""; } }
      catch (e) { d.err = e.message; }
      d.busy = false; render();
    };
    const body = [
      el("div", { class: "line" }, el("span", {}, el("b", {}, "Flights page"), el("small", {}, "Planes and helicopters near home on a map, and the flights you track")), toggle(hasPage, (v) => {
        if (v && !S.pages.includes("radar")) { const at = S.pages.indexOf("surveillance") >= 0 ? S.pages.indexOf("surveillance") : S.pages.indexOf("weather"); S.pages.splice(at >= 0 ? at + 1 : S.pages.length, 0, "radar"); }
        else if (!v && S.pages.length > 1) S.pages.splice(S.pages.indexOf("radar"), 1);
        change(); render();
      }, "Flights page")),
      field("FlightAware API key", secretInput("flightaware.apiKey", "Paste the key"),
        "From flightaware.com → AeroAPI → API Keys (Personal plan). It stays on the Pi. Each check costs half a cent and the first $5 a month are free; one trip takes about 50 checks."),
      field("Monthly limit", select([["1", "$1 (about 200 checks)"], ["2", "$2 (about 400 checks)"], ["3", "$3 (about 600 checks)"], ["4", "$4 (about 800 checks)"], ["5", "$5 (about 1,000 checks)"]], String(limit), (v) => { ensure().monthlyLimit = Number(v); change(); }),
        "Checking stops for the month once this is reached, so it stays inside FlightAware's free $5.")
    ];
    if (!d.st) {
      body.push(el("p", { class: "hint" }, "Checking…"));
      api("GET", "/api/flights").then((st) => { d.st = st; render(); }, (e) => { d.err = e.message; d.st = { flights: [], keySet: false }; render(); });
      return section("flights", "plane", "Flights", "Planes near home, and tracking the family's flights", ...body);
    }
    const st = d.st;
    body.push(el("p", { class: "label" }, "Tracked flights"));
    if (!st.flights.length) body.push(el("p", { class: "hint" }, "None right now. A tracked flight shows on the Flights page and in the top bar on its travel day."));
    st.flights.forEach((f) => body.push(el("div", { class: "line" },
      el("span", {}, el("b", {}, `${f.label ? f.label + " · " : ""}${f.ident}`), el("small", {}, [f.date === st.today ? "Today" : f.date, f.info ? f.info.headline : f.error || "Waiting for the first check"].join(" · "))),
      el("button", { type: "button", class: "btn", disabled: d.busy, onclick: () => call("/api/flights/remove", { id: f.id }) }, "Remove"))));
    if (st.flights.length < 3) {
      const date = d.date || st.today;
      body.push(
        field("Flight number", text(d.ident || "", (v) => { d.ident = v; }, { placeholder: "AA100", autocapitalize: "characters", maxlength: "10" })),
        field("Day it leaves", el("input", { type: "date", class: "input", value: date, min: st.today, oninput: (e) => { d.date = e.target.value; } }), "Checks start 2 days before; FlightAware doesn't know flights further ahead."),
        field("Who's flying (optional)", text(d.label || "", (v) => { d.label = v; }, { placeholder: "Mom", maxlength: "20" })),
        el("button", { type: "button", class: "btn primary block", disabled: d.busy, onclick: () => call("/api/flights/add", { ident: d.ident || "", date: d.date || st.today, label: d.label || "" }) }, d.busy ? "Saving…" : "Track this flight"));
      if (!st.keySet) body.push(el("p", { class: "hint" }, isSet("flightaware.apiKey") ? "Save first, so the key reaches the Pi." : "Add the API key above first."));
    }
    if (st.usage) body.push(el("p", { class: "fine" }, `This month: ${st.usage.calls} checks, $${st.usage.dollars.toFixed(2)} of the $${st.usage.limit.toFixed(2)} limit.`));
    if (d.err) body.push(el("p", { class: "err" }, d.err));
    return section("flights", "plane", "Flights", "Planes near home, and tracking the family's flights", ...body);
  }

  function mealsCard() {
    const ensure = () => { if (!S.meals || typeof S.meals !== "object" || Array.isArray(S.meals)) S.meals = {}; return S.meals; };
    const M = S.meals && typeof S.meals === "object" ? S.meals : {};
    const mealie = M.provider === "mealie" || M.provider === "both", local = M.provider === "local" || M.provider === "both", on = mealie || local;
    const types = Array.isArray(M.types) && M.types.length ? M.types : ["dinner"];
    const line = (title, sub, flag, onflip) => el("div", { class: "line" }, el("span", {}, el("b", {}, title), sub ? el("small", {}, sub) : null), toggle(flag, onflip, title));
    const hasPage = S.pages.includes("meals");
    const body = [field("Where the meal plan lives", seg([["", "Off"], ["local", "On this screen"], ["mealie", "Mealie"], ["both", "Both"]], M.provider || "", (v) => {
      if (v) Object.assign(ensure(), { provider: v, types, home: M.home !== false });
      else { delete ensure().provider; const i = S.pages.indexOf("meals"); if (i >= 0 && S.pages.length > 1) S.pages.splice(i, 1); }
      if (v === "local") { delete ensure().addToList; if (!S.pages.includes("meals")) { const at = S.pages.indexOf("lists"); S.pages.splice(at >= 0 ? at + 1 : S.pages.length, 0, "meals"); } }
      change(); render();
    }), M.provider === "both" ? "Mealie's meal plan plus meals you add yourself: tap + on a day. Mealie's own meals can only be changed in Mealie." : local ? "Plan meals right on the Meals page: tap + on a day. Nothing to sign up for." : "On this screen needs no account. Mealie (mealie.io) is a recipe and meal planning app you run yourself.")];
    if (on) {
      if (mealie) body.push(mealieBox(mealUi, render));
      if (local || mealUi.mlists) {
        const m = ensure();
        body.push(el("p", { class: "label" }, "Meals to show"),
          ...[["breakfast", "Breakfast"], ["lunch", "Lunch"], ["dinner", "Dinner"], ["side", "Sides"]].map(([k, t]) => line(t, null, types.includes(k), (v) => {
            const next = ["breakfast", "lunch", "dinner", "side"].filter((x) => (x === k ? v : types.includes(x)));
            if (!next.length) { toast("Keep at least one meal", "bad"); render(); return; }
            m.types = next; change(); render();
          })),
          line("Meals page", "A page with the whole week, and the recipes", hasPage, (v) => {
            if (v && !S.pages.includes("meals")) { const at = S.pages.indexOf("lists"); S.pages.splice(at >= 0 ? at + 1 : S.pages.length, 0, "meals"); }
            else if (!v && S.pages.length > 1) S.pages.splice(S.pages.indexOf("meals"), 1);
            change(); render();
          }),
          line("Dinner tonight on Home", types.includes("dinner") ? (local ? "A card on the Home page, tap it to change it" : "A card on the Home page, tap it for the recipe") : "Turn on Dinner above to use this", types.includes("dinner") && M.home !== false, (v) => { m.home = v; change(); }),
          line("Meals on the calendar", "Each meal as an all-day entry", !!M.calendar, (v) => { m.calendar = v; if (!v) delete m.calendarColor; change(); render(); }));
        if (M.calendar) body.push(colorField(M.calendarColor || "orange", (c) => { m.calendarColor = c; change(); }));
        if (mealie) body.push(el("p", { class: "label" }, "Recipes"));
        if (mealie && mealUi.mlists) body.push(field("Shopping list for “Add ingredients”", select([["", "None (no button on recipes)"], ...mealUi.mlists.map((x) => [x.id, x.name])], (M.addToList && M.addToList.id) || "", (v) => {
          const x = mealUi.mlists.find((y) => y.id === v);
          if (x) m.addToList = { id: x.id, name: x.name }; else delete m.addToList;
          change();
        }), "When you open a recipe on the screen, an “Add ingredients” button sends everything it needs to this shopping list. Choose None to hide the button."));
      }
    }
    return section("meals", "meals", "Meals", "Tonight's dinner and the week's meal plan", ...body);
  }

  // Mealie: its address + an API token (checked, and kept on the Pi as soon as they work), then the caller's own pickers.
  // `d` holds the state (m, mlists, mbusy, merr, murl, mtoken); `draw` redraws the sheet.
  function mealieBox(d, draw) {
    const box = el("div", { class: "gbox" });
    const run = async (body) => {
      d.mbusy = true; d.merr = ""; draw();
      try { const r = await api("POST", "/api/mealie/connect", body); d.mlists = r.shoppingLists; d.m = { set: true, url: r.url }; }
      catch (e) { d.merr = e.message; }
      d.mbusy = false; draw();
    };
    if (!d.m) { box.append(el("p", { class: "hint" }, "Checking Mealie…")); api("GET", "/api/mealie").then((m) => { d.m = m; draw(); }, (e) => { d.merr = e.message; d.m = { set: false }; draw(); }); return box; }
    if (d.m.set && !d.mlists && !d.mbusy && !d.merr && !d.mtried) { d.mtried = true; run({}); }
    if (d.mlists) { box.append(el("p", { class: "good-note" }, `Connected to Mealie ✓ ${d.m.url || ""}`)); return box; }
    box.append(
      field("Mealie address", text(d.murl, (v) => { d.murl = v.trim(); }, { placeholder: d.m.url || "http://mealie.local:9925", inputmode: "url", autocapitalize: "off" }), "The web address you open Mealie at."),
      field("Mealie API token", el("input", { type: "password", class: "input", autocomplete: "off", value: d.mtoken || "", placeholder: d.m.set ? "Saved ✓ — type to replace" : "Paste the token", oninput: (e) => { d.mtoken = e.target.value.trim(); } }),
        "In Mealie: your profile (top left) → API Tokens → give it a name → Create, then copy the token."),
      el("button", { type: "button", class: "btn primary block", disabled: d.mbusy, onclick: () => run({ url: d.murl || "", token: d.mtoken || "" }) }, d.mbusy ? "Connecting…" : "Connect to Mealie"));
    if (d.merr) box.append(el("p", { class: "err" }, d.merr));
    return box;
  }

  // where a page goes when it's switched on: after the last page that comes before it in the usual order
  // (Cameras after Weather), so it doesn't land at the very bottom
  function defaultSpot(pages, k, order) {
    const before = order.slice(0, Math.max(0, order.indexOf(k)));
    let at = 0;
    pages.forEach((p, i) => { if (before.includes(p)) at = i + 1; });
    return at;
  }

  function pagesCard() {
    const names = { home: "Home", calendar: "Calendar", lists: "Lists", countdowns: "Countdowns", chores: "Chores", reminders: "Reminders", ...(S.meals && ["mealie", "local", "both"].includes(S.meals.provider) ? { meals: "Meals" } : {}), wordgame: "Games", weather: "Weather", surveillance: "Cameras", radar: "Flights", planetarium: "Night Sky", timer: "Timer", music: "Music" };
    for (const [k, e] of Object.entries(S.embeds)) names[k] = (e && e.title) || k;
    const all = [...S.pages.filter((p) => names[p]), ...Object.keys(names).filter((k) => !S.pages.includes(k))];
    const box = el("div", { class: "rows" });
    // the sidebar's More button (opensky.json → nav.more): those pages open from a pop-up, with Settings and Sleep
    const more = (S.nav && Array.isArray(S.nav.more)) ? S.nav.more : [];
    const setMore = (k, v) => {
      const list = v ? [...more.filter((x) => x !== k), k] : more.filter((x) => x !== k);
      S.nav = { ...(S.nav && typeof S.nav === "object" ? S.nav : {}), more: list };
      if (!list.length) delete S.nav.more;
      if (!Object.keys(S.nav).length) delete S.nav;
      change(); render();
    };
    all.forEach((k) => {
      const on = S.pages.includes(k), i = S.pages.indexOf(k), inMore = more.includes(k);
      box.append(el("div", { class: `pagerow${on ? "" : " off"}` },
        el("span", { class: "row-main" }, el("b", {}, names[k])),
        on && k !== "home" ? el("button", { type: "button", class: `more-pill${inMore ? " on" : ""}`, "aria-pressed": String(inMore), onclick: () => setMore(k, !inMore) }, "In More") : null,
        on ? el("span", { class: "order" },
          el("button", { type: "button", class: "mini", "aria-label": "Up", disabled: i === 0, onclick: () => { S.pages.splice(i, 1); S.pages.splice(i - 1, 0, k); change(); render(); }, html: ICON.up }),
          el("button", { type: "button", class: "mini", "aria-label": "Down", disabled: i === S.pages.length - 1, onclick: () => { S.pages.splice(i, 1); S.pages.splice(i + 1, 0, k); change(); render(); }, html: ICON.down })) : null,
        toggle(on, (v) => { if (v) S.pages.splice(defaultSpot(S.pages, k, Object.keys(names)), 0, k); else if (S.pages.length > 1) S.pages.splice(S.pages.indexOf(k), 1); change(); render(); }, names[k])));
    });
    return section("pages", "pages", "Pages", "The buttons down the left side, top to bottom. The first is where the screen goes back to when idle. In More puts a page in the More button at the bottom, with Settings and Sleep.", box);
  }

  function webRow(k, e, sub, onclick, extra) {
    const r = row("#6b7280", (e && e.title) || k, sub, onclick, extra);
    const ic = el("span", { class: "row-icon", html: window.OpenSkyIcons ? window.OpenSkyIcons.svg((e && e.icon) || (k === "smarthome" ? "smarthome" : "embed")) : "" });
    r.querySelector(".dot").replaceWith(ic);
    return r;
  }

  function webCard() {
    const rows = el("div", { class: "rows" });
    Object.entries(S.embeds).forEach(([k, e]) => rows.append(webRow(k, e, isSet(`embeds.${k}.pin`) ? "Locked with a PIN" : (e && e.url) || "Private address", () => editWeb(k), isSet(`embeds.${k}.pin`) ? icon("lock", "row-go") : null)));
    if (!Object.keys(S.embeds).length) rows.append(el("p", { class: "empty" }, "None yet."));
    return section("web", "web", "Web pages", "A page of its own for a Home Assistant dashboard, a camera, a website…",
      rows, el("button", { type: "button", class: "add", onclick: addWeb }, icon("plus"), "Add a web page"));
  }

  function addWeb() {
    const d = { title: "", url: "", pin: "", icon: "globe" };
    const err = el("p", { class: "err" });
    sheet("Add a web page", (b) => b.append(
      field("Button label", text("", (v) => { d.title = v.trim(); }, { placeholder: "e.g. Smart Home", maxlength: "14" })),
      field("Address", text("", (v) => { d.url = v.trim(); }, { placeholder: "http://homeassistant.local:8123", inputmode: "url", autocapitalize: "off" })),
      el("div", { class: "field" }, el("span", { class: "label" }, "Icon"), iconPicker(d.icon, (i) => { d.icon = i; })),
      field("PIN (optional)", el("input", { type: "password", class: "input", inputmode: "numeric", maxlength: "8", placeholder: "4–8 digits to lock the page", oninput: (e) => { d.pin = e.target.value.replace(/\D/g, ""); } }), "With a PIN, the page asks for it every time it opens."),
      err), [["Cancel", "", () => {}], ["Add", "primary", () => {
      let key = d.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "web";
      if (/^[^a-z]/.test(key)) key = `web-${key}`;
      const reserved = ["home", "calendar", "lists", "countdowns", "chores", "reminders", "meals", "wordgame", "weather", "surveillance", "radar", "planetarium", "timer", "music", "settings"];
      while (S.embeds[key] || reserved.includes(key)) key += "-2";
      const bad = !d.title ? "Please give it a label" : !/^https?:\/\/\S+$/i.test(d.url) ? "The address starts with http:// or https://" : d.pin && !/^\d{4,8}$/.test(d.pin) ? "A PIN is 4 to 8 digits" : null;
      if (bad) { err.textContent = bad; return false; }
      S.embeds[key] = d.pin ? { title: d.title, icon: d.icon } : { title: d.title, icon: d.icon, url: d.url };
      if (d.pin) { pending[`embeds.${key}.url`] = d.url; pending[`embeds.${key}.pin`] = d.pin; }
      if (!S.pages.includes(key)) S.pages.splice(Math.max(1, S.pages.length - 1), 0, key);
      change(); render();
    }]]);
  }

  function editWeb(k) {
    const e = S.embeds[k];
    sheet((e && e.title) || k, (b) => b.append(el("p", { class: "hint" }, isSet(`embeds.${k}.pin`) ? "This page is locked with a PIN." : `Address: ${(e && e.url) || "private"}`)),
      [["Remove", "danger", () => {
        delete S.embeds[k];
        S.pages = S.pages.filter((p) => p !== k);
        if (isSet(`embeds.${k}`)) pending[`embeds.${k}`] = null;
        change(); render();
      }], ["Done", "primary", () => {}]]);
  }

  // accent color: a palette chip, or any color as a code (#rrggbb) — typed, or picked with the phone's color picker
  function accentField() {
    const A = window.OpenSkyAccent;
    const now = (S.look && S.look.accent) || "peach", custom = /^#/.test(now) ? now : "";
    const set = (c) => { S.look = S.look || {}; if (c === "peach") delete S.look.accent; else S.look.accent = c; change(); };
    const warn = el("span", { class: "hint bad", hidden: true }, "That color is very light: white text on buttons will be hard to read.");
    const showWarn = (c) => { warn.hidden = !(c && A.light(c)); };
    const box = chips(custom ? "" : now, (c) => { code.value = ""; code.classList.remove("bad"); picker.value = A.hex(c); showWarn(null); set(c); }, ["peach", ...COLORS.filter((c) => c !== "gray")]);
    const useCode = (c) => { box.querySelectorAll(".chip").forEach((x) => x.classList.remove("on")); showWarn(c); set(c); };
    const picker = el("input", { type: "color", class: "color-pick", value: A.hex(now), "aria-label": "Pick any color",
      oninput: (e) => { code.value = e.target.value; code.classList.remove("bad"); useCode(e.target.value); } });
    const code = el("input", { type: "text", class: "input hex-input", value: custom, placeholder: "#3b82f6", maxlength: "7", autocomplete: "off", autocapitalize: "off", spellcheck: "false", "aria-label": "Color code",
      oninput: (e) => { const c = A.code(e.target.value); e.target.classList.remove("bad"); if (c) { picker.value = c; useCode(c); } },
      onblur: (e) => { e.target.classList.toggle("bad", !!e.target.value.trim() && !A.code(e.target.value)); } });
    showWarn(custom || null);
    return el("div", { class: "field" }, el("span", { class: "label" }, "Accent color (buttons, highlights)"), box,
      el("div", { class: "hex-row" }, picker, code), el("span", { class: "hint" }, "Or any color: tap the swatch to pick one, or type its code (e.g. your team's color)."), warn);
  }

  function extrasCard() {
    const pk = S.pickup, hd = S.header, wg = S.wordgame, w = S.weather;
    // sports teams: a list (an old single { league, team } becomes a list of one; an empty team code shows nothing)
    if (!Array.isArray(hd.sports)) hd.sports = hd.sports && typeof hd.sports === "object" && hd.sports.team ? [{ ...hd.sports }] : [];
    const days = [["", "No pickup icons"], ["monday", "Monday"], ["tuesday", "Tuesday"], ["wednesday", "Wednesday"], ["thursday", "Thursday"], ["friday", "Friday"]];
    const weatherKey = el("div");
    const drawWeather = (p) => weatherKey.replaceChildren(...(p === "openweathermap" ? [field("OpenWeatherMap API key", secretInput("weather.openweathermap.apiKey", "Paste the key"))] : []));
    drawWeather(w.provider || "open-meteo");
    return section("extras", "extras", "Extras", null,
      accentField(),
      field("Trash day", select(days, pk.trashDay || "", (v) => { pk.trashDay = v; change(); })),
      (info.presets || []).length ? field("City pickup schedule", select([["", "None — just my trash day"], ...info.presets.map((p) => [p, p.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).replace(/ (\w\w)$/, (m) => m.toUpperCase())])], pk.preset || "", (v) => { pk.preset = v; change(); }), "Adds recycling, yard waste and holiday delays.") : null,
      field("Or a pickup calendar link", el("input", { type: "password", class: "input", autocomplete: "off", inputmode: "url",
        placeholder: isSet("calendar.sources.Pickup") ? "Saved ✓ — paste a new link to replace it" : "https://… (your city or ReCollect)",
        oninput: (e) => { const v = e.target.value.trim(); pending["calendar.sources.Pickup"] = v; pk.url = v ? "secret" : (isSet("calendar.sources.Pickup") ? "secret" : ""); if (!pk.url) delete pk.url; change(); } }),
        "Many cities publish trash & recycling days as a calendar. Its events become the icons. Kept private (it can contain your address)."),
      sportsField(hd),
      field("Word game", seg([["nyt", "NYT's daily word"], ["opensky", "OpenSky's words"]], wg.source === "opensky" ? "opensky" : "nyt", (v) => { wg.source = v; change(); })),
      ...musicFields(),
      field("Weather from", seg([["open-meteo", "Open-Meteo (free)"], ["openweathermap", "OpenWeatherMap"]], w.provider || "open-meteo", (v) => { w.provider = v; change(); drawWeather(v); })),
      weatherKey,
      field("Forecast on Home", seg([["high", "High"], ["both", "High and low"]], w.showLow ? "both" : "high", (v) => { w.showLow = v === "both"; change(); })));
  }

  // Game-day pills in the top bar: any number of teams (any leagues), each with a priority (1 = shown first); on a day
  // when more of them play than fit (opensky.json → header.sportsMax, default 2), the best priorities show
  const LEAGUE_NAMES = [["nfl", "NFL"], ["college-football", "College football"], ["nba", "NBA"], ["wnba", "WNBA"], ["mens-college-basketball", "College basketball"], ["mlb", "MLB"], ["nhl", "NHL"], ["mls", "MLS"], ["nwsl", "NWSL"], ["epl", "Premier League"]];
  function sportsField(hd) {
    const teams = hd.sports, max = Number.isInteger(hd.sportsMax) ? hd.sportsMax : 2;
    const box = el("div", { class: "field" }, el("span", { class: "label" }, "Sports teams"));
    teams.forEach((t, i) => box.append(el("div", { class: "sport-team" },
      el("div", { class: "two" },
        field("League", select(LEAGUE_NAMES, t.league || "nfl", (v) => { t.league = v; change(); })),
        field("Team code", text(t.team || "", (v) => { t.team = v.trim().toUpperCase(); change(); }, { placeholder: "e.g. CHC", maxlength: "5", autocapitalize: "characters" }))),
      el("div", { class: "two" },
        field("Priority", select([1, 2, 3, 4, 5, 6].map((n) => [String(n), n === 1 ? "1 (first)" : String(n)]), String(Number.isFinite(Number(t.priority)) && t.priority !== "" ? t.priority : i + 1), (v) => { t.priority = Number(v); change(); })),
        el("button", { type: "button", class: "btn small sport-remove", onclick: () => { teams.splice(i, 1); change(); render(); } }, "Remove")))));
    box.append(el("button", { type: "button", class: "btn block", onclick: () => { teams.push({ league: teams.length ? teams[teams.length - 1].league : "nfl", team: "", priority: teams.length + 1 }); change(); render(); } }, icon("plus"), " Add a team"),
      el("span", { class: "hint" }, `On game day a pill in the top bar shows the game, then the live score. Up to ${max} at a time; with more games that day, priority 1 comes first. The team code is the one on scoreboards (CHC, CHW, CHI…).`));
    return box;
  }

  // Music page: this screen as a speaker (the add-on: name, AirPlay / Spotify) and other speakers to control
  // (Home Assistant media players). Shown once the Music page is on, or the add-on is installed.
  function musicFields() {
    const inst = (info.addons && info.addons.music) || {};
    if (!S.pages.includes("music") && !inst.spotify && !inst.airplay) return [];
    if (!S.music || typeof S.music !== "object") S.music = {};
    const M = S.music;
    if (!Array.isArray(M.speakers)) M.speakers = [];
    const others = el("div", { class: "rows" });
    let found = null;   // [{ id, name, state }] once looked up
    const drawOthers = () => {
      const list = found ? [...found, ...M.speakers.filter((id) => !found.some((f) => f.id === id)).map((id) => ({ id, name: id, state: "not found" }))]
        : M.speakers.map((id) => ({ id, name: id, state: "" }));
      others.replaceChildren(...list.map((sp) => el("div", { class: "line" },
        el("span", {}, el("b", {}, sp.name), el("small", {}, sp.state && sp.state !== "unknown" ? `${sp.id} · ${sp.state}` : sp.id)),
        toggle(M.speakers.includes(sp.id), (v) => { M.speakers = v ? [...M.speakers.filter((x) => x !== sp.id), sp.id] : M.speakers.filter((x) => x !== sp.id); change(); }, sp.name))));
      if (found && !found.length) others.append(el("p", { class: "hint" }, "Home Assistant has no speakers (media players)."));
    };
    drawOthers();
    const haSet = isSet("homeassistant.url") && isSet("homeassistant.token");
    const find = el("button", { type: "button", class: "btn block", onclick: async (e) => {
      if (Object.keys(pending).some((k) => k.startsWith("homeassistant."))) return toast("Save first, then look for speakers", "bad");
      const b = e.currentTarget; b.disabled = true; b.textContent = "Looking…";
      try { found = (await api("GET", "/api/music/speakers")).speakers; drawOthers(); }
      catch (x) { toast(x.message, "bad"); }
      b.disabled = false; b.textContent = "Find my speakers";
    } }, "Find my speakers");
    return [
      el("h4", { class: "sub-title" }, "Music"),
      !inst.spotify && !inst.airplay ? el("p", { class: "hint" }, "To use this screen as a speaker, on the Pi open Terminal and type  opensky addon music. Other speakers (below) work without it.") : null,
      field("Speaker name", text(M.name || "", (v) => { M.name = v.trim(); if (!M.name) delete M.name; change(); }, { placeholder: S.family.name || "OpenSky", maxlength: "40" }), "What phones show in the AirPlay and Spotify speaker lists."),
      el("div", { class: "line" }, el("span", {}, el("b", {}, "AirPlay"), el("small", {}, "iPhone, iPad, Mac")), toggle(M.airplay !== false, (v) => { M.airplay = v; change(); }, "AirPlay")),
      el("div", { class: "line" }, el("span", {}, el("b", {}, "Spotify Connect"), el("small", {}, "Needs Spotify Premium")), toggle(M.spotify !== false, (v) => { M.spotify = v; change(); }, "Spotify Connect")),
      el("h4", { class: "sub-title" }, "Other speakers to control"),
      el("p", { class: "hint" }, "Sonos, HomePod, Echo, Google speakers… through Home Assistant: the Music page gets a tab for each, with its song, buttons and volume."),
      ...(haSet ? [] : [field("Home Assistant address", addressInput("homeassistant.url", "http://homeassistant.local:8123")),
        field("Home Assistant token", secretInput("homeassistant.token", "Paste a long-lived access token"), "In Home Assistant: your profile → Security → Long-lived access tokens → Create token. Save, then Find my speakers.")]),
      others, find
    ];
  }

  function backupCard() {
    const link = el("a", { class: "btn primary block", href: "/api/backup", download: "" }, "Download a backup");
    const file = el("input", { type: "file", accept: "application/json,.json", class: "hidden-file", onchange: async (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!f) return;
      let backup;
      try { backup = JSON.parse(await f.text()); } catch (x) { return toast("That file isn't an OpenSky backup", "bad"); }
      if (!backup || backup.opensky !== "backup") return toast("That file isn't an OpenSky backup", "bad");
      const when = backup.created ? new Date(backup.created).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "an earlier day";
      sheet("Restore this backup?", (b) => b.append(
        el("p", { class: "hint" }, `From ${when}. It replaces this screen's settings${backup.data && Object.keys(backup.data).length ? ", calendar events on the screen, lists and word-game stats" : ""}${backup.secrets ? ", and its passwords and keys" : ""}.`),
        el("p", { class: "hint" }, "The current files are kept as .bak copies on the Pi.")),
      [["Cancel", "", () => {}], ["Restore", "primary", () => {
        api("POST", "/api/restore", { backup }).then(() => { toast("Restored — tap Finish to restart the screen", "good"); load().then(() => { saved = true; renderBar(); }); }, (x) => toast(x.message, "bad"));
      }]]);
    } });
    // automatic nightly backups to a place this Pi can reach (USB stick, network folder…)
    S.backup = S.backup || {};
    const auto = el("div", { class: "auto-backup" });
    const drawAuto = (places, st) => {
      const opts = [["", "Off — no automatic backups"], ...places.map((p) => [p.path, `${p.label}${p.freeMB != null ? ` · ${p.freeMB >= 1024 ? `${Math.round(p.freeMB / 1024)} GB` : `${p.freeMB} MB`} free` : ""}`])];
      if (S.backup.destination && !places.some((p) => p.path === S.backup.destination)) opts.push([S.backup.destination, `${S.backup.destination} (not available right now)`]);
      const last = st && st.last ? `${st.ok ? "Last backup" : "Last try"}: ${new Date(st.last).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}${st.ok ? " ✓" : ` — ${st.error}`}` : "No automatic backup yet.";
      auto.replaceChildren(
        el("h4", { class: "sub-title" }, "Automatic backups"),
        field("Back up every night to", select(opts, S.backup.destination || "", (v) => { if (v) S.backup.destination = v; else delete S.backup.destination; change(); }),
          "USB sticks and network folders the Pi can see right now. Plug in a stick (or open a network folder on the Pi) and reload to see it here."),
        el("div", { class: "two" },
          field("Time", select([["01:00", "1 AM"], ["02:00", "2 AM"], ["03:00", "3 AM"], ["04:00", "4 AM"], ["05:00", "5 AM"]], S.backup.time || "03:00", (v) => { S.backup.time = v; change(); })),
          field("Keep", select([[7, "7 backups"], [14, "14 backups"], [30, "30 backups"], [90, "90 backups"]], Number(S.backup.keep) || 14, (v) => { S.backup.keep = Number(v); change(); }))),
        el("div", { class: "line top" }, el("span", {}, el("b", {}, "Include passwords & keys"), el("small", {}, "A complete copy; keep that place private")),
          toggle(!!S.backup.includeSecrets, (v) => { S.backup.includeSecrets = v; change(); }, "Include passwords in automatic backups")),
        el("p", { class: `hint${st && st.ok === false ? " bad" : ""}` }, last),
        el("button", { type: "button", class: "btn block", onclick: async (e) => {
          if (dirty) return toast("Save first, then back up", "bad");
          e.currentTarget.disabled = true;
          try { const r = await api("POST", "/api/backup/run"); toast("Backed up ✓", "good"); drawAuto(places, r.status); }
          catch (x) { toast(x.message, "bad"); api("GET", "/api/backup/places").then((d) => drawAuto(d.places, d.status), () => {}); }
        } }, "Back up now"));
    };
    auto.append(el("p", { class: "hint" }, "Looking for places to back up to…"));
    api("GET", "/api/backup/places").then((d) => drawAuto(d.places, d.status), (e) => auto.replaceChildren(el("p", { class: "hint bad" }, e.message)));

    return section("backup", "backup", "Backup", "Keep a copy of this screen's setup — handy for a new SD card or a new Pi",
      el("h4", { class: "sub-title" }, "Download a copy"),
      el("div", { class: "line top" }, el("span", {}, el("b", {}, "Include passwords & keys"), el("small", {}, "Keep that file somewhere private")),
        toggle(false, (v) => { link.setAttribute("href", v ? "/api/backup?secrets=1" : "/api/backup"); }, "Include passwords")),
      link,
      el("button", { type: "button", class: "btn block", onclick: () => file.click() }, "Restore from a backup"), file, auto);
  }

  /* ---------------- start ---------------- */
  window.addEventListener("beforeunload", (e) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });
  load();
})();
