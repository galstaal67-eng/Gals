/* =========================================================================
   מה אומרים היום, כשהטיול עוד לא התחיל.

   ── למה מודול משותף ──
   את אותה הודעה צריכים שני צדדים: הקוביה בתוך האפליקציה, והשרת ששולח
   התראה בבוקר למי שאינו פותח אותה. שתי גרסאות של אותו טקסט היו נפרדות
   תוך שבוע, והמשתמש היה מקבל שתי תזכורות שונות על אותו יום.

   ── ומה הופך אותה למגניבה ──
   לא ניסוח נלהב, אלא **תוכן אמיתי מהטיול שלהם**: מה מחכה ביום מסוים,
   טיפ שנכתב לאותו יום, פריט ציוד שעוד לא ארזו. "עוד 12 ימים" לבדו הוא
   מונה; "עוד 12 ימים, וביום 4 אתם עולים לקזבגי" הוא תזכורת.

   ── והרוטציה דטרמיניסטית ──
   הזווית נבחרת לפי מספר הימים שנותרו, ולא באקראי. כך האפליקציה והשרת
   אומרים את אותו הדבר באותו יום, וכל יום נשמע אחרת מקודמו.
   ========================================================================= */

/**
 * כמה ימים לפני היציאה ההתראות נשלחות.
 *
 * שבוע. שלושה שבועות היו יותר מדי: תזכורת שמגיעה כל יום במשך חודש
 * נעשית רעש שמבטלים, ודווקא בשבוע האחרון — כשבאמת צריך לארוז, לבדוק
 * דרכון ולהזמין מה שלא הוזמן — היא כבר לא נקראת.
 *
 * שבעה ימים הם גם בדיוק האורך שבו הסבב אינו חוזר על עצמו אף פעם.
 *
 * ‎הקוביה בתוך האפליקציה אינה מוגבלת לזה: היא מציגה ספירה מכל מרחק,
 * כי שם המשתמש בא מעצמו ולא מופרע.
 */
export const WINDOW = 7;

const clip = (s, n) => {
  const t = String(s || "").trim().replace(/\s+/g, " ");
  return t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t;
};

/** "מחר" / "עוד יומיים" / "עוד 9 ימים" */
export function daysWord(d) {
  if (d <= 0) return "היום";
  if (d === 1) return "מחר";
  if (d === 2) return "עוד יומיים";
  return `עוד ${d} ימים`;
}

/** לאן נוסעים, בשם אחד */
function where(doc) {
  const meta = doc?.meta || {};
  return meta.title || (meta.countries || [])[0] || "הטיול";
}

/**
 * ימים שיש בהם תוכן אמיתי להצביע עליו.
 *
 * יום עם נקודה מסומנת תמיד נחשב. יום בלי נקודות נחשב רק אם יש לו
 * משפט של ממש — "חזרה" או "יום חופשי" אינם משהו שמצפים לו, והודעה
 * שאומרת "ביום 4: חזרה" היא הודעה שמוטב היה לא לשלוח.
 */
function richDays(doc) {
  return (doc?.days || []).filter((d) => {
    const text = String(d.summary || d.title || "").trim();
    /* נקודה אחת לבדה אינה מספיקה: ליום החזרה נוצרת אוטומטית נקודת
       היעד, והתיאור שלו הוא "חזרה". שתי נקודות או משפט של ממש. */
    return (d.points || []).length >= 2 || text.length >= 12;
  });
}

/** כל הטיפים של הטיול, עם מספר היום שלהם */
function allTips(doc) {
  const out = [];
  (doc?.days || []).forEach((d) => (d.tips || []).forEach((t) => {
    if (String(t || "").trim()) out.push({ n: d.n, text: String(t).trim() });
  }));
  return out;
}

/** פריטי ציוד שעוד לא סומנו */
function packItems(doc, packed = {}) {
  const out = [];
  (doc?.packing || []).forEach((g) =>
    (g.items || []).forEach((it) => {
      // אותו מפתח שהאפליקציה שומרת בו את הסימונים: "קבוצה|פריט"
      const key = `${g.group}|${it}`;
      if (!packed[key] && String(it || "").trim()) out.push({ group: g.group, text: String(it).trim() });
    })
  );
  return out;
}

