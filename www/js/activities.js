/* =========================================================
   activities.js — CRUD + progress + rendering.
   Phase 2.2: active activity timer with cancel + finish.
   ========================================================= */

const Activities = (() => {

  /* ---------- CRUD ---------- */
  function createActivity(state, data) {
    const activity = normalize(data);
    activity.id = Storage.uid();
    activity.createdAt = Date.now();
    state.activities.push(activity);
    Storage.saveState(state);
    return activity;
  }

  function updateActivity(state, id, patch) {
    const idx = state.activities.findIndex(a => a.id === id);
    if (idx < 0) return null;
    const merged = { ...state.activities[idx], ...patch };
    if (patch.reminder) merged.reminder = { ...state.activities[idx].reminder, ...patch.reminder };
    state.activities[idx] = merged;
    Storage.saveState(state);
    return merged;
  }

  function deleteActivity(state, id) {
    state.activities = state.activities.filter(a => a.id !== id);
    Storage.saveState(state);
  }

  function pauseActivity(state, id, paused = true) {
    const activity = getById(state, id);
    if (!activity) return null;
    /* Remember when it was paused, so those days never count as missed */
    const today = Storage.todayKey();
    const patch = { paused, pausedSince: paused ? today : null };
    if (!paused && activity.pausedSince) {
      patch.pauses = (activity.pauses || []).concat({ from: activity.pausedSince, to: today });
    }
    return updateActivity(state, id, patch);
  }

  function getById(state, id) {
    return state.activities.find(a => a.id === id) || null;
  }

  function normalize(data) {
    return {
      name:         (data.name || "New Activity").trim(),
      icon:         data.icon || "⭐",
      sub:          data.sub  || "",
      trackingType: data.trackingType || "duration",
      targetValue:  Number(data.targetValue) || 1,
      targetUnit:   data.targetUnit || "minutes",
      customUnit:   data.customUnit || "",
      /* targetValue is the total; a duration can be split into equal sessions */
      sessions:     Math.max(1, Math.round(Number(data.sessions)) || 1),
      autoTimer:    !!data.autoTimer,
      targetPeriod: data.targetPeriod || "day",
      schedule:     data.schedule || "everyday",
      days:         Array.isArray(data.days) ? data.days : [],
      reminder:     data.reminder || { enabled: false, time: "09:00" },
      paused:       !!data.paused
    };
  }

  /* ---------- Progress ---------- */
  function addActivityProgress(state, id, amount, date = new Date()) {
    const activity = getById(state, id);
    if (!activity) return;
    const current = Storage.getProgressValue(state, activity, date);
    const next    = Math.min(activity.targetValue, Math.max(0, current + amount));
    Storage.setProgress(state, activity, next, date);
    Storage.saveState(state);

    /* XP for finishing a goal */
    if (next >= activity.targetValue && current < activity.targetValue) {
      awardForCompletion(state, activity);
    }
  }

  function awardForCompletion(state, activity) {
    const key = Storage.currentPeriodKey(activity);
    if (activity.targetPeriod === "day")       XP.awardDailyActivity(state, activity.id + ":" + key);
    else if (activity.targetPeriod === "week")  XP.awardWeeklyGoal(state, activity.id, key);
    else if (activity.targetPeriod === "month") XP.awardMonthlyGoal(state, activity.id, key);
    else if (activity.targetPeriod === "year")  XP.awardYearlyGoal(state, activity.id, key);
  }

  function getProgress(state, activity, date = new Date()) {
    const current = Storage.getProgressValue(state, activity, date);
    const target  = activity.targetValue || 1;
    const percent = Math.min(100, Math.round((current / target) * 100));
    const done    = current >= target;
    return { current, target, percent, done };
  }

  /* ---------- Scheduling ---------- */
  function isScheduledForDate(activity, date = new Date()) {
    if (activity.paused) return false;
    if (activity.targetPeriod !== "day") return true;
    if (activity.schedule === "everyday") return true;
    return activity.days.includes(date.getDay());
  }

  function getActivitiesForDate(state, date = new Date()) {
    return state.activities.filter(a => isScheduledForDate(a, date));
  }

  function unitLabel(activity) {
    if (activity.targetUnit === "custom") return activity.customUnit || "units";
    return activity.targetUnit;
  }

  /* How many separate times make up the target, and how much each one is worth */
  function getSteps(activity) {
    const total = activity.targetValue || 1;
    const count = activity.trackingType === "counter" ? total
      : activity.trackingType === "duration" ? activity.sessions || 1 : 1;
    return { count, per: total / count };
  }
  /* Whole times done; the epsilon absorbs decimals such as 0.33 hours */
  function stepsDone(activity, value) {
    return Math.floor(value / getSteps(activity).per + 1e-6);
  }

  function targetLabel(activity) {
    const unit = unitLabel(activity);
    return `${activity.targetValue} ${unit} / ${activity.targetPeriod}`;
  }

  /* ---------- Active timer ---------- */
  function startActivityTimer(state, activityId) {
    state.activeActivity = {
      activityId,
      startTs: Date.now(),
      accumulatedMs: 0
    };
    Storage.saveState(state);
  }

  function getActiveActivity(state) {
    if (!state.activeActivity) return null;
    const activity = getById(state, state.activeActivity.activityId);
    if (!activity) {
      state.activeActivity = null;
      Storage.saveState(state);
      return null;
    }
    const elapsedMs = (Date.now() - state.activeActivity.startTs)
                    + (state.activeActivity.accumulatedMs || 0);
    return { activity, elapsedMs, startTs: state.activeActivity.startTs };
  }

  function finishActivityTimer(state, mode = "add") {
    const active = state.activeActivity;
    if (!active) return null;
    const activity = getById(state, active.activityId);
    if (!activity) { state.activeActivity = null; Storage.saveState(state); return null; }

    const elapsedMs = (Date.now() - active.startTs) + (active.accumulatedMs || 0);
    const elapsedMinutes = Math.max(1, Math.round(elapsedMs / 60000));

    state.activeActivity = null;

    if (mode === "add") {
      let amount = activity.targetUnit === "hours"
        ? Math.round(elapsedMinutes / 60 * 100) / 100
        : elapsedMinutes;
      /* One run of the timer fills one session at most, never part of the next */
      const { count, per } = getSteps(activity);
      if (activity.trackingType === "duration" && count > 1) {
        const current = Storage.getProgressValue(state, activity);
        amount = Math.min(amount, (stepsDone(activity, current) + 1) * per - current);
      }
      addActivityProgress(state, activity.id, amount);
    }
    Storage.saveState(state);
    return { activity, elapsedMs, elapsedMinutes, mode };
  }

  function cancelActivityTimer(state) {
    state.activeActivity = null;
    Storage.saveState(state);
  }

  /* ---------- Rendering ---------- */
  function renderActiveBlock(state, activity) {
    const active = state.activeActivity;
    const wrap = document.createElement("div");
    wrap.className = "activity-progress";
    const elapsedMs = (Date.now() - active.startTs) + (active.accumulatedMs || 0);
    wrap.innerHTML = `
      <div class="progress-line">
        <span class="progress-value">${formatHMS(elapsedMs)}</span>
        <span class="progress-unit">elapsed</span>
      </div>
      <div class="activity-actions" style="margin-top:6px">
        <button class="btn btn-ghost" data-action="active-options">•••</button>
        <button class="btn btn-primary" data-action="active-finish">✓ Finish</button>
      </div>
    `;
    return wrap;
  }

  function formatHMS(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const h = String(Math.floor(total / 3600)).padStart(2, "0");
    const m = String(Math.floor((total % 3600) / 60)).padStart(2, "0");
    const s = String(total % 60).padStart(2, "0");
    return `${h}:${m}:${s}`;
  }

  /* ---------- Interaction ---------- */
  function handleAction(state, activity, action) {
    if (action === "add") {
      const step = activity.trackingType === "duration"
        ? (activity.targetUnit === "hours" ? 1 : 5)
        : 1;
      addActivityProgress(state, activity.id, step);
    } else if (action === "step") {
      const current = Storage.getProgressValue(state, activity);
      addActivityProgress(state, activity.id,
        (stepsDone(activity, current) + 1) * getSteps(activity).per - current);
    } else if (action === "start") {
      /* Only one timer runs at a time: save the other one's minutes first */
      if (state.activeActivity) finishActivityTimer(state, "add");
      startActivityTimer(state, activity.id);
    } else if (action === "toggle") {
      const p = getProgress(state, activity);
      const current = Storage.getProgressValue(state, activity);
      Storage.setProgress(state, activity, p.done ? 0 : activity.targetValue);
      Storage.saveState(state);
      if (!p.done && current < activity.targetValue) awardForCompletion(state, activity);
    }
  }

  /* ---------- Utility ---------- */
  function escapeHtml(str = "") {
    return String(str).replace(/[&<>"']/g, c => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  }

  return {
    createActivity, updateActivity, deleteActivity, pauseActivity,
    getById, addActivityProgress, getProgress,
    isScheduledForDate, getActivitiesForDate,
    targetLabel, unitLabel, getSteps, stepsDone, renderActiveBlock, handleAction,
    startActivityTimer, getActiveActivity, finishActivityTimer, cancelActivityTimer,
    formatHMS, normalize
  };
})();
