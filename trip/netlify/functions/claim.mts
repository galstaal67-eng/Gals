import type { Config } from "@netlify/functions";
import { getDatabase } from "@netlify/database";
import { json, fail, newId } from "../lib/shared.mts";
import { newToken, partiesIn, cleanContact } from "../lib/access.mts";

/**
 * POST /api/claim — מכשיר שמחזיק טיול מקומית נעשה המנהל שלו.
 *
 * זהו הגשר מהעולם שלפני ההרשאות. שלושת הטיולים שנוצרו אז יושבים במסד
 * בלי אף חבורה, ולכן בלי אף מנהל. המכשיר שכבר מחזיק אותם — זה שיצר
 * אותם — תובע כל אחד מהם פעם אחת, ומאותו רגע הטיול נעול.
 *
 * ── למה זו אינה דלת פתוחה ──
 * מזהה טיול אפשר לנחש. לכן לא די בו: הפונה חייב **להוכיח שהמסמך בידו**
 * — או בחותמת העדכון המדויקת, או בשלישייה כותרת + תאריך יציאה + מספר
 * ימים. מי שמחזיק את הטיול מקומית יודע את שניהם; מי שניחש מזהה אינו
 * יודע אף אחד מהם, כי בלי טוקן אי אפשר לקרוא את המסמך.
 *
 * ובנוסף: הדלת נסגרת לכל טיול ברגע שיש לו חבורה אחת, והיא אינה יוצרת
 * טיולים. טיול שנוצר מהיום מקבל את המנהל שלו בלידה.
 */
export default async (req: Request) => {
  if (req.method !== "POST") return fail("שיטה לא נתמכת", 405);

  let body: Record<string, unknown>;
  try { body = (await req.json()) as Record<string, unknown>; }
  catch { return fail("גוף הבקשה אינו JSON תקין", 400); }

  const trip = String(body.trip ?? "").trim();
  if (!trip || trip.length > 80 || !/^[\p{L}\p{N}-]+$/u.test(trip)) {
    return fail("מזהה טיול לא תקין", 422);
  }
  const label = String(body.label ?? "").trim().slice(0, 60);
  const kind = String(body.kind) === "single" ? "single" : "couple";
  const email = cleanContact(body.email, "email");
  const phone = cleanContact(body.phone, "phone");

  try {
    const db = getDatabase();

    const exists = (await db.sql`
      SELECT id, doc, updated_at FROM trips
       WHERE id = ${trip} AND deleted_at IS NULL
    `) as Record<string, unknown>[];
    if (!exists.length) return fail("הטיול אינו קיים בשרת", 404);

    if (!proves(exists[0], body)) {
      return fail("אין הוכחה שהטיול הזה אצלך", 403);
    }

    if ((await partiesIn(db, trip)).length) {
      return fail("לטיול הזה כבר יש משתתפים", 409);
    }

    const token = newToken();
    const id = newId();
    await db.sql`
      INSERT INTO parties (id, trip_id, no, label, kind, email, phone, role, token, joined_at)
      VALUES (${id}, ${trip}, 1, ${label}, ${kind}, ${email}, ${phone}, 'admin', ${token}, NOW())
    `;
    return json({ trip, token, me: { id, no: 1, label, kind, role: "admin" } });
  } catch (err) {
    console.error("claim: נכשל", err);
    return fail("התביעה נכשלה", 500);
  }
};

/**
 * הוכחת החזקה.
 *
 * שתי דרכים, וכל אחת מספיקה: חותמת העדכון המדויקת — מחרוזת ברזולוציית
 * מילישנייה שאי אפשר לנחש — או שלישיית הזיהוי של המסמך. השנייה קיימת
 * כי עותק מקומי יכול לפגר אחרי השרת בחותמת, אבל לא בכותרת ובתאריכים.
 */
function proves(row: Record<string, unknown>, body: Record<string, unknown>): boolean {
  const stamp = new Date(String(row.updated_at)).toISOString();
  if (typeof body.updatedAt === "string" && body.updatedAt === stamp) return true;

  const doc = (row.doc ?? {}) as Record<string, unknown>;
  const meta = (doc.meta ?? {}) as Record<string, unknown>;
  const days = Array.isArray(doc.days) ? doc.days.length : -1;
  const title = String(meta.title ?? "");
  const start = String(meta.startDate ?? "");
  if (!title || days < 0) return false;

  return (
    String(body.title ?? "") === title &&
    String(body.startDate ?? "") === start &&
    Number(body.days) === days
  );
}

export const config: Config = { path: "/api/claim" };
