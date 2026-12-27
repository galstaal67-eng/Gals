/* =========================================================================
   TripWizard — אשף הכנת הטיול.

   עד כה היה כאן טופס אחד: יעד, תאריכים, מי, מטבע — ומתוכו נוצר טיול עם
   ימים **ריקים**. כלומר האפליקציה ידעה לנהל טיול, ולא ידעה לתכנן אחד.

   כאן זה נגמר. האשף אוסף תדריך — סוג הטיול, היעדים לפי הסדר, התאריכים
   והשעות, מי נוסע, ובאיזה קצב ובאיזה סגנון — ומזמין את /api/plan לבנות
   ממנו מסלול אמיתי.

   ── שלוש החלטות ──

   **סוג הטיול הוא השאלה הראשונה, לא פרט טכני.** יום של טרק רגלי אינו
   יום עירוני עם נעליים אחרות: הוא מקטע עם אורך, עלייה מצטברת ולינה
   בסוף. סוג הטיול קובע מה נחשב יום סביר, ולכן הוא נשאל לפני היעדים.

   **כמה יעדים ולא אחד.** טיול הוא לא תמיד עיר. חלוקת הלילות בין
   היעדים היא מה שהופך רשימת ערים למסלול, ולכן היא נשאלת כאן ולא
   מנוחשת בשרת.

   **הבנייה מתנהלת מהלקוח, במנות.** שלד קצר קודם, ואז פירוט של שלושה
   ימים בכל קריאה. קריאה אחת שמייצרת טיול שלם חוצה את תקרת הזמן של
   פונקציה, והמשתמש יושב מול ספינר בלי לדעת אם משהו קורה. כך כל קריאה
   חוזרת תוך שניות, ויש התקדמות אמיתית להציג.
   ========================================================================= */

