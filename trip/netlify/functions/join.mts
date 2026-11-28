import type { Config } from "@netlify/functions";
import { getDatabase } from "@netlify/database";
import { json, fail } from "../lib/shared.mts";
import { isToken, partiesIn } from "../lib/access.mts";

/**
 * POST /api/join — מימוש קישור הזמנה.
 *
 * מחזיר את **כל** הטיול כפי שהוא עכשיו: המסמך המלא, ולא הודעה שאומרת
 * "הצטרפת". מי שנכנס דרך הקישור אמור לראות את הטיול כמו כולם באותו
 * רגע, בלי שלב ביניים של אפליקציה ריקה.
 *
 * הקריאה אינה דורשת כותרת זיהוי: הטוקן שבגוף הוא הזיהוי.
 */
export default async (req: Request) => {
  if (req.method !== "POST") return fail("שיטה לא נתמכת", 405);

  let body: Record<string, unknown>;
  try { body = (await req.json()) as Record<string, unknown>; }
  catch { return fail("גוף הבקשה אינו JSON תקין", 400); }

  const token = body.token;
  if (!isToken(token)) return fail("קישור ההזמנה אינו תקין", 422);

  try {
    const db = getDatabase();
    const found = (await db.sql`
      SELECT id, trip_id, no, label, kind, role
        FROM parties
       WHERE token = ${token}
    `) as Record<string, unknown>[];

    if (!found.length) return fail("קישור ההזמנה אינו קיים יותר", 404);
    const p = found[0];
    const tripId = String(p.trip_id);

    // חותמת ההצטרפות נרשמת פעם אחת: היא אומרת "הקישור נפתח", ופתיחה
    // שנייה מאותו טלפון אינה אירוע חדש
    await db.sql`
      UPDATE parties SET joined_at = NOW()
       WHERE token = ${token} AND joined_at IS NULL
    `;

    const trips = (await db.sql`
      SELECT id, doc, updated_at FROM trips
       WHERE id = ${tripId} AND deleted_at IS NULL
    `) as Record<string, unknown>[];
    if (!trips.length) return fail("הטיול הזה כבר אינו קיים", 404);

    return json({
      token,
      trip: {
        id: tripId,
        doc: trips[0].doc,
        updatedAt: new Date(String(trips[0].updated_at)).toISOString(),
      },
      me: { id: String(p.id), no: Number(p.no), label: String(p.label ?? ""),
            kind: String(p.kind), role: String(p.role) },
      parties: (await partiesIn(db, tripId)).map((x) => ({
        id: x.id, no: x.no, label: x.label, kind: x.kind,
        role: x.role, joinedAt: x.joinedAt,
      })),
    });
  } catch (err) {
    console.error("join: נכשל", err);
    return fail("ההצטרפות לטיול נכשלה", 500);
  }
};

export const config: Config = { path: "/api/join" };
