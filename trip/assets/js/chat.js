/* =========================================================================
   שיחת התכנון.

   ── למה היא בתוך האפליקציה ──
   תכנון של טיול משותף אינו החלטה של אחד שהשאר מקבלים. מישהו ירצה שיום
   שני יהיה רגוע יותר, מישהו יזכיר שהוא לא אוכל דגים, ומישהו ישאל אם
   אפשר להחליף את המוזיאון בשוק. בלי מקום לזה כאן זה קורה בוואטסאפ —
   ושם זה נבלע בין הודעות אחרות, ואף אחד לא יודע מה כבר טופל.

   ── ולמה "נכנס לתוכנית" ──
   בקשה לשינוי אינה פטפוט: יש לה שני מצבים. המנהל מסמן מה כבר נכנס,
   וכך השרשור הוא גם רשימת המשימות של התכנון ולא רק היסטוריה.

   ── הרענון ──
   סקר כל 25 שניות, ורק כשהלשונית פתוחה והדף גלוי. שיחה של ארבעה אנשים
   פעם בשבוע אינה מצדיקה חיבור קבוע, וסקירה של לשונית סגורה היא בקשות
   רשת שאיש אינו רואה את תוצאתן.
   ========================================================================= */

const TripChat = (() => {
  "use strict";

  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) =>
    String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
    );

  const EVERY = 25_000;

  let ctx = null;              // { tripId(), isActive() }
  let state = { role: null, meId: null, messages: [], err: "", busy: false };
  let timer = null;
  let draft = "";

  /* ------------------------------------------------------------------ */

  const url = () => `/api/chat?trip=${encodeURIComponent(ctx.tripId() || "")}`;
  const keyed = (base = {}) =>
    typeof TripMe !== "undefined" ? TripMe.headers(base) : base;

  async function pull() {
    if (!ctx?.tripId()) return;
    try {
      const res = await fetch(url(), { headers: keyed({ accept: "application/json" }) });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error || "טעינת השיחה נכשלה");
      state = { ...state, ...body, err: "" };
    } catch (err) {
      state.err = err.message;
    }
    paint();
  }

  async function send(text) {
    const body = String(text || "").trim();
    if (!body) return;
    state.busy = true;
    paint();
    try {
      const res = await fetch(url(), {
        method: "POST",
        headers: keyed({ "content-type": "application/json" }),
        body: JSON.stringify({ body }),
      });
      const out = await res.json().catch(() => null);
      if (!res.ok) throw new Error(out?.error || "השליחה נכשלה");
      draft = "";
      state.err = "";
    } catch (err) {
      state.err = err.message;
    }
    state.busy = false;
    await pull();
  }

  async function mark(id, done) {
    try {
      const res = await fetch(url(), {
        method: "POST",
        headers: keyed({ "content-type": "application/json" }),
        body: JSON.stringify({ id, done }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || "נכשל");
    } catch (err) { state.err = err.message; }
    await pull();
  }

  async function remove(id) {
    try {
      await fetch(`${url()}&id=${encodeURIComponent(id)}`, {
        method: "DELETE", headers: keyed(),
      });
    } catch { /* נשאר; הרענון הבא יראה את האמת */ }
    await pull();
  }

  /* ------------------------------------------------------------------ */

  const when = (iso) => {
    const d = new Date(iso);
    const today = new Date().toDateString() === d.toDateString();
    return today
      ? d.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" })
      : d.toLocaleDateString("he-IL", { day: "numeric", month: "numeric" }) +
        " · " + d.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });
  };

  function paint() {
    const box = $("#chatView");
    if (!box) return;

    const admin = state.role === "admin";
    const open = state.messages.filter((m) => !m.doneAt).length;

    box.innerHTML = `
      ${state.err ? `<p class="wiz__err">${esc(state.err)}</p>` : ""}

      ${state.messages.length
        ? `<p class="chat__count">${
            open
              ? `${open} ${open === 1 ? "בקשה פתוחה" : "בקשות פתוחות"}`
              : "הכול טופל"
          }</p>`
        : `<p class="chat__empty">
             עוד לא נכתב כאן דבר. זה המקום לבקש שינויים בתכנון —
             "אפשר שיום שני יהיה רגוע יותר?", "נוכל להוסיף ערב בשוק?" —
             וכל המשתתפים רואים.
           </p>`}

      <div class="chat__list">
        ${state.messages.map((m) => row(m, admin)).join("")}
      </div>

      <form class="chat__new" data-chat-form>
        <textarea data-chat-text rows="2" maxlength="2000"
          placeholder="מה תרצו לשנות בתכנון?">${esc(draft)}</textarea>
        <button type="submit" class="btn btn--primary btn--sm" ${state.busy ? "disabled" : ""}>
          ${state.busy ? "שולח…" : "שליחה"}</button>
      </form>`;
  }

  function row(m, admin) {
    const mine = m.partyId && m.partyId === state.meId;
    return `
      <div class="chat__msg${mine ? " is-mine" : ""}${m.doneAt ? " is-done" : ""}">
        <div class="chat__head">
          <b>${esc(m.author || "משתתף")}</b>
          <span class="chat__at">${esc(when(m.at))}</span>
          ${m.doneAt ? '<span class="chat__tag">✓ נכנס לתוכנית</span>' : ""}
        </div>
        <p class="chat__body">${esc(m.body)}</p>
        <div class="chat__acts">
          ${admin
            ? `<button type="button" class="btn btn--sm" data-chat-done="${esc(m.id)}"
                 data-to="${m.doneAt ? "0" : "1"}">${
                   m.doneAt ? "החזרה לפתוחה" : "✓ נכנס לתוכנית"
                 }</button>`
            : ""}
          ${mine || admin
            ? `<button type="button" class="btn btn--sm btn--danger"
                 data-chat-del="${esc(m.id)}">מחיקה</button>`
            : ""}
        </div>
      </div>`;
  }

  /* ------------------------------------------------------------------ */

  function tick() {
    clearInterval(timer);
    timer = setInterval(() => {
      if (document.visibilityState === "visible" && ctx?.isActive()) pull();
    }, EVERY);
  }

  /** נקראת כשנכנסים ללשונית */
  function open() {
    pull();
    tick();
  }

  function init(host) {
    ctx = host;
    const box = $("#chatView");
    if (!box) return;

    box.addEventListener("submit", (e) => {
      const f = e.target.closest("[data-chat-form]");
      if (!f) return;
      e.preventDefault();
      send(f.querySelector("[data-chat-text]").value);
    });

    box.addEventListener("input", (e) => {
      if (e.target.dataset.chatText !== undefined) draft = e.target.value;
    });

    box.addEventListener("click", (e) => {
      const d = e.target.closest("[data-chat-done]");
      if (d) return mark(d.dataset.chatDone, d.dataset.to === "1");
      const x = e.target.closest("[data-chat-del]");
      if (x && confirm("למחוק את ההודעה?")) return remove(x.dataset.chatDel);
    });

    /* חזרה למסך אחרי שהטלפון היה נעול — משלימים מה שהוחמץ */
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && ctx?.isActive()) pull();
    });
  }

  /** כמה בקשות פתוחות — לפס השלב ולתג על הלשונית */
  const openCount = () => state.messages.filter((m) => !m.doneAt).length;

  return { init, open, pull, openCount };
})();