const TripWizard = (() => {
  "use strict";

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  const esc = (s) =>
    String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
    );

  /* ------------------------------------------------------------------ */
  /*  הקטלוגים                                                           */
  /* ------------------------------------------------------------------ */

  const KINDS = [
    { k: "city",    icon: "🏙️", t: "עיר",            d: "סופ\"ש או כמה ימים בעיר, ברגל ובתחבורה" },
    { k: "road",    icon: "🚗", t: "רוד־טריפ",        d: "נסיעה ברכב בין יעדים, עם עצירות בדרך" },
    { k: "trek",    icon: "🥾", t: "טרק רגלי",        d: "מקטעי הליכה, לינה לאורך המסלול" },
    { k: "cycle",   icon: "🚴", t: "אופניים",         d: "ימי רכיבה, מרחק ושיפועים" },
    { k: "moto",    icon: "🏍️", t: "אופנועים",        d: "כבישים מתפתלים, עצירות דלק וקפה" },
    { k: "caravan", icon: "🚐", t: "קרוואן",          d: "ואן או קרוואן, לינה באתרים" },
    { k: "resort",  icon: "🏖️", t: "ריזורט / בטן-גב", d: "בסיס אחד, ימים רגועים, הרבה זמן חופשי" },
    { k: "mixed",   icon: "🧭", t: "מעורב",           d: "קצת מהכול, לפי מה שהיעדים מזמינים" },
  ];

  const INTERESTS = [
    "אוכל", "שווקים", "היסטוריה", "מוזיאונים", "טבע", "נופים",
    "חופים", "יין", "אדריכלות", "חיי לילה", "קניות", "ספורט",
    "צילום", "מקומות פחות מוכרים", "עם ילדים",
  ];

  const PACE = [
    { k: "easy",   t: "רגוע",  d: "בוקר מאוחר, פחות עצירות" },
    { k: "normal", t: "רגיל",  d: "יום מלא אבל לא דחוס" },
    { k: "packed", t: "דחוס",  d: "מוציאים מהיום את המקסימום" },
  ];

  const BUDGET = [
    { k: "low",  t: "חסכוני" },
    { k: "mid",  t: "בינוני" },
    { k: "high", t: "נוח" },
  ];

  const LODGING = [
    { k: "hotel", t: "מלונות" }, { k: "apartment", t: "דירות" },
    { k: "hostel", t: "אכסניות" }, { k: "camp", t: "קמפינג" },
    { k: "refuge", t: "בקתות" }, { k: "mixed", t: "מעורב" },
  ];

  /*
   * איך מתניידים בתוך העיר.
   *
   * זו אינה שאלת סגנון אלא שאלה שמשנה את המסלול: מי שהולך ברגל צריך
   * יום שכל תחנותיו באותו רובע, ומי שלוקח מוניות יכול לקפוץ בין שני
   * קצוות העיר באותו בוקר. בלי לשאול, המתכנן מניח — ולרוב מניח הליכה.
   *
   * זה גם מה שקובע מתי מסומן קטע כ"נוח יותר במונית" במסלול היומי.
   */
  const AROUND = [
    { k: "walk",    t: "🚶 ברגל" },
    { k: "transit", t: "🚇 תחבורה ציבורית" },
    { k: "taxi",    t: "🚕 מוניות" },
    { k: "mix",     t: "משולב" },
  ];

  /** שלבי האשף, לפי הסדר */
  const STEPS = ["kind", "where", "when", "who", "how"];
  const STEP_TITLE = {
    kind: "איזה טיול",
    where: "לאן",
    when: "מתי",
    who: "מי",
    how: "איך",
  };

  /* ------------------------------------------------------------------ */
  /*  מצב                                                               */
  /* ------------------------------------------------------------------ */

  let ctx = null;            // { onDone }
  let el = null;
  let at = 0;                // השלב הנוכחי
  let b = null;              // התדריך
  let busy = null;           // מצב הבנייה: { step, of, note, err }
  let lookups = new Map();   // שם יעד -> הבטחה של איתור

  const blank = () => {
    const soon = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
    const back = new Date(Date.now() + 34 * 864e5).toISOString().slice(0, 10);
    return {
      kind: "",
      stops: [{ name: "", nights: 3, place: null, state: "" }],
      from: soon, to: back,
      outTime: "", backTime: "",
      /* null = עוד לא ענו. נשאל רק בטיול עיר, שבו זה משנה את התוכן
         ולא רק את הסגנון. */
      firstTime: null,
      /*
       * החבורות. הראשונה היא תמיד מי שפותח את הטיול, ולכן היא גם
       * המנהל. כל אחת היא זוג או יחיד — וטיול יכול להיות כל תערובת
       * שלהם, כי כך נוסעים באמת.
       */
      parties: [{ kind: "couple", names: ["", ""], email: "", phone: "" }],
      pace: "normal",
      /* "משולב" אינו "לא ענו" אלא התשובה הסבירה: רוב האנשים הולכים
         כשקרוב ולוקחים משהו כשרחוק. */
      getAround: "mix",
      interests: [],
      budget: "mid",
      lodging: "hotel",
      currency: "€",
      musts: "",
      limits: "",
      title: "",
    };
  };

  /* ------------------------------------------------------------------ */
  /*  עזרים                                                             */
  /* ------------------------------------------------------------------ */

  const days = () => {
    const a = Date.parse(b.from + "T12:00:00Z");
    const z = Date.parse(b.to + "T12:00:00Z");
    if (!Number.isFinite(a) || !Number.isFinite(z) || z < a) return 0;
    return Math.min(90, Math.round((z - a) / 864e5) + 1);
  };

  const nightsAsked = () =>
    b.stops.reduce((sum, s) => sum + (Math.max(1, Number(s.nights) || 1)), 0);

  /** היעדים שיש להם שם — רק הם נחשבים */
  const realStops = () => b.stops.filter((s) => s.name.trim());

  /**
   * איתור יעד. רץ פעם אחת לכל מחרוזת, ומה שלא אותר אינו עוצר דבר:
   * טיול בלי קואורדינטות ייבנה, אבל בלי מפה ובלי תחזית.
   */
  async function lookup(i) {
    const stop = b.stops[i];
    const q = (stop?.name || "").trim();
    if (!stop || q.length < 2) {
      if (stop) { stop.place = null; stop.state = ""; }
      return;
    }
    if (stop.place?.q === q) return;
    if (lookups.has(q)) {
      const hit = await lookups.get(q);
      stop.place = hit;
      stop.state = hit ? "" : "miss";
      return;
    }

    stop.state = "busy";
    paintStop(i);
    const run = (async () => {
      try {
        const res = await fetch(`/api/geo?q=${encodeURIComponent(q)}`);
        const data = await TripAPI.readJson(res);
        return data?.found ? { ...data.place, q } : null;
      } catch {
        return null;
      }
    })();
    lookups.set(q, run);

    const hit = await run;
    // המשתמש אולי כבר מחק את השורה או שינה את הטקסט
    if (b.stops[i] !== stop || stop.name.trim() !== q) return;
    stop.place = hit;
    stop.state = hit ? "" : "miss";
    paintStop(i);
  }

  /**
   * שורת האיתור של יעד אחד — ולא ציור מחדש של האשף.
   *
   * זה לא אופטימיזציה. האיתור מופעל ב-focusout, כלומר **בדיוק** ברגע
   * שהמשתמש עבר לשדה הבא; ציור מחדש שם מחליף את ה-DOM מתחת לאצבע,
   * והתו שהוקלד אחריו נכתב לאלמנט שכבר אינו בדף ונעלם.
   */
  function paintStop(i) {
    const row = el?.querySelector(`[data-wz-row="${i}"] .wz__stop-at`);
    if (row) row.innerHTML = stopNote(b.stops[i]);
  }

  /** כל האיתורים שעדיין רצים — לפני בנייה ממתינים להם */
  const allLookups = () => Promise.all([...lookups.values()]);

  /* ------------------------------------------------------------------ */
  /*  ולידציה לכל שלב                                                   */
  /* ------------------------------------------------------------------ */

  function problem(step) {
    if (step === "kind" && !b.kind) return "בחרו סוג טיול — זה מה שקובע איך נראה יום.";
    if (step === "where") {
      if (!realStops().length) return "צריך לפחות יעד אחד.";
    }
    if (step === "when") {
      if (!b.from || !b.to) return "צריך תאריך יציאה ותאריך חזרה.";
      if (b.to < b.from) return "תאריך החזרה מוקדם מתאריך היציאה.";
      if (!days()) return "טווח התאריכים אינו תקין.";
      if (days() > 60) return "הטווח ארוך מ-60 ימים — בדקו את התאריכים.";
    }
    if (step === "who") {
      const all = b.parties.flatMap((p) => p.names).filter((n) => n.trim());
      if (!all.length) return "צריך לפחות נוסע אחד — ההוצאות נרשמות על שמות.";
      const empty = b.parties.findIndex((p) => !p.names.some((n) => n.trim()));
      if (empty >= 0) return `חבורה ${empty + 1} בלי אף שם — מלאו אותה או הסירו אותה.`;
    }
    return "";
  }

  /* ------------------------------------------------------------------ */
  /*  הציור                                                             */
  /* ------------------------------------------------------------------ */

  function paint() {
    if (!el) return;
    if (busy) return paintBusy();

    const step = STEPS[at];
    const err = el.dataset.err || "";

    el.innerHTML = `
      <div class="ov-head">
        <h2>➕ טיול חדש</h2>
        <button type="button" class="icon-btn" data-wz-x aria-label="ביטול">✕</button>
      </div>

      <div class="wz__bar" role="progressbar" aria-valuemin="1"
           aria-valuemax="${STEPS.length}" aria-valuenow="${at + 1}">
        ${STEPS.map(
          (s, i) =>
            `<span class="wz__dot${i === at ? " is-on" : ""}${i < at ? " is-done" : ""}"
                   title="${esc(STEP_TITLE[s])}">${i + 1}</span>`
        ).join("")}
      </div>

      <div class="wz__body">
        <h3 class="wz__h">${esc(STEP_TITLE[step])}</h3>
        ${view(step)}
        ${err ? `<p class="wz__err">${esc(err)}</p>` : ""}
      </div>

      <div class="ov-foot wz__foot">
        <button type="button" class="btn" data-wz-prev>${at ? "חזרה" : "ביטול"}</button>
        ${
          at === STEPS.length - 1
            ? `<button type="button" class="btn" data-wz-empty>צור שלד ריק</button>
               <button type="button" class="btn btn--primary" data-wz-make>✨ בנה לי את הטיול</button>`
            : `<button type="button" class="btn btn--primary" data-wz-next>הבא</button>`
        }
      </div>`;
  }

  function view(step) {
    if (step === "kind") return viewKind();
    if (step === "where") return viewWhere();
    if (step === "when") return viewWhen();
    if (step === "who") return viewWho();
    return viewHow();
  }

  /* ---------- איזה טיול ---------- */

  const viewKind = () => `
    <p class="wz__lead">סוג הטיול קובע מה נחשב יום סביר — כמה ק"מ, כמה עצירות, ואיפה ישנים.</p>
    <div class="wz__kinds" role="radiogroup" aria-label="סוג הטיול">
      ${KINDS.map(
        (k) => `
        <button type="button" class="wz__kind${b.kind === k.k ? " is-on" : ""}"
                role="radio" aria-checked="${b.kind === k.k}" data-wz-kind="${k.k}">
          <span class="wz__kind-i" aria-hidden="true">${k.icon}</span>
          <b>${esc(k.t)}</b>
          <small>${esc(k.d)}</small>
        </button>`
      ).join("")}
    </div>`;

  /* ---------- לאן ---------- */

  function viewWhere() {
    const n = days();
    const asked = nightsAsked();
    const gap = n ? asked - (n - 1) : 0;
    return `
      <p class="wz__lead">יעד אחד או כמה, לפי סדר הנסיעה. מספר הלילות בכל יעד הוא
        מה שהופך רשימה למסלול.</p>
      <div class="wz__stops">
        ${b.stops
          .map(
            (s, i) => `
          <div class="wz__stop" data-wz-row="${i}">
            <span class="wz__stop-n">${i + 1}</span>
            <div class="wz__stop-main">
              <input type="text" data-wz-stop="${i}" value="${esc(s.name)}"
                     placeholder="עיר, אזור או נקודת מוצא" autocomplete="off" />
              <p class="wz__stop-at">${stopNote(s)}</p>
            </div>
            <label class="wz__stop-nights">לילות
              <input type="number" min="0" max="60" data-wz-nights="${i}" value="${esc(s.nights)}" />
            </label>
            <div class="wz__stop-acts">
              <button type="button" class="icon-btn" data-wz-up="${i}" ${i ? "" : "disabled"}
                      aria-label="הזזה למעלה">↑</button>
              <button type="button" class="icon-btn" data-wz-del="${i}"
                      ${b.stops.length > 1 ? "" : "disabled"} aria-label="מחיקה">🗑️</button>
            </div>
          </div>`
          )
          .join("")}
      </div>
      <button type="button" class="btn btn--sm" data-wz-add>➕ עוד יעד</button>
      ${
        n && gap
          ? `<p class="wz__hint">${
              gap > 0
                ? `ביקשתם ${asked} לילות והטיול הוא ${n - 1}. אתאים את החלוקה.`
                : `נשארו ${-gap} לילות בלי יעד. אחלק אותם בין היעדים שבחרתם.`
            }</p>`
          : ""
      }
      ${viewFirst()}`;
  }

  function stopNote(s) {
    if (s.state === "busy") return "מאתר…";
    if (s.state === "miss") return "לא מצאתי את היעד הזה — אפשר להמשיך, אבל בלי מפה ותחזית.";
    if (s.place) {
      return `📍 ${esc([s.place.name, s.place.admin, s.place.country].filter(Boolean).join(", "))}`;
    }
    return "";
  }

  /**
   * ביקור ראשון או חוזר.
   *
   * ── למה רק בטיול עיר ──
   * בעיר ההבדל הוא בתוכן: מי שבא בפעם הראשונה צריך את מה שאסור
   * לפספס, ומי שכבר היה צריך בדיוק את ההפך. בטרק, ברכיבה או בקרוואן
   * המסלול נקבע מהשטח ומהמרחקים, והשאלה הזו לא הייתה משנה אותו.
   *
   * ── ואי-מענה הוא תשובה ──
   * זוג שהיה בעיר פעם אחת לפני עשר שנים אינו "כבר היה" ואינו "פעם
   * ראשונה". השאלה אינה חוסמת את ההמשך, ובלי תשובה השרת פשוט אינו
   * מקבל את הכלל — עדיף מלאלץ בחירה באחת משתי תשובות שגויות.
   */
  function viewFirst() {
    if (b.kind !== "city") return "";
    /* השם נלקח מהשדה עצמו ולא מהיעד שאותר: הכתיבה אינה מציירת מחדש
       (אחרת השדה היה מאבד מיקוד), ולכן "ליסבון" קיים כאן לפני שהאיתור
       חזר. כשאין עדיין שם — שאלה כללית. */
    const one = b.stops.length === 1;
    const name = one ? String(b.stops[0]?.name || "").trim() : "";

    const opt = (v, t, d) => `
      <button type="button" class="wz__opt${b.firstTime === v ? " is-on" : ""}"
              role="radio" aria-checked="${b.firstTime === v}"
              data-wz-first="${v === null ? "skip" : v}">
        <b>${esc(t)}</b><small>${esc(d)}</small>
      </button>`;

    return `
      <div class="wz__grp">
        <span class="wz__lbl">${
          name
            ? `הביקור הראשון שלכם ב${esc(name)}?`
            : one ? "הביקור הראשון שלכם ביעד?" : "הביקור הראשון שלכם ביעדים האלה?"
        }</span>
        <div class="wz__choice" role="radiogroup" aria-label="ביקור ראשון או חוזר">
          ${opt(true, "כן, פעם ראשונה", "נכניס את מה שאסור לפספס")}
          ${opt(false, "כבר היינו", "נדלג על המובן מאליו ונלך לפחות מוכר")}
        </div>
      </div>`;
  }

  /* ---------- מתי ---------- */

  function viewWhen() {
    const n = days();
    return `
      <div class="wz__row">
        <label>יציאה <input type="date" data-wz-f="from" value="${esc(b.from)}" /></label>
        <label>חזרה <input type="date" data-wz-f="to" value="${esc(b.to)}" /></label>
      </div>
      <p class="wz__hint">${n ? `${n} ימים · ${Math.max(n - 1, 0)} לילות` : "בחרו תאריכים"}</p>

      <p class="wz__lead">השעות קובעות כמה נכנס ליום הראשון ולאחרון. אם עוד לא
        ידוע — אפשר להשאיר ריק.</p>
      <div class="wz__row">
        <label>שעת הגעה ליעד
          <input type="time" data-wz-f="outTime" value="${esc(b.outTime)}" /></label>
        <label>שעת יציאה חזרה
          <input type="time" data-wz-f="backTime" value="${esc(b.backTime)}" /></label>
      </div>`;
  }

  /* ---------- מי ---------- */

  /**
   * מי נוסע — חבורה־חבורה.
   *
   * ── למה חבורות ולא רשימת שמות ──
   * הקיזוז עובד בין ארנקים, לא בין אנשים: זוג משלם מארנק אחד. החבורה
   * היא גם מי שמקבל קישור אחד ותפקיד אחד. לכן היא היחידה כאן, והיא
   * יכולה להיות זוג או יחיד — וטיול יכול להיות כל תערובת שלהם.
   *
   * החבורה הראשונה היא שלכם: מי שפותח את הטיול הוא המנהל שלו.
   */
  function viewWho() {
    return `
      <p class="wz__hint">
        החבורה הראשונה היא שלכם. אפשר להוסיף כאן זוגות ויחידים —
        ואחרי שהטיול ייווצר תוכלו לשלוח לכל אחד מהם קישור אישי.
      </p>

      <div class="wz__parties">
        ${b.parties.map((p, i) => partyCard(p, i)).join("")}
      </div>

      <div class="wz__add">
        <button type="button" class="btn btn--sm" data-wz-padd="couple">➕ זוג</button>
        <button type="button" class="btn btn--sm" data-wz-padd="single">➕ יחיד</button>
      </div>`;
  }

  function partyCard(p, i) {
    const single = p.kind === "single";
    const mine = i === 0;
    return `
      <div class="wz__party">
        <div class="wz__party-head">
          <b>${single ? "🧍" : "👫"} ${mine ? "אנחנו" : `חבורה ${i + 1}`}</b>
          <div class="wz__party-kind">
            <button type="button" class="wz__mini${single ? "" : " is-on"}"
                    data-wz-pkind="${i}" data-k="couple">זוג</button>
            <button type="button" class="wz__mini${single ? " is-on" : ""}"
                    data-wz-pkind="${i}" data-k="single">יחיד</button>
          </div>
          ${mine ? "" : `<button type="button" class="trip-row__del" data-wz-pdel="${i}"
               aria-label="הסרת החבורה">🗑️</button>`}
        </div>

        <div class="wz__row">
          ${p.names.map((n, j) => `<label>${single ? "שם" : `נוסע ${j + 1}`}
            <input type="text" data-wz-pname="${i}" data-j="${j}" value="${esc(n)}"
                   placeholder="שם" autocomplete="off" /></label>`).join("")}
        </div>

        ${mine ? "" : `<div class="wz__row">
          <label>מייל <span class="muted">(לשליחת הקישור)</span>
            <input type="email" data-wz-pmail="${i}" value="${esc(p.email)}"
                   placeholder="name@example.com" autocomplete="off" /></label>
          <label>נייד
            <input type="tel" data-wz-pphone="${i}" value="${esc(p.phone)}"
                   placeholder="054-0000000" inputmode="tel" autocomplete="off" /></label>
        </div>`}
      </div>`;
  }

  /** החבורות להזמנה: הכול חוץ מהראשונה, שהיא של מי שפותח את הטיול */
  const guests = () =>
    b.parties.slice(1).map((p, i) => ({
      label: partyLabel(p, i + 1), kind: p.kind, email: p.email, phone: p.phone,
    }));

  /** התווית של חבורה: השמות שהוקלדו, או מספר כשעוד אין */
  function partyLabel(p, i) {
    const names = p.names.map((n) => n.trim()).filter(Boolean);
    if (names.length) return names.join(" ו");
    return p.kind === "single" ? `יחיד ${i + 1}` : `זוג ${i + 1}`;
  }

  /* ---------- איך ---------- */

  const chip = (on, attr, text) =>
    `<button type="button" class="wz__chip${on ? " is-on" : ""}" ${attr}
       aria-pressed="${on}">${esc(text)}</button>`;

  const viewHow = () => `
    <label class="wz__fld">שם הטיול <span class="muted">(לא חובה)</span>
      <input type="text" data-wz-f="title" value="${esc(b.title)}"
             placeholder="ברירת מחדל: שם היעד" autocomplete="off" /></label>

    <div class="wz__grp"><span class="wz__lbl">קצב</span>
      <div class="wz__chips">${PACE.map((p) => chip(b.pace === p.k, `data-wz-pace="${p.k}"`, `${p.t} · ${p.d}`)).join("")}</div>
    </div>

    <div class="wz__grp"><span class="wz__lbl">מה מעניין אתכם</span>
      <div class="wz__chips">${INTERESTS.map((t) => chip(b.interests.includes(t), `data-wz-int="${esc(t)}"`, t)).join("")}</div>
    </div>

    <div class="wz__grp"><span class="wz__lbl">תקציב</span>
      <div class="wz__chips">${BUDGET.map((x) => chip(b.budget === x.k, `data-wz-budget="${x.k}"`, x.t)).join("")}</div>
    </div>

    <div class="wz__grp"><span class="wz__lbl">לינה</span>
      <div class="wz__chips">${LODGING.map((x) => chip(b.lodging === x.k, `data-wz-lodging="${x.k}"`, x.t)).join("")}</div>
    </div>

    <div class="wz__grp">
      <span class="wz__lbl">איך אתם אוהבים להתנייד בעיר</span>
      <div class="wz__chips">${AROUND.map((x) => chip(b.getAround === x.k, `data-wz-around="${x.k}"`, x.t)).join("")}</div>
      <p class="wz__note">קובע כמה רחוק זו מזו יכולות להיות תחנות באותו יום,
        וגם מתי המסלול יסמן שקטע נוח יותר במונית.</p>
    </div>

    <label class="wz__fld">מטבע מקומי
      <select data-wz-f="currency">
        ${["€ אירו|€", "$ דולר|$", "£ ליש\"ט|£", "₪ שקל|₪", "₾ לארי|₾"]
          .map((o) => {
            const [t, v] = o.split("|");
            return `<option value="${v}" ${b.currency === v ? "selected" : ""}>${esc(t)}</option>`;
          })
          .join("")}
      </select></label>

    <label class="wz__fld">חובה שייכנס <span class="muted">(לא חובה)</span>
      <textarea data-wz-f="musts" rows="2"
        placeholder="מקום, אתר, מסעדה או יום שאתם לא מוותרים עליו">${esc(b.musts)}</textarea></label>

    <label class="wz__fld">מגבלות והעדפות <span class="muted">(לא חובה)</span>
      <textarea data-wz-f="limits" rows="2"
        placeholder="ללא גלוטן, קושי בהליכה, עם תינוק, בלי קימה מוקדמת…">${esc(b.limits)}</textarea></label>

    ${lessonsNote()}`;

  /*
   * הלקחים מטיולים קודמים, כאן ולא בשקט.
   *
   * הם נכנסים לתדריך בין אם רואים אותם ובין אם לא, ולכן הם חייבים
   * להיות גלויים: תכנון שמושפע ממשהו שהמשתמש לא יודע עליו הוא תכנון
   * שהוא לא יכול להסביר לעצמו.
   */
  const lessonsNote = () => {
    if (typeof TripLessons === "undefined") return "";
    const list = TripLessons.all();
    if (!list.length) return "";
    const some = list.slice(0, 3).map((l) => l.text);
    return `<p class="wz__lessons">🧠 <b>${list.length}
      ${list.length === 1 ? "לקח" : "לקחים"} מטיולים קודמים</b> ייכנסו לתכנון:
      ${esc(some.join(" · "))}${list.length > 3 ? " ועוד" : ""}.
      <span class="muted">אפשר לערוך אותם בלשונית מידע וציוד.</span></p>`;
  };

  /* ---------- מסך הבנייה ---------- */

  function paintBusy() {
    const pct = busy.of ? Math.round((busy.step / busy.of) * 100) : 0;
    el.innerHTML = `
      <div class="ov-head"><h2>✨ בונה את הטיול</h2></div>
      <div class="wz__body wz__busy">
        <div class="wz__prog"><i style="inline-size:${pct}%"></i></div>
        <p class="wz__busy-txt">${esc(busy.note || "")}</p>
        ${busy.err ? `<p class="wz__err">${esc(busy.err)}</p>` : ""}
        ${
          busy.err
            ? `<div class="wz__acts">
                 <button type="button" class="btn" data-wz-back-edit>חזרה לתדריך</button>
                 <button type="button" class="btn btn--primary" data-wz-make>נסו שוב</button>
               </div>`
            : '<p class="muted sm">זה לוקח כחצי דקה. אפשר להשאיר את המסך פתוח.</p>'
        }
      </div>`;
  }

  /* ------------------------------------------------------------------ */
  /*  הבנייה                                                            */
  /* ------------------------------------------------------------------ */

  /** התדריך כפי שהשרת מקבל אותו */
  function brief() {
    const n = days();
    const stops = realStops();
    // חלוקת לילות: מה שהמשתמש ביקש, מנורמל לאורך הטיול בפועל
    const asked = stops.reduce((s, x) => s + Math.max(1, Number(x.nights) || 1), 0);
    const nights = Math.max(n - 1, 1);
    const scale = asked ? nights / asked : 1;
    let left = nights;
    const out = stops.map((s, i) => {
      const want = Math.max(1, Number(s.nights) || 1);
      const got = i === stops.length - 1 ? left : Math.max(1, Math.round(want * scale));
      left -= got;
      /* הקואורדינטות נשלחות עם היעד: השרת מחפש את המקומות **בתוך**
         תיבת היעד, ובלי תיבה הוא לא מוצא דבר — גם לא "תחנת סאו בנטו". */
      const p = s.place;
      return {
        name: s.name.trim(),
        nights: Math.max(1, got),
        ...(p && Number.isFinite(p.lat) ? { lat: p.lat, lng: p.lng } : {}),
      };
    });

    return {
      kind: b.kind,
      stops: out,
      from: b.from,
      to: b.to,
      outTime: b.outTime,
      backTime: b.backTime,
      pace: b.pace,
      interests: b.interests,
      budget: b.budget,
      lodging: b.lodging,
      getAround: b.getAround,
      /* רק בטיול עיר: בשאר הסוגים המסלול נקבע מהשטח ומהמרחקים */
      firstTime: b.kind === "city" ? b.firstTime : null,
      travellers: b.parties.flatMap((p) => p.names).filter((x) => x.trim()).length || 2,
      currency: b.currency,
      musts: b.musts,
      limits: b.limits,
      /* מה שנלמד בטיולים קודמים. נשלח כטקסט ונכנס לתדריך — ראו
         ‎TripLessons ו-plan.mts. */
      lessons: typeof TripLessons === "undefined" ? "" : TripLessons.forPlanner(),
    };
  }

  async function call(payload) {
    const res = await fetch("/api/plan", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...payload, code: localStorage.getItem("ai:code") || "" }),
    });
    const data = await TripAPI.readJson(res);
    if (!res.ok || !data || data.error) {
      throw new Error(data?.error || `הבנייה נכשלה (${res.status})`);
    }
    return data;
  }

  /** יוצר את המסמך הריק מהתדריך, ומחזיר אותו */
  function makeDoc() {
    /* כל נוסע נושא את מספר החבורה שלו — זה מה שהקיזוז מחשב לפיו */
    const travellers = b.parties.flatMap((p, i) =>
      p.names.map((n) => ({ name: n.trim(), couple: i + 1 })).filter((t) => t.name)
    );
    const stops = realStops().map((s) => ({
      name: s.name.trim(),
      nights: Math.max(1, Number(s.nights) || 1),
      place: s.place || null,
    }));
    return TripStore.create({
      myParty: partyLabel(b.parties[0], 0),
      title: b.title.trim() || stops[0]?.name || "טיול חדש",
      stops,
      kind: b.kind,
      from: b.from,
      to: b.to,
      outTime: b.outTime,
      backTime: b.backTime,
      currency: b.currency,
      notes: b.musts,
      travellers,
      brief: brief(),
      /* לקחי הציוד נכנסים לרשימה של הטיול החדש כפריטים לכל דבר —
         זה החצי השני של מה שהמתכנן מקבל כטקסט */
      packLessons: typeof TripLessons === "undefined" ? [] : TripLessons.packItems(),
    });
  }

  async function build() {
    busy = { step: 0, of: 1, note: "מאתר את היעדים…", err: "" };
    paint();
    await allLookups();

    const doc = makeDoc();
    const spec = brief();
    const n = days();
    // מנה של שלושה ימים בקריאה: קצר מספיק כדי לחזור, ארוך מספיק כדי
    // שהמודל יראה רצף ולא יום בודד מנותק
    const batches = [];
    for (let i = 1; i <= n; i += 3) {
      batches.push(Array.from({ length: Math.min(3, n - i + 1) }, (_, k) => i + k));
    }

    busy = { step: 0, of: batches.length + 1, note: `בונה את מבנה הטיול — ${n} ימים…`, err: "" };
    paint();

    try {
      const sk = (await call({ phase: "skeleton", brief: spec })).skeleton;
      busy.step = 1;
      TripStore.applyPlan(doc.id, sk, []);

      const all = [];
      for (const want of batches) {
        busy.note = `מפרט ${want.length > 1 ? `ימים ${want[0]}–${want[want.length - 1]}` : `יום ${want[0]}`} מתוך ${n}…`;
        paint();
        const got = await call({ phase: "detail", brief: spec, skeleton: sk, want });
        all.push(...(got.days || []));
        // שופכים כל מנה מיד: גם אם משהו ייפול בהמשך, מה שנבנה נשמר
        TripStore.applyPlan(doc.id, sk, got.days || []);
        busy.step++;
        paint();
      }

      const missed = all.flatMap((d) => d.unresolved || []);
      busy = null;
      ctx.onDone(TripStore.setActive(doc.id), { missed, note: sk.note || "", guests: guests() });
    } catch (e) {
      busy.err = e.message || "הבנייה נכשלה.";
      // המסמך כבר קיים ושמור. מי שלא רוצה לנסות שוב — יש לו טיול לערוך.
      busy.doneId = doc.id;
      paint();
    }
  }

  /* ------------------------------------------------------------------ */
  /*  אירועים                                                           */
  /* ------------------------------------------------------------------ */

  function next() {
    const bad = problem(STEPS[at]);
    if (bad) { el.dataset.err = bad; return paint(); }
    el.dataset.err = "";
    at = Math.min(at + 1, STEPS.length - 1);
    paint();
  }

  function bind() {
    el.addEventListener("click", (e) => {
      const t = e.target;

      if (t.closest("[data-wz-x]")) return ctx.onCancel();
      if (t.closest("[data-wz-prev]")) {
        if (!at) return ctx.onCancel();
        at--; el.dataset.err = ""; return paint();
      }
      if (t.closest("[data-wz-next]")) return next();
      if (t.closest("[data-wz-back-edit]")) { busy = null; return paint(); }

      const kind = t.closest("[data-wz-kind]");
      if (kind) { b.kind = kind.dataset.wzKind; el.dataset.err = ""; paint(); return next(); }

      const add = t.closest("[data-wz-add]");
      if (add) { b.stops.push({ name: "", nights: 2, place: null, state: "" }); return paint(); }

      const del = t.closest("[data-wz-del]");
      if (del) {
        if (b.stops.length > 1) b.stops.splice(Number(del.dataset.wzDel), 1);
        return paint();
      }
      const up = t.closest("[data-wz-up]");
      if (up) {
        const i = Number(up.dataset.wzUp);
        if (i > 0) b.stops.splice(i - 1, 0, b.stops.splice(i, 1)[0]);
        return paint();
      }

      /* ---- חבורות ---- */
      const padd = t.closest("[data-wz-padd]");
      if (padd) {
        const kind = padd.dataset.wzPadd;
        if (b.parties.length >= 20) return;
        b.parties.push({ kind, names: kind === "single" ? [""] : ["", ""], email: "", phone: "" });
        return paint();
      }
      const pdel = t.closest("[data-wz-pdel]");
      if (pdel) { b.parties.splice(Number(pdel.dataset.wzPdel), 1); return paint(); }

      const pkind = t.closest("[data-wz-pkind]");
      if (pkind) {
        const party = b.parties[Number(pkind.dataset.wzPkind)];
        const to = pkind.dataset.k;
        if (!party || party.kind === to) return;
        party.kind = to;
        /* השם הראשון נשמר במעבר: מי שהקליד שם ואז גילה שהוא נוסע לבד
           לא אמור להקליד אותו שוב */
        party.names = to === "single" ? [party.names[0] || ""] : [party.names[0] || "", ""];
        return paint();
      }

      const fst = t.closest("[data-wz-first]");
      if (fst) {
        const v = fst.dataset.wzFirst === "true";
        // לחיצה שנייה על אותה תשובה מבטלת אותה
        b.firstTime = b.firstTime === v ? null : v;
        return paint();
      }

      const pace = t.closest("[data-wz-pace]");
      if (pace) { b.pace = pace.dataset.wzPace; return paint(); }

      const bud = t.closest("[data-wz-budget]");
      if (bud) { b.budget = bud.dataset.wzBudget; return paint(); }

      const lod = t.closest("[data-wz-lodging]");
      if (lod) { b.lodging = lod.dataset.wzLodging; return paint(); }

      const arnd = t.closest("[data-wz-around]");
      if (arnd) { b.getAround = arnd.dataset.wzAround; return paint(); }

      const int = t.closest("[data-wz-int]");
      if (int) {
        const v = int.dataset.wzInt;
        const i = b.interests.indexOf(v);
        if (i >= 0) b.interests.splice(i, 1);
        else b.interests.push(v);
        return paint();
      }

      if (t.closest("[data-wz-make]")) {
        const bad = STEPS.map(problem).find(Boolean);
        if (bad) { el.dataset.err = bad; busy = null; at = STEPS.findIndex((s) => problem(s)); return paint(); }
        return build();
      }

      if (t.closest("[data-wz-empty]")) {
        const bad = STEPS.map(problem).find(Boolean);
        if (bad) { el.dataset.err = bad; at = STEPS.findIndex((s) => problem(s)); return paint(); }
        return allLookups().then(() =>
          ctx.onDone(makeDoc(), { missed: [], note: "", guests: guests() }));
      }
    });

    el.addEventListener("input", (e) => {
      const t = e.target;
      const f = t.dataset.wzF;
      if (f) { b[f] = t.value; if (f === "from" || f === "to") paintHint(); return; }

      const si = t.dataset.wzStop;
      if (si !== undefined) { b.stops[Number(si)].name = t.value; return; }

      const ni = t.dataset.wzNights;
      if (ni !== undefined) { b.stops[Number(ni)].nights = t.value; return; }

      const pn = t.dataset.wzPname;
      if (pn !== undefined) { b.parties[Number(pn)].names[Number(t.dataset.j)] = t.value; return; }

      const pm = t.dataset.wzPmail;
      if (pm !== undefined) { b.parties[Number(pm)].email = t.value; return; }

      const pp = t.dataset.wzPphone;
      if (pp !== undefined) { b.parties[Number(pp)].phone = t.value; return; }
    });

    // איתור היעד קורה ביציאה מהשדה, לא בכל הקשה
    el.addEventListener("focusout", (e) => {
      const si = e.target.dataset?.wzStop;
      if (si !== undefined) lookup(Number(si));
    });
  }

  /** עדכון שורת האורך בלי לצייר מחדש — אחרת שדה התאריך מאבד מיקוד */
  function paintHint() {
    const hint = el.querySelector(".wz__hint");
    if (!hint) return;
    const n = days();
    hint.textContent = n ? `${n} ימים · ${Math.max(n - 1, 0)} לילות` : "בחרו תאריכים";
  }

  /* ------------------------------------------------------------------ */
  /*  חוץ                                                                */
  /* ------------------------------------------------------------------ */

  let bound = false;

  /**
   * ‎init יכול להיקרא יותר מפעם אחת — האפליקציה הריקה מחליפה את ה-host
   * אחרי שהוא כבר נקבע. המאזינים נקשרים פעם אחת בלבד: קשירה שנייה
   * הייתה מריצה כל לחיצה פעמיים, ולחיצה על "➕ זוג" הייתה מוסיפה שתי
   * חבורות.
   */
  function init(host) {
    ctx = host;
    el = document.getElementById("tripsWizard");
    if (el && !bound) { bind(); bound = true; }
  }

  /**
   * ‎seed — יעדים וסוג מטיול שכבר היה, כשפותחים "לתכנן טיול כזה שוב".
   *
   * התאריכים **אינם** מועתקים: טיול חדש הוא בתאריכים חדשים, והעתקת
   * תאריכים שעברו הייתה מייצרת טיול שכבר קרה. השמות והחבורות כן
   * מועתקים — אלה אותם אנשים.
   */
  function open(seed) {
    if (!el) return;
    at = 0;
    b = blank();
    if (seed) {
      if (seed.kind) b.kind = seed.kind;
      if (seed.title) b.title = seed.title;
      if (seed.currency) b.currency = seed.currency;
      if (seed.stops?.length) {
        b.stops = seed.stops.map((s) => ({
          name: String(s.name || ""), nights: Number(s.nights) || 3,
          place: null, state: "",
        }));
      }
      if (seed.parties?.length) b.parties = seed.parties;
      /* הטיול הקודם כבר היה, ולכן זה כבר לא הביקור הראשון */
      if (seed.kind === "city") b.firstTime = false;
    }
    busy = null;
    lookups = new Map();
    el.dataset.err = "";
    paint();
  }

  return { init, open, KINDS };
})();

if (typeof window !== "undefined") window.TripWizard = TripWizard;
