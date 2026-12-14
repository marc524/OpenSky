/* MMM-OpenSky-Reminders: the Reminders page. What each person has to remember (school: "Bring your trumpet" on Mondays
 * and Wednesdays, "Library day" on Thursdays): a card per person (the family profiles, in their order) with today's
 * reminders and tomorrow's. Nothing to tick off and no points: a reminder just shows on its days.
 * Manage (the parent PIN, the same as Chores: secrets.json → chores.pin, set on the phone): add, change and remove
 * reminders, with the same "How often" as chores. It locks again on Done, when the page is left and when the screen goes idle.
 * The rules and the file are lib/reminders.js; the node helper checks the PIN. Every change reaches every screen (RM_STATE).
 * Home shows today's reminders as the first column of its Lists card: it gets the board as OPENSKY_REMINDERS {board}.
 * The look is the Chores page's (MMM-OpenSky-Chores.css, ch-* classes) plus MMM-OpenSky-Reminders.css.
 * Text from people (reminders) is always set as text, never as HTML.
 */
Module.register("MMM-OpenSky-Reminders", {
  defaults: {
    people: [],        // [{ name, color, photo? }] — opensky.json → profiles (config.js)
    firstDayOfWeek: 0
  },

  getStyles() { return ["modules/opensky-lib/client/picker.css", "modules/MMM-OpenSky-Chores/MMM-OpenSky-Chores.css", "MMM-OpenSky-Reminders.css"]; },
  getScripts() { return ["modules/opensky-lib/client/opensky-client.js", "modules/opensky-lib/client/picker.js"]; },

  start() {
    this.st = null;          // the last RM_STATE
    this.token = null;       // manage mode while set
    this.filter = [];        // the top bar's picked person
    this.popup = null;
    this.ask();
    this.lastDay = new Date().toDateString();
    setInterval(() => { const d = new Date().toDateString(); if (d !== this.lastDay) { this.lastDay = d; this.ask(); } }, 60 * 1000);
  },

  ask() { this.sendSocketNotification("RM_GET", { people: this.config.people.map((p) => p.name), firstDay: this.config.firstDayOfWeek }); },

  getDom() {
    if (!this.root) {
      this.root = this.el("div", "ch-root rm-root");
      this.root.innerHTML = `
        <header class="ch-head">
          <span class="ch-title">${window.OpenSkyIcons ? window.OpenSkyIcons.svg("bell") : ""}Reminders</span>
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
    else if (n === "OPENSKY_REMINDERS_REFRESH") this.ask();
  },

  socketNotificationReceived(n, p) {
    if (n === "RM_STATE" && p) {
      this.st = p;
      this.render();
      this.sendNotification("OPENSKY_REMINDERS", { board: p.board || [] });
    } else if (n === "RM_UNLOCKED" && p && this.popup && this.popup.pin) {
      this.token = p.token;
      this.close();
      this.render();
    } else if (n === "RM_DENIED" && p && this.popup && this.popup.pin) {
      this.popup.pin.denied(p.wait || 0);
    } else if (n === "RM_RESULT" && p && this.popup && this.popup.busy) {
      this.popup.busy = false;
      if (p.ok) return this.close();
      if (p.locked) { this.token = null; this.close(); this.render(); window.OpenSkyToast && window.OpenSkyToast(p.error, "error"); return; }
      this.popup.err.textContent = p.error || "Couldn't save that";
      this.popup.err.hidden = false;
    }
  },

  lock() {
    if (this.token) this.sendSocketNotification("RM_LOCK", { token: this.token });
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
      tools.append(this.button("ch-btn ch-primary", "+ Add a reminder", () => this.openReminder(null)), this.button("ch-btn", "Done", () => this.lock()));
    } else if (this.st && this.config.people.length) {
      const m = this.button("ch-btn ch-manage", "", () => this.openPin());
      m.innerHTML = `${this.svg("lock")}<span>Manage</span>`;
      tools.append(m);
    }
    msg.hidden = true;
    if (!this.config.people.length) {
      msg.hidden = false;
      msg.textContent = "Add your family first: Settings → Set up from your phone → Your family → People. Then reminders can be given to each person.";
      body.replaceChildren();
      return;
    }
    if (!this.st) { body.replaceChildren(this.el("p", "ch-loading", "Loading the reminders…")); return; }
    if (this.token) return this.renderManage(body, msg);
    const board = this.st.board.filter((b) => !this.filter.length || this.filter.includes(b.name));
    if (!this.st.board.length) {
      msg.hidden = false;
      msg.textContent = "No reminders yet. Tap Manage to add some, like \"Bring your trumpet\" on Mondays and Wednesdays.";
    } else if (!board.length) {
      msg.hidden = false;
      msg.textContent = `${this.filter[0]} has no reminders. Tap their circle at the top again to see everyone.`;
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
    who.append(this.el("b", "ch-name", b.name), this.el("small", "ch-count", b.today.length ? `${b.today.length} today` : "Nothing today"));
    head.append(this.avatar(b.name), who);
    const list = this.el("div", "ch-items");
    const day = (label, items, cls) => {
      list.append(this.el("h3", `rm-day ${cls}`, label));
      if (!items.length) return list.append(this.el("p", "rm-none", "Nothing to remember"));
      items.forEach((it) => {
        const row = this.el("div", `ch-item rm-item ${cls}`), text = this.el("span", "ch-text");
        text.append(this.el("span", "ch-item-title", it.title));
        const note = this.noteFor(it);
        if (note) text.append(this.el("small", "ch-item-note", note));
        const dot = this.el("span", "rm-dot");
        row.append(dot, text);
        list.append(row);
      });
    };
    day("Today", b.today, "rm-today");
    day(`Tomorrow, ${new Date(Date.now() + 86400000).toLocaleDateString(this.locale(), { weekday: "long" })}`, b.tomorrow, "rm-tomorrow");
    card.append(head, list);
    return card;
  },

  noteFor(it) {
    if (it.repeat === "weekly") return "This week";
    if (it.repeat === "daily") return "Every day";
    if (it.repeat === "days") { const r = this.st && this.st.reminders.find((x) => x.id === it.id); return r ? this.repeatText(r) : ""; }
    return "";
  },

  /* ---------------- manage (after the PIN) ---------------- */
  renderManage(body, msg) {
    if (!this.st.pin.set) { msg.hidden = false; msg.textContent = "No parent PIN yet, so anyone can manage reminders. Set one on the phone: Set up from your phone → Chores."; }
    const list = this.el("section", "ch-panel ch-panel-list rm-panel");
    list.append(this.el("h2", "ch-panel-title", `All reminders (${this.st.reminders.length})`));
    const rows = this.el("div", "ch-mrows");
    if (!this.st.reminders.length) rows.append(this.el("p", "ch-empty", "None yet. Tap + Add a reminder."));
    [...this.st.reminders].sort((a, b) => a.title.localeCompare(b.title)).forEach((r) => {
      const row = this.button("ch-mrow", "", () => this.openReminder(r));
      const t = this.el("span", "ch-mtext");
      t.append(this.el("b", null, r.title), this.el("small", null, `${r.who.join(", ")} · ${this.repeatText(r)}`));
      const faces = this.el("span", "ch-faces");
      r.who.forEach((n) => faces.append(this.avatar(n, "ch-av ch-av-tiny")));
      row.append(faces, t, this.el("span", "ch-edit", "Change"));
      rows.append(row);
    });
    list.append(rows);
    const wrap = this.el("div", "ch-mgmt");
    wrap.append(list);
    body.replaceChildren(wrap);
  },

  DAYS: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  weekOrder() { const f = this.config.firstDayOfWeek === 1 ? 1 : 0; return [0, 1, 2, 3, 4, 5, 6].map((i) => (i + f) % 7); },
  repeatText(r) {
    if (r.repeat === "daily") return "Every day";
    if (r.repeat === "weekly") return "All week";
    if (r.repeat === "once") return `Once, ${this.dayName(r.date)}`;
    const d = this.weekOrder().filter((x) => r.days.includes(x));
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

  // The reminder form: what, who, how often
  openReminder(r) {
    const d = r ? { ...r, days: r.days || [], date: r.date || "" } : { title: "", who: this.filter.length ? [...this.filter] : [], repeat: "days", days: [], date: "" };
    const name = this.el("input", "ch-input");
    name.type = "text"; name.maxLength = 80; name.placeholder = "Bring your trumpet, library day…"; name.value = d.title; name.setAttribute("aria-label", "Reminder");
    name.oninput = () => { d.title = name.value; };
    const whoBox = this.el("div", "ch-chips");
    const drawWho = () => {
      whoBox.replaceChildren(...this.config.people.map((p) => {
        const on = d.who.includes(p.name), b = this.button(`ch-chip ch-person${on ? " on" : ""}`, "", () => {
          d.who = on ? d.who.filter((x) => x !== p.name) : [...d.who, p.name];
          drawWho();
        });
        b.append(this.avatar(p.name, "ch-av ch-av-tiny"), this.el("span", null, p.name));
        return b;
      }));
    };
    const how = this.el("div", "ch-seg"), daysBox = this.el("div", "ch-chips ch-days"), date = this.el("input", "ch-input ch-date");
    date.type = "date"; date.value = d.date; date.setAttribute("aria-label", "Day"); date.onchange = () => { d.date = date.value; };
    const dateWrap = this.el("div", "ch-date-wrap");
    dateWrap.append(date);
    const drawHow = () => {
      how.replaceChildren(...[["daily", "Every day"], ["days", "Some days"], ["weekly", "All week"], ["once", "Once"]].map(([v, l]) =>
        this.button(`ch-seg-btn${d.repeat === v ? " on" : ""}`, l, () => { d.repeat = v; drawHow(); })));
      daysBox.hidden = d.repeat !== "days";
      dateWrap.hidden = d.repeat !== "once";
      daysBox.replaceChildren(...this.weekOrder().map((x) => this.button(`ch-chip ch-day${d.days.includes(x) ? " on" : ""}`, this.DAYS[x], () => {
        d.days = d.days.includes(x) ? d.days.filter((y) => y !== x) : [...d.days, x];
        drawHow();
      })));
    };
    const label = (t, ...parts) => { const f = this.el("div", "ch-field"); f.append(this.el("span", "ch-label", t), ...parts); return f; };
    const parts = [label("Reminder", name), label("Who it's for", whoBox), label("How often", how, daysBox, dateWrap)];
    const go = this.dialog(r ? "Change the reminder" : "Add a reminder", parts, r ? "Save" : "Add", "ch-primary", (popup) => {
      this.sendNotification("HIDE_KEYBOARD");
      this.send(popup, "RM_SAVE", { token: this.token, reminder: { id: r ? r.id : undefined, title: d.title, who: d.who, repeat: d.repeat, days: d.days, date: d.date } });
    }, r ? ["Remove", () => this.openRemove(r)] : null);
    drawWho(); drawHow();
    if (window.OpenSkyPicker) window.OpenSkyPicker.enhance(this.popup.overlay, { firstDayOfWeek: this.config.firstDayOfWeek });
    name.onkeydown = (e) => { if (e.key === "Enter") name.blur(); };
    if (!r) name.focus();
    return go;
  },

  openRemove(r) {
    this.dialog("Remove this reminder?", [this.el("p", "ch-modal-text", r.title)], "Remove", "ch-danger",
      (popup) => this.send(popup, "RM_REMOVE", { token: this.token, id: r.id }));
  },

  // The parent PIN: a keypad; the node helper checks it
  openPin() {
    const len = (this.st && this.st.pin && this.st.pin.length) || 4;
    if (this.st && !this.st.pin.set) { this.popup = { pin: { denied() {} }, overlay: null }; this.sendSocketNotification("RM_UNLOCK", {}); return; }
    let entered = "", busy = false, paused = 0, timer = null;
    const dots = this.el("div", "ch-dots"), note = this.el("div", "ch-pin-msg"), pad = this.el("div", "ch-pad");
    const drawDots = () => dots.replaceChildren(...Array.from({ length: len }, (_, i) => this.el("i", i < entered.length ? "on" : null)));
    const press = (k) => {
      if (busy || paused) return;
      entered = k === "back" ? entered.slice(0, -1) : entered.length < len ? entered + k : entered;
      note.textContent = ""; note.classList.remove("bad");
      drawDots();
      if (entered.length === len) { busy = true; this.sendSocketNotification("RM_UNLOCK", { pin: entered }); }
    };
    ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "back"].forEach((k) => {
      if (!k) return pad.append(this.el("span"));
      const b = this.button(`ch-key${k === "back" ? " ch-del" : ""}`, k === "back" ? "" : k, () => press(k));
      if (k === "back") { b.innerHTML = '<svg viewBox="0 0 24 24"><path d="M21 5H9l-6 7 6 7h12z"/><path d="M17 9l-6 6M11 9l6 6"/></svg>'; b.setAttribute("aria-label", "Delete"); }
      pad.append(b);
    });
    drawDots();
    this.dialog("Parent PIN", [this.el("p", "ch-hint", "Enter the PIN to add, change or remove reminders."), dots, note, pad], null, null, null);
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
    const paths = { lock: '<rect x="4" y="10.5" width="16" height="11" rx="2.5"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/>' };
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths[name] || ""}</svg>`;
  }
});
