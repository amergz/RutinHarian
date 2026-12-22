/* =========================================================
   habits.js — activity cards for the Today tab
   Three views of the same data: grid, week, month
   ========================================================= */

const Habits = (() => {

  const VIEW_KEY    = "routineFast.habitView";
  const VIEWS       = ["grid", "week", "month"];
  const TONES       = ["teal", "coral", "green", "amber", "violet", "rose"];
  const DAY_NAMES   = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const WEEK_PAGES  = 3;
  const GRID_MONTHS = 6;  const PERIOD_NAME = { day: "Daily", week: "Weekly", month: "Monthly", year: "Yearly" };
  const PERIOD_NOW  = { day: "", week: " this week", month: " this month", year: " this year" };

  /* Week page each card was left on, so a re-render does not jump back */
  const weekPage = {};
  /* Same for the grid, as a distance from its right (newest) edge */
  const gridBack = {};

  /* ---------- View preference ---------- */
  function getView() {
    const v = localStorage.getItem(VIEW_KEY);
    return VIEWS.includes(v) ? v : "week";
  }
  function setView(v) {
    if (VIEWS.includes(v)) localStorage.setItem(VIEW_KEY, v);
  }

  /* ---------- Colour per activity ----------
     Stored on the activity so deleting one never recolours the rest. */
  function ensureTones(state) {
    let changed = false;
    state.activities.forEach(a => {
      if (TONES.includes(a.tone)) return;
      const used = TONES.map(t => state.activities.filter(x => x.tone === t).length);
      a.tone = TONES[used.indexOf(Math.min(...used))];
      changed = true;
    });
    return changed;
  }

  /* ---------- Dates ---------- */
  function addDays(date, n) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + n);
  }
  function mondayOf(date) {
    return addDays(date, -((date.getDay() + 6) % 7));
  }
  function longDate(date) {
    return date.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  }

  /* ---------- One activity on one day ---------- */
  function dayInfo(state, a, date) {
    const key     = Storage.todayKey(date);
    const today   = Storage.todayKey();
    const isDay   = a.targetPeriod === "day";
    const logged  = (state.dailyLog[key] || {})[a.id];
    const info = {
      key, date,
      isToday:   key === today,
      isFuture:  key > today,
      scheduled: !isDay || a.schedule === "everyday" || (a.days || []).includes(date.getDay()),
      target: a.targetValue || 1,
      value: 0, ratio: 0, done: false
    };

    if (isDay) {
      if (info.isToday) {
        info.value = Storage.getProgressValue(state, a, date);
      } else {
        const snap = Storage.getActivitySnapshot(state, a.id, key);
        if (snap && snap.targetPeriod === "day") info.target = snap.targetValue || 1;
        info.value = logged != null ? logged : Storage.getProgressValue(state, a, date);
      }
      info.ratio = Math.min(1, info.value / info.target);
      info.done  = info.value >= info.target;
    } else if (logged) {
      /* Longer goals log a running total, so the day counts only if the total grew */
      info.value = logged - previousTotal(state, a, date);
      info.done  = info.value > 0;
      info.ratio = info.done ? 1 : 0;
    }

    info.running = info.isToday && !!state.activeActivity && state.activeActivity.activityId === a.id;
    info.timed   = info.isToday && !!a.autoTimer && !Activities.getProgress(state, a).done;

    info.editable =!info.isFuture &&
      (info.isToday || (isDay && (info.scheduled || info.value > 0)));
    return info;
  }

  function previousTotal(state, a, date) {
    const bucket = Storage.periodKeyForDate(a.targetPeriod, date);
    for (let d = addDays(date, -1);
         Storage.periodKeyForDate(a.targetPeriod, d) === bucket;
         d = addDays(d, -1)) {
      const v = (state.dailyLog[Storage.todayKey(d)] || {})[a.id];
      if (v != null) return v;
    }
    return 0;
  }

  /* Write a past or present day without rewriting the target it was logged against */
  function setDayValue(state, a, date, value) {
    const key  = Storage.todayKey(date);
    const snap = Storage.getActivitySnapshot(state, a.id, key);
    Storage.setProgress(state, a, value, date);
    if (snap && key !== Storage.todayKey()) state.activitySnapshots[key][a.id] = snap;
    Storage.saveState(state);
  }

  /* ---------- Labels ---------- */
  function periodLabel(a) {
    if (a.targetPeriod === "day" && a.schedule === "selectedDays") {
      const n = (a.days || []).length;
      return n + (n === 1 ? " day a week" : " days a week");
    }
    return PERIOD_NAME[a.targetPeriod] || "Daily";
  }

  function statusLabel(state, a, today) {
    const p = Activities.getProgress(state, a);
    if (a.targetPeriod === "day" && !today.scheduled && !p.current) return "Rest day";
    if (a.trackingType === "checklist") {
      if (p.done) return "Completed";
      return a.targetPeriod === "day" ? "Due today" : "Due" + PERIOD_NOW[a.targetPeriod];
    }
    /* The target only: how far along it is shows in the ring */
    const split = a.trackingType === "duration" && a.sessions > 1;
    const value = split ? p.target / a.sessions : p.target;
    const unit = Activities.unitLabel(a);
    const one  = value === 1 && ["minutes", "hours", "times"].includes(unit);
    return value + " " + (one ? unit.slice(0, -1) : unit) + (split ? " × " + a.sessions : "");
  }

  function dayLabel(a, info) {
    const what = !info.scheduled && !info.value ? "not scheduled"
      : info.done ? "completed"
      : info.value > 0 ? info.value + " of " + info.target + " done"
      : "not done";
    const tap = info.running ? ", timer running, tap to finish"
      : info.timed ? ", tap to start timer" : "";
    return a.name + ", " + longDate(info.date) + ", " + what + tap;
  }

  /* ---------- Pieces ---------- */
  const CHECK = '<path class="ring-check" d="M12.5 18.5l4 4 7.5-8.5"/>';

  const PLAY  = '<path class="ring-mark" d="M15 12.5v11l8.5-5.5z"/>';
  const STOP  = '<rect class="ring-mark" x="13" y="13" width="10" height="10" rx="2"/>';

  /* Grid view has one ring per card, so it also says what a tap does */
  function todayMark(a, info) {
    if (info.running || info.done || info.timed) return "";
    if (a.trackingType === "checklist") return CHECK;
    const amount = a.trackingType === "duration" && a.sessions > 1
      ? Activities.stepsDone(a, info.value) : Math.round(info.value * 10) / 10;
    const text = amount > 0 ? String(amount) : "+";
    return '<text class="ring-text" x="18" y="18" dy=".35em" text-anchor="middle">' + text + '</text>';
  }

  function ringSvg(info, mark) {
    const arc = info.ratio > 0 && !info.done
      ? '<circle class="ring-arc" cx="18" cy="18" r="15" pathLength="100" stroke-dasharray="' +
        Math.round(info.ratio * 100) + ' 100" transform="rotate(-90 18 18)"/>'
      : "";
    return '<svg class="ring" viewBox="0 0 36 36" aria-hidden="true">' +
      '<circle class="ring-base" cx="18" cy="18" r="15"/>' + arc +
      (info.running ? STOP : info.done ? CHECK : info.timed ? PLAY : "") + (mark || "") + '</svg>';
  }

  function stateClass(info) {
    return (info.done ? " done" : info.value > 0 ? " partial" : "") +
      (info.isToday ? " today" : "") +
      (info.scheduled || info.value > 0 ? "" : " off");
  }

  /* A tappable day, or plain text when there is nothing to record */
  function dayCell(a, info, cls, inner, focusable) {
    const label = escapeHtml(dayLabel(a, info));
    if (!info.editable) {
      return '<span class="' + cls + stateClass(info) + (info.isFuture ? " future" : "") + '">' +
        inner + (info.isFuture ? "" : '<span class="sr-only">' + label + '</span>') + '</span>';
    }
    return '<button type="button" class="' + cls + stateClass(info) + '" data-day="' + info.key +
      '" data-fk="' + a.id + ":" + info.key + '" aria-label="' + label + '"' +
      (focusable === false ? ' tabindex="-1"' : "") + '>' + inner + '</button>';
  }

  /* ---------- Week ---------- */
  function weekBody(state, a) {
    const thisMonday = mondayOf(new Date());
    const current = weekPage[a.id] == null ? WEEK_PAGES - 1 : weekPage[a.id];
    let pages = "", dots = "";

    for (let p = 0; p < WEEK_PAGES; p++) {
      const back = WEEK_PAGES - 1 - p;
      const monday = addDays(thisMonday, -7 * back);
      const cells = DAY_NAMES.map((name, i) => {
        const info = dayInfo(state, a, addDays(monday, i));
        /* No circle on days that have nothing to do */
        const empty = info.isFuture || (!info.scheduled && !info.value && !info.isToday);
        const mark = empty ?'<span class="ring"></span>' : ringSvg(info);
        return dayCell(a, info, "week-day", mark + '<span class="week-name">' + name + '</span>', p === current);
      }).join("");
      const title = back === 0 ? "This week" : back === 1 ? "Last week" : back + " weeks ago";
      pages += '<div class="week-page" role="group" aria-label="' + title + '">' + cells + '</div>';
      dots  += '<button type="button" class="week-dot' + (p === current ? " active" : "") +
        '" data-week="' + p + '" data-fk="' + a.id + ':w' + p + '" aria-label="' + title + '"' +
        (p === current ? ' aria-current="true"' : "") + '></button>';
    }
    return '<div class="week-scroller">' + pages + '</div><div class="week-dots">' + dots + '</div>';
  }

  function goToWeek(card, page, smooth) {
    const sc = card.querySelector(".week-scroller");
    if (sc) sc.scrollTo({ left: page * sc.clientWidth, behavior: smooth ? "smooth" : "instant" });
  }

  function markWeek(card, page) {
    weekPage[card.dataset.id] = page;
    card.querySelectorAll(".week-dot").forEach((d, i) => {
      d.classList.toggle("active", i === page);
      if (i === page) d.setAttribute("aria-current", "true");
      else d.removeAttribute("aria-current");
    });
    card.querySelectorAll(".week-page").forEach((pg, i) =>
      pg.querySelectorAll("button").forEach(b => { b.tabIndex = i === page ? 0 : -1; }));
  }

  /* Call once the card is in the document: scroll positions need a layout */
  function mount(card) {
    const heat = card.querySelector(".heat-scroller");
    if (heat) mountGrid(card, heat);
    const sc = card.querySelector(".week-scroller");
    if (!sc) return;
    const saved = weekPage[card.dataset.id];
    goToWeek(card, saved == null ? WEEK_PAGES - 1 : saved, false);
    sc.addEventListener("scroll", () => {
      if (!sc.clientWidth) return;
      const page = Math.round(sc.scrollLeft / sc.clientWidth);
      if (page !== weekPage[card.dataset.id]) markWeek(card, page);
    }, { passive: true });
  }

  /* ---------- Month ---------- */
  function monthBody(state, a, month) {
    const year = month.getFullYear(), m = month.getMonth();
    const lead = (new Date(year, m, 1).getDay() + 6) % 7;
    const count = new Date(year, m + 1, 0).getDate();
    let done = 0, cells = "";

    for (let i = 0; i < lead; i++) cells += "<span></span>";
    for (let d = 1; d <= count; d++) {
      const info = dayInfo(state, a, new Date(year, m, d));
      if (info.done) done++;
      cells += dayCell(a, info, "month-day", '<span class="month-num">' + d + '</span>');
    }
    return '<div class="month-grid">' +
      DAY_NAMES.map(n => '<span class="month-name">' + n + '</span>').join("") + cells +
      '</div><p class="view-note">' + done + (done === 1 ? " day" : " days") + ' completed</p>';
  }

  /* ---------- Grid ---------- */
  function gridBody(state, a) {
    const now = new Date();
    const createdKey = Storage.todayKey(new Date(a.createdAt || 0));
    let done = 0, months = "";

    for (let back = GRID_MONTHS - 1; back >= 0; back--) {
      const first = new Date(now.getFullYear(), now.getMonth() - back, 1);
      const count = back ? new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate() : now.getDate();
      /* Rows are weekdays, so the first day starts on its own row */
      let cells = "";
      for (let d = 1; d <= count; d++) {
        const info = dayInfo(state, a, new Date(first.getFullYear(), first.getMonth(), d));
        if (info.done) done++;
        const level = info.done ? "l4" : info.ratio > 0 ? "l" + Math.ceil(info.ratio * 3)
          : info.key < createdKey || !info.scheduled ? "none" : "l0";
        const row = d === 1 ? ' style="grid-row:' + ((first.getDay() + 6) % 7 + 1) + '"' : "";
        cells += '<i class="' + level + (info.isToday ? " today" : "") + '"' + row + '></i>';
      }
      months += '<div class="heat-month"><span class="heat-name">' +
        first.toLocaleDateString("en-GB", { month: "short" }).slice(0, 3) +
        '</span><div class="heat">' + cells + '</div></div>';
    }
    const label = "Last " + GRID_MONTHS + " months: " + done + (done === 1 ? " day" : " days") + " completed";
    return '<div class="heat-wrap">' +
        '<div class="heat-days" aria-hidden="true">' +
          DAY_NAMES.map(n => '<span>' + n[0] + '</span>').join("") + '</div>' +
        '<div class="heat-main">' +
          '<div class="heat-scroller" tabindex="0" role="group" aria-label="' + label + '" data-fk="' + a.id +
            ':grid"><div class="heat-months" aria-hidden="true">' + months + '</div></div>' +
          '<div class="heat-track" aria-hidden="true"><div class="heat-thumb"></div></div>' +
        '</div>' +
      '</div>';
  }

  function mountGrid(card, sc) {
    const thumb = card.querySelector(".heat-thumb");
    const sync = () => {
      if (!sc.clientWidth) return;
      thumb.style.width = Math.min(100, sc.clientWidth / sc.scrollWidth * 100) + "%";
      thumb.style.left  = sc.scrollLeft / sc.scrollWidth * 100 + "%";
    };
    sc.scrollLeft = sc.scrollWidth - sc.clientWidth - (gridBack[card.dataset.id] || 0);
    sync();
    sc.addEventListener("scroll", () => {
      if (!sc.clientWidth) return;
      gridBack[card.dataset.id] = sc.scrollWidth - sc.clientWidth - sc.scrollLeft;
      sync();
    }, { passive: true });
  }

  /* ---------- Card ---------- */
  function renderCard(state, a, view, month) {
    const today = dayInfo(state, a, new Date());
    const running = state.activeActivity && state.activeActivity.activityId === a.id;

    const card = document.createElement("article");
    card.className = "card activity-card habit in-" + view + " tone-" + a.tone + (running ? " is-active" : "");
    card.dataset.id = a.id;
    card.innerHTML =
      '<div class="habit-top">' +
        '<div class="habit-icon" aria-hidden="true">' + escapeHtml(a.icon) + '</div>' +
        '<div class="habit-meta">' +
          '<h2 class="activity-name">' + escapeHtml(a.name) + '</h2>' +
          (a.sub ? '<p class="habit-sub">' + escapeHtml(a.sub) + '</p>' : "") +
          '<div class="habit-chips">' +
            '<span class="habit-chip period">' + periodLabel(a) + '</span>' +
            '<span class="habit-chip">' + escapeHtml(statusLabel(state, a, today)) + '</span>' +
          '</div>' +
        '</div>' +
        '<button type="button" class="habit-more" data-action="menu" data-fk="' + a.id +
          ':menu" aria-label="Options for ' + escapeHtml(a.name) + '"><span aria-hidden="true">⋯</span></button>' +
        (view === "grid" ? dayCell(a, today, "habit-today", ringSvg(today, todayMark(a, today))) : "") +
      '</div>';

    if (running) card.appendChild(Activities.renderActiveBlock(state, a));

    const body = document.createElement("div");
    body.className = "habit-body view-" + view;
    body.innerHTML = view === "grid" ? gridBody(state, a)
      : view === "month" ? monthBody(state, a, month)
      : weekBody(state, a);
    card.appendChild(body);
    return card;
  }

  function renderPausedCard(state, a) {
    const card = document.createElement("article");
    card.className = "card activity-card habit paused tone-" + a.tone;
    card.dataset.id = a.id;
    card.innerHTML =
      '<div class="habit-top">' +
        '<div class="habit-icon" aria-hidden="true">' + escapeHtml(a.icon) + '</div>' +
        '<div class="habit-meta">' +
          '<h2 class="activity-name">' + escapeHtml(a.name) + '</h2>' +
          '<div class="habit-chips"><span class="habit-chip">Paused</span></div>' +
        '</div>' +
        '<button type="button" class="btn btn-ghost" data-action="reactivate" aria-label="Reactivate ' +
          escapeHtml(a.name) + '">Reactivate</button>' +
      '</div>';
    if (state.activeActivity && state.activeActivity.activityId === a.id) {
      card.appendChild(Activities.renderActiveBlock(state, a));
    }
    return card;
  }

  function escapeHtml(str) {
    return String(str || "").replace(/[&<>"']/g, c =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  }

  return {
    getView, setView, ensureTones, dayInfo, setDayValue, longDate,
    renderCard, renderPausedCard, mount, goToWeek, markWeek, escapeHtml
  };
})();
