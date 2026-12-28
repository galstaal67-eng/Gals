/* =========================================================================
   מסך הבית: ארבעה ריבועים, ארבעה צרכים.

   ── מה הבעיה שזה פותר ──
   סרגל הלשוניות נושא אחת־עשרה לשוניות, והוא נגלל אופקית בטלפון. מי
   שיודע מה הוא מחפש מוצא אותו; מי שלא — רואה שלוש וחצי לשוניות
   ומנחש שיש עוד. התוצאה היא אפליקציה שאי אפשר ללמוד ממנה מה היא
   עושה, רק לחפש בה.

   ── ולמה ארבעה ולא אחד־עשר ──
   רשת של אחד־עשר אריחים שווי משקל היא אותו תפריט בפריסה אחרת: היא
   מראה הכול ואינה אומרת דבר. ארבעה ריבועים אומרים משפט: לאפליקציה
   הזו יש ארבע עבודות — לתכנן, להתכונן, לנסוע, ולעשות את זה ביחד.
   את השמונה־עשרה הפרטים אפשר לקרוא **בתוך** הריבוע, וכך מי שעומד
   מול המסך הזה בפעם הראשונה יודע מה יש כאן בלי להקיש אפילו פעם אחת.

   ── והנדסת אנוש ──
   הריבוע שמתאים לאן שהטיול נמצא עכשיו גדל ומסומן: לפני היציאה זה
   "לפני היציאה", ומהיום הראשון ואילך זה "בטיול". סימון מספרי יושב
   על מה שמחכה — בקשה בשיחה, מסמך של היום. הכותרת פותחת את המסך
   הראשי של הקבוצה; כל שורה בתוכה פותחת בדיוק את עצמה.

   הסרגל העליון נשאר כפי שהוא. מסך הבית הוא דרך להיכנס ולהבין, לא
   תחליף למעבר מהיר בין שתי לשוניות שכבר עובדים בהן.
   ========================================================================= */

