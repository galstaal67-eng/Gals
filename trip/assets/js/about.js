/* =========================================================================
   מה המקום הזה.

   ── למה כפתור ולא טקסט ──
   בתוכנית של כל יום יש שורה אחת לכל עצירה — "10:45 מנזר ג'ברי" — ולפעמים
   משפט הסבר. זה מה שצריך כשרצים, וזה לא מה שרוצים כשעומדים מול המקום.
   הכפתור ‎! הוא הדלת בין השניים: הסבר מתומצת מיד, ומפורט בהרחבה.

   ── ונשמר ──
   מנזר לא משנה את ההיסטוריה שלו בין שתי פתיחות. ההסבר נשמר במכשיר לפי
   שם המקום, וקריאה שנייה היא מיידית ואינה עולה דבר.
   ========================================================================= */

const TripAbout = (() => {
  "use strict";

  const $ = (sel, root = document) => root.querySelector(sel);
  const KEY = "about:v1";
  const MAX = 120;              // כמה מקומות שומרים לפני שמפנים מקום

  const esc = (s) =>
    String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
    );

  let cache = {};
  let cur = null;               // { place, data, err, busy }
  let wide = false;             // האם ההסבר המפורט פתוח

  function load() {
    try { cache = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; }
    catch { cache = {}; }
  }

  function save() {
    const keys = Object.keys(cache);
    if (keys.length > MAX) {
      // הישנים יוצאים ראשונים; at נרשם בכל שמירה
      keys.sort((a, b) => (cache[a].at || 0) - (cache[b].at || 0))
        .slice(0, keys.length - MAX)
        .forEach((k) => delete cache[k]);
    }
    try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* מלא */ }
  }

  const keyOf = (p) =>
    `${p.name || ""}|${p.city || p.country || ""}`.trim().toLowerCase().slice(0, 140);

  /* ------------------------------------------------------------------ */

  async function pull(place) {
    const res = await fetch("/api/about", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: place.name, city: place.city, country: place.country,
        kind: place.kind, note: place.note,
        code: localStorage.getItem("ai:code") || "",
      }),
    });
    const data = typeof TripAPI !== "undefined"
      ? await TripAPI.readJson(res)
      : await res.json();
    if (!res.ok || !data || data.error) {
      throw new Error(data?.error || `ההסבר לא נטען (${res.status})`);
    }
    return data;
  }

  /* ------------------------------------------------------------------ */

  async function open(place) {
    if (!place?.name) return;
    const box = $("#aboutBox");
    if (!box) return;

    wide = false;
    const hit = cache[keyOf(place)];
    cur = { place, data: hit || null, err: "", busy: !hit };
    box.hidden = false;
    document.body.classList.add("is-locked");
    paint();
    $("#abClose")?.focus({ preventScroll: true });

    if (hit) return;
    try {
      const data = await pull(place);
      cache[keyOf(place)] = { ...data, at: Date.now() };
      save();
      if (cur?.place === place) { cur.data = data; cur.busy = false; paint(); }
    } catch (err) {
      if (cur?.place === place) { cur.err = err.message; cur.busy = false; paint(); }
    }
  }

  function close() {
    const box = $("#aboutBox");
    if (!box || box.hidden) return;
    box.hidden = true;
    cur = null;
    document.body.classList.remove("is-locked");
  }

  function paint() {
    if (!cur) return;
    const { place, data, err, busy } = cur;
    $("#abTitle").textContent = place.name;

    const where = [place.city, place.country].filter(Boolean).join(" · ");
    const body = $("#abBody");

    body.innerHTML = `
      ${where ? `<p class="ab__where">${esc(where)}</p>` : ""}

      ${/* מה שכבר כתוב בתוכנית מוצג מיד, בלי להמתין לרשת */ ""}
      ${place.note && (!data || busy) ? `<p class="ab__short">${esc(place.note)}</p>` : ""}

      ${busy ? '<p class="ab__wait">מביא הסבר על המקום…</p>' : ""}
      ${err ? `<p class="wiz__err">${esc(err)}</p>` : ""}

      ${data ? `
        <p class="ab__short">${esc(data.short)}</p>
        ${data.tip ? `<p class="ab__tip">💡 ${esc(data.tip)}</p>` : ""}
        ${(data.full || []).length ? (wide
          ? `<div class="ab__full">${data.full.map((t) => `<p>${esc(t)}</p>`).join("")}</div>
             <button type="button" class="btn btn--sm" data-ab-wide="0">הסבר מתומצת ⌃</button>`
          : `<button type="button" class="btn btn--sm btn--primary" data-ab-wide="1">
               הסבר מפורט ⌄</button>`) : ""}
      ` : ""}`;
  }

  /* ------------------------------------------------------------------ */

  function init() {
    load();
    const box = $("#aboutBox");
    if (!box) return;

    box.addEventListener("click", (e) => {
      if (e.target === box || e.target.closest("#abClose")) return close();
      const w = e.target.closest("[data-ab-wide]");
      if (w) { wide = w.dataset.abWide === "1"; return paint(); }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !box.hidden) close();
    });

    /*
     * כפתור ‎! מכל מקום באפליקציה.
     *
     * מאזין אחד על המסמך ולא חיווט בכל מסך: התחנות מופיעות בתרשים
     * מבט-העל, בחלון התחנה, במסך המסלול ובגיליון היום — וכל אחד מהם
     * נבנה מחדש בכל ציור. חיווט נקודתי היה נשבר בכל רענון.
     */
    document.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-about]");
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      open({
        name: btn.dataset.about,
        city: btn.dataset.aboutCity || "",
        country: btn.dataset.aboutCountry || "",
        kind: btn.dataset.aboutKind || "",
        note: btn.dataset.aboutNote || "",
      });
    });
  }

  /** הכפתור עצמו, לשימוש בכל מקום שמציג מקום */
  function button(place, extra = "") {
    if (!place?.name) return "";
    return `<button type="button" class="ab-btn ${extra}" data-about="${esc(place.name)}"
      data-about-city="${esc(place.city || "")}"
      data-about-country="${esc(place.country || "")}"
      data-about-kind="${esc(place.kind || "")}"
      data-about-note="${esc(place.note || "")}"
      title="מה המקום הזה" aria-label="הסבר על ${esc(place.name)}">!</button>`;
  }

  return { init, open, close, button };
})();
