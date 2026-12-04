/* =========================================================================
   מי אני, ובאילו טיולים.

   ── הקישור הוא המפתח ──
   לכל חבורה — זוג או יחיד — יש טוקן אחד שנוצר בשרת ונשלח בקישור
   ההזמנה. המכשיר שומר אותו, וכל בקשה נושאת אותו. המייל והנייד הם
   הכתובת שאליה הקישור נשלח, לא הוכחה: בלי קוד אימות אי אפשר לדעת
   שמי שהקליד כתובת הוא בעליה, ועדיף לומר זאת מאשר להעמיד פנים.

   ── מכשיר אחד, כמה טיולים ──
   אותו טלפון יכול להיות מנהל בטיול אחד וצופה בשני, ולכן נשמרת מפה של
   טיול → טוקן ולא "המשתמש הנוכחי".

   ── הגשר מהעבר ──
   שלושת הטיולים שנוצרו לפני שהייתה הרשאה יושבים בשרת בלי אף חבורה.
   המכשיר שמחזיק אותם מקומית תובע כל אחד פעם אחת (claim) ונעשה המנהל
   שלו. מהרגע הזה הטיול נעול, והדלת נסגרת לכל השאר.
   ========================================================================= */

const TripMe = (() => {
  "use strict";

  const KEY = "me:v1";

  /**
   * { keys: { [tripId]: מפתח פעיל },
   *   alt:  { [tripId]: [מפתחות נוספים שהמכשיר מחזיק] },
   *   claimed: [ids] }
   */
  let state = { keys: {}, alt: {}, claimed: [] };

  function load() {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || "null");
      if (raw && typeof raw === "object") {
        state = {
          keys: raw.keys && typeof raw.keys === "object" ? raw.keys : {},
          alt: raw.alt && typeof raw.alt === "object" ? raw.alt : {},
          claimed: Array.isArray(raw.claimed) ? raw.claimed : [],
        };
      }
    } catch { /* אחסון חסום — ממשיכים בזיכרון */ }
    return state;
  }

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* מלא */ }
  }

  /* ------------------------------------------------------------------ */

  const keyOf = (tripId) => state.keys[tripId] || null;
  const tokens = () => Object.values(state.keys).map((k) => k.token).filter(Boolean);

  /** הכותרת שנוסעת על כל בקשה. ריקה כשאין עדיין שום חברות. */
  function headers(base = {}) {
    const list = tokens();
    return list.length ? { ...base, "x-trip-keys": list.join(",") } : { ...base };
  }

  /**
   * התפקיד בטיול הזה.
   *
   * "admin" כשהמכשיר הוא המנהל, "member" כשהוא חבר רגיל, ו-null כשאין
   * לו שום חברות. null אינו "אסור": טיול שנוצר לפני ההרשאות, או מצב
   * מנותק שבו עוד לא דיברנו עם השרת, הם גם null — ולכן המסכים בודקים
   * `canEdit` ולא `role === "admin"`.
   */
  const role = (tripId) => keyOf(tripId)?.role || null;

  /**
   * האם מותר לשנות את המסלול.
   *
   * ברירת המחדל היא **כן**, ו"לא" נאמר רק כשידוע בוודאות שאני חבר ולא
   * מנהל. הסיבה: אפליקציה שעובדת גם בלי רשת ועם טיולים מקומיים בלבד
   * אינה יכולה לנעול את עצמה כל עוד לא הוכח ההפך — נעילה כזו הייתה
   * חוסמת בדיוק את מי שעובד לבד.
   */
  const canEdit = (tripId) => role(tripId) !== "member";

  const isAdmin = (tripId) => role(tripId) === "admin";

  /**
   * שומר מפתח לטיול, ו**אינו מאבד** את זה שהיה.
   *
   * ── התקלה שזה מתקן ──
   * מנהל שפתח את קישור ההזמנה של אחד המשתתפים — כדי לראות איך הטיול
   * נראה מהצד שלו — איבד את מפתח הניהול שלו לתמיד. המכשיר החזיק
   * מפתח אחד לכל טיול, וההצטרפות פשוט דרסה אותו. לא הייתה דרך חזרה:
   * השרת מוסר אסימונים רק למנהל, ותביעה מחדש נדחית ברגע שיש
   * משתתפים.
   *
   * עכשיו המכשיר מחזיק את כולם. האחרון הוא הפעיל, והשאר ממתינים
   * ב-alt — וזה בדיוק מה שהופך "לראות מהצד של הזוג השני" מתקלה
   * בלתי הפיכה לפעולה שחוזרים ממנה בלחיצה.
   */
  function remember(tripId, info) {
    if (!tripId || !info?.token) return;

    const next = {
      token: info.token,
      no: Number(info.no) || 1,
      label: String(info.label || ""),
      kind: info.kind === "single" ? "single" : "couple",
      role: info.role === "admin" ? "admin" : "member",
    };

    const cur = state.keys[tripId];
    if (cur && cur.token && cur.token !== next.token) {
      const list = (state.alt[tripId] || []).filter((k) => k.token !== cur.token);
      list.push(cur);
      state.alt[tripId] = list.slice(-4);     // ארבע זהויות הן יותר מדי כבר
    }
    /* זהות שחוזרת להיות פעילה יוצאת מהרשימה הממתינה */
    state.alt[tripId] = (state.alt[tripId] || []).filter((k) => k.token !== next.token);
    if (!state.alt[tripId].length) delete state.alt[tripId];

    state.keys[tripId] = next;
    save();
  }

  /** כל הזהויות שהמכשיר מחזיק לטיול הזה, הפעילה ראשונה */
  function identities(tripId) {
    const cur = state.keys[tripId];
    const rest = state.alt[tripId] || [];
    return [
      ...(cur ? [{ ...cur, active: true }] : []),
      ...rest.map((k) => ({ ...k, active: false })),
    ];
  }

  /** מעבר לזהות אחרת שכבר מוחזקת. מחזיר את החדשה או null. */
  function switchTo(tripId, token) {
    const list = state.alt[tripId] || [];
    const hit = list.find((k) => k.token === token);
    if (!hit) return null;
    remember(tripId, hit);              // remember מחליף ושומר את הקודמת
    return state.keys[tripId];
  }

  function forget(tripId) {
    delete state.keys[tripId];
    delete state.alt[tripId];
    save();
  }

  /** התפקיד מתעדכן כשהשרת אומר משהו אחר — למשל אחרי העברת ניהול */
  function setRole(tripId, next) {
    const k = keyOf(tripId);
    if (!k) return;
    k.role = next === "admin" ? "admin" : "member";
    save();
  }

  /* ------------------------------------------------------------------ */
  /*  הצטרפות ותביעה                                                     */
  /* ------------------------------------------------------------------ */

  /** מימוש קישור הזמנה. מחזיר את הטיול המלא, או זורק עם הודעה. */
  async function join(token) {
    const res = await fetch("/api/join", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error || "ההצטרפות נכשלה");
    remember(body.trip.id, { ...body.me, token: body.token });
    return body;
  }

  /**
   * תביעת טיול מקומי שאין לו עדיין מנהל.
   *
   * נקראת פעם אחת לכל טיול. כישלון אינו שגיאה שמוצגת: טיול שכבר נתבע
   * יחזיר 409, וזו תשובה נכונה ולא תקלה.
   */
  async function claim(tripId, doc, label, { force = false } = {}) {
    if (keyOf(tripId)) return null;
    if (!force && state.claimed.includes(tripId)) return null;

    try {
      const res = await fetch("/api/claim", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          trip: tripId,
          label: label || "",
          /* הוכחת החזקה: השרת לא ייתן ניהול למי שרק ניחש מזהה */
          updatedAt: doc?.updatedAt || "",
          title: doc?.meta?.title || "",
          startDate: doc?.meta?.startDate || "",
          days: (doc?.days || []).length,
        }),
      });

      /*
       * ── מתי מסמנים "כבר ניסינו" ──
       *
       * רק על תשובה סופית של השרת. הגרסה הראשונה כאן סימנה **לפני**
       * השליחה, ולכן כשל חולף אחד — רשת שנפלה, פריסה באמצע, 503 —
       * נעל את המכשיר לנצח מחוץ לניהול של הטיול שהוא עצמו יצר, בלי
       * הודעה ובלי דרך חזרה. 5xx ושגיאת רשת הם "ננסה שוב".
       */
      if (res.status >= 500) return null;

      state.claimed.push(tripId);
      save();

      if (!res.ok) return null;
      const body = await res.json();
      remember(tripId, { ...body.me, token: body.token });
      return body;
    } catch {
      return null;                 // רשת — לא מסומן, וננסה שוב
    }
  }

  /**
   * בדיקה מחדש מול השרת: מי אני בטיול הזה באמת.
   *
   * השרת הוא מקור האמת לתפקיד, והמכשיר יכול להחזיק תמונה ישנה — אחרי
   * העברת ניהול, אחרי תביעה שנכשלה, או אחרי שהמכשיר הצטרף לטיול שהוא
   * עצמו פתח. זו הדרך לתקן את זה בלי למחוק שום דבר.
   *
   * מחזירה { role, unclaimed, changed }.
   */
  async function refresh(tripId, doc) {
    const was = role(tripId);
    try {
      const body = await parties(tripId);       // parties קורא ל-setRole בעצמו

      /* השרת אומר שלטיול אין עדיין בעלים: זה הרגע לתבוע אותו, גם אם
         ניסינו פעם ונכשלנו. */
      if (body?.unclaimed && !keyOf(tripId)) {
        await claim(tripId, doc, doc?.meta?.myParty || "", { force: true });
      }
      return { role: role(tripId), unclaimed: !!body?.unclaimed, changed: role(tripId) !== was };
    } catch {
      /* 403 פירושו שאין לנו גישה בכלל. אם גם אין מפתח — אפשר לנסות
         לתבוע: טיול ללא חבורות מחזיר 403 למי שאין לו מפתח. */
      if (!keyOf(tripId)) {
        const got = await claim(tripId, doc, doc?.meta?.myParty || "", { force: true });
        if (got) return { role: role(tripId), unclaimed: false, changed: true };
      }
      return { role: was, unclaimed: false, changed: false };
    }
  }

  /** המשתתפים בטיול, כפי שהשרת רואה אותם */
  async function parties(tripId) {
    const res = await fetch(`/api/parties?trip=${encodeURIComponent(tripId)}`, {
      headers: headers({ accept: "application/json" }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error || "טעינת המשתתפים נכשלה");
    // השרת הוא מקור האמת לתפקיד — העברת ניהול נעשית במכשיר אחר
    if (body.role) setRole(tripId, body.role);
    return body;
  }

  /**
   * רישום עצמי: החבורה קובעת את שמה ואת השמות שבתוכה.
   *
   * אינו דורש ניהול — זו החבורה של עצמך. זה מה שמאפשר למנהל להזמין
   * בלי לדעת מראש איך לקרוא לזוג.
   */
  async function register(tripId, data) {
    const res = await fetch(`/api/parties?trip=${encodeURIComponent(tripId)}`, {
      method: "POST",
      headers: headers({ "content-type": "application/json" }),
      body: JSON.stringify({ self: true, ...data }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error || "הרישום נכשל");
    const k = keyOf(tripId);
    if (k && body?.label) { k.label = body.label; save(); }
    return body;
  }

  async function saveParty(tripId, party) {
    const res = await fetch(`/api/parties?trip=${encodeURIComponent(tripId)}`, {
      method: "POST",
      headers: headers({ "content-type": "application/json" }),
      body: JSON.stringify(party),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error || "השמירה נכשלה");
    return body;
  }

  async function removeParty(tripId, id) {
    const res = await fetch(
      `/api/parties?trip=${encodeURIComponent(tripId)}&id=${encodeURIComponent(id)}`,
      { method: "DELETE", headers: headers() }
    );
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error || "ההסרה נכשלה");
    return body;
  }

  /** הקישור שנשלח לחבורה. אותו מקור, עם הטוקן כפרמטר. */
  const linkFor = (token) =>
    `${location.origin}${location.pathname}?join=${encodeURIComponent(token)}`;

  load();

  return {
    headers, role, canEdit, isAdmin, keyOf, remember, forget, setRole, refresh,
    identities, switchTo,
    join, claim, parties, saveParty, removeParty, linkFor, register,
    tokens: () => tokens(),
  };
})();
