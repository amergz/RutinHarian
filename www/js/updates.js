/* =========================================================
   updates.js: tells the Android app when a newer APK exists.

   GitHub Actions publishes every build as a release tagged
   "build-<number>", and that number is the APK's versionCode.
   The app compares it with its own and offers the download:
   a popup each time the app is opened, and a card on Today.
   Android itself asks before installing; data is kept.
   Does nothing in a normal browser.
   ========================================================= */

const Updates = (() => {
  "use strict";

  const REPO      = "amergz/RutinHarian";
  const API_URL   = "https://api.github.com/repos/" + REPO + "/releases/latest";
  const APK_URL   = "https://github.com/" + REPO + "/releases/download/";
  const CACHE_KEY = "routineFast.update";
  const MAX_AGE_MS = 6 * 60 * 60 * 1000;
  const TIMEOUT_MS = 12000;

  let card = null;
  let build = 0;          /* installed versionCode, 0 when not in the app */
  let state = "idle";     /* idle | checking | error */
  let promptedFor = 0;    /* build already offered since the app was opened */

  function isNative() { return typeof Native !== "undefined" && Native.isNative; }

  function cached() {
    try { return JSON.parse(localStorage.getItem(CACHE_KEY)) || null; } catch (e) { return null; }
  }
  /* Newer build number, or 0 */
  function available() {
    const c = cached();
    return build && c && c.build > build ? c.build : 0;
  }

  async function init(el) {
    card = el;
    if (!isNative()) return;
    try {
      const info = await window.Capacitor.Plugins.App.getInfo();
      build = parseInt(info.build, 10) || 0;
    } catch (e) { console.warn("[updates] version unknown", e); }
    render();
    prompt();        /* known from last time, so it also shows offline */
    check(true);
  }

  /* Waits for any other dialog to close, so nothing the user is doing is lost */
  function prompt() {
    const n = available();
    if (!n || n === promptedFor) return;
    if (document.querySelector("#sheet-host > *, #achievement-host > *, #fasting-setup-host > *, #notification-host > *, .modal-root.open")) {
      setTimeout(prompt, 2000);
      return;
    }
    promptedFor = n;
    Sheet.open({
      title: "New version ready",
      body: [
        '<p class="confirm-text">Build ' + n + ' is out. You have build ' + build + '.</p>',
        '<ol class="update-steps">',
        '  <li>Tap <strong>Update now</strong> to download it.</li>',
        '  <li>Open the downloaded file.</li>',
        '  <li>Tap <strong>Update</strong> or <strong>Install</strong> when Android asks.</li>',
        '</ol>',
        '<p class="confirm-text">Your activities and history stay on this phone.</p>'
      ].join(""),
      actions: [
        { label: "Later", kind: "ghost" },
        { label: "Update now", kind: "primary", onClick: download }
      ]
    });
  }

  async function check(force) {
    if (!build || state === "checking") return;
    const c = cached();
    if (!force && c && Date.now() - c.at < MAX_AGE_MS) return;

    state = "checking";
    render();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(API_URL, { cache: "no-store", signal: ctrl.signal });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const m = /^build-(\d+)$/.exec((await res.json()).tag_name || "");
      if (!m) throw new Error("No build number in the latest release");
      localStorage.setItem(CACHE_KEY, JSON.stringify({ build: Number(m[1]), at: Date.now() }));
      state = "idle";
    } catch (e) {
      console.warn("[updates] check failed", e);
      state = "error";
    }
    clearTimeout(timer);
    render();
    prompt();
  }

  /* Leaves the app for the phone's browser, which downloads the APK */
  function download() {
    const n = available();
    if (n) window.location.href = APK_URL + "build-" + n + "/RutinHarian-" + n + ".apk";
  }

  function versionText() { return build ? "Build " + build : "Web version"; }

  function statusText() {
    if (!isNative()) return "Updates are for the Android app";
    if (!build) return "Installed version unknown";
    if (state === "checking") return "Checking…";
    if (available()) return "Build " + available() + " is ready";
    if (state === "error") return "Could not check. Try again when online.";
    return cached() ? "You have the latest version" : "Not checked yet";
  }

  function render() {
    const n = available();
    if (card) {
      card.hidden = !n;
      card.innerHTML = !n ? "" : [
        '<div class="update-text">',
        '  <strong>New version ready</strong>',
        '  <span>Build ' + n + '. Your data stays on this phone.</span>',
        '</div>',
        '<button class="btn btn-primary" data-update="download">Update</button>'
      ].join("");
    }
    /* The About group in Profile shows the same status */
    const line = document.querySelector("[data-update-status]");
    if (line) line.textContent = statusText();
    const btn = document.querySelector("[data-update-btn]");
    if (btn) {
      btn.hidden = !build;
      btn.disabled = state === "checking";
      btn.textContent = n ? "Update" : "Check now";
      btn.dataset.update = n ? "download" : "check";
    }
  }

  document.addEventListener("click", e => {
    const b = e.target.closest && e.target.closest("[data-update]");
    if (!b) return;
    if (b.dataset.update === "download") download();
    else if (b.dataset.update === "check") check(true);
  });

  return { init, check, render, versionText, statusText };
})();

window.Updates = Updates;
