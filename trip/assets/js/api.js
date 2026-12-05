/* =========================================================================
   שכבת הגישה לשרת.

   האתר עובד בשני מצבים:
   • מסונכרן — הפונקציות של Netlify זמינות, והמצב המשותף (הוצאות, מטיילים,
     שערים ותכנון העלויות) נשמר ב-Postgres ומשותף לכל המכשירים.
   • מקומי   — אין שרת (פתיחה של הקובץ מהדיסק, פריסה סטטית, או תקלת רשת),
     והכול ממשיך לעבוד מול localStorage בדיוק כמו קודם.

   הזיהוי אוטומטי: ניסיון קריאה אחד ל-/api/state בטעינה.
   ========================================================================= */

const TripAPI = (() => {
  "use strict";

  let online = false;
  const listeners = new Set();

  /** 'local' | 'syncing' | 'synced' | 'error' */
  let status = "local";

  function setStatus(next, detail = "") {
    status = next;
    listeners.forEach((fn) => {
      try { fn(next, detail); } catch (err) { console.warn("מאזין סטטוס נכשל:", err); }
    });
  }

  /**
   * מזהה הטיול הפעיל, שנתלה על כל קריאה.
   *
   * השרת מסנן את ההוצאות, המטיילים ותכנון העלויות לפיו, ולכן קריאה בלי
   * המזהה נדחית במקום ליפול בשקט על טיול אחר — בדיוק התקלה שהשיוך מונע.
   */
  function tripParam(path) {
    const id = typeof TripStore !== "undefined" ? TripStore.activeId() : null;
    if (!id) return path;
    return path + (path.includes("?") ? "&" : "?") + "trip=" + encodeURIComponent(id);
  }

  async function request(path, options = {}) {
    /* הטוקנים של המכשיר נוסעים על כל בקשה. בלעדיהם השרת רואה אורח,
       ואורח אינו רואה שום טיול — זו בדיוק הנקודה. */
    const keyed = typeof TripMe !== "undefined" ? TripMe.headers() : {};
    const { headers: extra, ...rest } = options;
    const res = await fetch(tripParam(path), {
      ...rest,
      headers: { "content-type": "application/json", ...keyed, ...extra },
    });

    if (!res.ok) {
      let message = `שגיאת שרת ${res.status}`;
      try {
        const body = await res.json();
        if (body?.error) message = body.error;
      } catch { /* גוף שאינו JSON — נשארים עם הודעת ברירת המחדל */ }
      throw new Error(message);
    }

    return res.status === 204 ? null : res.json();
  }

  /**
   * עוטף מוטציה: מסמן "שומר…", ובכישלון מסמן שגיאה ומחזיר false
   * במקום לזרוק — הקורא ממשיך לעבוד מקומית.
   */
  async function mutate(fn, errorPrefix) {
    if (!online) return false;
    setStatus("syncing");
    try {
      const result = await fn();
      setStatus("synced");
      return result === undefined ? true : result;
    } catch (err) {
      console.error(errorPrefix, err);
      setStatus("error", err.message);
      return false;
    }
  }

  return {
    get isOnline() { return online; },
    get status() { return status; },

    onStatusChange(fn) { listeners.add(fn); },

    /**
     * בדיקה חד-פעמית בטעינה. מחזירה את המצב מהשרת, או null אם אין שרת.
     * כישלון כאן אינו שגיאה — הוא פשוט אומר "מצב מקומי".
     */
    async connect() {
      try {
        const state = await request("/api/state");
        online = true;
        setStatus("synced");
        return state;
      } catch (err) {
        online = false;
        setStatus("local", err.message);
        return null;
      }
    },

    async refresh() {
      if (!online) return null;
      try {
        const state = await request("/api/state");
        setStatus("synced");
        return state;
      } catch (err) {
        setStatus("error", err.message);
        return null;
      }
    },

    addExpense(expense) {
      return mutate(
        () => request("/api/expenses", { method: "POST", body: JSON.stringify(expense) }),
        "הוספת הוצאה נכשלה"
      );
    },

    addExpenses(items) {
      return mutate(
        () => request("/api/expenses/bulk", { method: "POST", body: JSON.stringify({ items }) }),
        "הוספת אצווה נכשלה"
      );
    },

    deleteExpense(id) {
      return mutate(
        () => request(`/api/expenses/${encodeURIComponent(id)}`, { method: "DELETE" }),
        "מחיקת הוצאה נכשלה"
      );
    },

    clearExpenses() {
      return mutate(
        () => request("/api/expenses", { method: "DELETE" }),
        "ניקוי ההוצאות נכשל"
      );
    },

    /**
     * שולח עריכות של שורות תכנון העלויות. מפתח עם ערך null נמחק בשרת,
     * כלומר השורה חוזרת לאומדן המקורי בכל המכשירים.
     */
    saveCost(overrides) {
      if (!overrides || Object.keys(overrides).length === 0) return false;
      return mutate(
        () => request("/api/cost", { method: "PUT", body: JSON.stringify({ overrides }) }),
        "שמירת תכנון העלויות נכשלה"
      );
    },

    /** כתובת עם מזהה הטיול הפעיל, למי שקורא לשרת בעצמו */
    tripUrl(path) {
      return tripParam(path);
    },

    /**
     * קורא תשובה מנקודות ה-AI.
     *
     * הן מזרימות את התשובה, כי פונקציה רגילה ב-Netlify נקטעת אחרי 30 שניות
     * וקריאה למודל חוצה את זה. הגוף הוא שורות פעימה ריקות ואז שורת JSON
     * אחת. תשובת שגיאה מהירה היא שורה בודדת, ונקראת כאן באותה דרך בדיוק.
     */
    async readJson(res) {
      const text = await res.text().catch(() => "");
      if (!text.trim()) return null;
      // תשובה רגילה היא JSON שלם; רק אם היא אינה כזו מחפשים את שורת
      // ה-JSON האחרונה של תשובה מוזרמת
      try { return JSON.parse(text); } catch { /* ננסה כמוזרמת */ }
      const line = text.split("\n").map((l) => l.trim()).filter(Boolean).pop();
      if (!line) return null;
      try { return JSON.parse(line); } catch { return null; }
    },

    saveSettings({ people, rates }) {
      const body = {};
      if (people) body.people = people;
      if (rates) body.rates = rates;
      return mutate(
        () => request("/api/settings", { method: "PUT", body: JSON.stringify(body) }),
        "שמירת ההגדרות נכשלה"
      );
    },
  };
})();
