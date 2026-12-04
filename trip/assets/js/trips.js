/* =========================================================================
   מאגר הטיולים — השכבה שהופכת את האתר מטיול אחד לאפליקציה.

   מודל: כל טיול הוא מסמך יחיד באותו מבנה שהרנדררים כבר יודעים לקרוא
   (meta / flights / modes / days / improvements / costPlan / practical / packing).
   כך אין שני מסלולי רינדור — טיול שנוצר באפליקציה וטיול שנכתב בקוד נראים
   לאפליקציה בדיוק אותו דבר.

   אחסון: localStorage הוא תמיד מקור האמת המקומי, וזה מה שמאפשר לאתר לעבוד
   מהדיסק ובלי רשת. כשפונקציות Netlify זמינות המסמכים מסונכרנים גם ל-Postgres,
   והמיזוג הוא "העדכני מנצח" לפי updatedAt.
   ========================================================================= */

const TripStore = (() => {
  const KEY = "trips:v1";
  const DOW = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];

  /** מצב בזיכרון. docs הוא map של id → מסמך טיול. */
  let state = { docs: {}, activeId: null };
  let remoteOk = false;

  /* ------------------------------------------------------------------ */
  /*  עזרים                                                              */
  /* ------------------------------------------------------------------ */

  const clone = (o) => JSON.parse(JSON.stringify(o));
  const todayISO = () => new Date().toISOString().slice(0, 10);

  /** מזהה יציב וקריא מתוך שם הטיול, עם סיומת אקראית נגד התנגשות */
  function makeId(title) {
    const base = String(title || "טיול")
      .trim()
      .replace(/\s+/g, "-")
      .replace(/[^\p{L}\p{N}-]/gu, "")
      .slice(0, 40) || "trip";
    return `${base}-${Math.random().toString(36).slice(2, 7)}`;
  }

  /** רשימת התאריכים בין שני ימים, כולל שניהם */
  function dateRange(from, to) {
    const out = [];
    const d = new Date(from + "T12:00:00Z");
    const end = new Date(to + "T12:00:00Z");
    if (isNaN(d) || isNaN(end) || end < d) return out;
    // תקרה של שנה — מגן מפני טווח שהוקלד הפוך או שגוי
    for (let i = 0; i < 366 && d <= end; i++) {
      out.push(d.toISOString().slice(0, 10));
      d.setUTCDate(d.getUTCDate() + 1);
    }
    return out;
  }

  const dowOf = (iso) => DOW[new Date(iso + "T12:00:00Z").getUTCDay()];

  /* ------------------------------------------------------------------ */
  /*  בניית טיול חדש                                                     */
  /* ------------------------------------------------------------------ */

  /**
   * בונה מסמך טיול מלא מתוך התדריך של האשף.
   * כל יום מקבל כרטיס עם תאריך ויום בשבוע; התוכן נשפך אליו ב-applyPlan,
   * או נכתב ביד בעריכה.
   *
   * spec: {
   *   title, from, to, currency, travellers:[{name,couple}], notes, myParty,
   *   kind, outTime, backTime,
   *   stops: [{ name, nights, place }]      // יעד אחד או כמה, לפי הסדר
   * }
   */
  const round3 = (n) => Math.round(n * 1000) / 1000;

  /**
   * איך לתאר את ההרכב בכותרת: "זוג", "שני זוגות", "זוג ויחיד".
   *
   * נגזר מהנוסעים עצמם ולא נשאל: חבורה שיש בה שם אחד היא יחיד, ושניים
   * ומעלה הם זוג. קודם כתוב כאן "שני זוגות" לכל מה שגדול משניים, וזה
   * היה שקר בטיול של זוג ושני חברים.
   */
  function partyWords(travellers) {
    const size = new Map();
    (travellers || []).forEach((t) => size.set(t.couple, (size.get(t.couple) || 0) + 1));
    const couples = [...size.values()].filter((n) => n >= 2).length;
    const singles = [...size.values()].filter((n) => n === 1).length;
    const NUM = { 2: "שני", 3: "שלושה", 4: "ארבעה", 5: "חמישה", 6: "שישה", 7: "שבעה" };
    const bits = [];
    if (couples === 1) bits.push("זוג");
    else if (couples > 1) bits.push(`${NUM[couples] || couples} זוגות`);
    if (singles === 1) bits.push("יחיד");
    else if (singles > 1) bits.push(`${NUM[singles] || singles} יחידים`);
    return bits.join(" ו") || "זוג";
  }

  /** היעדים שאותרו בפועל — רק הם מפעילים מפה, תחזית וחגים */
  const found = (spec) =>
    (spec.stops || []).map((s) => s.place).filter((p) => p && Number.isFinite(p.lat));

  /**
   * איזה יעד שייך ליום מספר i, לפי מספר הלילות של כל יעד.
   *
   * יום המעבר נספר ליעד שמגיעים אליו ולא לזה שעוזבים: מי שנוסע בבוקר
   * מרומא לפירנצה מבלה את רוב היום בפירנצה, ושם הוא גם ישן.
   */
  function stopOfDay(spec, i, total) {
    const stops = spec.stops || [];
    if (!stops.length) return null;
    let at = 0;
    for (const st of stops) {
      at += Math.max(1, Number(st.nights) || 1);
      if (i < at) return st;
    }
    return stops[stops.length - 1];
  }

  function buildTrip(spec) {
    const dates = dateRange(spec.from, spec.to);
    const nights = Math.max(dates.length - 1, 0);

    const places = found(spec);
    const place = places[0] || null;
    const where = (spec.stops || []).map((x) => x.name).filter(Boolean).join(" · ");

    /* יום ראשון ואחרון: טיסה בטיול שטסים אליו, נסיעה בטיול שיוצאים
       אליו מהבית. זו ברירת מחדל בלבד — הפירוט שנוצר דורס אותה. */
    const edge = ["road", "moto", "caravan"].includes(spec.kind) ? "drive" : "flight";
    const mid =
      spec.kind === "trek" || spec.kind === "cycle" ? "hike"
      : ["road", "moto", "caravan"].includes(spec.kind) ? "drive"
      : "city";

    const days = dates.map((date, i) => {
      const last = i === dates.length - 1;
      const st = stopOfDay(spec, i, dates.length);
      const pl = st && st.place && Number.isFinite(st.place.lat) ? st.place : place;
      const m = i === 0 || last ? edge : mid;
      return {
        n: i + 1,
        date,
        dow: dowOf(date),
        title: i === 0 ? "הגעה" : last ? "חזרה" : "",
        region: pl ? pl.name : st?.name || where || spec.title,
        mode: m,
        summary: "",
        drive: { km: 0, hours: 0, note: "" },
        plan: [],
        tips: [],
        // נקודה אחת כברירת מחדל — מרכז היעד של אותו יום
        points: pl ? [{ name: pl.name, lat: pl.lat, lng: pl.lng, type: "city" }] : [],
        path: [],
        pathMode: m,
        ...(last
          ? {}
          : {
              hotel: {
                name: spec.hotel || "",
                area: st?.name || where || "",
                lat: pl ? pl.lat : 0,
                lng: pl ? pl.lng : 0,
              },
            }),
      };
    });

    return {
      id: makeId(spec.title || spec.where),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      currency: spec.currency || "€",
      travellers: (spec.travellers || []).map((t, i) => ({
        name: t.name,
        couple: Number(t.couple) || 1,
        order: i + 1,
      })),
      // שלב התכנון: planning עד שסוגרים, ואז ready. ראו TripStore.stage
      stage: "planning",
      kind: spec.kind || "mixed",
      brief: spec.brief || null,
      meta: {
        title: spec.title || where || "טיול חדש",
        subtitle: `${dates.length} ימים · ${where}`.trim(),
        startDate: `${spec.from}T00:00:00+02:00`,
        endDate: `${spec.to}T23:59:59+02:00`,
        travellers: partyWords(spec.travellers),
        /* התווית של החבורה שפותחת את הטיול. השרת קורא אותה כשהוא יוצר
           את המנהל, ולכן היא יושבת במסמך ולא בקריאה נפרדת. */
        myParty: spec.myParty || "",
        totalDrivingKm: 0,
        countries: [...new Set(places.map((p) => p.country).filter(Boolean))],
        countryCode: place?.countryCode || "",
        /* תיחום נדיב סביב **כל** היעדים: טיול בין שלוש ערים צריך תיבה
           שמכילה את שלושתן, אחרת שתיים מהן נופלות מחוץ למפה ומחוץ
           לכל חיפוש שמשתמש בתיבה. */
        bbox: places.length
          ? {
              latMin: round3(Math.min(...places.map((p) => p.lat)) - 1.2),
              latMax: round3(Math.max(...places.map((p) => p.lat)) + 1.2),
              lngMin: round3(Math.min(...places.map((p) => p.lng)) - 1.6),
              lngMax: round3(Math.max(...places.map((p) => p.lng)) + 1.6),
            }
          : null,
        emergency: "חירום 112",
      },
      flights: {
        carrier: "",
        fare: "",
        status: "טרם הוזן",
        out:  { date: spec.from, dow: dowOf(spec.from), from: "", dep: "", via: "ישיר", layover: "—", to: (spec.stops || [])[0]?.name || "", arr: spec.outTime || "" },
        back: { date: spec.to,   dow: dowOf(spec.to),   from: (spec.stops || []).slice(-1)[0]?.name || "", dep: spec.backTime || "", via: "ישיר", layover: "—", to: "", arr: "" },
      },
      modes: {
        flight: { label: "טיסה",  color: "#e06c9f", dash: "10 8", weight: 3, icon: "✈️" },
        drive:  { label: "נסיעה", color: "#4cc9a4", dash: null,   weight: 5, icon: "🚗" },
        train:  { label: "רכבת",  color: "#b088f9", dash: "6 6",  weight: 4, icon: "🚂" },
        hike:   { label: "הליכה", color: "#f2784b", dash: "2 8",  weight: 5, icon: "🥾" },
        city:   { label: "עירוני", color: "#8ab4f8", dash: "2 6", weight: 4, icon: "🚶" },
      },
      days,
      improvements: [],
      costPlan: {
        note: `אומדנים לתכנון, ל${(spec.travellers || []).length > 2 ? "שני זוגות" : "זוג"}. ` +
              "כל שורה ניתנת לעריכה — החליפו אומדן במחיר האמיתי ברגע שהזמנתם.",
        groups: [
          { key: "flights", title: "טיסות", icon: "✈️", core: true, items: [
            { label: "טיסות הלוך ושוב", detail: "", currency: spec.currency || "€", low: 0, high: 0 } ] },
          { key: "hotel", title: "לינה", icon: "🛏️", core: true, items: [
            { label: `לינה — ${nights} לילות`, detail: "", currency: spec.currency || "€", low: 0, high: 0 } ] },
          { key: "transport", title: "תחבורה", icon: "🚕", core: true, items: [
            { label: "העברות ותחבורה מקומית", detail: "", currency: spec.currency || "€", low: 0, high: 0 } ] },
          { key: "activities", title: "אתרים וחוויות", icon: "🎟️", core: true, items: [
            { label: "כניסות, סיורים ומזכרות", detail: "", currency: spec.currency || "€", low: 0, high: 0 } ] },
          { key: "food", title: "אוכל ושתייה", icon: "🍽️", core: false, items: [
            { label: `אוכל — ${dates.length} ימים`, detail: "", currency: spec.currency || "€", low: 0, high: 0 } ] },
        ],
      },
      practical: [
        { icon: "📋", title: "להזמין ולסדר לפני הנסיעה",
          items: spec.notes ? [spec.notes] : ["הוסיפו כאן מה שצריך לסגור מראש."] },
      ],
      packing: [
        { group: "מסמכים", items: ["דרכון בתוקף 6 חודשים+", "ביטוח נסיעות + מספר חירום", "אישורי טיסה ולינה"] },
        { group: "ביגוד", items: [] },
        /* מה שנלמד בטיולים קודמים. קבוצה נפרדת ולא מעורבב בתוך
           "מסמכים" או "ביגוד": הערך של "לא לשכוח מטען" הוא שרואים
           שהוא בא ממקום אחר, וממנו מבינים למה הוא שם. */
        ...((spec.packLessons || []).length
          ? [{ group: "מהטיולים הקודמים", items: spec.packLessons.slice(0, 20) }]
          : []),
      ],
    };
  }

  /* ------------------------------------------------------------------ */
  /*  שפיכת התוכן שנוצר אל המסמך                                        */
  /* ------------------------------------------------------------------ */

  /**
   * מזרים שלד ופירוט שהתקבלו מ-/api/plan אל תוך מסמך הטיול.
   *
   * ── למה זה כאן ולא בשרת ──
   * השרת מחזיר יום כשדות; המסמך הוא מבנה עם hotel, points, path ו-drive.
   * ההמרה הזו היא אותה המרה בדיוק שהעוזר עושה כשהוא משנה יום קיים, ואם
   * היא תחיה בשני מקומות הם ייפרדו. היא חיה כאן, והשרת מחזיר שדות.
   *
   * ── ומה לא נדרס ──
   * יום שהמשתמש כבר ערך בידו אינו נדרס אלא אם ביקשו במפורש: `force`.
   * בניית טיול מחדש אחרי ששינית חצי ממנו ביד היא לא "רענון", היא אובדן.
   */
  function applyPlan(doc, skeleton, details, force = false) {
    if (!doc) return doc;
    const sk = skeleton || {};
    const byN = new Map((details || []).map((d) => [Number(d.n), d]));

    if (sk.title) doc.meta.title = String(sk.title).slice(0, 80);
    if (sk.subtitle) doc.meta.subtitle = String(sk.subtitle).slice(0, 160);
    if (Array.isArray(sk.countries) && sk.countries.length) {
      doc.meta.countries = sk.countries.map(String).slice(0, 8);
    }

    const skByN = new Map((sk.days || []).map((d) => [Number(d.n), d]));

    doc.days = (doc.days || []).map((day) => {
      const line = skByN.get(day.n);
      const det = byN.get(day.n);
      // יום שנגעו בו ביד נשאר כמו שהוא
      const touched = (day.plan || []).length || (day.points || []).length > 1;
      if (touched && !force && !det) return day;

      if (line) {
        if (!day.title || force || det) day.title = String(line.title || day.title || "");
        if (line.base) day.region = String(line.base);
        if (!day.summary || force || det) day.summary = String(line.summary || day.summary || "");
      }
      if (!det) return day;

      day.title = String(det.title || day.title || "");
      day.summary = String(det.summary || "");
      if (det.mode) { day.mode = det.mode; day.pathMode = det.mode; }
      day.drive = {
        km: Math.max(0, Number(det.driveKm) || 0),
        hours: Math.max(0, Number(det.driveHours) || 0),
        note: String(det.driveNote || ""),
      };
      day.plan = (det.plan || [])
        .map((r) => ({ time: String(r.time || ""), text: String(r.text || "") }))
        .filter((r) => r.text);
      day.tips = (det.tips || []).map(String).filter(Boolean);

      /* נקודות: רק מה שנפתר בשרת לקואורדינטות. שם שלא נפתר אינו הופך
         לנקודה מומצאת — הוא פשוט אינו על המפה, והאשף מדווח עליו. */
      const pts = (det.points || []).filter(
        (p) => p && p.name && Number.isFinite(p.lat) && Number.isFinite(p.lng)
      );
      if (pts.length) {
        day.points = pts.map((p) => ({
          name: p.name, lat: p.lat, lng: p.lng, type: p.type || "sight",
        }));
        day.path = day.points.map((p) => [p.lat, p.lng]);
      }

      const stay = det.hotelName || line?.stay || "";
      if (stay && day.hotel) {
        day.hotel.name = String(stay);
        if (det.hotelArea) day.hotel.area = String(det.hotelArea);
        const first = day.points?.[0];
        if (first && !day.hotel.lat) { day.hotel.lat = first.lat; day.hotel.lng = first.lng; }
      }
      return day;
    });

    /* הסכום נגזר מ**כל** הימים ולא רק מאלה שבמנה הזו: applyPlan נקרא
       פעם לכל מנה, וחישוב מקומי היה מאפס את הסכום בכל קריאה ומשאיר
       בסוף רק את המנה האחרונה. */
    doc.meta.totalDrivingKm = Math.round(
      (doc.days || []).reduce((sum, d) => sum + (Number(d.drive?.km) || 0), 0)
    );
    if (sk.note) {
      doc.improvements = [
        {
          level: "medium",
          status: "action",
          title: "איך בניתי את המסלול",
          body: String(sk.note).slice(0, 900),
        },
        ...(doc.improvements || []),
      ].slice(0, 12);
    }
    return doc;
  }

  /* ------------------------------------------------------------------ */
  /*  אחסון מקומי                                                        */
  /* ------------------------------------------------------------------ */

  function loadLocal() {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || "null");
      if (raw && raw.docs) return raw;
    } catch { /* אחסון פגום — נופלים לזרעים */ }
    return null;
  }

  function saveLocal() {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch { /* מכסת אחסון או מצב פרטי — האפליקציה ממשיכה בזיכרון */ }
  }

  /**
   * מי הטיול הפעיל.
   *
   * אין כאן יותר זריעה. אפליקציה שיתופית שמראה למי שנכנס לראשונה טיול
   * של מישהו אחר היא אפליקציה שבור: הטיול הראשון נוצר על ידי מי שפותח
   * אותו, והשאר מגיעים דרך קישור הזמנה.
   */
  function pickActive() {
    if (!state.activeId || !state.docs[state.activeId]) {
      state.activeId = Object.keys(state.docs)[0] || null;
    }
  }

  /* ------------------------------------------------------------------ */
  /*  סנכרון מול השרת                                                    */
  /* ------------------------------------------------------------------ */

  const keyed = (base = {}) =>
    typeof TripMe !== "undefined" ? TripMe.headers(base) : base;

  async function pullRemote() {
    try {
      const res = await fetch("/api/trips", { headers: keyed({ Accept: "application/json" }) });
      if (!res.ok) return false;
      const rows = await res.json();
      if (!Array.isArray(rows)) return false;
      rows.forEach((row) => {
        const local = state.docs[row.id];
        // "העדכני מנצח": מסמך מהשרת גובר רק אם הוא חדש מהמקומי
        if (!local || (row.updatedAt || "") > (local.updatedAt || "")) {
          state.docs[row.id] = row.doc ? { ...row.doc, id: row.id, updatedAt: row.updatedAt } : local;
        }
      });
      remoteOk = true;
      saveLocal();
      return true;
    } catch {
      return false;
    }
  }

  /* הדחיפה האחרונה. יצירת חבורות דורשת שהטיול כבר יהיה בשרת ושהטוקן
     של המנהל יחזור ממנו, ולכן יש למי להמתין. */
  let lastPush = Promise.resolve();

  async function pushRemote(doc) {
    if (!remoteOk) return;
    try {
      const res = await fetch("/api/trips", {
        method: "POST",
        headers: keyed({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          id: doc.id, updatedAt: doc.updatedAt, doc,
          // רק ביצירה: איך לקרוא לחבורה של מי שפותח את הטיול
          label: doc.meta?.myParty || "",
        }),
      });
      /* טיול חדש חוזר עם הטוקן של המנהל שלו — מי שפתח אותו */
      const body = await res.json().catch(() => null);
      if (body?.me?.token && typeof TripMe !== "undefined") {
        TripMe.remember(doc.id, { ...body.me, role: "admin" });
      }
      if (res.status === 403) return "forbidden";
    } catch { /* נשאר מקומי; הדחיפה הבאה תתפוס */ }
  }

  async function deleteRemote(id) {
    if (!remoteOk) return;
    try {
      await fetch("/api/trips?id=" + encodeURIComponent(id), {
        method: "DELETE", headers: keyed(),
      });
    } catch { /* נשאר מקומי */ }
  }

  /* ------------------------------------------------------------------ */
  /*  שינוי תאריכים ומספר ימים של טיול קיים                               */
  /* ------------------------------------------------------------------ */

  /** תאריך + n ימים, ב-UTC כדי שמעבר שעון לא יזיז יום */
  function addDays(iso, n) {
    const d = new Date(iso + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }

  /** האם היום האחרון הוא יום חזרה — מה שקובע איפה מוסיפים או מורידים */
  function looksLikeReturn(day) {
    if (!day) return false;
    return day.mode === "flight" || day.pathMode === "flight" || /חזר/.test(day.title || "");
  }

  /** האם ביום הזה יש תוכן שאובד אם הוא נמחק */
  function hasContent(day) {
    return Boolean(
      (day.plan || []).length ||
      (day.tips || []).length ||
      (day.summary || "").trim() ||
      (day.title || "").trim() ||
      (day.points || []).length > 1
    );
  }

  /** יום ריק, מעוצב לפי יום קיים כדי שהאזור והלינה יישמרו */
  function blankDay(doc, date, n) {
    const days = doc.days || [];
    // יום האמצע האחרון הוא המודל, ולא האחרון בפועל — האחרון הוא בדרך
    // כלל יום חזרה, וכל יום חדש שהיה מועתק ממנו היה נולד כיום טיסה
    const model = days[Math.max(days.length - 2, 0)] || {};
    return {
      n,
      date,
      dow: dowOf(date),
      title: "",
      region: model.region || "",
      mode: "city",
      summary: "",
      drive: { km: 0, hours: 0, note: "" },
      plan: [],
      tips: [],
      points: (model.points || []).slice(0, 1).map((pt) => ({ ...pt })),
      path: [],
      pathMode: "city",
      ...(model.hotel ? { hotel: { ...model.hotel } } : {}),
    };
  }

  /**
   * מה ייקרה אם נשנה את הטיול לתאריך התחלה ולמספר ימים נתונים.
   * מחזיר תיאור בלבד — לא נוגע בשום דבר. זה מה שמאפשר להציג את
   * ההשלכות **לפני** שמאשרים, כמו בכל שאר השינויים באפליקציה.
   */
  function planReschedule(doc, from, count) {
    const days = doc.days || [];
    const keepLast = looksLikeReturn(days[days.length - 1]);
    const grow = count - days.length;

    let dropped = [];
    if (grow < 0) {
      // מורידים מהסוף, אבל יום החזרה נשאר אחרון
      dropped = keepLast
        ? days.slice(count - 1, days.length - 1)
        : days.slice(count);
    }

    return {
      from,
      to: addDays(from, count - 1),
      count,
      grow,
      keepLast,
      dropped,
      losing: dropped.filter(hasContent),
      shifted: (days[0]?.date || from) !== from,
    };
  }

  /**
   * מחיל את השינוי. הימים הקיימים שומרים על התוכן שלהם ומקבלים תאריכים
   * חדשים; ימים חדשים נולדים ריקים לפני יום החזרה, וימים שיורדים נמחקים
   * מהאמצע ולא מהקצה — כך שיום החזרה נשאר יום חזרה.
   */
  function applyReschedule(doc, from, count) {
    const plan = planReschedule(doc, from, count);
    const days = doc.days || [];
    const oldFrom = days[0]?.date || from;

    let kept;
    if (plan.grow > 0) {
      const head = plan.keepLast ? days.slice(0, -1) : days;
      const tail = plan.keepLast ? days.slice(-1) : [];
      kept = [...head, ...Array.from({ length: plan.grow }, () => null), ...tail];
    } else if (plan.grow < 0) {
      kept = plan.keepLast
        ? [...days.slice(0, count - 1), days[days.length - 1]]
        : days.slice(0, count);
    } else {
      kept = days.slice();
    }

    doc.days = kept.map((day, i) => {
      const date = addDays(from, i);
      return day
        ? { ...day, n: i + 1, date, dow: dowOf(date) }
        : blankDay(doc, date, i + 1);
    });

    // הטיסות נעות עם הקצוות שלהן, אם הן ישבו עליהם
    const f = doc.flights;
    if (f?.out?.date === oldFrom) {
      f.out.date = plan.from;
      f.out.dow = dowOf(plan.from);
    }
    const oldTo = days[days.length - 1]?.date;
    if (f?.back?.date === oldTo) {
      f.back.date = plan.to;
      f.back.dow = dowOf(plan.to);
    }

    doc.meta = doc.meta || {};
    doc.meta.startDate = `${plan.from}T00:00:00+02:00`;
    doc.meta.endDate = `${plan.to}T23:59:59+02:00`;
    // כותרת המשנה פותחת לא פעם ב-"6 ימים"; אחרי שינוי אורך היא משקרת
    if (typeof doc.meta.subtitle === "string") {
      doc.meta.subtitle = doc.meta.subtitle.replace(/^\d+\s+ימים/, `${count} ימים`);
    }
    return doc;
  }

  /* ------------------------------------------------------------------ */
  /*  ה-API הציבורי                                                      */
  /* ------------------------------------------------------------------ */

  return {
    /** טוען מהאחסון, זורע מה שחסר, ומחזיר את הטיול הפעיל */
    init() {
      state = loadLocal() || { docs: {}, activeId: null };
      pickActive();
      saveLocal();
      return this.active();
    },

    /** משיכה מהשרת אחרי הרינדור הראשון. מחזיר true אם משהו השתנה. */
    async sync() {
      const before = JSON.stringify(state.docs[state.activeId] || null);
      /* הגשר מהעבר: טיול מקומי שאין לו עדיין מנהל בשרת נתבע פעם אחת,
         והמכשיר שמחזיק אותו נעשה המנהל. נכשל בשקט אם כבר נתבע. */
      if (typeof TripMe !== "undefined") {
        for (const d of Object.values(state.docs)) {
          if (!TripMe.keyOf(d.id)) await TripMe.claim(d.id, d, d.meta?.myParty || "");
        }
      }
      const ok = await pullRemote();
      if (!ok) return false;
      // דוחפים החוצה כל מסמך שהשרת לא מכיר או מכיר ישן יותר
      Object.values(state.docs).forEach((d) => pushRemote(d));
      return JSON.stringify(state.docs[state.activeId] || null) !== before;
    },

    isRemote: () => remoteOk,

    list() {
      return Object.values(state.docs).sort(
        (a, b) => (b.meta?.startDate || "").localeCompare(a.meta?.startDate || "")
      );
    },

    active: () => state.docs[state.activeId] || null,
    activeId: () => state.activeId,

    setActive(id) {
      if (!state.docs[id]) return null;
      state.activeId = id;
      saveLocal();
      return this.active();
    },

    /** יוצר טיול מהמפרט של מסך הפתיחה, הופך אותו לפעיל ומחזיר אותו */
    create(spec) {
      const doc = buildTrip(spec);
      state.docs[doc.id] = doc;
      state.activeId = doc.id;
      saveLocal();
      lastPush = pushRemote(doc);
      return doc;
    },

    /** ממתין לרישום האחרון בשרת — לפני פעולה שתלויה בו */
    pushed: () => lastPush,

    /**
     * מאמץ טיול שהגיע מבחוץ — מהצטרפות דרך קישור הזמנה.
     *
     * נשמר כמות שהוא ואינו נדחף חזרה: מי שהצטרף אינו בהכרח מנהל,
     * ודחיפה שלו הייתה נדחית בשרת ממילא. הוא גם נעשה הטיול הפעיל,
     * כי מי שהרגע פתח הזמנה רוצה לראות אותה.
     */
    adopt(doc) {
      if (!doc?.id) return null;
      state.docs[doc.id] = doc;
      state.activeId = doc.id;
      saveLocal();
      return doc;
    },

    /* ================================================================
       הבסיס: הגרסה שהוסכם עליה
       ================================================================

       ── למה זה נחוץ ──
       כל עריכה כאן נשמרת מיד. זה נכון — אף אחד לא צריך לזכור לשמור —
       אבל זה גם אומר שאין לאן לחזור: בקשה מהעוזר ששינתה שלושה ימים
       לרעה היא בלתי הפיכה, ולכן אנשים מפסיקים לנסות דברים.

       הבסיס הוא נקודת החזרה. לוחצים "שמירה כבסיס" כשהתכנון נראה טוב,
       וממשיכים לשנות בראש שקט.

       ── מה נשמר ──
       התוכן של התכנון בלבד: הימים, הטיסות, העלויות, הרשימות והכותרת.
       **לא** המשתתפים, לא ההרשאות ולא שלב הטיול — חזרה לבסיס אינה
       אמורה להסיר שותף שהצטרף בינתיים או לבטל את פתיחת הטיול.

       ── למה אחד ולא היסטוריה ──
       הבסיס הוא עותק מלא של הימים, וחמישה כאלה היו מכפילים את מסמך
       הטיול פי שש — מסמך שנדחף לשרת בכל שמירה. אחד הוא מה שבאמת
       צריך: "המקום שחזרנו אליו", ולא יומן גרסאות.
    */

    /** השדות שמרכיבים את התכנון. כל השאר אינו חלק מהבסיס. */
    BASE_FIELDS: ["days", "flights", "costPlan", "practical", "packing"],

    setBase(id, label = "") {
      const doc = id ? state.docs[id] : this.active();
      if (!doc) return null;

      const snap = { at: new Date().toISOString(), label: String(label || "").slice(0, 60) };
      this.BASE_FIELDS.forEach((k) => {
        snap[k] = doc[k] === undefined ? null : JSON.parse(JSON.stringify(doc[k]));
      });
      snap.title = doc.meta?.title || "";
      snap.subtitle = doc.meta?.subtitle || "";

      doc.base = snap;
      return this.save(doc);
    },

    clearBase(id) {
      const doc = id ? state.docs[id] : this.active();
      if (!doc?.base) return null;
      delete doc.base;
      return this.save(doc);
    },

    /**
     * מה השתנה מאז הבסיס.
     *
     * ההשוואה היא לפי יום ולא לפי המסמך כולו: "שלושה ימים השתנו" הוא
     * מידע שאפשר לפעול לפיו, ו-"המסמך שונה" אינו.
     */
    baseDiff(id) {
      const doc = id ? state.docs[id] : this.active();
      const b = doc?.base;
      if (!doc || !b) return null;

      const key = (d) => JSON.stringify({
        title: d.title, summary: d.summary, mode: d.mode,
        plan: d.plan || [], tips: d.tips || [],
        points: (d.points || []).map((p) => [p.name, p.lat, p.lng]),
        hotel: d.hotel || null, drive: d.drive || null,
      });

      const was = new Map((b.days || []).map((d) => [d.n, key(d)]));
      const now = new Map((doc.days || []).map((d) => [d.n, key(d)]));

      const changed = [];
      now.forEach((v, n) => { if (was.has(n) && was.get(n) !== v) changed.push(n); });
      const added = [...now.keys()].filter((n) => !was.has(n));
      const removed = [...was.keys()].filter((n) => !now.has(n));

      const same = (k) => JSON.stringify(doc[k] ?? null) === JSON.stringify(b[k] ?? null);
      const parts = [];
      if (!same("flights")) parts.push("טיסות");
      if (!same("costPlan")) parts.push("עלויות");
      if (!same("packing")) parts.push("ציוד");
      if (!same("practical")) parts.push("רשימות");
      if ((doc.meta?.title || "") !== (b.title || "")) parts.push("שם הטיול");

      return {
        at: b.at,
        label: b.label || "",
        changed: changed.sort((a, c) => a - c),
        added, removed, parts,
        total: changed.length + added.length + removed.length + parts.length,
      };
    },

    /**
     * חזרה לבסיס.
     *
     * מחליפה את תוכן התכנון בלבד. הבסיס עצמו נשאר — מי שחזר אליו
     * עדיין רוצה אותו כנקודת החזרה של הסיבוב הבא.
     */
    restoreBase(id) {
      const doc = id ? state.docs[id] : this.active();
      const b = doc?.base;
      if (!doc || !b) return null;

      this.BASE_FIELDS.forEach((k) => {
        if (b[k] !== undefined && b[k] !== null) doc[k] = JSON.parse(JSON.stringify(b[k]));
      });
      if (b.title) doc.meta = { ...(doc.meta || {}), title: b.title, subtitle: b.subtitle || "" };
      return this.save(doc);
    },

    /** שומר שינוי במסמך הפעיל (או באחר לפי id) ומסמן אותו כמעודכן */
    save(doc) {
      const d = doc || this.active();
      if (!d) return null;
      d.updatedAt = new Date().toISOString();
      state.docs[d.id] = d;
      saveLocal();
      pushRemote(d);
      return d;
    },

    /**
     * שופך אומדן שחזר מ-/api/costs אל תכנון העלויות.
     *
     * כל שורה נכנסת לפריט הראשון של הקבוצה שלה — זה המבנה שהמסך
     * מרנדר ממנו, ושהמשתמש עורך בו ידנית. קטגוריה שלא חזרה נשארת
     * כפי שהיא: אומדן חסר אינו סיבה למחוק מה שכבר נכתב.
     */
    applyCosts(id, data, party) {
      const doc = id ? state.docs[id] : this.active();
      if (!doc?.costPlan) return null;

      (data?.lines || []).forEach((line) => {
        const g = (doc.costPlan.groups || []).find((x) => x.key === line.key);
        const item = g?.items?.[0];
        if (!item) return;
        item.low = Number(line.low) || 0;
        item.high = Number(line.high) || 0;
        if (line.note) item.detail = String(line.note);
      });

      const n = Number(party) || 2;
      const who = n === 1 ? "ליחיד" : n === 2 ? "לזוג" : `ל-${n} אנשים`;
      doc.costPlan.note =
        (data?.note ? String(data.note) + " " : "") +
        `האומדן הוא ${who} — חבורה אחת, לכל הטיול. ` +
        "כל שורה ניתנת לעריכה: החליפו אומדן במחיר האמיתי ברגע שהזמנתם.";
      doc.costPlan.builtAt = new Date().toISOString();

      return this.save(doc);
    },

    /** שופך תוכן שנוצר ב-/api/plan אל טיול קיים, ושומר */
    applyPlan(id, skeleton, details, force) {
      const doc = id ? state.docs[id] : this.active();
      if (!doc) return null;
      applyPlan(doc, skeleton, details, force);
      return this.save(doc);
    },

    /**
     * שלב התכנון: "planning" עד שסוגרים, ואז "ready".
     *
     * זה לא דגל קוסמטי — הוא מה שמבדיל בין טיול שעוד בונים לבין טיול
     * שיוצאים אליו, ולכן גם בין מסך שמזמין לשנות לבין מסך שמזמין
     * להתכונן.
     */
    stage(id, next) {
      const doc = id ? state.docs[id] : this.active();
      if (!doc) return null;
      /* ‎closed הוא מצב שלישי ולא סוף: טיול סגור נשאר קריא במלואו,
         ואפשר להחזיר אותו ל-ready בלחיצה. ראו openWrap ב-app.js. */
      if (next === "planning" || next === "ready" || next === "closed") {
        doc.stage = next;
        if (next === "ready") doc.closedAt = new Date().toISOString();
        this.save(doc);
      }
      return doc.stage || "ready";
    },

    remove(id) {
      if (!state.docs[id]) return false;
      delete state.docs[id];
      if (state.activeId === id) state.activeId = Object.keys(state.docs)[0] || null;
      saveLocal();
      deleteRemote(id);
      return true;
    },

    /** משוכפל לטיול חדש — שימושי כדי לחזור על מסלול מוצלח בתאריכים אחרים */
    duplicate(id, newTitle) {
      const src = state.docs[id];
      if (!src) return null;
      const doc = clone(src);
      doc.id = makeId(newTitle || src.meta.title);
      doc.meta = { ...doc.meta, title: newTitle || src.meta.title + " (עותק)" };
      doc.seeded = false;
      doc.createdAt = doc.updatedAt = new Date().toISOString();
      state.docs[doc.id] = doc;
      state.activeId = doc.id;
      saveLocal();
      pushRemote(doc);
      return doc;
    },

    /** מה ישתנה אם נזיז את הטיול — בלי לשנות דבר */
    planReschedule(id, from, count) {
      const doc = state.docs[id];
      if (!doc || !/^\d{4}-\d{2}-\d{2}$/.test(from)) return null;
      const n = Math.max(1, Math.min(Number(count) || 0, 60));
      return planReschedule(doc, from, n);
    },

    /** מזיז את הטיול ושומר. מחזיר את המסמך המעודכן. */
    reschedule(id, from, count) {
      const doc = state.docs[id];
      if (!doc || !/^\d{4}-\d{2}-\d{2}$/.test(from)) return null;
      const n = Math.max(1, Math.min(Number(count) || 0, 60));
      applyReschedule(doc, from, n);
      return this.save(doc);
    },

    // נחשפים לבדיקות ולשימוש חוזר מתוך האפליקציה
    buildTrip,
    dateRange,
    dowOf,
  };
})();
