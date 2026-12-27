/* =========================================================================
   חירום.

   שני דברים שונים לגמרי, ולכן שני כפתורים:

   1. **כפתור החירום** — עכשיו קרה משהו. מספרי החירום של המקום שבו
      אנחנו, מוקד הביטוח, והמיקום המדויק מוכן לשליחה בלחיצה.
   2. **שיתוף מיקום** — הכנה למקרה שמשהו יקרה. המכשיר מדווח את מיקומו
      כל כמה דקות, ואיש קשר מחזיק קישור שמראה תמיד את האחרון.

   ── מה אפליקציית אינטרנט לא יכולה לעשות, ולמה זה מעוצב כך ──

   דפדפן **אינו יכול לשלוח הודעה בעצמו** — לא SMS ולא וואטסאפ. כל
   שליחה דורשת נגיעה של המשתמש במסך. לכן "הודעה אוטומטית כל חצי שעה"
   אינה ניתנת לבנייה כאן, ופיצ'ר חירום שמעמיד פנים שכן הוא הדבר
   המסוכן ביותר שאפשר לכתוב: מישהו יסמוך עליו.

   מה שכן אפשר, ועדיף ממילא: הודעה **אחת** נשלחת בנגיעה אחת ובה קישור,
   והקישור מתעדכן מעצמו. איש הקשר לא צריך לקרוא עשרים הודעות כדי
   למצוא את האחרונה, ואם המכשיר שתק שעה — הקישור אומר את זה.

   גם הדיווח עצמו מוגבל: דפדפן מאט טיימרים ברקע ועוצר אותם כשהלשונית
   נסגרת. לכן המסך אומר את זה במפורש, מבקש Wake Lock כדי להישאר חי,
   ומדווח מיד בכל חזרה לאפליקציה.
   ========================================================================= */

