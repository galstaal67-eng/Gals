import type { Config } from "@netlify/functions";
import { getDatabase } from "@netlify/database";
import { json, fail } from "../lib/shared.mts";

/**
 * /api/where — שיתוף מיקום לשעת חירום.
 *
 * POST   {label, everyMin, tripId}            פותח שיתוף ומחזיר אסימון
 * POST   {token, lat, lng, accuracy, battery} דיווח מיקום
 * POST   {token, stop:true}                   הפסקה
 * GET    ?t=<token>                           מה שהצופה רואה
 *
 * ── למה אין כאן בדיקת חברות בטיול ──
 * מי שמחזיק את האסימון רואה את המיקום, וזו כל הנקודה: איש הקשר לשעת
 * חירום אינו בהכרח שותף לטיול, ובדרך כלל אינו מתקין שום אפליקציה.
 * האסימון עצמו הוא ההרשאה, ולכן הוא ארוך ואקראי ואינו נגזר ממזהה
 * הטיול.
 *
 * הדיווח דורש את אותו אסימון, ולכן מי שמחזיק את הקישור יכול גם לזייף
 * נקודה. זו עסקה מודעת: החלופה היא סוד שני שהמכשיר צריך לשמור, והוא
 * מוסיף דרך כשל בדיוק בפיצ'ר שאסור לו להיכשל.
 */

/** מעבר לזה הנקודה ישנה מכדי להיות מידע, והיא גם מידע אישי שאין סיבה לשמור */
const MAX_AGE_H = 48;

const str = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

const coord = (v: unknown, limit: number) => {
  const n = Number(v);
  return Number.isFinite(n) && Math.abs(n) <= limit ? n : null;
};

/** 32 תווים אקראיים: לא ניתן לניחוש, ועדיין נכנס בקישור קריא */
function newToken(): string {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const minutes = (v: unknown) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 && n <= 240 ? n : 15;
};

export default async (req: Request) => {
  const db = getDatabase();

  /* ------------------------------------------------------------- GET */
  if (req.method === "GET") {
    const token = str(new URL(req.url).searchParams.get("t"), 80);
    if (token.length < 20) return fail("קישור לא תקין", 400);

    try {
      const rows = (await db.sql`
        SELECT label, every_min, created_at, ended_at
        FROM where_sessions WHERE token = ${token}
      `) as Record<string, unknown>[];
      if (!rows.length) return fail("הקישור אינו קיים או שפג", 404);
      const s = rows[0];

      const pings = (await db.sql`
        SELECT lat, lng, accuracy_m, battery, note, created_at
        FROM where_pings
        WHERE token = ${token}
          AND created_at > NOW() - (${MAX_AGE_H} || ' hours')::INTERVAL
        ORDER BY created_at DESC
        LIMIT 60
      `) as Record<string, unknown>[];

      return json({
        label: String(s.label ?? ""),
        everyMin: Number(s.every_min) || 15,
        startedAt: new Date(String(s.created_at)).toISOString(),
        endedAt: s.ended_at ? new Date(String(s.ended_at)).toISOString() : null,
        points: pings.map((p) => ({
          lat: Number(p.lat),
          lng: Number(p.lng),
          accuracy: p.accuracy_m === null ? null : Number(p.accuracy_m),
          battery: p.battery === null ? null : Number(p.battery),
          note: String(p.note ?? ""),
          at: new Date(String(p.created_at)).toISOString(),
        })),
      });
    } catch (err) {
      console.error("where: קריאה נכשלה", err);
      return fail("המיקום אינו זמין כרגע", 503);
    }
  }

  if (req.method !== "POST") return fail("שיטה לא נתמכת", 405);

  let raw: Record<string, unknown>;
  try {
    raw = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("גוף הבקשה אינו JSON תקין", 400);
  }

  const token = str(raw.token, 80);

  /* ------------------------------------------------- פתיחת שיתוף חדש */
  if (!token) {
    const t = newToken();
    try {
      await db.sql`
        INSERT INTO where_sessions (token, label, trip_id, every_min)
        VALUES (${t}, ${str(raw.label, 60)}, ${str(raw.tripId, 120) || null},
                ${minutes(raw.everyMin)})
      `;
      return json({ token: t });
    } catch (err) {
      console.error("where: פתיחה נכשלה", err);
      return fail("לא הצלחנו לפתוח שיתוף מיקום", 503);
    }
  }

  try {
    /* ------------------------------------------------------- הפסקה */
    if (raw.stop) {
      await db.sql`
        UPDATE where_sessions SET ended_at = NOW()
        WHERE token = ${token} AND ended_at IS NULL
      `;
      /* הנקודות נמחקות עם הכיבוי. מי שכיבה ביקש להפסיק לשתף, ולא
         להשאיר מסלול שלם של היום שלו על השרת. */
      await db.sql`DELETE FROM where_pings WHERE token = ${token}`;
      return json({ ok: true, stopped: true });
    }

    /* --------------------------------------------------- דיווח מיקום */
    const lat = coord(raw.lat, 90);
    const lng = coord(raw.lng, 180);
    if (lat === null || lng === null) return fail("מיקום לא תקין", 400);

    const live = (await db.sql`
      SELECT 1 FROM where_sessions WHERE token = ${token} AND ended_at IS NULL
    `) as unknown[];
    if (!live.length) return fail("השיתוף הופסק", 410);

    const acc = coord(raw.accuracy, 1e6);
    const bat = coord(raw.battery, 100);

    await db.sql`
      INSERT INTO where_pings (token, lat, lng, accuracy_m, battery, note)
      VALUES (${token}, ${lat}, ${lng},
              ${acc === null ? null : Math.round(acc)},
              ${bat === null ? null : Math.round(bat)},
              ${str(raw.note, 300)})
    `;

    /* גיזום מיידי: רשומה ישנה מ-48 שעות אינה מידע, והיא כן מידע אישי */
    await db.sql`
      DELETE FROM where_pings
      WHERE token = ${token}
        AND created_at < NOW() - (${MAX_AGE_H} || ' hours')::INTERVAL
    `;

    return json({ ok: true });
  } catch (err) {
    console.error("where: דיווח נכשל", err);
    return fail("הדיווח לא נשמר", 503);
  }
};

export const config: Config = { path: "/api/where" };
