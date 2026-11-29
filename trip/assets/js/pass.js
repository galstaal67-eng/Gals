/* =========================================================================
   כרטיס העלייה למטוס.

   מה זה עושה: לוקח את כרטיס העלייה שהועלה למכשיר ומציג אותו כמו כרטיס
   עלייה — פרטי הטיסה גדולים למעלה, והברקוד למטה בגודל שאפשר לסרוק ממנו.

   **הברקוד הוא תמיד הברקוד המקורי של חברת התעופה.** הוא לא מיוצר כאן
   ולא משוחזר מהפרטים: הכרטיס שהועלה מצויר כמו שהוא (תמונה, או עמוד
   ראשון של PDF שמרונדר ב-pdf.js), והוא זה שנסרק. כל דרך אחרת — לבנות
   ברקוד מהשם, מהמושב ומקוד ההזמנה — הייתה מייצרת ברקוד שנראה אמיתי
   ועלול לא להיסרק בשער, וזו בדיוק התקלה שאסור לייצר בשדה תעופה.

   מצב סריקה (כפתור "מסך מלא לסריקה") הופך את המסך ללבן, מגדיל את
   הברקוד לרוחב המסך, מבקש Wake Lock כדי שהמסך לא ייכבה בתור, ומאפשר
   לסובב ב-90° — כי סורק בשער לרוב רוצה את הברקוד לאורך.

   הכול עובד אופליין: המסמך יושב ב-IndexedDB, ו-pdf.js מוגש מהאתר.
   ========================================================================= */