/** שורות "לסדר לפני הנסיעה" */
function todoItems(doc) {
  const out = [];
  (doc?.practical || []).forEach((sec) =>
    (sec.items || []).forEach((it) => {
      const t = String(it || "").trim();
      // שורות מילוי שנוצרו עם הטיול אינן תזכורת
      if (t && !/הוסיפו כאן/.test(t)) out.push({ title: sec.title, text: t });
    })
  );
  return out;
}

/**
 * ההודעה של היום.
 *
 * @param doc      מסמך הטיול
 * @param left     כמה ימים נשארו ליציאה
 * @param packed   מה כבר סומן כארוז (אופציונלי, קיים רק בלקוח)
 * @returns { title, body, dayN } — dayN הוא היום שההודעה מצביעה עליו, אם יש
 */
export function compose(doc, left, packed = {}) {
  const place = where(doc);
  const title =
    left <= 0 ? `היום יוצאים ל${place}! 🧳`
    : left === 1 ? `מחר יוצאים ל${place} 🧳`
    : `${daysWord(left)} ל${place}`;

  /*
   * ארבע זוויות, בסבב. הסדר אינו שרירותי: קודם מה מחכה (זה מה שמצפים
   * לו), ואז טיפ, ואז מה עוד לא נארז ומה עוד לא סודר — ככל שמתקרבים,
   * הדברים המעשיים נעשים דחופים יותר.
   *
   * שתי רמות של סבב: ‎left בוחר את הזווית, ו-‎round — כמה סבבים שלמים
   * כבר עברו — בוחר את הפריט בתוכה. בלי הרמה השנייה אותו פריט היה חוזר
   * בכל פעם שהזווית חוזרת, ו"שלא תשכחו דרכון" היה ההודעה של כל יום
   * רביעי לאורך כל הספירה.
   */
  const days = richDays(doc);
  const tips = allTips(doc);
  const pack = packItems(doc, packed);
  const todo = todoItems(doc);

  const kinds = [];
  if (days.length) kinds.push("day");
  if (tips.length) kinds.push("tip");
  if (pack.length) kinds.push("pack");
  if (todo.length) kinds.push("todo");

  if (!kinds.length) {
    return {
      title,
      body: "הטיול מתקרב. שווה לעבור על התוכנית ולראות מה עוד חסר.",
      dayN: null, kind: "none",
    };
  }

  const kind = kinds[((left % kinds.length) + kinds.length) % kinds.length];
  const round = Math.floor(Math.max(0, left) / kinds.length);
  const at = (list) => list[round % list.length];

  if (kind === "day") {
    const d = at(days);
    const first = (d.points || [])[0]?.name || "";
    const what = clip(d.summary || d.title || "", 95);
    /* "ביום 3 — מנזר גרגטי: ..." ולא "אתם במנזר גרגטי": תחילית ב' לפני
       שם אינה עובדת על כל שם, ועל שם לועזי היא פשוט שגויה. */
    return {
      title, kind, dayN: d.n,
      body: first
        ? `ביום ${d.n} — ${first}${what ? `: ${what}` : ""}`
        : `ביום ${d.n}: ${what}`,
    };
  }
  if (kind === "tip") {
    const t = at(tips);
    return { title, kind, dayN: t.n, body: `💡 ${clip(t.text, 120)}` };
  }
  if (kind === "pack") {
    const it = at(pack);
    return { title, kind, dayN: null, body: `🎒 שלא תשכחו: ${clip(it.text, 90)}` };
  }
  const it = at(todo);
  return { title, kind, dayN: null, body: `📋 ${clip(it.text, 110)}` };
}

/** כמה ימים נשארו ליציאה, לפי תאריך (yyyy-mm-dd) */
export function daysLeft(doc, todayISO) {
  const start = String(doc?.meta?.startDate || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(todayISO)) return null;
  const a = Date.parse(todayISO + "T12:00:00Z");
  const b = Date.parse(start + "T12:00:00Z");
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86400000);
}
