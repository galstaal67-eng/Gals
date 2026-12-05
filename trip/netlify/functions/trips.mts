import type { Config } from "@netlify/functions";
import { getDatabase } from "@netlify/database";
import { json, fail, newId } from "../lib/shared.mts";
import { accessTo, keysOf, newToken, partiesIn } from "../lib/access.mts";

/**
 * /api/trips — המסמכים של הטיולים עצמם.
 *
 * GET    מחזיר את כל הטיולים שלא נמחקו, כדי שמכשיר חדש יקבל אותם מיד.
 * POST   שומר מסמך טיול שלם (upsert).
 * DELETE מוחק טיול. המחיקה רכה כאן, אבל ההוצאות נמחקות בפועל דרך ה-FK
 *        שהוגדר ON DELETE CASCADE — ולכן אנו מוחקים את השורה ממש.
 *
 * המסמך נשמר כ-JSONB שלם ולא מפורק לעמודות: המבנה שלו מתפתח (ימים, טיפים,
 * תכנון עלויות), והאפליקציה ממילא קוראת אותו כיחידה אחת.
 *
 * הכרעת התנגשות היא "העדכני מנצח" לפי updatedAt שהלקוח שולח. זה מספיק כאן:
 * שני אנשים עורכים טיול אחד לעיתים נדירות, ובהוצאות — החלק שבאמת נערך
 * במקביל — העדכון ממילא נקודתי ולא החלפה מלאה.
 *
 * ── מי רואה ומי כותב ──
 * GET מחזיר **רק** את הטיולים שהמכשיר מחזיק להם טוקן. קודם הוא החזיר
 * את כל מה שבמסד לכל מי שפתח את הכתובת — כלומר כל טיול של כל אחד.
 *
 * POST על טיול חדש יוצר אותו **יחד עם המנהל שלו**: מי שפותח טיול הוא
 * המנהל, וממנו מתחילות ההזמנות. POST על טיול קיים הוא שינוי מסלול,
 * ולכן הוא למנהל בלבד — זו הנקודה שבה ההרשאה באמת נאכפת, ולא בהסתרת
 * כפתורים בדפדפן.
 */

interface TripBody {
  id?: unknown;
  doc?: unknown;
  updatedAt?: unknown;
  /* רק ביצירה: איך לקרוא לחבורה של מי שפותח את הטיול */
  label?: unknown;
  kind?: unknown;
}

const ID_RE = /^[\p{L}\p{N}-]{1,80}$/u;

export default async (req: Request) => {
  const db = getDatabase();

  /* ------------------------------------------------------------ GET */
  if (req.method === "GET") {
    const keys = keysOf(req);
    if (!keys.length) return json([]);
    try {
      const rows = await db.sql`
        SELECT t.id, t.doc, t.updated_at
          FROM trips t
          JOIN parties p ON p.trip_id = t.id
         WHERE t.deleted_at IS NULL AND p.token = ANY(${keys})
         ORDER BY t.updated_at DESC
      `;
      return json(
        rows.map((r: Record<string, unknown>) => ({
          id: String(r.id),
          doc: r.doc,
          updatedAt: new Date(String(r.updated_at)).toISOString(),
        }))
      );
    } catch (err) {
      console.error("trips: הקריאה נכשלה", err);
      return fail("טעינת הטיולים נכשלה", 500);
    }
  }

  /* ----------------------------------------------------------- POST */
  if (req.method === "POST") {
    let body: TripBody | null;
    try {
      body = (await req.json()) as TripBody;
    } catch {
      return fail("גוף הבקשה אינו JSON תקין", 400);
    }
    if (!body) return fail("גוף הבקשה ריק", 400);

    const id = String(body.id ?? "").trim();
    if (!ID_RE.test(id)) return fail("מזהה טיול לא תקין", 422);

    const doc = body.doc;
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
      return fail("מסמך הטיול חסר או אינו אובייקט", 422);
    }
    // גבול שפוי: מסמך תקין הוא עשרות קילובייטים, לא מגה־בייטים
    const raw = JSON.stringify(doc);
    if (raw.length > 512_000) return fail("מסמך הטיול גדול מדי", 413);

    const updatedAt = String(body.updatedAt ?? "") || new Date().toISOString();
    if (Number.isNaN(Date.parse(updatedAt))) return fail("חותמת זמן לא תקינה", 422);

    try {
      /* מי פותח טיול הוא המנהל שלו. הבדיקה והיצירה אינן תחרות אמיתית:
         שני מכשירים אינם יוצרים את אותו מזהה — הוא נגזר מהשם עם סיומת
         אקראית — והיצירה נכשלת על המפתח הייחודי אם בכל זאת. */
      const exists = (await db.sql`
        SELECT id FROM trips WHERE id = ${id}
      `) as Record<string, unknown>[];

      let fresh: { token: string; no: number; id: string } | null = null;

      if (!exists.length) {
        const token = newToken();
        const pid = newId();
        await db.sql`
          INSERT INTO trips (id, doc, updated_at)
          VALUES (${id}, ${raw}::jsonb, ${updatedAt})
          ON CONFLICT (id) DO NOTHING
        `;
        await db.sql`
          INSERT INTO parties (id, trip_id, no, label, kind, role, token, joined_at)
          VALUES (${pid}, ${id}, 1, ${String(body.label ?? "").slice(0, 60)},
                  ${String(body.kind) === "single" ? "single" : "couple"},
                  'admin', ${token}, NOW())
          ON CONFLICT (trip_id, no) DO NOTHING
        `;
        const made = (await partiesIn(db, id)).find((p) => p.no === 1);
        if (made) fresh = { token, no: 1, id: made.id };
        return json({ id, updatedAt, ...(fresh ? { me: fresh } : {}) });
      }

      const me = await accessTo(db, req, id);
      if (!me) return fail("אין לך גישה לטיול הזה", 403);
      if (me.role !== "admin") {
        return fail("רק מנהל הטיול יכול לשנות את המסלול", 403);
      }

      await db.sql`
        INSERT INTO trips (id, doc, updated_at)
        VALUES (${id}, ${raw}::jsonb, ${updatedAt})
        ON CONFLICT (id) DO UPDATE
          SET doc        = EXCLUDED.doc,
              updated_at = EXCLUDED.updated_at,
              deleted_at = NULL
        -- העדכני מנצח: כתיבה ישנה מהמצב השמור אינה דורסת אותו
        WHERE trips.updated_at <= EXCLUDED.updated_at
      `;
      return json({ id, updatedAt });
    } catch (err) {
      console.error("trips: השמירה נכשלה", err);
      return fail("שמירת הטיול נכשלה", 500);
    }
  }

  /* --------------------------------------------------------- DELETE */
  if (req.method === "DELETE") {
    const id = new URL(req.url).searchParams.get("id")?.trim() ?? "";
    if (!ID_RE.test(id)) return fail("מזהה טיול לא תקין", 422);
    try {
      const me = await accessTo(db, req, id);
      if (!me) return fail("אין לך גישה לטיול הזה", 403);
      if (me.role !== "admin") return fail("רק מנהל הטיול יכול למחוק אותו", 403);
      await db.sql`DELETE FROM trips WHERE id = ${id}`;
      return json({ id, deleted: true });
    } catch (err) {
      console.error("trips: המחיקה נכשלה", err);
      return fail("מחיקת הטיול נכשלה", 500);
    }
  }

  return fail("שיטה לא נתמכת", 405);
};

export const config: Config = {
  path: "/api/trips",
};
