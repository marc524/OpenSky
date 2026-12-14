/* MMM-OpenSky-Chores: the Chores page. A card per person (the family profiles, in their order) with today's chores:
 * tap one to tick it off, tap again to undo. Each card shows "2 of 5 done", the person's streak (days in a row with
 * everything done) and points (all time, and this week). Weekly chores say "This week"; a one-off that's past its day
 * says "Late"; taking turns says so. The person picked in the top bar's circles shows alone.
 * Manage (the parent PIN, secrets.json → chores.pin, set on the phone): add, change and remove chores, and add or take
 * away points. It locks again on Done, when the page is left and when the screen goes idle.
 * The rules and the file are lib/chores.js; the node helper checks the PIN. Every change reaches every screen (CH_STATE),
 * and the number of chores left per person goes to the top bar's circles (OPENSKY_CHORES_COUNTS). Home shows the picked
 * person's chores next to their lists: it gets the board as OPENSKY_CHORES {board} and ticks with OPENSKY_CHORE_TOGGLE {id, name}.
 * Text from people (chore names, notes) is always set as text, never as HTML.
 */
Module.register("MMM-OpenSky-Chores", {
  defaults: {
    people: [],        // [{ name, color, photo? }] — opensky.json → profiles (config.js)
    firstDayOfWeek: 0
  },

  getStyles() { return ["modules/opensky-lib/client/picker.css", "MMM-OpenSky-Chores.css"]; },
  getScripts() { return ["modules/opensky-lib/client/opensky-client.js", "modules/opensky-lib/client/picker.js"]; },

  start() {
    this.st = null;          // the last CH_STATE
    this.token = null;       // manage mode while set
    this.filter = [];        // the top bar's picked person
    this.popup = null;
    this.ask();
    this.lastDay = new Date().toDateString();
    setInterval(() => { const d = new Date().toDateString(); if (d !== this.lastDay) { this.lastDay = d; this.ask(); } }, 60 * 1000);
  },

  ask() { this.sendSocketNotification("CH_GET", { people: this.config.people.map((p) => p.name), firstDay: this.config.firstDayOfWeek }); },

  getDom() {
    if (!this.root) {
      this.root = this.el("div", "ch-root");
      this.root.innerHTML = `
        <header class="ch-head">
          <span class="ch-title">${this.svg("chores")}Chores</span>
          <span class="ch-tools"></span>
        </header>
        <div class="ch-msg" hidden></div>
        <div class="ch-body"></div>`;
    }
    this.render();
    return this.root;
  },

  resume() { this.ask(); },
  suspend() { this.close(); this.lock(); },

  notificationReceived(n, p) {
    if (n === "OPENSKY_PROFILE_FILTER") { this.filter = Array.isArray(p && p.selected) ? p.selected : []; this.render(); }
    else if (n === "OPENSKY_IDLE_RESET") { this.close(); this.lock(); }
    else if (n === "OPENSKY_CHORE_TOGGLE" && p && p.id && p.name) this.sendSocketNotification("CH_TOGGLE", { id: p.id, name: p.name });
    else if (n === "OPENSKY_CHORES_REFRESH") this.ask();
  },

  socketNotificationReceived(n, p) {
    if (n === "CH_STATE" && p) {
      this.st = p;
      this.render();
      if (this.popup && this.popup.refresh) this.popup.refresh();
      this.sendNotification("OPENSKY_CHORES_COUNTS", Object.fromEntries((p.board || []).map((b) => [b.name, b.open])));
      this.sendNotification("OPENSKY_CHORES", { board: p.board || [] });
    } else if (n === "CH_ERROR" && p) {
      window.OpenSkyToast && window.OpenSkyToast(p.message, "error");
      this.ask();
    } else if (n === "CH_UNLOCKED" && p && this.popup && this.popup.pin) {
      this.token = p.token;
      this.close();
      this.render();
    } else if (n === "CH_DENIED" && p && this.popup && this.popup.pin) {
      this.popup.pin.denied(p.wait || 0);
    } else if (n === "CH_RESULT" && p && this.popup && this.popup.busy) {
      this.popup.busy = false;
      if (p.ok) return this.close();
      if (p.locked) { this.token = null; this.close(); this.render(); window.OpenSkyToast && window.OpenSkyToast(p.error, "error"); return; }
      this.popup.err.textContent = p.error || "Couldn't save that";
      this.popup.err.hidden = false;
    }
  },

  lock() {
    if (this.token) this.sendSocketNotification("CH_LOCK", { token: this.token });
    this.token = null;
    this.render();
  },

  /* ---------------- the page ---------------- */
  person(name) { return this.config.people.find((p) => p.name === name) || { name }; },
  colorOf(name) {
    const p = this.person(name), E = window.OpenSkyEventColors, c = E && p.color ? E.colorOf(p.color) : null;
    return c ? E.pair(c) : ["#e5e7eb", "#9ca3af"];
  },
  avatar(name, cls = "ch-av") {
    const p = this.person(name), a = this.el("span", cls);
    a.style.setProperty("--ch-pc", this.colorOf(name)[1]);
    if (p.photo) a.style.backgroundImage = `url("${p.photo}")`;
    else a.textContent = Array.from(name)[0].toUpperCase();
    return a;
  },

  render() {
    if (!this.root) return;
    const tools = this.root.querySelector(".ch-tools"), msg = this.root.querySelector(".ch-msg"), body = this.root.querySelector(".ch-body");
    tools.replaceChildren();
    if (this.token) {
      tools.append(this.button("ch-btn ch-primary", "+ Add a chore", () => this.openChore(null)), this.button("ch-btn", "Done", () => this.lock()));
    } else if (this.st && this.config.people.length) {
      const m = this.button("ch-btn ch-manage", "", () => this.openPin());
      m.innerHTML = `${this.svg("lock")}<span>Manage</span>`;
      tools.append(m);
    }
    msg.hidden = true;
    if (!this.config.people.length) {
      msg.hidden = false;
      msg.textContent = "Add your family first: Settings → Set up from your phone → Your family → People. Then chores can be given to each person.";
      body.replaceChildren();
      return;
    }
    if (!this.st) { body.replaceChildren(this.el("p", "ch-loading", "Loading the chores…")); return; }
    if (this.token) return this.renderManage(body, msg);
    const board = this.st.board.filter((b) => !this.filter.length || this.filter.includes(b.name));
    if (!this.st.board.length) {
      msg.hidden = false;
      msg.textContent = "No chores yet. Tap Manage to add some (a parent PIN can be set on the phone: Set up from your phone → Chores).";
    } else if (!board.length) {
      msg.hidden = false;
      msg.textContent = `${this.filter[0]} has no chores. Tap their circle at the top again to see everyone.`;
    }
    const grid = this.el("div", "ch-grid");
    grid.dataset.count = String(Math.min(board.length, 4));
    grid.append(...board.map((b) => this.card(b)));
    body.replaceChildren(grid);
  },

  card(b) {
    const [bg, bar] = this.colorOf(b.name);
    const card = this.el("section", "ch-card");
    card.style.setProperty("--ch-bg", bg); card.style.setProperty("--ch-bar", bar);
    const head = this.el("div", "ch-card-head"), who = this.el("div", "ch-who");
    who.append(this.el("b", "ch-name", b.name), this.el("small", "ch-count", b.items.length ? `${b.doneCount} of ${b.items.length} done` : "Nothing today"));
    head.append(this.avatar(b.name), who);
    if (b.items.length && !b.open) head.append(this.el("span", "ch-alldone", "All done!"));
    const stats = this.el("div", "ch-stats");
    const streak = this.el("span", `ch-stat ch-streak${b.streak ? "" : " zero"}`);
    streak.innerHTML = this.svg("flame");
    streak.append(this.el("b", null, String(b.streak)), this.el("span", null, "day streak"));
    const pts = this.el("span", "ch-stat ch-points");
    pts.innerHTML = this.svg("star");
    pts.append(this.el("b", null, String(b.points)), this.el("span", null, b.points === 1 ? "point" : "points"), this.el("small", null, `+${b.weekPoints} this week`));
    stats.append(streak, pts);
    const list = this.el("div", "ch-items");
    b.items.forEach((it) => {
      const row = this.button(`ch-item${it.done ? " done" : ""}${it.late ? " late" : ""}`, "", () => this.sendSocketNotification("CH_TOGGLE", { id: it.id, name: b.name }));
      row.setAttribute("aria-pressed", String(it.done));
      const check = this.el("span", "ch-check");
      check.innerHTML = it.done ? '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>' : "";
      const text = this.el("span", "ch-text");
      text.append(this.el("span", "ch-item-title", it.title));
      const notes = [it.late ? `Late, from ${this.dayName(it.since)}` : null, it.repeat === "weekly" ? "This week" : null, it.turns ? "Your turn" : null].filter(Boolean);
      if (notes.length) text.append(this.el("small", "ch-item-note", notes.join(" · ")));
      row.append(check, text, this.el("span", "ch-pts", `+${it.points}`));
      list.append(row);
    });
    card.append(head, stats, list);
    return card;
  },

  /* ---------------- manage (after the PIN) ---------------- */
  renderManage(body, msg) {
    if (!this.st.pin.set) { msg.hidden = false; msg.textContent = "No parent PIN yet, so anyone can manage chores. Set one on the phone: Set up from your phone → Chores."; }
    const wrap = this.el("div", "ch-mgmt");
    // points: everyone's total, with add / take away
    const pts = this.el("section", "ch-panel ch-panel-points");
    pts.append(this.el("h2", "ch-panel-title", "Points"));
    const prow = this.el("div", "ch-prow");
    this.config.people.forEach((p) => {
      const b = this.st.board.find((x) => x.name === p.name);
      const item = this.el("div", "ch-pperson");
      const t = this.el("div", "ch-pinfo");
      t.append(this.el("b", null, p.name), this.el("small", null, `${b ? b.points : 0} points`));
      item.append(this.avatar(p.name, "ch-av ch-av-small"), t, this.button("ch-btn ch-small", "Add or take away", () => this.openAdjust(p.name)));
      prow.append(item);
    });
    pts.append(prow);
    // every chore
    const list = this.el("section", "ch-panel ch-panel-list");
    list.append(this.el("h2", "ch-panel-title", `All chores (${this.st.chores.length})`));
    const rows = this.el("div", "ch-mrows");
    if (!this.st.chores.length) rows.append(this.el("p", "ch-empty", "None yet. Tap + Add a chore."));
    [...this.st.chores].sort((a, b) => a.title.localeCompare(b.title)).forEach((c) => {
      const r = this.button("ch-mrow", "", () => this.openChore(c));
      const t = this.el("span", "ch-mtext");
      t.append(this.el("b", null, c.title), this.el("small", null, `${c.who.join(c.turns ? " → " : ", ")}${c.turns ? " (taking turns)" : ""} · ${this.repeatText(c)} · ${c.points} ${c.points === 1 ? "point" : "points"}`));
      const faces = this.el("span", "ch-faces");
      c.who.forEach((n) => faces.append(this.avatar(n, "ch-av ch-av-tiny")));
      r.append(faces, t, this.el("span", "ch-edit", "Change"));
      rows.append(r);
    });
    list.append(rows);
    wrap.append(list, pts);
    body.replaceChildren(wrap);
  },

  DAYS: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  weekOrder() { const f = this.config.firstDayOfWeek === 1 ? 1 : 0; return [0, 1, 2, 3, 4, 5, 6].map((i) => (i + f) % 7); },
  repeatText(c) {
    if (c.repeat === "daily") return "Every day";
    if (c.repeat === "weekly") return "Once a week";
    if (c.repeat === "once") return `Once, ${this.dayName(c.date)}`;
    const d = this.weekOrder().filter((x) => c.days.includes(x));
    if (d.join() === "1,2,3,4,5") return "Weekdays";
    if (d.length === 2 && d.includes(0) && d.includes(6)) return "Weekends";
    return d.map((x) => this.DAYS[x]).join(", ");
  },
  dayName(s) {
    const [y, m, d] = String(s).split("-").map(Number), dt = new Date(y, m - 1, d, 12), today = new Date();
    const diff = Math.round((new Date(y, m - 1, d) - new Date(today.getFullYear(), today.getMonth(), today.getDate())) / 86400000);
    if (diff === 0) return "today";
    if (diff === 1) return "tomorrow";
    if (diff === -1) return "yesterday";
    return dt.toLocaleDateString(this.locale(), Math.abs(diff) < 7 ? { weekday: "long" } : { weekday: "short", month: "short", day: "numeric" });
  },

  // The chore form: name, who, taking turns, how often, points
  openChore(c) {
    const d = c ? { ...c, days: c.days || [], date: c.date || "" } : { title: "", who: this.filter.length ? [...this.filter] : [], repeat: "daily", days: [], date: "", turns: false, points: 1 };
    const name = this.el("input", "ch-input");
    name.type = "text"; name.maxLength = 60; name.placeholder = "Make your bed, feed the cat…"; name.value = d.title; name.setAttribute("aria-label", "Chore");
    name.oninput = () => { d.title = name.value; };
    const whoBox = this.el("div", "ch-chips"), turnsRow = this.el("label", "ch-check-row"), turns = this.el("input");
    turns.type = "checkbox"; turns.checked = !!d.turns; turns.onchange = () => { d.turns = turns.checked; };
    turnsRow.append(turns, this.el("span", null, "Take turns (one person each time, in this order)"));
    const drawWho = () => {
      whoBox.replaceChildren(...this.config.people.map((p) => {
        const on = d.who.includes(p.name), b = this.button(`ch-chip ch-person${on ? " on" : ""}`, "", () => {
          d.who = on ? d.who.filter((x) => x !== p.name) : [...d.who, p.name];
          drawWho();
        });
        b.append(this.avatar(p.name, "ch-av ch-av-tiny"), this.el("span", null, p.name));
        if (on && d.who.length > 1) b.append(this.el("small", "ch-order", String(d.who.indexOf(p.name) + 1)));
        return b;
      }));
      turnsRow.hidden = d.who.length < 2;
    };
    const how = this.el("div", "ch-seg"), daysBox = this.el("div", "ch-chips ch-days"), date = this.el("input", "ch-input ch-date");
    date.type = "date"; date.value = d.date; date.setAttribute("aria-label", "Day"); date.onchange = () => { d.date = date.value; };
    const dateWrap = this.el("div", "ch-date-wrap");
    dateWrap.append(date);
    const drawHow = () => {
      how.replaceChildren(...[["daily", "Every day"], ["days", "Some days"], ["weekly", "Once a week"], ["once", "Once"]].map(([v, l]) =>
        this.button(`ch-seg-btn${d.repeat === v ? " on" : ""}`, l, () => { d.repeat = v; drawHow(); })));
      daysBox.hidden = d.repeat !== "days";
      dateWrap.hidden = d.repeat !== "once";
      daysBox.replaceChildren(...this.weekOrder().map((x) => this.button(`ch-chip ch-day${d.days.includes(x) ? " on" : ""}`, this.DAYS[x], () => {
        d.days = d.days.includes(x) ? d.days.filter((y) => y !== x) : [...d.days, x];
        drawHow();
      })));
    };
    const ptsVal = this.el("b", "ch-pts-val", String(d.points));
    const step = (by) => { d.points = Math.max(0, Math.min(100, d.points + by)); ptsVal.textContent = String(d.points); };
    const pts = this.el("div", "ch-stepper");
    pts.append(this.button("ch-step", "−", () => step(-1)), ptsVal, this.button("ch-step", "+", () => step(1)));
    const label = (t, ...parts) => { const f = this.el("div", "ch-field"); f.append(this.el("span", "ch-label", t), ...parts); return f; };
    const parts = [label("Chore", name), label("Who does it", whoBox, turnsRow), label("How often", how, daysBox, dateWrap), label("Points", pts)];
    const go = this.dialog(c ? "Change the chore" : "Add a chore", parts, c ? "Save" : "Add", "ch-primary", (popup) => {
      this.sendNotification("HIDE_KEYBOARD");
      this.send(popup, "CH_SAVE", { token: this.token, chore: { id: c ? c.id : undefined, title: d.title, who: d.who, repeat: d.repeat, days: d.days, date: d.date, turns: d.who.length > 1 && d.turns, points: d.points } });
    }, c ? ["Remove", () => this.openRemove(c)] : null);
    drawWho(); drawHow();
    if (window.OpenSkyPicker) window.OpenSkyPicker.enhance(this.popup.overlay, { firstDayOfWeek: this.config.firstDayOfWeek });
    name.onkeydown = (e) => { if (e.key === "Enter") name.blur(); };
    if (!c) name.focus();
    return go;
  },

  openRemove(c) {
    this.dialog("Remove this chore?", [this.el("p", "ch-modal-text", c.title), this.el("p", "ch-hint", "Points already earned with it stay.")], "Remove", "ch-danger",
      (popup) => this.send(popup, "CH_REMOVE", { token: this.token, id: c.id }));
  },

  openAdjust(name) {
    let n = 5, sign = 1;
    const val = this.el("b", "ch-pts-val", "5"), note = this.el("input", "ch-input");
    note.type = "text"; note.maxLength = 60; note.placeholder = "What for? (optional)"; note.setAttribute("aria-label", "What for");
    const step = (by) => { n = Math.max(1, Math.min(1000, n + by)); val.textContent = String(n); };
    const seg = this.el("div", "ch-seg");
    const drawSeg = () => seg.replaceChildren(this.button(`ch-seg-btn${sign > 0 ? " on" : ""}`, "Add", () => { sign = 1; drawSeg(); }), this.button(`ch-seg-btn${sign < 0 ? " on" : ""}`, "Take away", () => { sign = -1; drawSeg(); }));
    drawSeg();
    const stepper = this.el("div", "ch-stepper");
    stepper.append(this.button("ch-step", "−5", () => step(-5)), this.button("ch-step", "−", () => step(-1)), val, this.button("ch-step", "+", () => step(1)), this.button("ch-step", "+5", () => step(5)));
    const b = this.st.board.find((x) => x.name === name);
    this.dialog(`${name}'s points`, [this.el("p", "ch-hint", `${b ? b.points : 0} points now.`), seg, stepper, note], "Save", "ch-primary", (popup) => {
      this.sendNotification("HIDE_KEYBOARD");
      this.send(popup, "CH_ADJUST", { token: this.token, name, points: sign * n, note: note.value });
    });
  },

  // The parent PIN: a keypad; the node helper checks it
  openPin() {
    const len = (this.st && this.st.pin && this.st.pin.length) || 4;
    if (this.st && !this.st.pin.set) { this.popup = { pin: { denied() {} }, overlay: null }; this.sendSocketNotification("CH_UNLOCK", {}); return; }
    let entered = "", busy = false, paused = 0, timer = null;
    const dots = this.el("div", "ch-dots"), note = this.el("div", "ch-pin-msg"), pad = this.el("div", "ch-pad");
    const drawDots = () => dots.replaceChildren(...Array.from({ length: len }, (_, i) => this.el("i", i < entered.length ? "on" : null)));
    const press = (k) => {
      if (busy || paused) return;
      entered = k === "back" ? entered.slice(0, -1) : entered.length < len ? entered + k : entered;
      note.textContent = ""; note.classList.remove("bad");
      drawDots();
      if (entered.length === len) { busy = true; this.sendSocketNotification("CH_UNLOCK", { pin: entered }); }
    };
    ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "back"].forEach((k) => {
      if (!k) return pad.append(this.el("span"));
      const b = this.button(`ch-key${k === "back" ? " ch-del" : ""}`, k === "back" ? "" : k, () => press(k));
      if (k === "back") { b.innerHTML = '<svg viewBox="0 0 24 24"><path d="M21 5H9l-6 7 6 7h12z"/><path d="M17 9l-6 6M11 9l6 6"/></svg>'; b.setAttribute("aria-label", "Delete"); }
      pad.append(b);
    });
    drawDots();
    this.dialog("Parent PIN", [this.el("p", "ch-hint", "Enter the PIN to add, change or remove chores."), dots, note, pad], null, null, null);
    this.popup.pin = {
      denied: (wait) => {
        busy = false; entered = ""; drawDots();
        dots.classList.remove("shake"); void dots.offsetWidth; dots.classList.add("shake");
        if (!wait) { note.textContent = "Wrong PIN, try again"; note.classList.add("bad"); return; }
        paused = wait; clearInterval(timer);
        const tick = () => { if (paused <= 0) { clearInterval(timer); note.textContent = ""; return; } note.textContent = `Too many tries, wait ${paused} s`; note.classList.add("bad"); paused--; };
        tick(); timer = setInterval(tick, 1000);
      }
    };
    this.popup.cleanup = () => clearInterval(timer);
  },

  /* ---------------- popups ---------------- */
  close() {
    if (window.OpenSkyPicker) window.OpenSkyPicker.closeAll();
    if (this.popup) { if (this.popup.cleanup) this.popup.cleanup(); if (this.popup.overlay) this.popup.overlay.remove(); this.popup = null; this.sendNotification("HIDE_KEYBOARD"); }
  },

  dialog(title, parts, okText, okClass, onOk, extra) {
    this.close();
    const overlay = this.el("div", "ch-overlay"), modal = this.el("div", "ch-modal");
    const err = this.el("p", "ch-err");
    err.hidden = true;
    const popup = { overlay, err, busy: false };
    const buttons = this.el("div", "ch-buttons");
    if (extra) buttons.append(this.button("ch-btn ch-danger ch-left", extra[0], extra[1]));
    buttons.append(this.button("ch-btn", okText ? "Cancel" : "Close", () => this.close()));
    let go = null;
    if (okText) { go = this.button(`ch-btn ${okClass}`, okText, () => { if (!popup.busy) onOk(popup); }); buttons.append(go); }
    // a tap outside closes it, only when the press started outside too (the same rule as OpenSky's other popups)
    let pressedOutside = false;
    overlay.addEventListener("pointerdown", (e) => { pressedOutside = e.target === overlay; });
    overlay.addEventListener("click", (e) => { if (e.target === overlay && pressedOutside && !popup.busy) this.close(); });
    modal.append(this.el("h2", "ch-modal-title", title), ...parts, err, buttons);
    overlay.append(modal);
    document.body.append(overlay);
    this.popup = popup;
    return go;
  },

  send(popup, n, payload) {
    popup.busy = true; popup.err.hidden = true;
    this.sendSocketNotification(n, payload);
  },

  /* ---------------- helpers ---------------- */
  locale() { return (typeof config !== "undefined" && config.locale) || "en-US"; },
  el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  },
  button(cls, text, onclick) {
    const b = this.el("button", cls, text);
    b.type = "button";
    b.onclick = onclick;
    return b;
  },
  svg(name) {
    if (name === "chores") return window.OpenSkyIcons ? window.OpenSkyIcons.svg("chores") : "";
    const paths = {
      lock: '<rect x="4" y="10.5" width="16" height="11" rx="2.5"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/>',
      flame: '<path d="M12 3c.5 3.5 5 5.5 5 10.5a5 5 0 0 1-10 0c0-2.5 1.3-4 2.5-5 0 2 1 3 2 3 0-3-1.5-5 .5-8.5z"/>',
      star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>'
    };
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths[name] || ""}</svg>`;
  }
});
