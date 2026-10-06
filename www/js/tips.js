/* =========================================================
   tips.js — "Tips Today" card + popup, fed by a Google Sheet
   ---------------------------------------------------------
   Sheet layout (row 1 = headers, any order, case-insensitive):
     Date   (optional) 2026-10-06 or 6/10/2026 → shown only on that day
     Icon   (optional) emoji, e.g. 💧
     Title  (optional) short heading
     Tip    (required) the note text (line breaks allowed)
   Malay headers also work: Tarikh, Ikon, Tajuk, Nota/Tips.

   Today's tip = a row dated today; otherwise undated rows rotate,
   one per day. Tips are cached in localStorage (works offline) and
   refreshed when older than 3 hours, on app open/resume, or manually.
   ========================================================= */

const Tips = (() => {
  "use strict";

  const CACHE_KEY = "routineFast.tips.cache";
  const MIN_KEY   = "routineFast.tips.minimized";
  const MAX_AGE_MS = 3 * 60 * 60 * 1000;
  const FETCH_TIMEOUT_MS = 12000;

  const DEFAULT_TIPS = [
    { icon: "💧", title: "Minum air dahulu", text: "Mulakan hari dengan segelas air sebelum kopi atau teh. Letakkan botol air di tempat yang mudah nampak." },
    { icon: "🚶", title: "Gerak 5 minit", text: "Kalau tiada masa untuk senaman penuh, jalan 5 minit selepas makan pun sudah satu permulaan." },
    { icon: "📖", title: "Sikit tapi konsisten", text: "Baca 2 muka surat setiap hari lebih mudah dikekalkan berbanding 50 muka surat sekali-sekala." },
    { icon: "😴", title: "Waktu tidur tetap", text: "Cuba tidur dan bangun pada waktu yang hampir sama setiap hari, termasuk hujung minggu." },
    { icon: "🎯", title: "Satu matlamat utama", text: "Pilih SATU aktiviti paling penting hari ini dan siapkan dahulu sebelum yang lain." },
    { icon: "⏳", title: "Berbuka dengan perlahan", text: "Selepas berpuasa, mulakan dengan hidangan ringan dan minum air yang cukup." },
    { icon: "🧘", title: "Rehat 1 minit", text: "Bila rasa tertekan, berhenti seketika, tarik nafas dalam 5 kali, kemudian sambung semula." },
    { icon: "📝", title: "Rancang malam ini", text: "Tulis 3 perkara untuk esok sebelum tidur. Esok pagi anda terus tahu apa nak buat." }
  ];

  let card = null;
  let inflight = null;
  let lastError = null;

  /* =========================================================
     Settings / cache
     ========================================================= */
  function sheetUrl() {
    try { return ((Storage.loadState().settings || {}).tipsSheetUrl || "").trim(); }
    catch (e) { return ""; }
  }
  function loadCache() {
    try { return JSON.parse(localStorage.getItem(CACHE_KEY) || "null"); }
    catch (e) { return null; }
  }
  function saveCache(c) {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(c)); } catch (e) {}
  }
  function isMinimized() { return localStorage.getItem(MIN_KEY) === "1"; }
  function setMinimized(v) { localStorage.setItem(MIN_KEY, v ? "1" : "0"); }

  /* Current tip list: sheet cache (if it belongs to the saved URL) or defaults. */
  function getTips() {
    const url = sheetUrl();
    const c = loadCache();
    if (url && c && c.url === url && Array.isArray(c.tips) && c.tips.length) return c.tips;
    return DEFAULT_TIPS;
  }
  function usingSheet() {
    const url = sheetUrl();
    const c = loadCache();
    return !!(url && c && c.url === url && c.tips && c.tips.length);
  }

  /* =========================================================
     Google Sheet URL → CSV URL
     Accepts: normal edit link, link with #gid=…, published
     "pubhtml" link, or a ready CSV link.
     ========================================================= */
  function toCsvUrl(input) {
    const url = String(input || "").trim();
    if (!url) return "";
    if (/output=csv/.test(url) || /tqx=out:csv/.test(url)) return url;
    if (/\/spreadsheets\/d\/e\//.test(url)) {               // "Publish to web" link
      const base = url.replace(/\/pub(html)?([?#].*)?$/, "");
      const pgid = (url.match(/[#&?]gid=(\d+)/) || [])[1];
      return base + "/pub?output=csv" + (pgid ? "&gid=" + pgid : "");
    }
    const id = (url.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/) || [])[1];
    if (!id) return "";
    const gid = (url.match(/[#&?]gid=(\d+)/) || [])[1];
    return "https://docs.google.com/spreadsheets/d/" + id +
           "/gviz/tq?tqx=out:csv&headers=1" + (gid ? "&gid=" + gid : "");
  }

  /* =========================================================
     CSV parsing (quotes, escaped quotes, commas & newlines in cells)
     ========================================================= */
  function parseCSV(text) {
    const rows = [];
    let row = [], cell = "", i = 0, q = false;
    text = String(text || "").replace(/^\uFEFF/, "");
    while (i < text.length) {
      const c = text[i];
      if (q) {
        if (c === '"') {
          if (text[i + 1] === '"') { cell += '"'; i += 2; continue; }
          q = false; i++; continue;
        }
        cell += c; i++; continue;
      }
      if (c === '"') { q = true; i++; continue; }
      if (c === ",") { row.push(cell); cell = ""; i++; continue; }
      if (c === "\r") { i++; continue; }
      if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; i++; continue; }
      cell += c; i++;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  const HEADERS = {
    date:  ["date", "tarikh", "hari", "day"],
    icon:  ["icon", "ikon", "emoji"],
    title: ["title", "tajuk", "heading"],
    text:  ["tip", "tips", "note", "notes", "nota", "content", "isi", "text", "teks"]
  };

  function parseDateKey(v) {
    v = String(v || "").trim();
    if (!v) return "";
    let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return m[1] + "-" + m[2].padStart(2, "0") + "-" + m[3].padStart(2, "0");
    m = v.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/);   // D/M/YYYY (Malaysia)
    if (m) return m[3] + "-" + m[2].padStart(2, "0") + "-" + m[1].padStart(2, "0");
    return "";
  }

  function rowsToTips(rows) {
    if (!rows.length) return [];
    const head = rows[0].map(h => String(h || "").trim().toLowerCase());
    const col = {};
    Object.keys(HEADERS).forEach(k => {
      col[k] = head.findIndex(h => HEADERS[k].indexOf(h) !== -1);
    });
    let body = rows.slice(1);
    if (col.text === -1) {
      /* No recognised headers: treat every row as data, last non-empty cell = tip. */
      body = rows;
      return body.map(r => {
        const cells = r.map(x => String(x || "").trim()).filter(Boolean);
        return cells.length ? { date: "", icon: "💡", title: "", text: cells[cells.length - 1] } : null;
      }).filter(Boolean);
    }
    const get = (r, k) => (col[k] >= 0 ? String(r[col[k]] || "").trim() : "");
    return body.map(r => {
      const text = get(r, "text");
      if (!text) return null;
      return {
        date: parseDateKey(get(r, "date")),
        icon: get(r, "icon") || "💡",
        title: get(r, "title"),
        text: text
      };
    }).filter(Boolean);
  }

  /* =========================================================
     Which tip is today's?
     ========================================================= */
  function todayKey(d) {
    d = d || new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function dayNumber(d) {
    d = d || new Date();
    return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
  }
  function pickTodayIndex(tips, date) {
    if (!tips.length) return -1;
    const key = todayKey(date);
    const dated = tips.findIndex(t => t.date === key);
    if (dated !== -1) return dated;
    const pool = [];
    tips.forEach((t, i) => { if (!t.date) pool.push(i); });
    if (!pool.length) return -1;               // only dated tips, none for today
    return pool[dayNumber(date) % pool.length];
  }

  /* =========================================================
     Fetch from Google Sheet
     ========================================================= */
  function refresh(force) {
    const url = sheetUrl();
    if (!url) { lastError = null; render(); return Promise.resolve({ ok: true, source: "default" }); }
    const csvUrl = toCsvUrl(url);
    if (!csvUrl) {
      lastError = "Link is not a Google Sheet link";
      render();
      return Promise.resolve({ ok: false, error: lastError });
    }
    const c = loadCache();
    if (!force && c && c.url === url && Date.now() - c.fetchedAt < MAX_AGE_MS) {
      return Promise.resolve({ ok: true, source: "cache", count: c.tips.length });
    }
    if (inflight) return inflight;

    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = setTimeout(() => ctrl && ctrl.abort(), FETCH_TIMEOUT_MS);
    const bust = (csvUrl.indexOf("?") === -1 ? "?" : "&") + "_t=" + Date.now();

    inflight = fetch(csvUrl + bust, { cache: "no-store", signal: ctrl ? ctrl.signal : undefined })
      .then(res => {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.text();
      })
      .then(text => {
        if (/^\s*<(!doctype|html)/i.test(text)) {
          throw new Error("Sheet is not shared. Set General access to “Anyone with the link”.");
        }
        const tips = rowsToTips(parseCSV(text));
        if (!tips.length) throw new Error("No tips found. Check that row 1 has a “Tip” column.");
        saveCache({ url: url, fetchedAt: Date.now(), tips: tips });
        lastError = null;
        render();
        return { ok: true, source: "sheet", count: tips.length };
      })
      .catch(err => {
        lastError = err && err.name === "AbortError" ? "No internet connection (timed out)" :
                    (err && err.message ? err.message : String(err));
        render();
        return { ok: false, error: lastError };
      })
      .finally(() => { clearTimeout(timer); inflight = null; });
    return inflight;
  }

  function status() {
    const url = sheetUrl();
    const c = loadCache();
    if (!url) return { text: "Using built-in tips. Add a Google Sheet link to use your own.", ok: true };
    if (lastError) return { text: "⚠️ " + lastError + (usingSheet() ? " (showing saved tips)" : ""), ok: false };
    if (c && c.url === url) {
      const t = new Date(c.fetchedAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
      return { text: c.tips.length + " tips from your Google Sheet · updated " + t, ok: true };
    }
    return { text: "Not loaded yet. Tap “Refresh tips”.", ok: true };
  }

  /* =========================================================
     Rendering — card
     ========================================================= */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, c =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  }

  const ICON_EXPAND =
    '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">' +
    '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';
  const ICON_MIN =
    '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><line x1="5" y1="12" x2="19" y2="12"/></svg>';
  const ICON_RESTORE =
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>';

  function render() {
    if (!card) return;
    const tips = getTips();
    const idx = pickTodayIndex(tips);
    const tip = idx >= 0 ? tips[idx] : null;
    const title = tip ? (tip.title || "Tip of the day") : "No tip for today";
    const text = tip ? tip.text : "Add more undated rows in your Google Sheet so a tip shows every day.";
    const icon = tip ? tip.icon : "💡";

    card.dataset.index = String(idx);
    card.classList.toggle("is-min", isMinimized());

    if (isMinimized()) {
      card.innerHTML = [
        '<button class="tips-min-bar" data-tips="restore" aria-label="Show tips today">',
        '  <span class="tips-min-icon">💡</span>',
        '  <span class="tips-min-label">Tips Today</span>',
        '  <span class="tips-min-title">' + esc(title) + '</span>',
        '  <span class="tips-min-chevron">' + ICON_RESTORE + '</span>',
        '</button>'
      ].join("");
      return;
    }

    card.innerHTML = [
      '<div class="tips-head">',
      '  <span class="tips-eyebrow"><span class="tips-bulb">💡</span>Tips Today</span>',
      '  <div class="tips-actions">',
      '    <button class="tips-btn" data-tips="expand" aria-label="Expand tip">' + ICON_EXPAND + '</button>',
      '    <button class="tips-btn" data-tips="minimize" aria-label="Minimize tips">' + ICON_MIN + '</button>',
      '  </div>',
      '</div>',
      '<button class="tips-body" data-tips="expand">',
      '  <span class="tips-icon">' + esc(icon) + '</span>',
      '  <span class="tips-content">',
      '    <span class="tips-title">' + esc(title) + '</span>',
      '    <span class="tips-text">' + esc(text) + '</span>',
      '  </span>',
      '</button>'
    ].join("");
  }

  /* =========================================================
     Rendering — popup (bottom sheet on phones)
     ========================================================= */
  function openPopup(startIndex) {
    const host = document.getElementById("sheet-host");
    if (!host) return;
    const tips = getTips();
    if (!tips.length) return;
    const todayIdx = pickTodayIndex(tips);
    let i = startIndex != null && startIndex >= 0 ? startIndex : Math.max(0, todayIdx);

    host.innerHTML = "";
    const backdrop = document.createElement("div");
    backdrop.className = "achv-backdrop";
    backdrop.innerHTML = '<div class="confirm-card tips-popup" role="dialog" aria-modal="true" aria-label="Tips Today"></div>';
    host.appendChild(backdrop);
    const box = backdrop.querySelector(".tips-popup");

    function close() { host.innerHTML = ""; }

    function paint() {
      const t = tips[i];
      const isToday = i === todayIdx;
      const st = status();
      box.innerHTML = [
        '<div class="tips-pop-head">',
        '  <span class="tips-eyebrow"><span class="tips-bulb">💡</span>' + (isToday ? "Tips Today" : "Tip " + (i + 1)) + '</span>',
        '  <div class="tips-actions">',
        '    <button class="tips-btn" data-pop="minimize" aria-label="Minimize tips">' + ICON_MIN + '</button>',
        '    <button class="tips-btn" data-pop="close" aria-label="Close">✕</button>',
        '  </div>',
        '</div>',
        '<div class="tips-pop-icon">' + esc(t.icon) + '</div>',
        '<h3 class="tips-pop-title">' + esc(t.title || "Tip of the day") + '</h3>',
        (t.date ? '<div class="tips-pop-date">📅 ' + esc(t.date) + '</div>' : ''),
        '<div class="tips-pop-text">' + esc(t.text) + '</div>',
        '<div class="tips-pop-nav">',
        '  <button class="btn btn-ghost" data-pop="prev"' + (tips.length < 2 ? " disabled" : "") + '>‹ Prev</button>',
        '  <span class="tips-pop-count">' + (i + 1) + ' / ' + tips.length + '</span>',
        '  <button class="btn btn-ghost" data-pop="next"' + (tips.length < 2 ? " disabled" : "") + '>Next ›</button>',
        '</div>',
        (!isToday && todayIdx >= 0 ? '<button class="btn btn-ghost tips-pop-today" data-pop="today">Back to today’s tip</button>' : ''),
        '<p class="tips-pop-source">' + esc(st.text) + '</p>'
      ].join("");
    }

    box.addEventListener("click", (e) => {
      const b = e.target.closest("[data-pop]");
      if (!b) return;
      const a = b.dataset.pop;
      if (a === "close") close();
      else if (a === "minimize") { setMinimized(true); render(); close(); }
      else if (a === "prev") { i = (i - 1 + tips.length) % tips.length; paint(); }
      else if (a === "next") { i = (i + 1) % tips.length; paint(); }
      else if (a === "today") { i = todayIdx; paint(); }
    });
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });
    paint();
  }

  /* =========================================================
     Init
     ========================================================= */
  function init(el) {
    card = el;
    if (!card) return;
    card.addEventListener("click", (e) => {
      const b = e.target.closest("[data-tips]");
      if (!b) return;
      const a = b.dataset.tips;
      if (a === "expand") openPopup(Number(card.dataset.index));
      else if (a === "minimize") { setMinimized(true); render(); }
      else if (a === "restore") { setMinimized(false); render(); }
    });
    render();
    refresh(false);
  }

  return {
    init, render, refresh, openPopup, status,
    toCsvUrl, parseCSV, rowsToTips, pickTodayIndex, parseDateKey
  };
})();

window.Tips = Tips;
