/* =========================================================================
   לקחים מטיולים קודמים.

   "לא לשכוח מטען לנייד" הוא משפט ששווה משהו רק אם הוא חוזר **בטיול
   הבא**, ולכן הוא לא יכול לשבת במסמך הטיול שבו נכתב: הטיול ההוא נגמר,
   ומי שפותח טיול חדש לא יחזור לקרוא את סיכומו.

   לכן הלקחים יושבים כאן — מחוץ לכל טיול, במכשיר — ולהם שני צרכנים
   אמיתיים, ולא רשימה שמסתכלים בה:

   1. **המתכנן.** הלקחים נשלחים ל-/api/plan ונכנסים לתדריך, כך שהמסלול
      הבא כבר נבנה מתוכם.
   2. **רשימת הציוד.** לקח שסומן כציוד נכנס לרשימה של הטיול החדש, כפריט
      שמסומן כמו כל פריט אחר.

   **למה במכשיר ולא בשרת.** לקח הוא של האדם, לא של הטיול: "אני לא ישן
   בלי אטמי אוזניים" נכון לכל טיול שלו ולא לשותפיו. אין כאן חשבונות
   משתמש, והשרת מכיר טיולים ולא אנשים — ולכן המקום היחיד שבו "שלי"
   מוגדר היטב הוא המכשיר הזה.
   ========================================================================= */

const TripLessons = (() => {
  const KEY = "trip:lessons:v1";
  const MAX = 60;              // מעבר לזה זו רשימה שאיש לא קורא

  /** ‎pack נכנס לרשימת הציוד; plan נכנס לתדריך המתכנן */
  const TAGS = { pack: "ציוד", plan: "תכנון" };

  /*
   * מילים שמסגירות לקח של ציוד. ניחוש בלבד — המשתמש הופך אותו בלחיצה.
   *
   * **בלי ‎\b.** גבול־מילה ב-JavaScript מוגדר מול ‎\w, שהוא
   * ‎[A-Za-z0-9_] בלבד, ולכן אין גבול בין רווח לאות עברית: ‎/\bמטען/
   * אינו מתאים ל"לא לשכוח מטען" לעולם. הגרסה הראשונה כאן נכשלה בדיוק
   * כך, בשקט, וסיווגה כל לקח כ"תכנון".
   */
  const PACK_RE =
    /(לארוז|לקחת|להביא|מטען|כבל|מתאם|שקע|תרופ|אטמי|כרית|נעלי|מעיל|מטרי|כובע|משקפי|סוללה|פאוור|מזוודה|ביטוח|דרכון|ציוד)/;

  const read = () => {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) || "[]");
      return Array.isArray(v) ? v : [];
    } catch { return []; }
  };

  const write = (list) => {
    try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX))); }
    catch { /* אחסון חסום או מלא — הלקח לא נשמר, וזה לא מפיל כלום */ }
  };

  const newId = () =>
    crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random());

  const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, 180);

  return {
    TAGS,

    /** ניחוש התגית מתוך הטקסט, כדי שהמשתמש יתקן ולא יסווג מאפס */
    guess: (text) => (PACK_RE.test(String(text || "")) ? "pack" : "plan"),

    /** כל הלקחים, החדש ראשון */
    all: () => read(),

    count: () => read().length,

    /**
     * מוסיף לקח. טקסט ריק או כפול אינו נוסף, ומחזיר את הרשומה שנוצרה
     * או null. ‎from הוא שם הטיול שממנו הלקח בא — זה מה שנותן לו הקשר
     * שנה אחר כך.
     */
    add(text, tag, from = "") {
      const body = clean(text);
      if (!body) return null;

      const list = read();
      const same = list.find((l) => l.text.toLowerCase() === body.toLowerCase());
      if (same) return same;

      const row = {
        id: newId(),
        text: body,
        tag: tag === "pack" ? "pack" : "plan",
        from: clean(from).slice(0, 60),
        at: new Date().toISOString(),
      };
      write([row, ...list]);
      return row;
    },

    remove(id) {
      write(read().filter((l) => l.id !== id));
    },

    /** שינוי תגית של לקח קיים */
    retag(id, tag) {
      const list = read();
      const hit = list.find((l) => l.id === id);
      if (!hit) return;
      hit.tag = tag === "pack" ? "pack" : "plan";
      write(list);
    },

    clear() { write([]); },

    /**
     * הלקחים כטקסט לתדריך המתכנן.
     *
     * **כל** הלקחים נכנסים, גם אלה שסומנו כציוד: "לא לשכוח מטען" הוא
     * גם רמז על אדם שנתקע בלי חשמל, ומתכנן שיודע את זה יכול לכתוב
     * הפסקת קפה במקום שלוש שעות ברצף. הפרדת התגיות היא לרשימת הציוד,
     * לא לצנזורה של מה שהמתכנן רואה.
     */
    forPlanner() {
      const list = read();
      if (!list.length) return "";
      return list
        .map((l) => `• ${l.text}${l.from ? ` (מ${l.from})` : ""}`)
        .join("\n")
        .slice(0, 1200);
    },

    /** הלקחים שהם ציוד, כפריטים לרשימת הציוד של טיול חדש */
    packItems: () => read().filter((l) => l.tag === "pack").map((l) => l.text),
  };
})();

if (typeof window !== "undefined") window.TripLessons = TripLessons;
