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

  /** { keys: { [tripId]: {token, no, label, kind, role} }, claimed: [ids] } */
  let state = { keys: {}, claimed: [] };

  function load() {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || "null");
      if (raw && typeof raw === "object") {
        state = {
          keys: raw.keys && typeof raw.keys === "object" ? raw.keys : {},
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

  function remember(tripId, info) {
    if (!tripId || !info?.token) return;
    state.keys[tripId] = {
      token: info.token,
      no: Number(info.no) || 1,
      label: String(info.label || ""),
      kind: info.kind === "single" ? "single" : "couple",
      role: info.role === "admin" ? "admin" : "member",
    };
    save();
  }

  function forget(tripId) {
    delete state.keys[tripId];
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
  async function claim(tripId, doc, label) {
    if (keyOf(tripId) || state.claimed.includes(tripId)) return null;
    state.claimed.push(tripId);
    save();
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
      if (!res.ok) return null;
      const body = await res.json();
      remember(tripId, { ...body.me, token: body.token });
      return body;
    } catch {
      return null;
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
    headers, role, canEdit, isAdmin, keyOf, remember, forget, setRole,
    join, claim, parties, saveParty, removeParty, linkFor, register,
    tokens: () => tokens(),
  };
})();
