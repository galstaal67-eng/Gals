import type { Config } from "@netlify/functions";
import { getDatabase } from "@netlify/database";
import { json, fail, newId } from "../lib/shared.mts";

/**
 * /api/feedback — דירוג האפליקציה והערות לשיפור, מסגירת הטיול.
 *
 * ‎POST בלבד, וללא בדיקת חברות: מי שמשתמש באפליקציה רשאי לומר עליה
 * מה שהוא חושב, גם אם הטיול שלו כבר נמחק או שהוא אינו חבר בו. אין כאן
 * מה לגנוב — הטבלה אינה נקראת מהלקוח, והכתיבה היא הוספה בלבד.
 *
 * ── מה לא נשמר ──
 * שם, מייל וטלפון אינם מתקבלים כאן ואינם נכתבים. ‎tripId נשמר כדי
 * להבין על איזה טיול מדובר, ולא כדי לזהות אדם.
 */

const str = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

const score = (v: unknown) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 && n <= 5 ? n : null;
};

export default async (req: Request) => {
  if (req.method !== "POST") return fail("שיטה לא נתמכת", 405);

  let raw: Record<string, unknown>;
  try {
    raw = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("גוף הבקשה אינו JSON תקין", 400);
  }

  const rating = score(raw.rating);
  if (!rating) return fail("צריך דירוג בין 1 ל-5", 400);

  const body = str(raw.body, 2000);
  const tripScore = score(raw.tripScore);
  const tripId = str(raw.tripId, 120) || null;

  try {
    const db = getDatabase();
    /* ‎db.sql ולא db: ‎getDatabase מחזיר אובייקט שהתבנית יושבת עליו,
       וקריאה ישירה אליו נכשלת ב-"db is not a function" בזמן ריצה בלבד. */
    await db.sql`
      INSERT INTO feedback (id, trip_id, rating, body, trip_score)
      VALUES (${newId()}, ${tripId}, ${rating}, ${body}, ${tripScore})
    `;
    return json({ ok: true });
  } catch (err) {
    console.error("feedback: שמירה נכשלה", err);
    /* הסגירה לא נעצרת בגלל משוב שלא נשמר — הלקוח שומר עותק במסמך
       הטיול, והודעת השגיאה כאן היא כדי שהוא ידע לומר זאת. */
    return fail("המשוב לא נשמר בשרת", 503);
  }
};

export const config: Config = { path: "/api/feedback" };
