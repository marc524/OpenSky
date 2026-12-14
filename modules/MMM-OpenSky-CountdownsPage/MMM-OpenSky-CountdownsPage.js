/* MMM-OpenSky-CountdownsPage: the Countdowns page. Every current countdown (a trip, a birthday, a big day) as a large card
 * with its photo, title, date and days to go. "+ Add countdown" adds one (a name, a date, every year or not); the × on a card
 * removes it (it asks first). All of them are one list, opensky.json → countdowns (lib/countdowns.js): phone setup can give
 * any of them a photo and a color. Photos are served as /opensky-countdown/<id> by MMM-OpenSky-Home's node helper.
 * A date that has passed hides after countdowns.keepDays, like on Home. A change on the screen reaches every screen and Home
 * without a restart (CD_STATE).
 * (From chelming/OpenSky, MIT: https://github.com/chelming/OpenSky; here one list instead of two.)
 */
Module.register("MMM-OpenSky-CountdownsPage", {
  defaults: {
    items: [],         // [{ id, title, date, yearly, photo, color, home }] at start (then CD_STATE)
    keepDays: 0,
    firstDayOfWeek: 0  // the date picker's weeks
  },

  getStyles() { return ["modules/opensky-lib/client/picker.css", "MMM-OpenSky-CountdownsPage.css"]; },
  getScripts() { return ["modules/opensky-lib/client/opensky-client.js", "modules/opensky-lib/client/picker.js", "modules/opensky-lib/client/countdowns.js"]; },

  start() {
    this.popup = null;
    this.sendSocketNotification("CD_GET");
    this.lastDay = new Date().toDateString();
    setInterval(() => { const d = new Date().toDateString(); if (d !== this.lastDay) { this.lastDay = d; this.render(); } }, 60 * 1000);
  },

  locale() { return (typeof config !== "undefined" && config.locale) || "en-US"; },

  getDom() {
    if (!this.root) {
      this.root = document.createElement("div");
      this.root.className = "cp-root";
      this.root.innerHTML = `
        <header class="cp-head">
          <span class="cp-title">${this.gift()}Countdowns</span>
          <button type="button" class="cp-add">+ Add countdown</button>
        </header>
        <div class="cp-msg" hidden></div>
        <div class="cp-grid"></div>`;
      this.root.querySelector(".cp-add").onclick = () => this.openAdd();
    }
    this.render();
    return this.root;
  },

  resume() { this.sendSocketNotification("CD_GET"); this.render(); },
  suspend() { this.close(); },

  notificationReceived(n) {
    if (n === "OPENSKY_IDLE_RESET" || n === "PAGE_CHANGED") this.close();
  },

  socketNotificationReceived(n, p) {
    if (n === "CD_STATE" && p) {
      this.config.items = Array.isArray(p.items) ? p.items : [];
      this.config.keepDays = p.keepDays || 0;
      this.render();
    } else if (n === "CD_RESULT" && p && this.popup && this.popup.busy) {
      if (p.ok) return this.close();
      this.popup.busy = false;
      this.popup.err.textContent = p.error || "Couldn't save that";
      this.popup.err.hidden = false;
    }
  },

  /* ---------------- the popups: add one, or confirm a removal ---------------- */
  close() {
    if (window.OpenSkyPicker) window.OpenSkyPicker.closeAll();
    if (this.popup) { this.popup.overlay.remove(); this.popup = null; this.sendNotification("HIDE_KEYBOARD"); }
  },

  dialog(title, parts, okText, okClass, onOk) {
    this.close();
    const overlay = this.el("div", "cp-overlay"), modal = this.el("div", "cp-modal");
    const err = this.el("p", "cp-err");
    err.hidden = true;
    const cancel = this.el("button", "cp-btn", "Cancel"), go = this.el("button", `cp-btn ${okClass}`, okText);
    cancel.type = "button"; go.type = "button";
    const popup = { overlay, err, busy: false };
    cancel.onclick = () => this.close();
    go.onclick = () => { if (!popup.busy) onOk(popup); };
    // a tap outside closes it, only when the press started outside too (the same rule as OpenSky's other popups)
    let pressedOutside = false;
    overlay.addEventListener("pointerdown", (e) => { pressedOutside = e.target === overlay; });
    overlay.addEventListener("click", (e) => { if (e.target === overlay && pressedOutside && !popup.busy) this.close(); });
    const buttons = this.el("div", "cp-buttons");
    buttons.append(cancel, go);
    modal.append(this.el("h2", "cp-modal-title", title), ...parts, err, buttons);
    overlay.append(modal);
    document.body.append(overlay);
    this.popup = popup;
    return go;
  },

  send(popup, n, payload) {
    popup.busy = true; popup.err.hidden = true;
    this.sendSocketNotification(n, payload);
  },

  openAdd() {
    const name = this.el("input", "cp-input cp-in-name"), date = this.el("input", "cp-input cp-in-date"), yearly = this.el("input", "cp-in-yearly");
    name.type = "text"; name.maxLength = 60; name.placeholder = "Beach trip, a birthday…"; name.setAttribute("aria-label", "Name");
    date.type = "date"; date.setAttribute("aria-label", "Date");
    yearly.type = "checkbox";
    const every = this.el("label", "cp-yearly");
    every.append(yearly, this.el("span", null, "Every year (a birthday)"));
    const go = this.dialog("Add a countdown", [name, date, every], "Add", "cp-primary", (popup) => {
      if (!name.value.trim() || !date.value) { popup.err.textContent = "Please give it a name and a date"; popup.err.hidden = false; return; }
      this.sendNotification("HIDE_KEYBOARD");
      this.send(popup, "CD_ADD", { title: name.value, date: date.value, yearly: yearly.checked });
    });
    // the date opens OpenSky's touch calendar (the browser's own picker can't be used with a finger)
    if (window.OpenSkyPicker) window.OpenSkyPicker.enhance(this.popup.overlay, { firstDayOfWeek: this.config.firstDayOfWeek });
    name.onkeydown = (e) => { if (e.key === "Enter") go.click(); };   // the on-screen keyboard's return key
    name.focus();
  },

  openRemove(c) {
    this.dialog("Remove this countdown?", [this.el("p", "cp-modal-text", c.title)], "Remove", "cp-danger", (popup) => this.send(popup, "CD_REMOVE", { id: c.id }));
  },

  el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  },

  gift() {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M5 12v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5"/></svg>';
  },

  render() {
    if (!this.root) return;
    const C = window.OpenSkyCountdowns, E = window.OpenSkyEventColors, now = new Date();
    if (!C) return;
    const every = this.config.items || [];
    const list = C.visible(every, now, this.config.keepDays);
    const msg = this.root.querySelector(".cp-msg"), grid = this.root.querySelector(".cp-grid");
    msg.hidden = list.length > 0;
    msg.textContent = every.length
      ? "Nothing to count down to right now. Past dates hide by themselves."
      : "No countdowns yet. Add a trip, a birthday or a big day.";
    grid.dataset.count = String(Math.min(list.length, 6));
    grid.replaceChildren(...list.map((c) => {
      const card = this.el("article", `cp-card${c.days < 0 ? " cp-past" : c.days === 0 ? " cp-today" : ""}`);
      const [bg, bar] = E ? E.pair(c.color) : ["#ffc9a3", "#ec7a2c"];
      card.style.setProperty("--evc-bg", bg); card.style.setProperty("--evc-bar", bar);
      const pic = this.el("div", "cp-pic");
      pic.innerHTML = this.gift();
      if (c.photo) { const im = this.el("img"); im.alt = ""; im.src = `/opensky-countdown/${encodeURIComponent(c.id)}`; im.onerror = () => im.remove(); pic.append(im); }
      const body = this.el("div", "cp-body");
      const text = this.el("div", "cp-text");
      text.append(this.el("b", "cp-name", c.title),   // (text, never HTML)
        this.el("small", "cp-date", new Date(now.getFullYear(), now.getMonth(), now.getDate() + c.days, 12).toLocaleDateString(this.locale(), { weekday: "long", month: "long", day: "numeric", year: "numeric" })));
      const count = this.el("div", "cp-count");
      if (Math.abs(c.days) > 1) count.append(this.el("b", null, String(Math.abs(c.days))), this.el("small", null, c.days > 0 ? "days to go" : "days ago"));
      else count.append(this.el("b", "cp-word", C.label(c.days).replace(/!$/, "")));
      body.append(text, count);
      const x = this.el("button", "cp-x", "×");
      x.type = "button"; x.setAttribute("aria-label", `Remove ${c.title}`); x.onclick = () => this.openRemove(c);
      card.append(pic, body, x);
      card.setAttribute("aria-label", `${c.title}, ${C.label(c.days)}`);
      return card;
    }));
  }
});