const BoardingPass = (() => {
  const $ = (sel, root = document) => root.querySelector(sel);

  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
    );

  const LEG = { out: "הלוך", back: "חזור" };

  let host = null;        // { getTrip }
  let cards = [];         // הכרטיסים שאפשר לדפדף ביניהם
  let at = 0;
  let url = null;         // objectURL של המסמך המוצג
  let wake = null;        // WakeLockSentinel
  let rot = 0;            // סיבוב הברקוד במצב סריקה
  let zoom = 1;           // הגדלה במצב סריקה
  let full = null;        // הכרטיס המצויר במלואו (img או canvas)
  let codeBox = null;     // מיקום הברקוד בתוכו, אם אותר
  let focused = false;    // האם מוצג רק הברקוד
  let pool = [];          // כל מסמכי הטיול, לבחירה ידנית במצב הריק

  /* ------------------------------------------------------------------ */
  /*  איסוף הכרטיסים                                                     */
  /* ------------------------------------------------------------------ */

  const fmtDate = (iso) => {
    if (!iso) return "";
    const d = new Date(iso + "T12:00:00");
    return d.toLocaleDateString("he-IL", { day: "2-digit", month: "short", year: "numeric" });
  };

  /** קוד שדה מתוך "TLV" או "תל אביב (TLV)" — מה שיש במסמך הטיול */
  function code(s) {
    const m = String(s || "").match(/\b([A-Z]{3})\b/);
    return m ? m[1] : String(s || "").slice(0, 3).toUpperCase();
  }

  /**
   * סוגי המסמכים שמקומם כאן.
   *
   * ‎boarding הוא כרטיס העלייה עצמו, אבל ticket ו-flight — כרטיס הטיסה
   * שנקנה מראש — הם מה שרוב האנשים מעלים, ומי שלוחץ "כרטיס עלייה"
   * מצפה לראות גם אותם. לסנן אותם החוצה פירושו לומר "אין כאן כרטיס"
   * למי שהעלה כרטיס.
   */
  const FLIGHT_KINDS = new Set(["boarding", "ticket", "flight"]);

  /** האם הטקסט מזכיר את מספר הטיסה של הרגל הזו */
  function mentionsFlight(text, leg) {
    const no = String(leg?.flightNo || "").replace(/\s+/g, "").toUpperCase();
    if (no.length < 3) return false;
    return String(text).replace(/\s+/g, "").toUpperCase().includes(no);
  }

  /**
   * לאיזו רגל שייך המסמך.
   *
   * לשונית הטיסות כותבת ‎leg במפורש, אבל מסמך שהעוזר קרא — או כרטיס
   * שהועלה בלי סיווג — מגיע בלי. במקרה כזה מנחשים: מספר הטיסה שבכותרת
   * הוא הסימן החזק ביותר, ואחריו היום שאליו המסמך שויך.
   *
   * ‎null פירושו "לא ידוע", והמתקשר מחליט מה לעשות עם זה.
   */
  function legOfDoc(doc, trip, f) {
    if (doc.leg === "out" || doc.leg === "back") return doc.leg;

    const text = `${doc.title || ""} ${doc.name || ""} ${doc.note || ""}`;
    for (const k of ["out", "back"]) {
      if (f[k] && mentionsFlight(text, f[k])) return k;
    }

    const day = (trip.days || []).find((d) => d.n === Number(doc.dayN));
    if (day?.date) {
      for (const k of ["out", "back"]) if (f[k]?.date === day.date) return k;
    }
    return null;
  }

  /**
   * מצרף כל מסמך טיסה לרגל ולנוסע שלו.
   *
   * רגל שאין לה מסמך מופיעה גם היא — עם מקום ריק במקום הברקוד, כי עדיף
   * להראות את הטיסה ולהסביר מה חסר מאשר לא להראות כלום.
   *
   * מסמך שלא הצלחנו לשייך לרגל **אינו נעלם**: הוא נתלה ברגל שממנה נפתח
   * החלון. מסמך שהמשתמש העלה בעצמו וראה אותו נספר ב"3 מסמכים" חייב
   * להיות נגיש מכאן, גם אם הסיווג שלו חסר.
   */
  function build(trip, docs, prefer) {
    const f = trip.flights || {};
    const keys = ["out", "back"].filter((k) => f[k]);
    if (!keys.length) return [];

    const fallback = keys.includes(prefer) ? prefer : keys[0];
    const byLeg = { out: [], back: [] };
    const taken = new Set();

    docs
      .filter((d) => FLIGHT_KINDS.has(d.kind))
      .forEach((d) => {
        const k = legOfDoc(d, trip, f);
        byLeg[keys.includes(k) ? k : fallback].push(d);
        taken.add(d.id);
      });

    /* רגל שלא קיבלה שום מסמך מסווג לוקחת את מה שצורף ליום הטיסה שלה,
       יהיה הסוג אשר יהיה.

       הסיווג מגיע מהמודל שקרא את הקובץ, והוא לא תמיד מזהה כרטיס עלייה
       — במיוחד בצילום מסך או בקובץ בשפה זרה. אבל מסמך שהמשתמש צירף
       ליום הטיסה הוא כמעט תמיד הכרטיס, וסיווג חסר הוא סיבה גרועה
       להגיד לו "אין כאן כרטיס" על כרטיס שהוא רואה בעיניו. */
    keys.forEach((key) => {
      if (byLeg[key].length) return;
      const date = f[key]?.date;
      if (!date) return;
      const days = new Set(
        (trip.days || []).filter((d) => d.date === date).map((d) => Number(d.n))
      );
      if (!days.size) return;
      docs.forEach((d) => {
        if (taken.has(d.id) || !days.has(Number(d.dayN))) return;
        byLeg[key].push(d);
        taken.add(d.id);
      });
    });

    // כרטיס העלייה הוא מה שמראים בשער, ולכן הוא ראשון
    const rank = (d) => (d.kind === "boarding" ? 0 : 1);

    const out = [];
    keys.forEach((key) => {
      const leg = f[key];
      const mine = byLeg[key].slice().sort((a, b) => rank(a) - rank(b));

      if (!mine.length) {
        out.push({ key, leg, f, doc: null, who: "" });
        return;
      }
      mine.forEach((doc) => out.push({ key, leg, f, doc, who: doc.who || "" }));
    });

    return out;
  }

  /** המושב של הנוסע הזה ברגל הזו, אם ידוע */
  function seatOf(leg, who) {
    const k = (v) => String(v || "").trim().toLowerCase();
    const hit = (leg.seats || []).find((s) => k(s.who) && k(s.who) === k(who));
    return hit?.seat || "";
  }

  /** קוד ההזמנה של הנוסע הזה */
  function pnrOf(f, who) {
    const k = (v) => String(v || "").trim().toLowerCase();
    const list = f.passengers || [];
    const hit = list.find((p) => k(p.name) && k(p.name) === k(who));
    return (hit || list[0] || {}).pnr || "";
  }

  /* ------------------------------------------------------------------ */
  /*  ציור הברקוד — המסמך המקורי                                         */
  /* ------------------------------------------------------------------ */

  /**
   * העמוד הראשון של ה-PDF כקנבס.
   *
   * הציור עצמו יושב ב-`TripPdf`, כי לא רק הכרטיס לעלייה למטוס צריך
   * אותו: גם מציג המסמכים מצייר שם PDF בעצמו, מאותה סיבה בדיוק.
   */
  async function pdfToCanvas(blob, cssWidth) {
    const { canvases } = await TripPdf.pages(blob, { width: cssWidth, max: 1 });
    if (!canvases.length) throw new Error("אין עמודים בקובץ");
    canvases[0].className = "pass__scan";
    return canvases[0];
  }

  /** ממלא את אזור הברקוד במסמך עצמו. ה-objectURL כבר נוצר ב-draw */
  async function paintDoc(area, doc) {
    area.innerHTML = '<p class="pass__wait">פותח את הכרטיס…</p>';
    const type = doc.type || "";
    full = null; codeBox = null; focused = false;

    try {
      if (type.startsWith("image/")) {
        const img = new Image();
        img.className = "pass__scan";
        img.alt = doc.title || doc.name || "כרטיס עלייה";
        img.src = url;
        await img.decode();
        full = img;
      } else if (TripPdf.is(type, doc.name)) {
        full = await pdfToCanvas(doc.blob, Math.max(area.clientWidth || 0, 420));
      } else {
        throw new Error("סוג קובץ שאי אפשר להציג כאן");
      }

      area.innerHTML = "";
      area.appendChild(full);

      // האיתור רץ פעם אחת לכרטיס, ורק כדי להחליט אם כפתור ההתמקדות מוצג
      try { codeBox = findCode(full); } catch { codeBox = null; }
      const btn = $("[data-pass-focus]");
      if (btn) btn.hidden = !codeBox;
    } catch (err) {
      area.innerHTML = `
        <p class="pass__wait">לא הצלחנו לצייר את הכרטיס כאן${err?.message ? ` (${esc(err.message)})` : ""}.</p>
        <a class="btn btn--sm" href="${url}" target="_blank" rel="noopener">פתיחת הקובץ המקורי</a>`;
    }
  }

  /** מחליף בין "רק הברקוד" ל"הכרטיס כולו" */
  function focus(on) {
    const area = $("#passCode");
    if (!area || !full) return;
    focused = Boolean(on) && Boolean(codeBox);
    area.innerHTML = "";
    area.appendChild(focused ? cropTo(full, codeBox) : full);
    const btn = $("[data-pass-focus]");
    if (btn) btn.textContent = focused ? "הכרטיס כולו" : "🔍 רק הברקוד";
  }

  /* ------------------------------------------------------------------ */
  /*  הכרטיס                                                             */
  /* ------------------------------------------------------------------ */

  /** כותרת קצרה שמספיקה כדי להבדיל בין שני כרטיסים */
  function shortTitle(doc) {
    const t = String(doc.title || doc.name || "").replace(/\.[a-z0-9]{2,4}$/i, "").trim();
    return t.length > 20 ? t.slice(0, 19) + "…" : t;
  }

  /**
   * המצב שבו לרגל הזו אין מסמך.
   *
   * אם יש בטיול מסמכים אחרים הם מוצגים כאן בשמם — מבוי סתום שכתוב בו
   * "אין כאן כרטיס" כשהמשתמש יודע שהעלה אחד הוא התקלה עצמה, לא הודעה
   * עליה. הקשה על מסמך מציגה אותו כאן, בלי לצאת מהחלון.
   */
  function emptyHTML() {
    if (!pool.length) {
      return `<p class="pass__wait">אין כאן עדיין כרטיס עלייה.<br />
                העלו אותו בלשונית הטיסות — הברקוד שבו הוא מה שנסרק בשער.</p>`;
    }
    const rows = pool
      .map(
        (d) => `<button type="button" class="pass__pick" data-pass-doc="${esc(d.id)}">
                  <b>${esc(d.title || d.name)}</b>
                  <span>${esc(TripDocs.label(d.kind))}</span>
                </button>`
      )
      .join("");
    return `<p class="pass__wait">אין כאן מסמך שסווג ככרטיס לרגל הזו.<br />
              אלה המסמכים שבטיול — הקישו על הנכון והוא ייפתח כאן:</p>
            <div class="pass__picks">${rows}</div>`;
  }

  function cardHTML(item) {
    const { leg, f, doc, who, key } = item;
    const seat = seatOf(leg, who);
    const pnr = pnrOf(f, who);

    const field = (label, value, big) =>
      `<div class="pass__f">
         <b>${esc(label)}</b>
         <span class="${big ? "pass__f--big" : ""}">${esc(value || "—")}</span>
       </div>`;

    return `
      <div class="pass__card">
        <div class="pass__top">
          <span class="pass__airline">✈️ ${esc(f.carrier || "טיסה")}</span>
          <span class="pass__leg">${esc(LEG[key] || "")} · ${esc(fmtDate(leg.date))}</span>
        </div>

        <div class="pass__route">
          <div class="pass__port">
            <b>${esc(code(leg.from))}</b>
            <span>${esc(leg.dep || "")}</span>
          </div>
          <div class="pass__line"><i>✈</i></div>
          <div class="pass__port">
            <b>${esc(code(leg.to))}</b>
            <span>${esc(leg.arr || "")}</span>
          </div>
        </div>

        <div class="pass__fields">
          ${field("נוסע", who || (f.passengers || [])[0]?.name || "")}
          ${field("טיסה", leg.flightNo)}
          ${field("מושב", seat, true)}
          ${field("טרמינל", leg.terminal)}
          ${field("קוד הזמנה", pnr)}
          ${field("משך", leg.duration)}
        </div>

        <div class="pass__perf" aria-hidden="true"></div>

        <div class="pass__code" id="passCode">
          ${doc ? "" : emptyHTML()}
        </div>

        ${doc
          ? `<div class="pass__actions">
               <button class="btn btn--sm btn--primary" data-pass-scan>🔎 מסך מלא לסריקה</button>
               <a class="btn btn--sm" href="${url || "#"}" target="_blank" rel="noopener"
                  data-pass-open>הקובץ המקורי</a>
             </div>
             <p class="pass__src">${esc(TripDocs.label(doc.kind))}: ${esc(doc.title || doc.name)}</p>`
          : `<div class="pass__actions">
               <button class="btn btn--sm btn--primary" data-pass-mail>📬 חיפוש במייל</button>
               <button class="btn btn--sm" data-pass-upload>📎 מעבר ללשונית הטיסות</button>
               <button class="btn btn--sm" data-pass-docs>📂 כל מסמכי הטיול</button>
             </div>`}
      </div>`;
  }

  function navHTML() {
    if (cards.length < 2) return "";
    const dots = cards
      .map((c, i) => {
        /* שני בני הזוג הם שתי לשוניות, ולכן הן חייבות להיות שונות זו
           מזו: שם הנוסע אם ידוע, ואם לא — הכותרת של הקובץ עצמו. */
        const who = c.who || (c.doc ? shortTitle(c.doc) : "");
        const label = `${LEG[c.key] || ""}${who ? " · " + who : ""}`;
        return `<button class="pass__tab ${i === at ? "is-on" : ""}" data-pass-go="${i}">${esc(label)}</button>`;
      })
      .join("");
    return `<div class="pass__tabs">${dots}</div>`;
  }

  async function draw() {
    const body = $("#passBody");
    const item = cards[at];
    if (!item) {
      body.innerHTML = '<p class="pass__wait">לטיול הזה עדיין לא הוזנו טיסות.</p>';
      return;
    }
    // הכתובת נוצרת לפני בניית ה-HTML, כי הקישור "הקובץ המקורי" שבתוכו
    // צריך אותה — ומשוחררת כאן כדי שדפדוף בין כרטיסים לא ידלוף זיכרון
    if (url) { URL.revokeObjectURL(url); url = null; }
    if (item.doc) url = URL.createObjectURL(item.doc.blob);

    body.innerHTML = navHTML() + cardHTML(item);
    if (item.doc) await paintDoc($("#passCode", body), item.doc);
  }

  /* ------------------------------------------------------------------ */
  /*  איתור הברקוד בתוך הכרטיס                                           */
  /* ------------------------------------------------------------------ */

  /**
   * מוצא את הברקוד בתוך הדף ומחזיר את התיבה שלו ביחס לרוחב ולגובה.
   *
   * השיטה: ברקוד הוא האזור עם צפיפות המעברים שחור/לבן הגבוהה בדף —
   * טקסט רגיל מייצר הרבה פחות מעברים לשורה, וקווים ומסגרות מייצרים
   * מעט מאוד. סופרים מעברים בכל שורה ובכל עמודה, ולוקחים את התחום
   * שבו הצפיפות גבוהה פי כמה מהחציון.
   *
   * זו הערכה ולא זיהוי: אם היא מחזירה תיבה חשודה (גדולה מדי או קטנה
   * מדי) מוותרים עליה ומציגים את הכרטיס כולו. המשתמש תמיד יכול לכבות
   * את ההתמקדות בכפתור.
   */
  function findCode(source) {
    // הניתוח רץ ברזולוציה גבוהה בכוונה: בהקטנה ל-360 פיקסלים פסי ברקוד
    // דקים נמרחים לאפור אחיד, והסימן שמחפשים כאן פשוט נעלם
    const W = Math.max(600, Math.min(source.naturalWidth || source.width || 0, 1400));
    const ratio = source.height / (source.width || 1);
    const H = Math.max(40, Math.round(W * ratio));

    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(source, 0, 0, W, H);

    const px = ctx.getImageData(0, 0, W, H).data;
    const gray = new Uint8Array(W * H);
    for (let i = 0, j = 0; i < px.length; i += 4, j++) {
      gray[j] = (px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114) / 1000;
    }

    const JUMP = 60;
    const rows = new Uint16Array(H);
    for (let y = 0; y < H; y++) {
      for (let x = 1; x < W; x++) {
        if (Math.abs(gray[y * W + x] - gray[y * W + x - 1]) > JUMP) rows[y]++;
      }
    }

    /**
     * הפס עם **המסה** הגדולה ביותר — סכום המעברים לאורכו.
     *
     * זה ההבדל בין ברקוד לשורת טקסט, וצריך את שניהם: שורת טקסט
     * במונוספייס יכולה להיות צפופה פי חמישה מברקוד דליל, אבל היא בגובה
     * של עשר שורות וברקוד הוא בגובה של מאה. סף נמוך מכניס את שתיהן
     * לתחרות, והמסה מכריעה לטובת הפס הגבוה.
     */
    const peak = Math.max(...rows);
    if (peak < 10) return null;
    const gate = Math.max(8, peak * 0.12);

    let best = null, from = -1, gap = 0, mass = 0;
    const close = (end) => {
      const run = { a: from, b: end, mass };
      if (!best || run.mass > best.mass) best = run;
      from = -1; gap = 0; mass = 0;
    };
    for (let y = 0; y <= H; y++) {
      const hot = y < H && rows[y] >= gate;
      if (hot) {
        if (from < 0) { from = y; mass = 0; }
        mass += rows[y];
        gap = 0;
      } else if (from >= 0) {
        // חור של שורה־שתיים בתוך ברקוד הוא רעש סריקה, לא סוף הפס
        if (++gap <= 2 && y < H) continue;
        close(y - gap);
      }
    }
    if (!best) return null;

    const tall = best.b - best.a + 1;
    if (tall < H * 0.03) return null;          // שורת טקסט, לא ברקוד
    if (best.mass / tall < 10) return null;    // פס דהוי מדי מכדי להיות ברקוד

    // הרוחב נמדד **רק בתוך הפס שנמצא**, ולכן אינו מושפע משאר הדף
    let left = W, right = 0;
    for (let y = best.a; y <= best.b; y++) {
      for (let x = 1; x < W; x++) {
        if (Math.abs(gray[y * W + x] - gray[y * W + x - 1]) > JUMP) {
          if (x < left) left = x;
          if (x > right) right = x;
        }
      }
    }
    if (right - left < W * 0.08) return null;

    // שוליים נדיבים: מתחת לברקוד יש כמעט תמיד את שורת הקוד הקריאה,
    // ועדיף להכניס אותה שלמה מאשר לחתוך אותה באמצע
    const padY = (tall * 0.3) / H;
    const padX = 0.04;
    const b = {
      x: Math.max(0, left / W - padX),
      y: Math.max(0, best.a / H - padY),
      w: Math.min(1, (right + 1) / W + padX) - Math.max(0, left / W - padX),
      h: Math.min(1, (best.b + 1) / H + padY) - Math.max(0, best.a / H - padY),
    };

    // תיבה שמכסה כמעט את כל הדף אינה "התמקדות", ותיבה זעירה היא רעש
    const area = b.w * b.h;
    if (area > 0.6 || area < 0.004) return null;
    return b;
  }

  /** חותך את התיבה שנמצאה לקנבס חדש, בגודל מלא ובלי לאבד חדות */
  function cropTo(source, box) {
    const sx = Math.round(box.x * source.width);
    const sy = Math.round(box.y * source.height);
    const sw = Math.max(8, Math.round(box.w * source.width));
    const sh = Math.max(8, Math.round(box.h * source.height));

    const c = document.createElement("canvas");
    c.width = sw; c.height = sh;
    c.className = "pass__scan";
    c.getContext("2d").drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
    return c;
  }

  /* ------------------------------------------------------------------ */
  /*  מצב סריקה                                                          */
  /* ------------------------------------------------------------------ */

  async function keepAwake(on) {
    try {
      if (on) {
        if (!wake && navigator.wakeLock) wake = await navigator.wakeLock.request("screen");
      } else if (wake) {
        await wake.release();
        wake = null;
      }
    } catch {
      /* דפדפן בלי Wake Lock, או המסך כבר לא גלוי — לא קריטי */
    }
  }

  function scan(on) {
    const ov = $("#passOverlay");
    ov.classList.toggle("is-scan", on);

    if (on) {
      // נכנסים ישר למה שבאמת צריך בשער: הברקוד, גדול. הכפתור מחזיר
      // לכרטיס המלא למי שרוצה לראות שער, שעת עלייה או שם.
      if (codeBox) focus(true);
    } else {
      rot = 0; zoom = 1;
      ov.style.removeProperty("--pass-rot");
      ov.style.removeProperty("--pass-zoom");
      if (focused) focus(false);
    }
    keepAwake(on);
  }

  function rotate() {
    rot = (rot + 90) % 360;
    $("#passOverlay").style.setProperty("--pass-rot", `${rot}deg`);
  }

  /** הגדלה בצעדים, עם גלילה מסביב — סורק ישן לפעמים צריך ברקוד ענק */
  function stepZoom(dir) {
    zoom = Math.min(4, Math.max(1, zoom + dir * 0.5));
    $("#passOverlay").style.setProperty("--pass-zoom", String(zoom));
  }

  /* ------------------------------------------------------------------ */
  /*  API                                                                */
  /* ------------------------------------------------------------------ */

  function close() {
    scan(false);
    if (url) { URL.revokeObjectURL(url); url = null; }
    $("#passOverlay").hidden = true;
  }

  async function open(opts = {}) {
    const trip = host.getTrip();
    const docs = TripDocs.available() ? await TripDocs.list(trip.id) : [];
    pool = docs;
    cards = build(trip, docs, opts.leg);

    at = 0;
    if (opts.docId) {
      const i = cards.findIndex((c) => c.doc?.id === opts.docId);
      if (i >= 0) at = i;
    } else if (opts.leg) {
      const i = cards.findIndex((c) => c.key === opts.leg);
      if (i >= 0) at = i;
    }

    $("#passOverlay").hidden = false;
    await draw();
  }

  function init(h) {
    host = h;
    const ov = $("#passOverlay");

    ov.addEventListener("click", async (e) => {
      if (e.target === ov || e.target.closest("[data-pass-close]")) { close(); return; }
      if (e.target.closest("[data-pass-scan]")) { scan(true); return; }
      if (e.target.closest("[data-pass-unscan]")) { scan(false); return; }
      if (e.target.closest("[data-pass-rotate]")) { rotate(); return; }
      if (e.target.closest("[data-pass-focus]")) { focus(!focused); return; }
      const z = e.target.closest("[data-pass-zoom]");
      if (z) { stepZoom(Number(z.dataset.passZoom)); return; }
      if (e.target.closest("[data-pass-mail]")) { close(); MailImport.open(); return; }
      if (e.target.closest("[data-pass-docs]")) {
        close();
        document.getElementById("tab-docs")?.click();
        return;
      }
      const pick = e.target.closest("[data-pass-doc]");
      if (pick) {
        const d = pool.find((x) => x.id === pick.dataset.passDoc);
        if (d) {
          const item = cards[at];
          cards.splice(at, 1, { ...item, doc: d, who: d.who || "" });
          await draw();
        }
        return;
      }
      if (e.target.closest("[data-pass-upload]")) {
        close();
        document.getElementById("tab-flights")?.click();
        return;
      }
      const go = e.target.closest("[data-pass-go]");
      if (go) {
        at = Number(go.dataset.passGo) || 0;
        await draw();
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || ov.hidden) return;
      if (ov.classList.contains("is-scan")) scan(false);
      else close();
    });

    // חזרה למסך אחרי שהטלפון ננעל מבטלת את ה-Wake Lock; מבקשים שוב
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && ov.classList.contains("is-scan")) keepAwake(true);
    });
  }

  return { init, open, close };
})();