const TripSOS = (() => {
  /* ------------------------------------------------------------------ */
  /*  מספרי החירום                                                       */
  /* ------------------------------------------------------------------ */

  /*
   * ── מדיניות: לא ממציאים מספרים ──
   *
   * מספר חירום שגוי הוא הנזק הגרוע ביותר שהפיצ'ר הזה יכול לגרום,
   * ולכן הטבלה מכילה רק מדינות שהמספר שלהן ידוע בוודאות. מדינה שאינה
   * כאן מקבלת 112 — שנתמך ברוב רשתות ה-GSM בעולם ומנתב למוקד המקומי —
   * **והמסך אומר במפורש שזו ברירת מחדל ולא ידע על המדינה הזו.**
   *
   * ‎all = מספר אחד לכל סוגי החירום.
   */
  const NUMBERS = {
    IL: { police: "100", ambulance: "101", fire: "102" },
    US: { all: "911" }, CA: { all: "911" }, MX: { all: "911" },
    GB: { all: "999", alt: "112" }, IE: { all: "112", alt: "999" },
    AU: { all: "000", alt: "112" }, NZ: { all: "111" },

    /* האיחוד האירופי וסביבתו: 112 הוא המספר הרשמי בכולן */
    AT: { all: "112" }, BE: { all: "112" }, BG: { all: "112" }, HR: { all: "112" },
    CY: { all: "112" }, CZ: { all: "112" }, DK: { all: "112" }, EE: { all: "112" },
    FI: { all: "112" }, FR: { all: "112" }, DE: { all: "112" }, GR: { all: "112" },
    HU: { all: "112" }, IS: { all: "112" }, IT: { all: "112" }, LV: { all: "112" },
    LT: { all: "112" }, LU: { all: "112" }, MT: { all: "112" }, NL: { all: "112" },
    PL: { all: "112" }, PT: { all: "112" }, RO: { all: "112" }, SK: { all: "112" },
    SI: { all: "112" }, ES: { all: "112" }, SE: { all: "112" }, RS: { all: "112" },
    AL: { all: "112" }, BA: { all: "112" }, ME: { all: "112" }, MK: { all: "112" },
    NO: { all: "112", ambulance: "113" },
    CH: { all: "112", police: "117", ambulance: "144" },
    TR: { all: "112" }, GE: { all: "112" }, AM: { all: "112" }, AZ: { all: "112" },
    UA: { all: "112" }, MD: { all: "112" }, RU: { all: "112" },

    JP: { police: "110", ambulance: "119", fire: "119" },
    KR: { police: "112", ambulance: "119", fire: "119" },
    CN: { police: "110", ambulance: "120", fire: "119" },
    HK: { all: "999", alt: "112" }, TW: { police: "110", ambulance: "119" },
    SG: { police: "999", ambulance: "995" },
    TH: { police: "191", ambulance: "1669", alt: "112" },
    VN: { police: "113", ambulance: "115", fire: "114" },
    PH: { all: "911" }, ID: { all: "112" }, MY: { all: "999", alt: "112" },
    IN: { all: "112" }, NP: { police: "100", ambulance: "102" },
    LK: { police: "119", ambulance: "1990" },

    AE: { police: "999", ambulance: "998" }, JO: { all: "911" },
    EG: { police: "122", ambulance: "123" }, MA: { police: "19", ambulance: "15" },
    ZA: { police: "10111", ambulance: "10177", alt: "112" },
    KE: { all: "999", alt: "112" },

    BR: { police: "190", ambulance: "192", fire: "193" },
    AR: { all: "911" }, CL: { police: "133", ambulance: "131" },
    PE: { police: "105", ambulance: "116" }, CO: { all: "123" },
    UY: { all: "911" }, CR: { all: "911" }, PA: { all: "911" },
  };

  const LABEL = { police: "משטרה", ambulance: "אמבולנס", fire: "כיבוי אש",
                  all: "חירום", alt: "חלופי" };

  /** ברירת המחדל כשאיננו מכירים את המדינה. מתועדת כברירת מחדל במסך. */
  const FALLBACK = { all: "112" };

  /**
   * המספרים של מדינה.
   * מחזיר ‎{ code, known, list:[{kind,label,number}] }.
   * ‎known=false פירושו "לא ידוע לנו", והמסך חייב להציג את זה.
   */
  function numbersFor(code) {
    const cc = String(code || "").toUpperCase().slice(0, 2);
    const hit = NUMBERS[cc];
    const src = hit || FALLBACK;
    const order = ["ambulance", "police", "fire", "all", "alt"];
    const list = order
      .filter((k) => src[k])
      .map((k) => ({ kind: k, label: LABEL[k], number: src[k] }));
    return { code: cc, known: Boolean(hit), list };
  }

  /* ------------------------------------------------------------------ */
  /*  אנשי הקשר של המשתמש                                                */
  /* ------------------------------------------------------------------ */

  /*
   * מוקד הביטוח, וכל מי שצריך לדעת.
   *
   * **המספרים אינם מגיעים מכאן.** מוקד חילוץ ישראלי, חברת ביטוח, שירות
   * רפואי — לכל אחד מהם מספר שמשתנה בין פוליסות ובין שנים, ומספר
   * שהומצא כאן היה נראה אמין בדיוק עד הרגע שבו צריך אותו. המשתמש מקליד
   * אותו מהפוליסה שלו, פעם אחת.
   *
   * במכשיר ולא בשרת: זה מידע אישי, והוא נכון לאדם ולא לטיול.
   */
  const CONTACTS = "sos:contacts:v1";

  const readJSON = (key, dflt) => {
    try {
      const v = JSON.parse(localStorage.getItem(key) || "null");
      return v ?? dflt;
    } catch { return dflt; }
  };
  const writeJSON = (key, v) => {
    try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* חסום */ }
  };

  const newId = () =>
    crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random());

  /** ספרות, רווחים, מקפים ו-+ בלבד. מספר הוא מה שאפשר לחייג. */
  const cleanPhone = (s) => String(s || "").replace(/[^\d+\-() ]/g, "").trim().slice(0, 30);

  const contacts = {
    all: () => readJSON(CONTACTS, []),
    add(name, phone, note = "") {
      const tel = cleanPhone(phone);
      const label = String(name || "").trim().slice(0, 60);
      if (!tel || !label) return null;
      const row = { id: newId(), name: label, phone: tel, note: String(note || "").trim().slice(0, 120) };
      writeJSON(CONTACTS, [...readJSON(CONTACTS, []), row]);
      return row;
    },
    remove(id) { writeJSON(CONTACTS, readJSON(CONTACTS, []).filter((c) => c.id !== id)); },
  };

  /* ------------------------------------------------------------------ */
  /*  איפה אנחנו                                                         */
  /* ------------------------------------------------------------------ */

  let last = null;    // { lat, lng, accuracy, at }

  /** המיקום, טרי ככל האפשר. דוחה אחרי timeout — לא תולה את המסך. */
  function here({ timeout = 12000, maxAge = 30000 } = {}) {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error("המכשיר אינו מדווח מיקום"));
      navigator.geolocation.getCurrentPosition(
        (p) => {
          last = { lat: p.coords.latitude, lng: p.coords.longitude,
                   accuracy: p.coords.accuracy, at: new Date().toISOString() };
          resolve(last);
        },
        (err) => reject(new Error(
          err.code === 1 ? "אין הרשאת מיקום. אפשר לאשר בהגדרות האתר."
            : "לא הצלחנו לאתר את המיקום כרגע."
        )),
        { enableHighAccuracy: true, timeout, maximumAge: maxAge }
      );
    });
  }

  const lastKnown = () => last;

  /** אחוז הסוללה, אם הדפדפן מוכן לומר. לא כולם. */
  async function battery() {
    try {
      const b = await navigator.getBattery?.();
      return b ? Math.round(b.level * 100) : null;
    } catch { return null; }
  }

  /* ------------------------------------------------------------------ */
  /*  שיתוף המיקום                                                       */
  /* ------------------------------------------------------------------ */

  const SHARE = "sos:share:v1";   // { token, everyMin, label, startedAt, to }

  let timer = null;
  let wake = null;
  let onChange = () => {};

  const share = () => readJSON(SHARE, null);

  const linkOf = (token) =>
    `${location.origin}/where.html?t=${encodeURIComponent(token)}`;

  /** דיווח אחד. מחזיר true אם נשמר. */
  async function ping(note = "") {
    const s = share();
    if (!s?.token) return false;
    try {
      const pos = await here({ timeout: 20000, maxAge: 60000 });
      const res = await fetch("/api/where", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          token: s.token, lat: pos.lat, lng: pos.lng,
          accuracy: pos.accuracy, battery: await battery(), note,
        }),
      });
      if (res.status === 410) { stopShare({ local: true }); return false; }
      if (res.ok) {
        writeJSON(SHARE, { ...s, lastAt: new Date().toISOString() });
        onChange();
        return true;
      }
    } catch { /* רשת או מיקום — ננסה שוב בפעימה הבאה */ }
    onChange();
    return false;
  }

  function schedule() {
    clearInterval(timer);
    const s = share();
    if (!s?.token) return;
    timer = setInterval(() => ping(), Math.max(1, s.everyMin) * 60000);
  }

  /**
   * ‎Wake Lock: המסך נשאר דלוק כל עוד המעקב פועל.
   *
   * זו לא נוחות אלא תנאי: דפדפן מאט טיימרים כשהמסך כבוי ועוצר אותם
   * כשהלשונית נסגרת. בלי זה "כל 15 דקות" הופך ל"מתי שבא לו".
   */
  async function hold() {
    try { wake = await navigator.wakeLock?.request("screen"); } catch { wake = null; }
  }
  async function release() {
    try { await wake?.release?.(); } catch { /* כבר שוחרר */ }
    wake = null;
  }

  /** פותח שיתוף חדש ומחזיר { token, link } */
  async function startShare({ label = "", everyMin = 15, tripId = "", to = "" } = {}) {
    const res = await fetch("/api/where", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label, everyMin, tripId }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.token) {
      throw new Error(data?.error || "לא הצלחנו לפתוח שיתוף מיקום");
    }

    writeJSON(SHARE, {
      token: data.token, everyMin, label, to,
      startedAt: new Date().toISOString(), lastAt: null,
    });
    await hold();
    schedule();
    await ping("התחלת שיתוף");
    onChange();
    return { token: data.token, link: linkOf(data.token) };
  }

  /** מפסיק. ‎local=true מדלג על השרת (כשהוא כבר אמר שהשיתוף נגמר). */
  async function stopShare({ local = false } = {}) {
    const s = share();
    clearInterval(timer); timer = null;
    await release();
    if (s?.token && !local) {
      await fetch("/api/where", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: s.token, stop: true }),
      }).catch(() => {});
    }
    try { localStorage.removeItem(SHARE); } catch { /* חסום */ }
    onChange();
  }

  /**
   * חידוש אחרי טעינה מחדש.
   *
   * המעקב שורד רענון של הדף, אחרת כל סגירה בטעות הייתה מכבה אותו בלי
   * שאיש ידע. מדווחים מיד — כי הפער האחרון כבר נוצר.
   */
  function resume() {
    const s = share();
    if (!s?.token) return;
    hold();
    schedule();
    ping();
  }

  /* חזרה לאפליקציה היא ההזדמנות הטובה ביותר לדיווח: הדפדפן ער,
     והמיקום זמין. זה מה שמצמצם את הפער שנוצר ברקע. */
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.hidden || !share()?.token) return;
      hold();
      ping();
    });
  }

  /* ------------------------------------------------------------------ */
  /*  טקסט ההודעה                                                        */
  /* ------------------------------------------------------------------ */

  /** ההודעה שנשלחת בנגיעה אחת: קישור חי, או נקודה חד-פעמית */
  function messageText({ link = "", pos = null, label = "" } = {}) {
    const who = label ? `${label}: ` : "";
    if (link) {
      return `${who}שיתפתי אתכם במיקום שלי לשעת חירום. הקישור מתעדכן מעצמו ` +
             `ומראה תמיד איפה הייתי לאחרונה:\n${link}`;
    }
    if (pos) {
      return `${who}אני כאן עכשיו:\n` +
             `https://www.google.com/maps/search/?api=1&query=${pos.lat},${pos.lng}\n` +
             `(${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)}` +
             `${Number.isFinite(pos.accuracy) ? `, דיוק ±${Math.round(pos.accuracy)} מ׳` : ""})`;
    }
    return `${who}אני צריך עזרה.`;
  }

  const smsLink = (phone, body) =>
    `sms:${cleanPhone(phone).replace(/[^\d+]/g, "")}?&body=${encodeURIComponent(body)}`;

  const waLink = (phone, body) => {
    const tel = cleanPhone(phone).replace(/[^\d]/g, "");
    return `https://wa.me/${tel}?text=${encodeURIComponent(body)}`;
  };

  return {
    NUMBERS, LABEL, numbersFor,
    contacts, cleanPhone,
    here, lastKnown, battery,
    share, startShare, stopShare, ping, resume, linkOf,
    messageText, smsLink, waLink,
    onChange: (fn) => { onChange = typeof fn === "function" ? fn : () => {}; },
  };
})();

if (typeof window !== "undefined") window.TripSOS = TripSOS;
