// Owner's schedule editor. Talks to /api/login, /api/session, /api/schedule.
(function () {
  "use strict";
  var S = window.SPS;
  var el = S.el;

  var $ = function (id) { return document.getElementById(id); };
  var loginView = $("login-view");
  var editorView = $("editor-view");
  var loading = $("loading");
  var logoutBtn = $("logout");
  var saveBtn = $("save");
  var saveMsg = $("save-msg");
  var dirty = false;

  // Class names the owner can pick from (they can also type a new one).
  var KNOWN_NAMES = [
    "Intro to Pole", "Pole Level 1 & 2", "Pole Level 3 & 4",
    "Intro to Spin", "Spin Pole 1 & 2", "Spin Pole 3 & 4",
    "Intro to Exotic", "Heel Flow", "Polesque", "Chair & Floor",
    "Belly Dance", "Acro-Stretch", "Drop-In Class"
  ];

  fetch("/api/session", { cache: "no-store" })
    .then(function (r) { return r.json(); })
    .then(function (s) { s.loggedIn ? showEditor() : showLogin(); })
    .catch(function () {
      loading.textContent = "The edit page only works on the live site (it needs the server).";
    });

  // ---------- login ----------
  function showLogin() {
    loading.hidden = true;
    editorView.hidden = true;
    logoutBtn.hidden = true;
    loginView.hidden = false;
    $("password").focus();
  }

  $("login-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var msg = $("login-msg");
    msg.textContent = "";
    var btn = e.target.querySelector("button");
    btn.disabled = true;
    fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: $("password").value })
    })
      .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b }; }); })
      .then(function (res) {
        if (!res.ok) throw new Error(res.body.error || "Couldn't log in.");
        $("password").value = "";
        showEditor();
      })
      .catch(function (err) { msg.textContent = err.message; })
      .then(function () { btn.disabled = false; });
  });

  logoutBtn.addEventListener("click", function () {
    if (dirty && !confirm("You have unsaved changes. Log out anyway?")) return;
    fetch("/api/logout", { method: "POST" }).then(function () {
      dirty = false;
      showLogin();
    });
  });

  // ---------- editor: one entry per class + time, with its days ----------
  var CLASS_MINUTES = 60;          // used to spot classes that overlap
  var OTHER = "__other";
  var listEl = $("class-list");
  var conflictsEl = $("conflicts");
  var undoBtn = $("undo");
  var sheet = $("class-sheet");
  var settingsSheet = $("settings-sheet");
  var entries = [];               // [{ id, name, days: ["mon","wed"], time: "10:00" }]
  var nextId = 1;
  var knownNames = [];
  var editing = null;             // the entry being edited in the sheet (a copy)
  var undoState = null;
  var PRICE_KEYS = ["twice", "once", "registration", "dropin", "intro"];
  var extras = [];                // other prices: [{ name, price, unit }]
  var off = [];                   // class names that can't be booked right now
  var changes = [];               // plain lines: what isn't on the website yet
  var usedTimes = [];             // times offered as one-tap buttons
  var undoTimer = null;
  var DAY_KEYS = S.DAYS.map(function (d) { return d.key; });

  function showEditor() {
    loginView.hidden = true;
    if (dirty) {
      // logged back in after the session ran out: keep the unsaved edits
      editorView.hidden = false;
      logoutBtn.hidden = false;
      setMsg("Logged back in. Tap Publish to save your changes.", "warn");
      return;
    }
    loading.hidden = false;
    S.loadSchedule().then(function (data) {
      fillEditor(data);
      loading.hidden = true;
      editorView.hidden = false;
      logoutBtn.hidden = false;
    });
    loadMessages();
  }

  // ---- messages from the website's contact form ----
  var msgList = document.getElementById("msg-list");
  document.getElementById("msg-refresh").addEventListener("click", loadMessages);
  function loadMessages() {
    fetch("/api/contact", { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
      .then(function (d) { renderMessages(d.messages || []); })
      .catch(function () {
        msgList.textContent = "";
        msgList.appendChild(el("p", { class: "ed-empty", text: "Couldn't load messages. Tap Refresh to try again." }));
      });
  }
  // "New" = arrived since the Messages tab was last opened on this phone or computer.
  var SEEN = "sps-messages-seen";
  var seenAt = "", latestAt = "";
  try { seenAt = localStorage.getItem(SEEN) || ""; } catch (e) { /* private mode: all show as new */ }
  function markSeen() {
    if (latestAt) try { localStorage.setItem(SEEN, latestAt); } catch (e) { /* private mode */ }
    $("msg-count").hidden = true;
  }
  function messagesOpen() { return !$("panel-messages").hidden && !editorView.hidden; }

  function renderMessages(list) {
    msgList.textContent = "";
    latestAt = list.length ? list[0].at : "";
    var fresh = list.filter(function (m) { return m.at > seenAt; }).length;
    var count = $("msg-count");
    count.textContent = fresh;
    count.setAttribute("aria-label", fresh + " new");
    count.hidden = !fresh;
    if (messagesOpen()) markSeen();
    if (!list.length) {
      msgList.appendChild(el("p", { class: "ed-empty", text: "No messages yet." }));
      return;
    }
    var group = el("div", { class: "ed-group" });
    list.forEach(function (m) {
      var when = new Date(m.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });
      var digits = m.reply.replace(/[^\d+]/g, "");
      var first = m.name.split(" ")[0];
      var isEmail = m.reply.indexOf("@") !== -1;
      var hello = "Hi " + first + ", this is Sam from Sam's Personal Studio. ";
      var answer = isEmail ? el("a", { class: "btn btn-small", text: "Email " + first,
          href: "mailto:" + encodeURIComponent(m.reply).replace(/%40/g, "@") + "?subject=" + encodeURIComponent("Your message to Sam's Personal Studio") + "&body=" + encodeURIComponent(hello) })
        : digits.length >= 10 ? el("a", { class: "btn btn-small", text: "Text " + first, href: "sms:" + digits + "?&body=" + encodeURIComponent(hello) })
        : null;
      var del = el("button", { type: "button", class: "msg-del", text: "Delete" });
      del.addEventListener("click", function () {
        if (!confirm("Delete this message from " + m.name + "?")) return;
        fetch("/api/contact?id=" + encodeURIComponent(m.id), { method: "DELETE" }).then(loadMessages);
      });
      group.appendChild(el("div", { class: "msg-item" }, [
        el("div", { class: "msg-head" }, [
          el("span", { class: "msg-name" }, [document.createTextNode(m.name), m.at > seenAt ? el("span", { class: "msg-new", text: "New" }) : null]),
          el("span", { class: "msg-when", text: when })]),
        m.topic ? el("span", { class: "msg-topic", text: m.topic }) : null,
        el("p", { class: "msg-body", text: m.message }),
        el("span", { class: "msg-reply", text: m.reply }),
        el("div", { class: "msg-actions" }, [answer, del])
      ]));
    });
    msgList.appendChild(group);
  }
  // Check again when Sam comes back to the page.
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && !editorView.hidden) loadMessages();
  });

  // "06:00" ... "22:00" every 15 minutes
  var TIME_OPTIONS = [];
  for (var m = 6 * 60; m <= 22 * 60; m += 15) {
    TIME_OPTIONS.push(String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"));
  }
  function minutes(hhmm) { var p = hhmm.split(":"); return +p[0] * 60 + +p[1]; }
  function dayShort(k) { return S.DAYS[DAY_KEYS.indexOf(k)].short; }
  function daysText(days) {
    var names = days.slice().sort(function (a, b) { return DAY_KEYS.indexOf(a) - DAY_KEYS.indexOf(b); }).map(dayShort);
    return names.length < 2 ? names.join("") : names.slice(0, -1).join(", ") + " & " + names[names.length - 1];
  }

  // ---------- schedules: the one running now + the next one ----------
  // Each schedule: { key: "2026-12", label, start, early, open, entries }
  var scheds = [];
  var viewIdx = 0;
  var todayYMD = "";

  function toEntries(classes) {
    var list = [], byKey = {};
    (classes || []).forEach(function (c) {
      if (knownNames.indexOf(c.name) === -1) knownNames.push(c.name);
      var key = c.pkg ? "p:" + c.pkg : c.name + "|" + c.time;
      if (!byKey[key]) {
        byKey[key] = { id: nextId++, name: c.name, time: c.time, days: [], len: c.len || 60, price: c.price != null ? c.price : "", per: c.per || "month", sale: c.sale || null };
        var e = byKey[key];
        if (!c.per && S.isDropIn(c.name)) {
          // older saves: known by its name, with its price often in the "Sale" box
          e.per = "class";
          if (e.price === "" && e.sale) { e.price = e.sale.price; e.sale = null; }
          if (Number(e.price) === Number($("price-dropin").value)) e.price = "";
        }
        list.push(byKey[key]);
      }
      if (byKey[key].days.indexOf(c.day) === -1) byKey[key].days.push(c.day);
    });
    return list;
  }
  function toClasses(list) {
    var out = [];
    list.forEach(function (e) {
      e.days.forEach(function (d) {
        var c = { day: d, time: e.time, name: e.name, pkg: "p" + e.id };
        if (e.len && e.len !== 60) c.len = e.len;
        if (e.price !== "" && e.price != null) c.price = Number(e.price);
        c.per = e.per || "month";
        if (e.sale && e.sale.price !== "" && e.sale.price != null) c.sale = e.sale;
        out.push(c);
      });
    });
    return out;
  }
  function nextMonthKey(key) {
    var p = key.split("-").map(Number);
    var d = new Date(Date.UTC(p[0], p[1], 1));
    return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0");
  }
  function labelOf(key) {
    var p = key.split("-").map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, 1)).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  }
  function nameOf(x) { return x.label.split(" ")[0]; }
  function shortDate(ymd) { return ymd ? S.formatDate(ymd, { month: "short", day: "numeric" }) : ""; }

  // Status of the upcoming schedule, in plain words.
  function upcomingStatus(x) {
    if (!x.entries.length) return { tag: "Draft", text: "Add " + nameOf(x) + "'s classes, then set the dates below." };
    if (!x.early) return { tag: "Draft", text: "Only you can see it. Set the early registration date to announce it on the website." };
    if (todayYMD < x.early) return { tag: "Ready", text: "Announces on the website " + shortDate(x.early) + " (early registration for current students). General registration opens " + shortDate(x.open || x.early) + ". Replaces the current schedule " + shortDate(x.start) + "." };
    if (todayYMD < (x.open || x.early)) return { tag: "Early reg", text: "Live as \u201ccoming up\u201d: early registration for current students. General registration opens " + shortDate(x.open) + ". Replaces the current schedule " + shortDate(x.start) + "." };
    return { tag: "Open", text: "Live as \u201ccoming up\u201d: general registration is open. Replaces the current schedule " + shortDate(x.start) + "." };
  }

  function dateField(label, value, hint, onChange) {
    var input = el("input", { type: "date", class: "sheet-input" });
    input.value = value || "";
    input.addEventListener("change", function () { onChange(input.value); markDirty("Changed " + nameOf(scheds[viewIdx]) + " dates"); });
    return el("label", { class: "sched-date" }, [el("span", { class: "sheet-label", text: label }), input, el("span", { class: "hint", text: hint })]);
  }

  function renderMonthBar() {
    var bar = $("month-bar");
    bar.textContent = "";
    scheds.forEach(function (x, i) {
      var tag = i === 0 ? "Now" : upcomingStatus(x).tag;
      var b = el("button", { type: "button", "aria-pressed": String(i === viewIdx) }, [
        document.createTextNode(nameOf(x) + " "), el("span", { class: "month-tag " + tag.toLowerCase().replace(/\s+/g, "-"), text: tag })
      ]);
      b.addEventListener("click", function () { showSched(i); });
      bar.appendChild(b);
    });

    var card = $("publish-card");
    card.textContent = "";
    var x = scheds[viewIdx];
    card.hidden = viewIdx === 0;
    if (viewIdx > 0) {
      var st = upcomingStatus(x);
      card.className = "publish-card" + (st.tag === "Early reg" || st.tag === "Open" ? " is-live" : "");
      card.appendChild(el("p", null, [el("strong", { text: nameOf(x) + " schedule · " }), document.createTextNode(st.text)]));
      if (!x.entries.length && scheds[0].entries.length) {
        var copyBtn = el("button", { type: "button", class: "btn btn-small btn-ghost", text: "Copy " + nameOf(scheds[0]) + "'s classes" });
        copyBtn.addEventListener("click", function () {
          scheds[0].entries.forEach(function (e) { x.entries.push({ id: nextId++, name: e.name, time: e.time, days: e.days.slice(), len: e.len, price: e.price, per: e.per, sale: null }); });
          markDirty("Copied " + nameOf(scheds[0]) + "'s classes to " + nameOf(x));
        });
        card.appendChild(el("div", { class: "publish-actions" }, [copyBtn]));
      }
      card.appendChild(el("div", { class: "sched-dates" }, [
        dateField("Early registration", x.early, "Current students. The announcement shows from this day.", function (v) { x.early = v; }),
        dateField("General registration", x.open, "New students can sign up from this day.", function (v) { x.open = v; }),
        dateField("Schedule starts", x.start, "Replaces " + nameOf(scheds[0]) + " on this day.", function (v) { x.start = v; })
      ]));
    }
    $("admin-sub").textContent = (viewIdx === 0 ? "Running now" : "Upcoming") + " · Tap a class to change it.";
  }

  function showSched(i) {
    viewIdx = i;
    entries = scheds[i].entries;
    undoBtn.hidden = true;
    undoState = null;
    render();
  }

  function fillEditor(data) {
    var latest = (data.schedules || []).filter(function (x) { return x.classes.length; }).pop() || data;
    $("note").value = data.note || "";
    var prices = S.pricesOf(data);
    $("price-twice").value = prices.twice;
    $("price-once").value = prices.once;
    $("price-registration").value = prices.registration;
    $("price-dropin").value = prices.dropin = S.dropInPrice({ prices: data.prices, classes: latest.classes });
    $("price-intro").value = prices.intro;
    extras = prices.extras.map(function (x) { return { name: x.name, price: x.price, unit: x.unit }; });
    off = (data.off || []).slice();

    knownNames = KNOWN_NAMES.slice();
    off.forEach(function (n) { if (knownNames.indexOf(n) === -1) knownNames.push(n); });
    todayYMD = data.today || S.localDateKey();
    var list = data.schedules && data.schedules.length ? data.schedules
      : [{ key: (data.monthKey || todayYMD.slice(0, 7)), label: data.month, start: "2000-01-01", classes: data.classes || [] }];
    scheds = list.map(function (x) {
      return { key: x.key, label: x.label || labelOf(x.key), start: x.start, early: x.early || "", open: x.open || "", closed: (x.closed || []).slice(), entries: toEntries(x.classes) };
    });
    if (scheds.length < 2) {
      // a fresh draft for next month, starting on the 1st
      var nk = nextMonthKey(scheds[0].key);
      scheds.push({ key: nk, label: labelOf(nk), start: nk + "-01", early: "", open: "", closed: [], entries: [] });
    }
    if (viewIdx >= scheds.length) viewIdx = 0;
    entries = scheds[viewIdx].entries;
    events = (data.events || []).map(function (e) {
      return { id: nextId++, type: e.type, title: e.title, date: e.date, time: e.time || "", price: e.price != null ? e.price : "", description: e.description || "", image: e.image || "" };
    });
    dirty = false;
    changes = [];
    drawExtras();
    render();
    setMsg("The website is up to date.", "");
    drawChanges();
  }

  // ---- overlap check: same day, starts less than an hour apart ----
  function findConflicts(list) {
    var slots = [];
    list.forEach(function (e) { e.days.forEach(function (d) { slots.push({ id: e.id, name: e.name, day: d, time: e.time, len: e.len || 60 }); }); });
    var out = [];
    for (var i = 0; i < slots.length; i++) {
      for (var j = i + 1; j < slots.length; j++) {
        var a = slots[i], b = slots[j];
        if (a.day !== b.day || a.id === b.id) continue;
        var as = minutes(a.time), bs = minutes(b.time);
        if (as + a.len <= bs || bs + b.len <= as) continue;
        var same = a.name === b.name && a.time === b.time;
        out.push({ a: a, b: b, same: same,
          text: dayShort(a.day) + ": " + a.name + " " + S.formatTime(a.time) +
            (same ? " is listed twice" : " overlaps " + b.name + " " + S.formatTime(b.time)) });
      }
    }
    return out;
  }
  // Plain-language warnings for one entry, with matching days combined:
  // "Overlaps Pole Level 1 & 2 at 11:00 AM on Mon & Wed"
  function conflictsFor(id, conflicts) {
    var groups = {};
    var order = [];
    conflicts.forEach(function (c) {
      if (c.a.id !== id && c.b.id !== id) return;
      var other = c.a.id === id ? c.b : c.a;
      var key = (c.same ? "same|" : "") + other.name + "|" + other.time;
      if (!groups[key]) { groups[key] = { same: c.same, name: other.name, time: other.time, days: [] }; order.push(key); }
      if (groups[key].days.indexOf(other.day) === -1) groups[key].days.push(other.day);
    });
    return order.map(function (k) {
      var g = groups[k];
      return g.same ? "Listed twice on " + daysText(g.days) :
        "Overlaps " + g.name + " at " + S.formatTime(g.time) + " on " + daysText(g.days);
    });
  }

  // ---- the list ----
  function render() {
    var conflicts = findConflicts(entries);
    listEl.textContent = "";
    if (!entries.length) {
      listEl.appendChild(el("p", { class: "ed-empty", text: "No classes yet. Tap “+ Add a class” to start." }));
    }
    var cats = S.CATEGORIES;
    cats.forEach(function (cat) {
      var mine = entries.filter(function (e) { return S.categoryOf(e.name) === cat.key; })
        .sort(function (a, b) {
          return a.name.localeCompare(b.name) ||
            DAY_KEYS.indexOf(a.days.slice().sort(function (x, y) { return DAY_KEYS.indexOf(x) - DAY_KEYS.indexOf(y); })[0]) -
            DAY_KEYS.indexOf(b.days.slice().sort(function (x, y) { return DAY_KEYS.indexOf(x) - DAY_KEYS.indexOf(y); })[0]) ||
            (a.time < b.time ? -1 : 1);
        });
      if (!mine.length) return;
      var group = el("div", { class: "ed-group" });
      mine.forEach(function (e) {
        var warns = conflictsFor(e.id, conflicts);
        var text = [el("span", { class: "ed-name", text: e.name }),
          el("span", { class: "ed-when", text: daysText(e.days) + " · " + S.formatTime(e.time) + extrasText(e) })];
        if (isOff(e.name)) text.push(el("span", { class: "off-tag", text: "Currently unavailable" }));
        if (warns.length) text.push(el("span", { class: "ed-warn", text: warns[0] + (warns.length > 1 ? " (+" + (warns.length - 1) + " more)" : "") }));
        var item = el("button", { type: "button", class: "ed-item" + (warns.length ? " has-conflict" : ""), "data-cat": cat.key }, [
          el("span", { class: "ed-bar" }),
          el("span", { class: "ed-text" }, text),
          el("span", { class: "ed-chev", text: "›" })
        ]);
        item.addEventListener("click", function () { openSheet(e); });
        group.appendChild(item);
      });
      listEl.appendChild(el("h2", { class: "ed-group-title", "data-cat": cat.key, text: cat.label }));
      listEl.appendChild(group);
    });

    conflictsEl.textContent = "";
    conflictsEl.hidden = !conflicts.length;
    if (conflicts.length) {
      conflictsEl.appendChild(el("strong", { text: conflicts.length === 1 ? "1 time conflict" : conflicts.length + " time conflicts" }));
      var ul = el("ul");
      conflicts.forEach(function (c) { ul.appendChild(el("li", { text: c.text })); });
      conflictsEl.appendChild(ul);
    }
    renderMonthBar();
    renderEvents();
    drawOffers();
    return conflicts;
  }
  var refresh = render;

  // ---- the edit sheet ----
  var nameChips = $("name-chips");
  var dayChips = $("day-chips");
  var customName = $("custom-name");
  var timeSelect = $("time-select");
  var sheetWarn = $("sheet-warn");
  var sheetError = $("sheet-error");

  function chip(label, pressed, cat) {
    var b = el("button", { type: "button", class: "chip", "aria-pressed": String(pressed) });
    if (cat) { b.setAttribute("data-cat", cat); b.appendChild(el("span", { class: "chip-dot" })); }
    b.appendChild(document.createTextNode(label));
    return b;
  }

  function draftName() {
    return editing.name === OTHER ? customName.value.trim() : editing.name;
  }

  function drawSheet() {
    nameChips.textContent = "";
    // Once a class is picked, show only that one, so the rest fits on the screen.
    var picked = editing.name && !editing.picking;
    (picked ? [editing.name] : knownNames.concat([OTHER])).forEach(function (n) {
      var b = chip(n === OTHER ? "Other…" : n, editing.name === n, n === OTHER ? "" : S.categoryOf(n));
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(editing.name === n));
      b.addEventListener("click", function () {
        editing.name = n; editing.picking = false;
        if (editing.kind !== "other") editing.kind = S.isDropIn(n) ? "class" : "month";
        drawSheet();
        if (n === OTHER) customName.focus();
      });
      nameChips.appendChild(b);
    });
    if (picked) {
      var change = el("button", { type: "button", class: "link-btn chip-link", text: "Change" });
      change.addEventListener("click", function () { editing.picking = true; drawSheet(); });
      nameChips.appendChild(change);
    }
    customName.hidden = editing.name !== OTHER || !!editing.picking;

    dayChips.textContent = "";
    S.DAYS.forEach(function (d) {
      var on = editing.days.indexOf(d.key) !== -1;
      var b = chip(d.short, on);
      b.setAttribute("aria-label", d.long);
      b.addEventListener("click", function () {
        var i = editing.days.indexOf(d.key);
        if (i === -1) editing.days.push(d.key); else editing.days.splice(i, 1);
        drawSheet();
      });
      dayChips.appendChild(b);
    });
    drawTimes();
    drawMore();
    updateSheetWarn();
  }

  function updateSheetWarn() {
    var name = draftName();
    var time = timeSelect.value;
    sheetWarn.hidden = true;
    drawPreview();
    if (!name || !time || !editing.days.length) return;
    var draft = { id: "draft", name: name, time: time, days: editing.days, len: editing.len || 60 };
    var others = entries.filter(function (e) { return e.id !== editing.id; });
    var msgs = conflictsFor("draft", findConflicts(others.concat([draft])));
    if (msgs.length) {
      sheetWarn.hidden = false;
      sheetWarn.textContent = "Heads up: " + msgs.join(". ") + ".";
    }
  }

  // Short summary of a class's extras for the list: " · 1.5 hrs · $85 · Sale $50"
  function extrasText(e) {
    var bits = [];
    var len = S.lengthText(e.len);
    if (len) bits.push(len);
    if (e.price !== "" && e.price != null) bits.push("$" + e.price + (e.per === "class" ? " per class" : "/mo"));
    else if (e.per === "class") bits.push("Drop-in");
    if (e.sale) bits.push("Sale $" + e.sale.price + (e.sale.label ? " (" + e.sale.label + ")" : ""));
    return bits.length ? " · " + bits.join(" · ") : "";
  }

  // Times the studio already uses are one tap; any other time is in the list.
  function drawTimes() {
    var holder = $("time-chips");
    holder.textContent = "";
    usedTimes.forEach(function (t) {
      var b = chip(S.formatTime(t), !editing.otherTime && timeSelect.value === t);
      b.addEventListener("click", function () { editing.otherTime = false; timeSelect.value = t; drawTimes(); updateSheetWarn(); });
      holder.appendChild(b);
    });
    var other = chip("Another time", !!editing.otherTime);
    other.addEventListener("click", function () { editing.otherTime = true; drawTimes(); timeSelect.focus(); });
    holder.appendChild(other);
    timeSelect.hidden = !editing.otherTime;
  }

  // The price and sale parts of the class panel
  function currentPrices() {
    var p = {};
    PRICE_KEYS.forEach(function (k) { var v = $("price-" + k).value.trim(); if (/^\d{1,4}$/.test(v)) p[k] = Number(v); });
    return S.pricesOf({ prices: p });
  }
  function drawMore() {
    var prices = currentPrices();
    var holder = $("price-chips");
    holder.textContent = "";
    var twice = editing.days.length !== 1;
    [["month", "$" + (twice ? prices.twice : prices.once) + " a month"], ["class", "Drop-in, $" + prices.dropin + " a class"], ["other", "Different price"]].forEach(function (o) {
      var b = chip(o[1], editing.kind === o[0]);
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(editing.kind === o[0]));
      b.addEventListener("click", function () { editing.kind = o[0]; drawMore(); updateSheetWarn(); if (o[0] === "other") $("pkg-price").focus(); });
      holder.appendChild(b);
    });
    $("other-price").hidden = editing.kind !== "other";
    var units = $("unit-chips");
    units.textContent = "";
    [["month", "a month"], ["class", "a class"]].forEach(function (o) {
      var b = chip(o[1], editing.per === o[0]);
      b.addEventListener("click", function () { editing.per = o[0]; drawMore(); updateSheetWarn(); });
      units.appendChild(b);
    });
    var lens = $("len-chips");
    lens.textContent = "";
    [[60, "1 hr"], [90, "1.5 hrs"], [120, "2 hrs"]].forEach(function (o) {
      var b = chip(o[1], (editing.len || 60) === o[0]);
      b.addEventListener("click", function () { editing.len = o[0]; drawMore(); updateSheetWarn(); });
      lens.appendChild(b);
    });
    var sum = [];
    if ($("sale-price").value) sum.push("sale $" + $("sale-price").value);
    if ((editing.len || 60) !== 60) sum.push(S.lengthText(editing.len));
    $("more-sum").textContent = sum.join(", ");
  }
  ["pkg-price", "sale-price", "sale-label", "sale-until"].forEach(function (id) {
    $(id).addEventListener("input", function () { drawMore(); drawPreview(); });
  });

  // What the panel's fields add up to, as one class entry
  function draftEntry() {
    var pp = $("pkg-price").value.trim(), sp = $("sale-price").value.trim();
    var sale = sp ? { price: Number(sp) } : null;
    if (sale && $("sale-label").value.trim()) sale.label = $("sale-label").value.trim();
    if (sale && $("sale-until").value) sale.until = $("sale-until").value;
    return { id: editing.id, name: draftName(), time: timeSelect.value, days: editing.days.slice(), len: editing.len || 60,
      price: editing.kind === "other" && pp !== "" ? Number(pp) : "", per: editing.kind === "other" ? editing.per : editing.kind, sale: sale };
  }

  // The class exactly as visitors will read it on the schedule
  function drawPreview() {
    var box = $("class-preview"), e = draftEntry();
    box.textContent = "";
    $("preview-h").textContent = viewIdx === 0 ? "On the website" : "On the website in " + nameOf(scheds[viewIdx]);
    var need = [!e.name && "a class", !e.days.length && "the days", !e.time && "a time",
      editing.kind === "other" && e.price === "" && "a price"].filter(Boolean);
    if (need.length) {
      box.appendChild(el("p", { class: "hint", text: "Still needed: " + need.join(", ") + "." }));
      return;
    }
    var p = S.packagesOf(toClasses([Object.assign({}, e, { id: 0 })]), { prices: currentPrices() }).list[0];
    var closed = isOff(e.name);
    box.appendChild(el("div", { class: "preview-row", "data-cat": S.categoryOf(e.name) }, [
      el("time", { text: S.formatTime(e.time) }),
      el("span", null, [el("strong", { text: e.name }),
        closed ? el("span", { class: "off-tag", text: "Currently unavailable" })
          : el("span", { text: daysText(e.days) + " · " + S.priceText(p) })])
    ]));
    if (closed) box.appendChild(el("p", { class: "hint", text: "This class is turned off. Turn it on in Classes." }));
  }

  // ---- other prices ----
  function drawExtras() {
    var holder = $("extra-prices");
    holder.textContent = "";
    extras.forEach(function (x, i) {
      var name = el("input", { type: "text", maxlength: "40", placeholder: "Name, e.g. Private class", "aria-label": "Name of this price" });
      var price = el("input", { type: "number", min: "0", max: "9999", inputmode: "numeric", "aria-label": "Price in dollars" });
      var unit = el("select", { "aria-label": "What the price is for" }, ["once", "class", "month"].map(function (u) { return el("option", { value: u, text: S.UNIT_TEXT[u] }); }));
      var del = el("button", { type: "button", class: "msg-del", text: "Remove" });
      name.value = x.name; price.value = x.price; unit.value = x.unit;
      name.addEventListener("input", function () { x.name = name.value; markDirty("Changed prices"); });
      price.addEventListener("input", function () { x.price = price.value.trim(); price.classList.remove("has-error"); markDirty("Changed prices"); });
      unit.addEventListener("change", function () { x.unit = unit.value; markDirty("Changed prices"); });
      del.addEventListener("click", function () { extras.splice(i, 1); drawExtras(); markDirty("Changed prices"); });
      holder.appendChild(el("div", { class: "extra-price" }, [name, el("div", { class: "extra-row" }, [el("span", { class: "money" }, [el("span", { text: "$" }), price]), unit, del])]));
    });
  }
  $("add-price").addEventListener("click", function () {
    extras.push({ name: "", price: "", unit: "once" });
    drawExtras();
    $("extra-prices").lastChild.querySelector("input").focus();
  });
  PRICE_KEYS.forEach(function (k) { $("price-" + k).addEventListener("input", function () { this.classList.remove("has-error"); markDirty("Changed prices"); }); });

  // ---- classes you offer: on / off ----
  function isOff(name) { return S.isOff({ off: off }, name); }
  function drawOffers() {
    var holder = $("offer-list");
    var had = document.activeElement && document.activeElement.getAttribute("data-offer");
    holder.textContent = "";
    // Same rule as the Classes page: the coming schedule once it's out, else this month's.
    var next = scheds[1], newest = next && next.entries.length && next.early && todayYMD >= next.early ? 1 : 0;
    var offered = scheds[newest].entries.map(function (e) { return S.nameKey(e.name); });
    S.CATEGORIES.forEach(function (cat) {
      var mine = knownNames.filter(function (n) { return S.categoryOf(n) === cat.key; });
      if (!mine.length) return;
      var group = el("div", { class: "ed-group" });
      mine.forEach(function (n) {
        var on = !isOff(n), listed = offered.indexOf(S.nameKey(n)) !== -1;
        var row = el("button", { type: "button", class: "ed-item offer", "data-cat": cat.key, "data-offer": n }, [
          el("span", { class: "ed-bar" }),
          el("span", { class: "ed-text" }, [el("span", { class: "ed-name", text: n }),
            el("span", { class: "ed-when", text: !listed ? "Not on the schedule" : on ? "Available" : "Currently unavailable" })]),
          listed ? el("span", { class: "switch", "aria-hidden": "true" }) : el("span", { class: "offer-add", text: "+ Add" })
        ]);
        if (listed) {
          row.setAttribute("role", "switch");
          row.setAttribute("aria-checked", String(on));
        }
        row.addEventListener("click", function () {
          if (!listed) {
            off = off.filter(function (x) { return S.nameKey(x) !== S.nameKey(n); });
            showTab("schedule"); showSched(newest); openSheet(null, n);
            return;
          }
          if (on) off.push(n); else off = off.filter(function (x) { return S.nameKey(x) !== S.nameKey(n); });
          markDirty(n + (on ? " turned off" : " turned on"), n + (on ? " turned on" : " turned off"));
        });
        group.appendChild(row);
        if (had === n) setTimeout(function () { row.focus(); }, 0);
      });
      holder.appendChild(el("h2", { class: "ed-group-title", "data-cat": cat.key, text: cat.label }));
      holder.appendChild(group);
    });
  }

  // ---- tabs ----
  function showTab(k) {
    document.querySelectorAll("#ed-tabs [data-tab]").forEach(function (b) {
      var on = b.getAttribute("data-tab") === k;
      b.setAttribute("aria-selected", String(on));
      $("panel-" + b.getAttribute("data-tab")).hidden = !on;
    });
    if (k === "messages") markSeen();
    window.scrollTo(0, 0);
  }
  $("ed-tabs").addEventListener("click", function (e) {
    var b = e.target.closest("[data-tab]");
    if (b) showTab(b.getAttribute("data-tab"));
  });

  // Closed days for the schedule being viewed (in Note & prices)
  function drawClosed() {
    var x = scheds[viewIdx];
    $("closed-label").firstChild.textContent = "Closed in " + nameOf(x) + " ";
    var holder = $("closed-chips");
    holder.textContent = "";
    S.DAYS.forEach(function (d) {
      var on = (x.closed || []).indexOf(d.key) !== -1;
      var b = chip(d.short, on);
      b.addEventListener("click", function () {
        x.closed = x.closed || [];
        var i = x.closed.indexOf(d.key);
        if (i === -1) x.closed.push(d.key); else x.closed.splice(i, 1);
        markDirty("Changed closed days in " + nameOf(x));
        drawClosed();
      });
      holder.appendChild(b);
    });
  }

  function openSheet(entry, name) {
    editing = entry ? { id: entry.id, name: entry.name, time: entry.time, days: entry.days.slice(), len: entry.len || 60, price: entry.price, per: entry.per || "month", sale: entry.sale ? Object.assign({}, entry.sale) : null }
                    : { id: null, name: name || "", time: "", days: [], len: 60, price: "", per: S.isDropIn(name) ? "class" : "month", sale: null };
    editing.kind = editing.price !== "" && editing.price != null ? "other" : editing.per;
    $("pkg-price").value = editing.price != null ? editing.price : "";
    $("sale-price").value = editing.sale ? editing.sale.price : "";
    $("sale-label").value = editing.sale && editing.sale.label || "";
    $("sale-until").value = editing.sale && editing.sale.until || "";
    // closed unless this class already has extras
    $("more-opts").open = !!(editing.len !== 60 || editing.sale);
    if (editing.name && knownNames.indexOf(editing.name) === -1) { customName.value = editing.name; editing.name = OTHER; }
    else customName.value = "";
    $("sheet-title").textContent = (entry ? "Change class in " : "Add a class to ") + nameOf(scheds[viewIdx]);
    $("sheet-delete").hidden = !entry;
    sheetError.textContent = "";

    timeSelect.textContent = "";
    timeSelect.appendChild(el("option", { value: "", text: "Pick a time" }));
    var times = TIME_OPTIONS.slice();
    if (editing.time && times.indexOf(editing.time) === -1) { times.push(editing.time); times.sort(); }
    times.forEach(function (t) { timeSelect.appendChild(el("option", { value: t, text: S.formatTime(t) })); });
    timeSelect.value = editing.time || "";

    usedTimes = [];
    scheds.forEach(function (x) { x.entries.forEach(function (e) { if (usedTimes.indexOf(e.time) === -1) usedTimes.push(e.time); }); });
    usedTimes = usedTimes.sort().slice(0, 11);
    editing.otherTime = !usedTimes.length || !!(editing.time && usedTimes.indexOf(editing.time) === -1);

    drawSheet();
    sheet.showModal();
    sheet.querySelector(".sheet-inner").scrollTop = 0;
  }

  timeSelect.addEventListener("change", updateSheetWarn);
  customName.addEventListener("input", updateSheetWarn);
  $("sheet-cancel").addEventListener("click", function () { sheet.close(); });
  // tap the dark area around the sheet to close it
  [sheet, settingsSheet].forEach(function (d) {
    d.addEventListener("click", function (e) { if (e.target === d) d.close(); });
  });

  $("class-form").addEventListener("submit", function (e) {
    var saved = draftEntry(), name = saved.name;
    var pp = $("pkg-price").value.trim(), sp = $("sale-price").value.trim();
    var bad = function (v) { return v && !/^\d{1,4}$/.test(v); };
    var missing = !name ? "Pick a class." : !saved.days.length ? "Pick at least one day." : !saved.time ? "Pick a time." :
      editing.kind === "other" && !pp ? "Type the price." :
      bad(sp) || editing.kind === "other" && bad(pp) ? "Prices must be whole dollars, like 85." : "";
    if (missing) { e.preventDefault(); sheetError.textContent = missing; return; }
    var isNew = !saved.id;
    if (isNew) saved.id = nextId++;
    var i = entries.findIndex(function (x) { return x.id === saved.id; });
    if (i === -1) entries.push(saved); else entries[i] = saved;
    if (knownNames.indexOf(name) === -1) knownNames.push(name);
    markDirty((isNew ? "Added " : "Changed ") + name + " in " + nameOf(scheds[viewIdx]));
  });

  $("sheet-delete").addEventListener("click", function () {
    var i = entries.findIndex(function (x) { return x.id === editing.id; });
    if (i === -1) return;
    var removed = entries.splice(i, 1)[0];
    sheet.close();
    markDirty("Removed " + removed.name + " from " + nameOf(scheds[viewIdx]));
    undoState = { entry: removed, index: i };
    setMsg("Class removed.", "warn");
    undoBtn.hidden = false;
    clearTimeout(undoTimer);
    undoTimer = setTimeout(function () { undoBtn.hidden = true; undoState = null; }, 10000);
  });
  undoBtn.addEventListener("click", function () {
    if (!undoState) return;
    if (undoState.restore) undoState.restore();
    else entries.splice(undoState.index, 0, undoState.entry);
    undoState = null;
    undoBtn.hidden = true;
    changes.pop(); // the "Removed ..." line
    dirty = changes.length > 0;
    render();
    showChangeCount();
  });

  $("add-class").addEventListener("click", function () { openSheet(null); });

  // ---- month & prices sheet ----
  $("open-settings").addEventListener("click", function () { drawClosed(); settingsSheet.showModal(); });
  $("note").addEventListener("input", function () { markDirty("Changed the note on the schedule"); });

  // ---------- events ----------
  var events = [];
  var eventList = $("event-admin-list");
  var eventSheet = $("event-sheet");
  var editingEvent = null;

  function renderEvents() {
    eventList.textContent = "";
    var today = S.localDateKey();
    var sorted = events.slice().sort(function (a, b) { return (a.date + a.time).localeCompare(b.date + b.time); });
    if (!sorted.length) {
      eventList.appendChild(el("p", { class: "ed-empty", text: "No events yet. Tap “+ Add an event” to post a workshop, recital, drop-in or party." }));
      return;
    }
    var group = el("div", { class: "ed-group" });
    sorted.forEach(function (e) {
      var type = S.eventType(e.type);
      var past = e.date < today;
      var when = S.formatDate(e.date, { weekday: "short", month: "short", day: "numeric" }) + (e.time ? " · " + S.formatTime(e.time) : "");
      var item = el("button", { type: "button", class: "ed-item" + (past ? " is-past" : ""), "data-cat": type.cat }, [
        el("span", { class: "ed-bar" }),
        el("span", { class: "ed-text" }, [
          el("span", { class: "ed-name", text: e.title }),
          el("span", { class: "ed-when", text: type.label + " · " + when + (past ? " · past" : "") +
            (e.image ? " · flyer" : "") })
        ]),
        el("span", { class: "ed-chev", text: "›" })
      ]);
      item.addEventListener("click", function () { openEventSheet(e); });
      group.appendChild(item);
    });
    eventList.appendChild(group);
  }

  function drawTypeChips() {
    var holder = $("etype-chips");
    holder.textContent = "";
    S.EVENT_TYPES.forEach(function (t) {
      var on = editingEvent.type === t.key;
      var b = chip(t.label, on, t.cat);
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(on));
      b.addEventListener("click", function () { editingEvent.type = t.key; drawTypeChips(); });
      holder.appendChild(b);
    });
  }

  function openEventSheet(e) {
    editingEvent = e ? Object.assign({}, e) : { id: null, type: "workshop", title: "", date: "", time: "", price: "", description: "", image: "" };
    $("event-title-h").textContent = e ? "Change event" : "New event";
    $("event-delete").hidden = !e;
    $("event-error").textContent = "";
    $("ev-title").value = editingEvent.title;
    $("ev-date").value = editingEvent.date;
    $("ev-date").min = e ? "" : S.localDateKey();
    syncDateHint();
    var t = $("ev-time");
    t.textContent = "";
    t.appendChild(el("option", { value: "", text: "No set time" }));
    TIME_OPTIONS.forEach(function (x) { t.appendChild(el("option", { value: x, text: S.formatTime(x) })); });
    if (editingEvent.time && TIME_OPTIONS.indexOf(editingEvent.time) === -1) t.appendChild(el("option", { value: editingEvent.time, text: S.formatTime(editingEvent.time) }));
    t.value = editingEvent.time;
    $("ev-price").value = editingEvent.price;
    $("ev-desc").value = editingEvent.description;
    $("ev-image-file").value = "";
    $("ev-image-status").textContent = "";
    showFlyer(editingEvent.image);
    drawTypeChips();
    eventSheet.showModal();
    eventSheet.querySelector(".sheet-inner").scrollTop = 0;
  }

  // ---- flyer image: shrink in the browser, then upload ----
  var uploading = false;
  function showFlyer(url) {
    var img = $("ev-image-preview");
    img.hidden = !url;
    if (url) img.src = url; else img.removeAttribute("src");
    $("ev-image-remove").hidden = !url;
    $("ev-image-label").textContent = url ? "Change flyer" : "Add a flyer";
  }
  // Longest side 1600px, JPEG ~85%: a phone photo becomes ~200-400 KB.
  function shrinkImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
        var c = document.createElement("canvas");
        c.width = Math.round(img.naturalWidth * scale);
        c.height = Math.round(img.naturalHeight * scale);
        var ctx = c.getContext("2d");
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { b ? resolve(b) : reject(new Error("shrink failed")); }, "image/jpeg", 0.85);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("That file isn't a photo this browser can read.")); };
      img.src = url;
    });
  }
  $("ev-image-file").addEventListener("change", function () {
    var file = this.files && this.files[0];
    if (!file) return;
    var status = $("ev-image-status");
    if (!/^image\//.test(file.type) && !/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name)) {
      status.textContent = "Please pick a photo or image file.";
      return;
    }
    uploading = true;
    status.textContent = "Uploading flyer…";
    shrinkImage(file)
      .then(function (blob) {
        return fetch("/api/media", { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: blob });
      })
      .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, status: r.status, body: b }; }); })
      .then(function (res) {
        if (res.status === 401) throw new Error("You've been logged out. Log in again, then add the flyer.");
        if (!res.ok) throw new Error(res.body.error || "Couldn't upload the flyer.");
        editingEvent.image = res.body.url;
        showFlyer(res.body.url);
        status.textContent = "Flyer added. Tap Done, then Publish.";
      })
      .catch(function (err) { status.textContent = err.message || "Couldn't upload the flyer. Try again."; })
      .then(function () { uploading = false; });
  });
  $("ev-image-remove").addEventListener("click", function () {
    editingEvent.image = "";
    showFlyer("");
    $("ev-image-status").textContent = "Flyer removed.";
  });

  // iPhone date boxes show nothing until a date is picked; show a hint instead.
  function syncDateHint() {
    $("ev-date").closest(".date-wrap").classList.toggle("is-empty", !$("ev-date").value);
  }
  $("ev-date").addEventListener("input", syncDateHint);
  $("ev-date").addEventListener("change", syncDateHint);

  $("add-event").addEventListener("click", function () { openEventSheet(null); });
  $("event-cancel").addEventListener("click", function () { eventSheet.close(); });
  eventSheet.addEventListener("click", function (e) { if (e.target === eventSheet) eventSheet.close(); });

  $("event-form").addEventListener("submit", function (ev) {
    var title = $("ev-title").value.trim();
    var date = $("ev-date").value;
    var price = $("ev-price").value.trim();
    var missing = uploading ? "Wait for the flyer to finish uploading." :
      !title ? "Give the event a name." : !date ? "Pick a date." :
      (price && !/^\d{1,4}$/.test(price)) ? "Price must be whole dollars, like 25." : "";
    if (missing) { ev.preventDefault(); $("event-error").textContent = missing; return; }
    var saved = { id: editingEvent.id || nextId++, type: editingEvent.type, title: title, date: date,
      time: $("ev-time").value, price: price === "" ? "" : Number(price), description: $("ev-desc").value.trim(),
      image: editingEvent.image || "" };
    var i = events.findIndex(function (x) { return x.id === saved.id; });
    if (i === -1) events.push(saved); else events[i] = saved;
    markDirty((i === -1 ? "Added " : "Changed ") + title);
  });

  $("event-delete").addEventListener("click", function () {
    var i = events.findIndex(function (x) { return x.id === editingEvent.id; });
    if (i === -1) return;
    var removed = events.splice(i, 1)[0];
    eventSheet.close();
    markDirty("Removed " + removed.title);
    setMsg("Event removed.", "warn");
    undoState = { restore: function () { events.splice(i, 0, removed); } };
    undoBtn.hidden = false;
    clearTimeout(undoTimer);
    undoTimer = setTimeout(function () { undoBtn.hidden = true; undoState = null; }, 10000);
  });

  // Every edit adds a plain line to the "not on the website yet" list.
  // `undoes` is the line this edit cancels out (turning a class back on).
  function markDirty(what, undoes) {
    if (undoes && changes.indexOf(undoes) !== -1) changes.splice(changes.indexOf(undoes), 1);
    else if (changes.indexOf(what) === -1) changes.push(what);
    dirty = changes.length > 0;
    undoBtn.hidden = true;
    undoState = null;
    render();
    showChangeCount();
  }
  function showChangeCount() {
    if (dirty) setMsg(changes.length === 1 ? "1 change isn't on the website yet." : changes.length + " changes aren't on the website yet.", "warn");
    else setMsg("The website is up to date.", "");
    drawChanges();
  }
  var changeList = $("change-list"), seeChanges = $("see-changes");
  function drawChanges() {
    saveBtn.disabled = !dirty;
    seeChanges.hidden = !dirty;
    if (!dirty) toggleChanges(false);
    changeList.textContent = "";
    changes.forEach(function (c) { changeList.appendChild(el("li", { text: c })); });
  }
  function toggleChanges(open) {
    changeList.hidden = !open;
    seeChanges.setAttribute("aria-expanded", String(open));
    seeChanges.textContent = open ? "Hide" : "See them";
  }
  seeChanges.addEventListener("click", function () { toggleChanges(changeList.hidden); });

  function setMsg(text, kind) {
    saveMsg.textContent = text;
    saveMsg.className = kind || "";
  }

  // Show a price that needs fixing.
  function reveal(node) { showTab("prices"); node.focus(); }

  function collect() {
    var problem = null;
    var prices = {};
    PRICE_KEYS.forEach(function (k) {
      var input = $("price-" + k);
      var v = input.value.trim();
      input.classList.remove("has-error");
      if (v === "") return;
      if (!/^\d{1,4}$/.test(v)) { input.classList.add("has-error"); problem = problem || input; return; }
      prices[k] = Number(v);
    });
    // A row left completely empty is ignored.
    var rows = $("extra-prices").children;
    prices.extras = [];
    extras.forEach(function (x, i) {
      var name = x.name.trim(), price = String(x.price).trim();
      if (!name && !price) return;
      var inputs = rows[i].querySelectorAll("input");
      inputs[0].classList.toggle("has-error", !name);
      inputs[1].classList.toggle("has-error", !/^\d{1,4}$/.test(price));
      if (!name || !/^\d{1,4}$/.test(price)) { problem = problem || (name ? inputs[1] : inputs[0]); return; }
      prices.extras.push({ name: name, price: Number(price), unit: x.unit });
    });
    var evs = events.map(function (e) {
      var o = { type: e.type, title: e.title, date: e.date };
      if (e.time) o.time = e.time;
      if (e.price !== "" && e.price != null) o.price = Number(e.price);
      if (e.description) o.description = e.description;
      if (e.image) o.image = e.image;
      return o;
    });
    // An upcoming schedule with no classes yet isn't saved.
    var out = scheds.filter(function (x, i) { return i === 0 || x.entries.length; }).map(function (x) {
      var o = { key: x.key, start: x.start, classes: toClasses(x.entries) };
      if (x.early) o.early = x.early;
      if (x.open) o.open = x.open;
      if (x.closed && x.closed.length) o.closed = x.closed;
      return o;
    });
    return { problem: problem, data: { note: $("note").value, prices: prices, off: off, events: evs, schedules: out },
      // what the social media image uses: the schedule being viewed
      view: { month: scheds[viewIdx].label, classes: toClasses(entries.filter(function (e) { return !isOff(e.name); })), prices: prices, closed: scheds[viewIdx].closed || [] } };
  }

  saveBtn.addEventListener("click", function () {
    var result = collect();
    if (result.problem) {
      setMsg("Each price needs a name and a whole dollar amount.", "error");
      reveal(result.problem);
      return;
    }
    var conflicts = refresh();
    if (conflicts.length && !confirm("Some classes overlap:\n\n" +
        conflicts.map(function (c) { return "• " + c.text; }).join("\n") + "\n\nSave anyway?")) {
      return;
    }
    undoBtn.hidden = true;
    saveBtn.disabled = true;
    setMsg("Saving…", "");
    fetch("/api/schedule", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(result.data)
    })
      .then(function (r) { return r.json().then(function (b) { return { status: r.status, ok: r.ok, body: b }; }); })
      .then(function (res) {
        if (res.status === 401) { showLogin(); throw new Error(res.body.error); }
        if (!res.ok) throw new Error(res.body.error || "Couldn't save.");
        fillEditor(res.body);
        setMsg(publishedText(), "ok");
      })
      .catch(function (err) { setMsg(err.message || "Couldn't save. Check your connection.", "error"); })
      .then(function () { saveBtn.disabled = !dirty; });
  });
  // Next month's schedule can be saved long before visitors see it. Say so.
  function publishedText() {
    var x = scheds[viewIdx];
    if (viewIdx === 0) return "Published. It's on the website now.";
    var tag = upcomingStatus(x).tag;
    if (tag === "Draft") return "Saved. " + nameOf(x) + " stays private until you set an early registration date.";
    if (tag === "Ready") return "Saved. Visitors see " + nameOf(x) + " from " + shortDate(x.early) + ".";
    return "Published. It's on the website now.";
  }

  // ---------- social media image ----------
  var flyerMsg = $("flyer-msg");
  var flyerResult = $("flyer-result");
  var flyerImg = $("flyer-img");
  var flyerShare = $("flyer-share");
  var flyerDownload = $("flyer-download");
  var flyerBlob = null;
  var flyerUrl = null;

  document.querySelectorAll("[data-flyer]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var result = collect();
      if (result.problem) {
        flyerMsg.textContent = "Each price needs a name and a whole dollar amount.";
        reveal(result.problem);
        return;
      }
      var format = btn.getAttribute("data-flyer");
      flyerMsg.textContent = "Making your image…";
      window.SPSFlyer.render(result.view, format).then(function (canvas) {
        canvas.toBlob(function (blob) {
          flyerBlob = blob;
          if (flyerUrl) URL.revokeObjectURL(flyerUrl);
          flyerUrl = URL.createObjectURL(blob);
          var name = "sams-studio-" + (result.view.month || "schedule").toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-" + format + ".png";
          flyerImg.src = flyerUrl;
          flyerImg.className = format;
          flyerDownload.href = flyerUrl;
          flyerDownload.setAttribute("download", name);
          flyerDownload.dataset.name = name;
          var file = new File([blob], name, { type: "image/png" });
          flyerShare.hidden = !(navigator.canShare && navigator.canShare({ files: [file] }));
          flyerResult.hidden = false;
          flyerMsg.textContent = "";
          flyerResult.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }, "image/png");
      }).catch(function () {
        flyerMsg.textContent = "Couldn't make the image. Try again.";
      });
    });
  });

  // On phones this opens the share sheet (Instagram, Facebook, Messages, Save image…)
  flyerShare.addEventListener("click", function () {
    if (!flyerBlob) return;
    var file = new File([flyerBlob], flyerDownload.dataset.name || "schedule.png", { type: "image/png" });
    navigator.share({ files: [file] }).catch(function () { /* cancelled */ });
  });

  window.addEventListener("beforeunload", function (e) {
    if (dirty) { e.preventDefault(); e.returnValue = ""; }
  });
})();
