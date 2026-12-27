import type { Config } from "@netlify/functions";
import { json, fail } from "../lib/shared.mts";
import { readCache, writeCache } from "../lib/cache.mts";

/**
 * GET /api/geo?q=פורטו — שם יעד לקואורדינטות, מדינה ואזור זמן.
 *
 * טיול שנוצר באשף מתחיל בלי מיקום בכלל, ובלי מיקום אין תחזית, אין חגים
 * ואין מפה — כלומר כל השכבה החיצונית שותקת. הקריאה הזו היא מה שהופכת
 * "לאן: פורטו" לנקודה על הגלובוס.
 *
 * דרך השרת ולא מהדפדפן, מאותה סיבה כמו שאר המקורות: שירות חיצוני לא
 * צריך לדעת מאיזו כתובת IP מתכננים טיול. התשובה נשמרת במטמון — שם של
 * עיר לא זז.
 */

interface Place {
  name: string;
  country: string;
  countryCode: string;
  admin: string;
  lat: number;
  lng: number;
  timezone: string;
}

export default async (req: Request) => {
  if (req.method !== "GET") return fail("שיטה לא נתמכת", 405);

  const url = new URL(req.url);

  /* חיפוש הפוך: מקואורדינטות למדינה.
     זה מה שמסך החירום צריך — מספר חירום הוא של המקום שבו אנחנו
     עומדים, ולא של היעד שתוכנן לפני חודשיים.

     **הפרמטרים נבדקים לפני ההמרה.** ‎Number(null) הוא 0, ו-0 הוא
     מספר סופי — ולכן הגרסה הראשונה כאן שלחה **כל** חיפוש שם לחיפוש
     ההפוך בנקודה 0,0 שבאוקיינוס האטלנטי, והחזירה found:false לכל
     יעד בעולם. */
  const rawLat = url.searchParams.get("lat");
  const rawLng = url.searchParams.get("lng");
  if (rawLat !== null && rawLng !== null) {
    const lat = Number(rawLat);
    const lng = Number(rawLng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return fail("קואורדינטות לא תקינות", 422);
    }
    return reverse(lat, lng);
  }

  const q = (url.searchParams.get("q") || "").trim().slice(0, 80);
  if (q.length < 2) return fail("צריך שם יעד או קואורדינטות", 422);

  const key = `geo:${q.toLowerCase()}`;
  const hit = await readCache(key);
  if (hit) return json(hit.doc);

  try {
    const res = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}` +
        "&count=1&language=he&format=json",
      { headers: { accept: "application/json" } }
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { results?: Array<Record<string, unknown>> };
    const r = data.results?.[0];
    if (!r) return json({ found: false, query: q });

    const place: Place = {
      name: String(r.name ?? q),
      country: String(r.country ?? ""),
      countryCode: String(r.country_code ?? "").toUpperCase(),
      admin: String(r.admin1 ?? ""),
      lat: Number(r.latitude),
      lng: Number(r.longitude),
      timezone: String(r.timezone ?? ""),
    };
    if (!Number.isFinite(place.lat) || !Number.isFinite(place.lng)) {
      return json({ found: false, query: q });
    }

    const out = { found: true, query: q, place };
    await writeCache(key, out);
    return json(out);
  } catch (err) {
    console.error("geo: החיפוש נכשל", err);
    return fail("חיפוש היעד נכשל. אפשר להמשיך בלי מיקום ולהוסיף אותו אחר כך.", 502);
  }
};

/**
 * קואורדינטות -> מדינה.
 *
 * דרך BigDataCloud, שמחזיר מדינה בלי מפתח ובלי הגבלת קצב מעשית. אין
 * כאן מטמון לפי נקודה — מי שזז 50 מטר אינו שאילתה חדשה ששווה לשמור,
 * והתשובה נשמרת בלקוח ממילא לאורך הפתיחה של המסך.
 *
 * כישלון אינו שגיאה חמורה: מסך החירום נופל אחורה למדינת הטיול, ומציג
 * 112 אם גם היא אינה ידועה.
 */
async function reverse(lat: number, lng: number): Promise<Response> {
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return fail("קואורדינטות לא תקינות", 422);

  /* עיגול לשלוש ספרות (~100 מ׳) — מספיק למדינה, ולא שולח החוצה את
     המיקום המדויק של המשתמש */
  const la = Math.round(lat * 1000) / 1000;
  const ln = Math.round(lng * 1000) / 1000;
  const key = `rev:${la},${ln}`;
  const hit = await readCache(key);
  if (hit) return json(hit.doc);

  try {
    const res = await fetch(
      "https://api.bigdatacloud.net/data/reverse-geocode-client" +
        `?latitude=${la}&longitude=${ln}&localityLanguage=he`,
      { headers: { accept: "application/json" } }
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const d = (await res.json()) as Record<string, unknown>;
    const out = {
      found: true,
      countryCode: String(d.countryCode ?? "").toUpperCase(),
      country: String(d.countryName ?? ""),
      locality: String(d.locality || d.city || d.principalSubdivision || ""),
      lat: la,
      lng: ln,
    };
    if (!out.countryCode) return json({ found: false });
    await writeCache(key, out);
    return json(out);
  } catch (err) {
    console.error("geo: חיפוש הפוך נכשל", err);
    return json({ found: false });
  }
}

export const config: Config = {
  path: "/api/geo",
};
