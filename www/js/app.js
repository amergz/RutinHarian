/* =========================================================
   app.js — orchestration layer
   Calendar.refresh() now reads from Storage (no arg)
   + Week preview ref added
   ========================================================= */

(function () {
  "use strict";
  if (window.__RF_BOOTED__) return;
  window.__RF_BOOTED__ = true;

  let state = Storage.loadState();
  let achvQueue = [];
  let activityTickHandle = null;

  function firstOfMonth() {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  }

  const uiPrefs = {
    month: firstOfMonth(),  /* month shown in the Month view */
    showOff: false          /* activities not scheduled today */
  };

  const els = {
    navButtons:    document.querySelectorAll(".nav-btn"),
    panels:        document.querySelectorAll(".tab-panel"),
    appGreeting:   document.getElementById("app-greeting"),
    todayDate:     document.getElementById("today-date"),
    dailyProgress: document.getElementById("daily-progress"),
    streakValue:   document.getElementById("streak-value"),
    activityList:  document.getElementById("activity-list"),
    emptyState:    document.getElementById("empty-state"),
    addBtn:        document.getElementById("add-activity-btn"),
    emptyAddBtn:   document.getElementById("empty-add-btn"),
    dailyBar:      document.getElementById("daily-bar"),
    viewButtons:   document.querySelectorAll(".view-btn"),
    monthNav:      document.getElementById("month-nav"),
    monthNavLabel: document.getElementById("month-nav-label"),
    fastingIdle:   document.getElementById("fasting-idle"),
    fastingActive: document.getElementById("fasting-active"),
    fastingHistory:document.getElementById("fasting-history"),
    fastingGraph:  document.getElementById("fasting-graph-wrap"),
    fastingMini:   document.getElementById("fasting-mini"),
    fastingToggle: document.getElementById("fasting-toggle"),
    openFastingBtn:document.getElementById("open-fasting-btn"),
    calendar: {
      prev:        document.getElementById("cal-prev"),
      next:        document.getElementById("cal-next"),
      monthLabel:  document.getElementById("cal-month-label"),
      todayBtn:    document.getElementById("cal-today"),
      grid:        document.getElementById("cal-grid"),
      detail:      document.getElementById("cal-detail"),
      collapse:    document.getElementById("cal-collapse"),
      collapsible: document.getElementById("cal-collapsible"),
      weekPreview: document.getElementById("cal-week-preview")
    },
    progressBody: document.getElementById("progress-body"),
    profileBody:  document.getElementById("profile-body")
  };

  /* ---------- Font size ---------- */
  function applyFontSize(size) {
    size = size || "medium";
    document.documentElement.setAttribute("data-font-size", size);
    document.body.classList.remove("font-small", "font-medium", "font-large", "font-xlarge");
    document.body.classList.add("font-" + size);
  }
  function loadFontSize() {
    const s = Storage.loadState();
    const size = (s.settings && s.settings.fontSize) || "medium";
    applyFontSize(size);
  }

  /* ---------- Navigation ---------- */
  function switchTab(name) {
    els.navButtons.forEach(function (b) {
      const active = b.dataset.tab === name;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", active ? "true" : "false");
    });
    els.panels.forEach(function (p) {
      p.classList.toggle("active", p.id === "tab-" + name);
    });

    /* Other tabs save on their own, so reload before showing Today again */
    if (name === "today") refresh();
    if (name === "progress" && typeof Progress !== "undefined") {
      Progress.refresh();
    }
    if (name === "calendar" && typeof Calendar !== "undefined") {
      Calendar.refresh();
    }
    if (name === "profile" && typeof Profile !== "undefined") {
      Profile.refresh();
    }

    document.body.scrollTo({ top: 0 });   /* body is the scroller, not the window */
  }
  els.navButtons.forEach(function (b) {
    b.addEventListener("click", function () { switchTab(b.dataset.tab); });
  });

  /* ---------- Greeting ---------- */
  function greetingByHour(h) {
    if (h < 5)  return "Selamat malam";
    if (h < 12) return "Selamat pagi";
    if (h < 15) return "Selamat tengah hari";
    if (h < 19) return "Selamat petang";
    return "Selamat malam";
  }
  function renderAppHeader() {
    if (!els.appGreeting) return;
    const name = (state.user && state.user.name ? state.user.name : "Friend").trim();
    els.appGreeting.textContent = greetingByHour(new Date().getHours()) + ", " + name;
  }

  /* ---------- Header ---------- */
  function renderHeader() {
    const now = new Date();
    if (els.todayDate) {
      els.todayDate.textContent = now.toLocaleDateString(undefined, {
        weekday: "long", day: "numeric", month: "long"
      });
    }
    const dayGoals = Activities.getActivitiesForDate(state, now)
      .filter(function (a) { return a.targetPeriod === "day"; });
    let sum = 0;
    dayGoals.forEach(function (a) { sum += Activities.getProgress(state, a, now).percent; });
    const overall = dayGoals.length ? Math.round(sum / dayGoals.length) : 0;
    if (els.dailyProgress) els.dailyProgress.textContent = overall + "%";
    if (els.dailyBar)      els.dailyBar.style.width = overall + "%";
    if (els.streakValue)   els.streakValue.textContent = "🔥 " + (state.streak.current || 0) + " Day Streak";
  }

  /* ---------- Activities ---------- */
  function renderActivities() {
    const view = Habits.getView();
    const focusKey = document.activeElement && document.activeElement.dataset
      ? document.activeElement.dataset.fk : null;

    els.viewButtons.forEach(function (b) {
      b.setAttribute("aria-pressed", b.dataset.view === view ? "true" : "false");
    });
    els.activityList.innerHTML = "";

    const none = !state.activities.length;
    els.emptyState.hidden = !none;
    els.activityList.hidden = none;
    renderMonthNav(view === "month" && !none);
    if (none) return;

    if (Habits.ensureTones(state)) Storage.saveState(state);

    /* Today's activities first, the ones with nothing to do today behind a
       button, paused ones last, where they can be switched back on */
    const now = new Date();
    const today = [], off = [], paused = [];
    state.activities.forEach(function (a) {
      if (a.paused) { paused.push(a); return; }
      const info = Habits.dayInfo(state, a, now);
      (info.scheduled || info.value > 0 || info.running ? today : off).push(a);
    });
    const card = function (a) { return Habits.renderCard(state, a, view, uiPrefs.month); };

    /* Add every card before measuring any, or the page shrinks and loses its scroll position */
    const items = today.map(card);
    if (!today.length && off.length) {
      const p = document.createElement("p");
      p.className = "off-note";
      p.textContent = "Nothing scheduled today.";
      items.push(p);
    }
    if (off.length) {
      items.push(offToggle(off.length));
      if (uiPrefs.showOff) items.push.apply(items, off.map(card));
    }
    items.push.apply(items, paused.map(function (a) { return Habits.renderPausedCard(state, a); }));
    els.activityList.append.apply(els.activityList, items);
    els.activityList.querySelectorAll(".habit").forEach(Habits.mount);

    if (focusKey) {
      const again = els.activityList.querySelector('[data-fk="' + CSS.escape(focusKey) + '"]');
      if (again) again.focus({ preventScroll: true });
    }
  }

  function offToggle(count) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "off-toggle";
    btn.dataset.fk = "off-toggle";
    btn.setAttribute("aria-expanded", String(uiPrefs.showOff));
    btn.textContent = (uiPrefs.showOff ? "Hide " : "Show ") + count + " not scheduled today";
    btn.addEventListener("click", function () {
      uiPrefs.showOff = !uiPrefs.showOff;
      renderActivities();
    });
    return btn;
  }

  function renderMonthNav(visible) {
    els.monthNav.hidden = !visible;
    if (!visible) return;
    const now = new Date();
    els.monthNavLabel.textContent = uiPrefs.month.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
    els.monthNav.querySelector('[data-month="1"]').disabled =
      uiPrefs.month.getFullYear() === now.getFullYear() && uiPrefs.month.getMonth() === now.getMonth();
  }

  els.viewButtons.forEach(function (b) {
    b.addEventListener("click", function () {
      Habits.setView(b.dataset.view);
      uiPrefs.month = firstOfMonth();
      renderActivities();
    });
  });

  els.monthNav.addEventListener("click", function (e) {
    const btn = e.target.closest("[data-month]");
    if (!btn) return;
    const m = uiPrefs.month;
    uiPrefs.month = new Date(m.getFullYear(), m.getMonth() + Number(btn.dataset.month), 1);
    renderActivities();
  });

  els.activityList.addEventListener("click", function (e) {
    const btn = e.target.closest("button");
    const card = e.target.closest(".habit");
    if (!btn || !card) return;

    if (btn.dataset.week) {
      Habits.goToWeek(card, Number(btn.dataset.week), true);
      return;
    }

    state = Storage.loadState();
    const activity = Activities.getById(state, card.dataset.id);
    if (!activity) { refresh(); return; }

    if (btn.dataset.day) tapDay(activity, btn.dataset.day);
    else if (btn.dataset.action === "reactivate") {
      resumeActivity(activity.id);
    }
    else if (btn.dataset.action === "menu") openActivityMenu(activity);
    else if (btn.dataset.action === "active-options") openSessionMenu(activity);
    else if (btn.dataset.action === "active-finish") {
      Activities.finishActivityTimer(state, "add");
      refresh();
    }
  });

  function runAction(id, action) {
    state = Storage.loadState();
    const activity = Activities.getById(state, id);
    if (activity) Activities.handleAction(state, activity, action);
    refresh();
  }

  /* Today: one tap adds a step. Finished or earlier days open the editor,
     so a stray tap never wipes a recorded amount. */
  function tapDay(activity, key) {
    const p = key.split("-").map(Number);
    const date = new Date(p[0], p[1] - 1, p[2]);
    const info = Habits.dayInfo(state, activity, date);

    if (activity.trackingType === "checklist") {
      if (info.isToday) { runAction(activity.id, "toggle"); return; }
      Habits.setDayValue(state, activity, date, info.done ? 0 : info.target);
      refresh();
      return;
    }
    if (info.running) {
      Activities.finishActivityTimer(state, "add");
      refresh();
      return;
    }
    if (info.isToday && !Activities.getProgress(state, activity).done) {
      /* A goal split into times fills its ring by one time per tap */
      runAction(activity.id, activity.autoTimer ? "start"
        : Activities.getSteps(activity).count > 1 ? "step" : "add");
      return;
    }
    openDayEditor(activity, date);
  }

  function openDayEditor(activity, date) {
    const info = Habits.dayInfo(state, activity, date);
    const isDay = activity.targetPeriod === "day";
    const value = isDay ? info.value : Storage.getProgressValue(state, activity, date);
    const unit = Habits.escapeHtml(Activities.unitLabel(activity));

    function save(v) {
      state = Storage.loadState();
      const a = Activities.getById(state, activity.id);
      if (a) {
        if (info.isToday) {
          Activities.addActivityProgress(state, a.id, v - Storage.getProgressValue(state, a, date), date);
        } else {
          Habits.setDayValue(state, a, date, Math.max(0, Math.min(info.target, v)));
        }
      }
      refresh();
    }

    Sheet.open({
      title: Habits.escapeHtml(activity.name),
      body: [
        '<p class="confirm-text">' + (isDay ? Habits.longDate(date) : "Total this " + activity.targetPeriod) + '</p>',
        '<label class="field"><span>Progress (' + unit + '), target ' + info.target + '</span>',
        '  <input id="day-value" type="number" inputmode="decimal" min="0" max="' + info.target +
          '" step="any" value="' + value + '">',
        '</label>',
        '<p class="setup-error" id="day-error" role="alert" hidden>Enter a number, 0 or more.</p>'
      ].join(""),
      actions: [
        value >= info.target
          ? { label: "Clear", kind: "ghost", onClick: function () { save(0); } }
          : { label: "Mark done", kind: "ghost", onClick: function () { save(info.target); } },
        { label: "Save", kind: "primary", onClick: function () {
          const input = document.getElementById("day-value");
          const v = input.value === "" ? NaN : Number(input.value);
          if (isNaN(v) || v < 0) {
            document.getElementById("day-error").hidden = false;
            input.focus();
            return false;
          }
          save(v);
        }}
      ]
    });
  }

  function openActivityMenu(activity) {
    const done = Activities.getProgress(state, activity).done;
    const running = state.activeActivity && state.activeActivity.activityId === activity.id;
    const items = [];

    if (activity.trackingType === "checklist") {
      items.push({ icon: "✓", label: done ? "Mark as not done" : "Mark complete",
        onClick: function () { runAction(activity.id, "toggle"); } });
    } else {
      if (!done) {
        const step = activity.trackingType === "duration" && activity.targetUnit !== "hours" ? 5 : 1;
        if (activity.trackingType === "duration" && !running) {
          items.push({ icon: "▶", label: "Start timer",
            onClick: function () { runAction(activity.id, "start"); } });
        }
        items.push({ icon: "＋", label: "Add " + step + " " + Habits.escapeHtml(Activities.unitLabel(activity)),
          onClick: function () { runAction(activity.id, "add"); } });
      }
      items.push({ icon: "🔢", label: "Set progress",
        onClick: function () { openDayEditor(activity, new Date()); } });
    }
    items.push({ icon: "✏️", label: "Edit activity", onClick: function () { editActivity(activity); } });

    Sheet.openOptions({ title: Habits.escapeHtml(activity.name), items: items });
  }

  function editActivity(activity) {
    const wasPaused = !!activity.paused;
    ActivityModal.open(state, activity, function () {
      state = Storage.loadState();
      const a = Activities.getById(state, activity.id);
      if (a) {
        Storage.snapshotActivity(state, a);
        Storage.saveState(state);
      }
      syncActivityReminder(state, a);
      if (a && a.paused && !wasPaused) onActivityPaused(a);
      refresh();
    });
  }

  /* Save a running timer first, or it would keep running out of sight */
  function onActivityPaused(a) {
    if (state.activeActivity && state.activeActivity.activityId === a.id) {
      Activities.finishActivityTimer(state, "add");
    }
    showActionToast(a.icon + " " + a.name + " paused", "Undo", function () { resumeActivity(a.id); });
  }

  function resumeActivity(id) {
    state = Storage.loadState();
    const a = Activities.getById(state, id);
    if (!a) return;
    Activities.pauseActivity(state, id, false);
    refresh();
    showActionToast(a.icon + " " + a.name + " resumed");
  }

  /* ---------- Action toast (message and optional Undo) ---------- */
  let actionToastTimer = null;
  function showActionToast(message, actionLabel, onAction) {
    let host = document.getElementById("action-toast");
    if (!host) {
      host = document.createElement("div");
      host.id = "action-toast";
      host.className = "action-toast";
      host.setAttribute("role", "status");
      document.body.appendChild(host);
    }
    host.innerHTML = '<span class="action-toast-msg"></span>' +
      (actionLabel ? '<button class="action-toast-btn"></button>' : "");
    host.querySelector(".action-toast-msg").textContent = message;
    const hide = function () { host.classList.remove("show"); };
    if (actionLabel) {
      const b = host.querySelector(".action-toast-btn");
      b.textContent = actionLabel;
      b.addEventListener("click", function () { hide(); onAction(); });
    }
    requestAnimationFrame(function () { host.classList.add("show"); });
    clearTimeout(actionToastTimer);
    actionToastTimer = setTimeout(hide, actionLabel ? 6000 : 2600);
  }

  function openSessionMenu(activity) {
    Sheet.openOptions({
      title: "Session Options",
      items: [
        { icon: "✏️", label: "Edit Activity", onClick: function () { editActivity(activity); } },
        { icon: "⚙️", label: "Adjust Session", onClick: function () {
            Sheet.open({
              title: "Adjust Session",
              body: '<p class="confirm-text">The current session will continue running. Finish to add the elapsed time to progress.</p>',
              actions: [{ label: "Close", kind: "ghost" }]
            });
          }},
        { icon: "🗑️", label: "Cancel Session", kind: "danger", onClick: function () {
            Sheet.confirm({
              title: "Cancel session?",
              message: "This will discard the running timer without recording progress.",
              confirmLabel: "Cancel Session",
              cancelLabel: "Keep",
              confirmKind: "danger",
              onConfirm: function () {
                state = Storage.loadState();
                Activities.cancelActivityTimer(state);
                refresh();
              }
            });
          }}
      ]
    });
  }

  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    const sheet = document.getElementById("sheet-host");
    if (sheet.firstChild) sheet.innerHTML = "";
    else ActivityModal.close();
  });

  /* ---------- Add ---------- */
  function openAddModal() {
    ActivityModal.open(state, null, function () {
      state = Storage.loadState();
      refresh();
    });
  }
  if (els.addBtn)      els.addBtn.addEventListener("click", openAddModal);
  if (els.emptyAddBtn) els.emptyAddBtn.addEventListener("click", openAddModal);

  /* ---------- Fasting ---------- */
  function renderFasting() {
    if (typeof FastingUI === "undefined") return;
    FastingUI.init({
      idle:     els.fastingIdle,
      active:   els.fastingActive,
      history:  els.fastingHistory,
      mini:     els.fastingMini,
      toggle:   els.fastingToggle,
      graph:    els.fastingGraph
    });
    FastingUI.render(state);
    if (typeof FastingGraph !== "undefined" && els.fastingGraph) {
      FastingGraph.init(els.fastingGraph);
    }
  }
  if (els.openFastingBtn) {
    els.openFastingBtn.addEventListener("click", function () {
      if (typeof FastingUI !== "undefined") FastingUI.openPlanPicker(state, false);
    });
  }

  els.fastingToggle.addEventListener("click", function () { FastingUI.setMinimized(true); });
  els.fastingMini.addEventListener("click", function (e) {
    const b = e.target.closest("[data-fmini]");
    if (!b) return;
    if (b.dataset.fmini === "start") FastingUI.openPlanPicker(state, false);
    else FastingUI.setMinimized(false);
  });

  /* ---------- Reminder sync ---------- */
  function syncActivityReminder(state, activity) {
    if (!activity || typeof Reminders === "undefined") return;
    if (activity.reminder && activity.reminder.enabled && activity.reminder.time) {
      Reminders.upsertForActivity(state, activity.id, {
        enabled: true,
        time: activity.reminder.time,
        days: activity.schedule === "selectedDays" ? (activity.days || []) : []
      });
    } else {
      const existing = (state.reminders || []).find(function (r) {
        return r.type === "activity" && r.sourceId === activity.id;
      });
      if (existing) {
        existing.enabled = false;
        Storage.saveState(state);
      }
    }
  }

  /* ---------- Achievements ---------- */
  function checkAchievements() {
    if (typeof Achievements === "undefined") return;
    const unlocked = Achievements.checkAll(state);
    if (unlocked.length) {
      achvQueue.push.apply(achvQueue, unlocked);
      if (achvQueue.length === unlocked.length) setTimeout(showNextAchievement, 300);
    }
  }
  function showNextAchievement() {
    if (!achvQueue.length) return;
    if (achvQueue.length > 2) Achievements.showUnlockSummary(achvQueue.splice(0));
    else Achievements.showUnlockPopup(achvQueue.shift());
    const host = document.getElementById("achievement-host");
    if (!host) return;
    const observer = new MutationObserver(function () {
      if (!host.innerHTML) {
        observer.disconnect();
        setTimeout(showNextAchievement, 300);
      }
    });
    observer.observe(host, { childList: true });
  }

  /* ---------- Refresh ---------- */
  function refresh() {
    state = Storage.loadState();
    renderAppHeader();
    renderHeader();
    renderActivities();
    if (typeof Tips !== "undefined") {
      Tips.render();
      Tips.refresh(false);   /* re-downloads only if the cache is over 3h old */
    }
    renderFasting();
    if (typeof Calendar !== "undefined") Calendar.refresh();
    if (typeof Progress !== "undefined") Progress.refresh();
    if (typeof Profile !== "undefined" &&
        document.getElementById("tab-profile").classList.contains("active")) {
      Profile.refresh();
    }
    checkAchievements();
  }

  /* ---------- Activity tick ---------- */
  function startActivityTick() {
    if (activityTickHandle) return;
    activityTickHandle = setInterval(function () {
      if (!state.activeActivity) return;
      if (!document.getElementById("tab-today").classList.contains("active")) return;
      const card = els.activityList.querySelector('[data-id="' + state.activeActivity.activityId + '"]');
      if (!card) return;
      const valueEl = card.querySelector(".progress-value");
      if (!valueEl) return;
      const active = state.activeActivity;
      const ms = (Date.now() - active.startTs) + (active.accumulatedMs || 0);
      valueEl.textContent = Activities.formatHMS(ms);
    }, 1000);
  }

  /* ---------- Reminder scheduler ---------- */
  function ensureReminderScheduler(retries) {
    retries = retries == null ? 10 : retries;
    if (typeof Reminders !== "undefined" && typeof Reminders.startScheduler === "function") {
      try {
        Reminders.startScheduler();
        console.debug("[app] Reminder scheduler started");
        return true;
      } catch (e) { console.error("[app] Failed to start reminder scheduler:", e); }
    }
    if (retries > 0) setTimeout(function () { ensureReminderScheduler(retries - 1); }, 500);
    else console.error("[app] Reminder scheduler never started");
    return false;
  }

  /* ---------- Theme ---------- */
  function applyInitialTheme() {
    const s = Storage.loadState();
    const theme = (s.settings && s.settings.theme) || "dark";
    if (typeof Profile !== "undefined" && Profile.applyTheme) {
      Profile.applyTheme(theme);
    } else {
      document.body.classList.remove("light", "system");
      if (theme === "light") document.body.classList.add("light");
    }
  }

  /* ---------- Calendar collapse ---------- */
  function initCalendarCollapse() {
    const btn = els.calendar.collapse;
    const box = els.calendar.collapsible;
    if (!btn || !box) return;

    const saved = localStorage.getItem("routineFast.calCollapsed");
    if (saved === "true") {
      box.classList.add("collapsed");
      btn.setAttribute("aria-expanded", "false");
      const lbl = btn.querySelector(".cal-collapse-label");
      if (lbl) lbl.textContent = "Show calendar";
    }

    btn.addEventListener("click", function () {
      const isCollapsed = box.classList.toggle("collapsed");
      btn.setAttribute("aria-expanded", isCollapsed ? "false" : "true");
      const lbl = btn.querySelector(".cal-collapse-label");
      if (lbl) lbl.textContent = isCollapsed ? "Show calendar" : "Hide calendar";
      localStorage.setItem("routineFast.calCollapsed", isCollapsed ? "true" : "false");
      /* Refresh Calendar to update week preview visibility */
      if (typeof Calendar !== "undefined") Calendar.refresh();
    });
  }

  /* ---------- Boot diag ---------- */
  function diagnose() {
    const missing = [];
    if (typeof Storage             === "undefined") missing.push("storage.js");
    if (typeof Activities          === "undefined") missing.push("activities.js");
    if (typeof Achievements        === "undefined") missing.push("achievements.js");
    if (typeof XP                  === "undefined") missing.push("xp.js");
    if (typeof Reminders           === "undefined") missing.push("reminders.js");
    if (typeof NotificationAdapter === "undefined") missing.push("notifications.js");
    if (typeof Calendar            === "undefined") missing.push("calendar.js");
    if (typeof Progress            === "undefined") missing.push("progress.js");
    if (typeof Profile             === "undefined") missing.push("profile.js");
    if (missing.length) console.warn("[app] Missing modules:", missing.join(", "));
    else                console.debug("[app] All modules loaded");
  }

  /* ---------- Public API ---------- */
  window.App = {
    refreshFastingOnly: function () {
      state = Storage.loadState();
      renderFasting();
      if (typeof Progress !== "undefined") Progress.refresh();
      if (typeof Calendar !== "undefined") Calendar.refresh();
    },
    queueAchievements: function (list) {
      if (!Array.isArray(list) || !list.length) return;
      achvQueue.push.apply(achvQueue, list);
      setTimeout(showNextAchievement, 300);
    },
    refreshAll: function () { state = Storage.loadState(); refresh(); },
    switchTab: switchTab,
    applyFontSize: applyFontSize
  };

  /* ---------- Boot ---------- */
  function boot() {
    diagnose();
    applyInitialTheme();
    loadFontSize();

    if (typeof Calendar !== "undefined") {
      try { Calendar.init(els.calendar, state); }
      catch (e) { console.error("[app] Calendar.init failed:", e); }
    }
    if (typeof Progress !== "undefined") {
      try { Progress.init({ body: els.progressBody }); }
      catch (e) { console.error("[app] Progress.init failed:", e); }
    }
    if (typeof Profile !== "undefined") {
      try { Profile.init({ body: els.profileBody }); }
      catch (e) { console.error("[app] Profile.init failed:", e); }
    }

    initCalendarCollapse();

    if (typeof Tips !== "undefined") {
      try { Tips.init(document.getElementById("tips-card")); }
      catch (e) { console.error("[app] Tips.init failed:", e); }
    }

    if (typeof Updates !== "undefined") Updates.init(document.getElementById("update-card"));

    switchTab("today");
    startActivityTick();
    ensureReminderScheduler();

    setTimeout(checkAchievements, 500);
    /* Every minute: update the greeting, and redraw everything when the
       date changes (app left open past midnight). */
    let lastDay = new Date().toDateString();
    setInterval(function () {
      renderAppHeader();
      const today = new Date().toDateString();
      if (today !== lastDay) {
        lastDay = today;
        uiPrefs.month = firstOfMonth();
        refresh();
      }
    }, 60000);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }

})();