const TripHome = (() => {
  const $ = (s, r = document) => r.querySelector(s);

  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
    );

  /*
   * ארבע הקבוצות.
   *
   * ‎go הוא מה שנפתח בהקשה על הכותרת — הפריט הראשי של הקבוצה.
   * ‎items הם הפרקים שבתוכה, וכל אחד פותח את עצמו.
   * ‎phase קושר קבוצה לשלב בטיול, וזה מה שקובע מי מודגש.
   */
  const GROUPS = [
    /*
     * מבט על הוא הטיול עצמו, ולכן הוא גם הבית של מה שמתאר אותו:
     * התרשים, לוח הזמנים של כל יום, והמפה. שלושתם עונים על אותה
     * שאלה בשלוש רמות זום.
     */
    {
      id: "overview",
      name: "מבט על",
      line: "הטיול כולו, יום אחר יום",
      shape: "globe",
      grad: ["#4fd4e8", "#3f7ff0"],
      phase: "planning",
      go: "over",
      items: [
        { id: "over",  tab: null,        name: "מבט על" },
        { id: "route", tab: "tab-route", name: "מסלול יומי" },
        { id: "map",   tab: "tab-map",   name: "מפה" },
      ],
    },
    /*
     * טיסות וכסף יחד.
     *
     * אלה שלושת הדברים שעולים כסף ושמזמינים מראש: הטיסה, האומדן
     * שתוכנן, ומה ששולם בפועל. "תכנון עלויות" הצטרף לכאן מהקבוצה
     * הקודמת — הוא ההמשך הישיר של "הוצאות בפועל", ולא של המסלול.
     */
    {
      id: "money",
      name: "טיסות והוצאות",
      line: "מה הזמנו, כמה תכננו, וכמה שילמנו",
      shape: "dart",
      grad: ["#5b8cf7", "#6c5cf0"],
      phase: null,
      go: "flights",
      items: [
        { id: "flights",  tab: "tab-flights",  name: "טיסות" },
        { id: "cost",     tab: "tab-cost",     name: "תכנון עלויות" },
        { id: "expenses", tab: "tab-expenses", name: "הוצאות בפועל" },
      ],
    },
    {
      id: "prep",
      name: "לפני היציאה",
      line: "מה לארוז, מה להזמין, ומה להראות בשער",
      shape: "cards",
      grad: ["#7b6bf5", "#c47bf0"],
      phase: "before",
      go: "info",
      items: [
        { id: "info", tab: "tab-info", name: "מידע וציוד" },
        { id: "docs", tab: "tab-docs", name: "מסמכים" },
      ],
    },
    /*
     * החירום יושב כאן, ולא ככפתור צף.
     *
     * הכפתור הורד לבקשת המשתמש. זה מרחיק את מוקדי החירום מהקשה אחת
     * לשתיים, ולכן הוא דווקא **ראשון** בקבוצה הזו ולא אחרון: אם כבר
     * שתי הקשות, שתיהן צריכות להיות בלי חיפוש.
     */
    {
      id: "live",
      name: "בטיול",
      line: "איפה אנחנו עכשיו, ומה עושים אם משהו קרה",
      shape: "radar",
      grad: ["#3fe0c8", "#2bb3d4"],
      phase: "during",
      go: "live",
      items: [
        { id: "sos",  tab: null,       name: "🆘 חירום" },
        { id: "live", tab: "tab-live", name: "עכשיו" },
        { id: "food", tab: "tab-food", name: "אוכל בסביבה" },
      ],
    },
    {
      id: "together",
      name: "ביחד",
      line: "מי נוסע, מה מבקשים, ומה לשפר",
      shape: "bubble",
      grad: ["#e79bf2", "#f0b48a"],
      phase: null,
      go: "chat",
      items: [
        { id: "chat",   tab: "tab-chat", name: "שיחת התכנון" },
        { id: "people", tab: null,       name: "מי בטיול" },
        { id: "tips",   tab: "tab-tips", name: "שיפורים" },
      ],
    },
  ];

  const ALL = GROUPS.flatMap((g) => g.items.map((x) => ({ ...x, group: g.id })));

  /*
   * הצורות, בשפה של התמונה: מילוי גרדיאנט וקווים דקיקים מעליו.
   * לא אייקון אלא עצם — כדור, כרטיסים, קשתות, בועה.
   */
  const SHAPES = {
    globe: `
      <circle cx="50" cy="50" r="33" fill="url(#g)"/>
      <g class="hm__ln">
        <ellipse cx="50" cy="50" rx="33" ry="13"/>
        <ellipse cx="50" cy="50" rx="13" ry="33"/>
        <path d="M17 50h66M50 17v66"/>
      </g>`,
    cards: `
      <rect x="20" y="32" width="42" height="50" rx="6" fill="url(#g)"/>
      <g class="hm__ln">
        <rect x="34" y="20" width="42" height="50" rx="6"/>
        <path d="M28 46h26M28 57h26M28 68h16"/>
      </g>`,
    radar: `
      <circle cx="50" cy="72" r="7" fill="url(#g)"/>
      <g class="hm__ln">
        <path d="M31 72a19 19 0 0 1 38 0"/>
        <path d="M21 72a29 29 0 0 1 58 0"/>
        <path d="M11 72a39 39 0 0 1 78 0"/>
      </g>`,
    bubble: `
      <path d="M20 26h58v38H46L30 80V64h-10z" fill="url(#g)"/>
      <g class="hm__ln"><path d="M33 40h32M33 51h22"/></g>`,
    /* מטוס נייר */
    dart: `
      <path d="M18 58L82 22 62 82 48 62z" fill="url(#g)"/>
      <g class="hm__ln"><path d="M82 22L48 62M48 62l14 20"/></g>`,
    /* רצועת מפה מקופלת, עם ✕ שמסמן יעד */
    strip: `
      <path d="M30 18h40v64H30z" fill="url(#g)"/>
      <g class="hm__ln">
        <path d="M30 34h40M30 50h40M30 66h40"/>
        <path d="M40 18v64M56 18v64"/>
        <path d="M58 24l6 6M64 24l-6 6"/>
      </g>`,
  };

  let host = null;      // { onPick, badgeOf, phaseOf, currentOf }
  let open = false;
  /* איזה ריבוע פרוש. null = "תחליט לבד", כלומר זה של השלב הנוכחי. */
  let openId = null;

  /*
   * ── למה הריבוע נפתח ולא רק מוביל ──
   * ריבוע סגור אומר מה יש כאן; ריבוע פתוח אומר מה בדיוק. ארבעה
   * ריבועים פתוחים בבת אחת הם קיר טקסט שצריך לגלול, וארבעה סגורים
   * הם תפריט שצריך לנחש. לכן הקשה ראשונה פותחת, והריבוע שמתאים
   * לשלב של הטיול כבר פתוח — מי שנכנס רואה מיד את מה שהוא צריך,
   * ואת השאר הוא פותח אם בא לו.
   */
  function groupHTML(g) {
    const [a, b] = g.grad;
    const gid = `hm-${g.id}`;
    const hot = g.phase !== null && host?.phaseOf?.() === g.phase;
    const here = g.items.some((x) => x.id === host?.currentOf?.());

    /*
     * ריבוע **אחד** פתוח, לא שניים.
     *
     * הגרסה הראשונה פתחה גם את ריבוע השלב וגם את זה שמכיל את המסך
     * שחזרנו ממנו, ואז "מצב הבית" נראה אחרת בכל חזרה. השלב מנצח:
     * הוא התשובה לשאלה "מה עכשיו", וההקשר של מאיפה חזרתי כבר מסומן
     * בשורה עצמה.
     */
    const anyHot = GROUPS.some((x) => x.phase !== null && host?.phaseOf?.() === x.phase);
    const open = openId === g.id || (openId === null && (hot || (!anyHot && here)));

    /* הסכום של הסימונים שבפנים, כדי שריבוע סגור לא יסתיר שמחכים לו */
    const sum = g.items.reduce((n, x) => n + (host?.badgeOf?.(x) || 0), 0);

    const rows = g.items
      .map((x) => {
        const n = host?.badgeOf?.(x) || 0;
        const on = x.id === host?.currentOf?.();
        return `<button type="button" class="hm__row${on ? " is-here" : ""}"
                  data-home-go="${esc(x.id)}">
                  <span>${esc(x.name)}</span>
                  ${n ? `<i class="hm__n">${esc(String(n))}</i>` : ""}
                </button>`;
      })
      .join("");

    return `
      <section class="hm__sq${hot ? " is-hot" : ""}${here ? " is-here" : ""}${open ? " is-open" : ""}"
               style="--a:${a};--b:${b}">
        <button type="button" class="hm__head"
                ${open ? `data-home-go="${esc(g.go)}"` : `data-home-open="${esc(g.id)}"`}>
          <span class="hm__art" aria-hidden="true">
            <svg viewBox="0 0 100 100" role="presentation">
              <defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/>
              </linearGradient></defs>
              ${(SHAPES[g.shape] || "").replace(/url\(#g\)/g, `url(#${gid})`)}
            </svg>
          </span>
          <span class="hm__ttl">
            <b>${esc(g.name)}</b>
            <small>${esc(g.line)}</small>
          </span>
          ${hot ? '<span class="hm__now">עכשיו</span>' : ""}
          ${!open && sum ? `<i class="hm__n hm__n--sq">${esc(String(sum))}</i>` : ""}
        </button>
        <div class="hm__rows">${rows}</div>
      </section>`;
  }

  function paint() {
    const box = $("#homeGrid");
    if (!box) return;
    box.innerHTML = GROUPS.map(groupHTML).join("");
    const sub = $("#homeSub");
    if (sub) sub.textContent = host?.subtitle?.() || "";

    /* גרסה + האם ה-Service Worker אכן שולט בדף. שתי העובדות שצריך
       כדי לדעת אם מכשיר מריץ את מה שנפרס, או עותק ישן מהמטמון. */
    const b = $("#homeBuild");
    if (b) {
      const v = document.querySelector('meta[name="build"]')?.content || "?";
      const sw = navigator.serviceWorker?.controller ? "מקוון" : "ללא SW";
      b.textContent = `גרסה ${v} · ${sw}`;
    }
  }

  /** רשומת היסטוריה אחת לכל כניסה למסך, כדי ש"אחורה" יחזיר הביתה */
  function pushScreen(id) {
    try { history.pushState({ tripScreen: id }, ""); } catch {}
  }

  function show() {
    const ov = $("#homeView");
    if (!ov) return;
    openId = null;              // שוב לפי השלב, ולא לפי מה שנפתח פעם
    paint();
    ov.hidden = false;
    open = true;
    document.body.classList.add("is-home");
    requestAnimationFrame(() => ov.classList.add("is-in"));
    $("#homeBtn")?.setAttribute("aria-expanded", "true");
  }

  function hide() {
    const ov = $("#homeView");
    if (!ov) return;
    ov.classList.remove("is-in");
    open = false;
    document.body.classList.remove("is-home");
    $("#homeBtn")?.setAttribute("aria-expanded", "false");
    /* ההסתרה מחכה לסיום המעבר, אחרת האריחים נעלמים באמצע */
    setTimeout(() => { if (!open) ov.hidden = true; }, 220);
  }

  function init(h) {
    host = h || {};
    const ov = $("#homeView");
    if (!ov) return;

    ov.addEventListener("click", (e) => {
      if (e.target.closest("[data-home-close]")) return hide();
      const op = e.target.closest("[data-home-open]");
      if (op) {
        openId = op.dataset.homeOpen;
        return paint();
      }

      const go = e.target.closest("[data-home-go]");
      if (!go) return;
      const item = ALL.find((x) => x.id === go.dataset.homeGo);
      if (!item) return;
      hide();
      pushScreen(item.id);
      host.onPick?.(item);
    });

    /* שני הכפתורים עושים את אותו דבר: ⊞ בכותרת ו"בית" הצף למטה.
       הצף הוא העיקרי — הכותרת נגללת, והוא לא. */
    /*
     * ── "אחורה" של הטלפון חוזר הביתה ──
     *
     * באנדרואיד חוזרים אחורה במחווה או בכפתור המערכת, לא בכפתור
     * שבתוך הדף. בלי הרשומה שנדחפת בכניסה למסך, ה"אחורה" הזה מצא
     * את הדף שלפני האפליקציה — כלומר **זרק את המשתמש החוצה** באמצע
     * הטיול, במקום להחזיר אותו לריבועים.
     *
     * כל כניסה למסך דוחפת רשומה אחת; כל "אחורה" צורך אחת ומחזיר
     * הביתה. מהבית עצמו "אחורה" יוצא מהאפליקציה, כמצופה, כי אין
     * שם מה לדחוף. המחסנית מתרוקנת מעצמה, ואין מלכודת.
     */
    window.addEventListener("popstate", () => show());

    $("#homeBtn")?.addEventListener("click", () => (open ? hide() : show()));
    $("#homeFab")?.addEventListener("click", () => (open ? hide() : show()));
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && open) hide(); });
  }

  /**
   * מסך הבית הוא נקודת הפתיחה.
   *
   * ── למה לא תמיד ──
   * מי שחוזר לאפליקציה באמצע יום טיול, או מי שהגיע מקישור הזמנה,
   * לא צריך לעבור דרך תפריט. לכן הפתיחה האוטומטית היא פעם אחת
   * לכניסה — ולא בכל טעינה מחדש של אותה כניסה.
   */
  const SEEN = "home:seen";

  function openFirst() {
    try {
      if (sessionStorage.getItem(SEEN)) return false;
      sessionStorage.setItem(SEEN, "1");
    } catch { /* אחסון חסום — נפתח, וזה בסדר */ }
    show();
    return true;
  }

  return { init, show, hide, paint, openFirst, GROUPS, ALL, isOpen: () => open };
})();

if (typeof window !== "undefined") window.TripHome = TripHome;
