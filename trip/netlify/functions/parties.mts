import type { Config } from "@netlify/functions";
import { getDatabase } from "@netlify/database";
import { json, fail, newId, tripIdOf, NO_TRIP } from "../lib/shared.mts";
import {
  accessTo, partiesIn, newToken, cleanContact, type Party,
} from "../lib/access.mts";

/**
 * /api/parties — מי משתתף בטיול, ומה מותר לו.
 *
 * GET    רשימת החבורות. הטוקנים נחשפים **רק למנהל**: הם הקישורים
 *        האישיים, ומי שאינו מנהל אינו שולח הזמנות.
 * POST   מנהל מוסיף חבורה (זוג או יחיד) או מעדכן אחת קיימת, כולל
 *        הענקת הרשאת מנהל לחבורה אחרת.
 * DELETE מנהל מסיר חבורה. הקישור שלה מפסיק לעבוד באותו רגע.
 *
 * למה החבורה ולא האדם: בני זוג חולקים ארנק, קישור וטלפון שמונח על
 * השולחן. לתת לכל אחד זהות נפרדת היה מייצר שתי כניסות למי שהוא אחד,
 * ולפצל את הקיזוז שכבר עובד לפי קבוצה.
 *
 * ── והרישום העצמי ──
 * ‎POST עם self=true הוא היוצא מן הכלל שאינו דורש ניהול: כל חבורה
 * רשאית לקבוע את **שמה שלה** ואת השמות שבתוכה. זה מה שמאפשר למנהל
 * להזמין בלי לדעת מראש איך לקרוא לזוג — הראשון שנכנס קובע, והשני
 * מצטרף אל מה שכבר נקבע.
 */

const MAX_PARTIES = 40;

/** מה שחוזר ללקוח. הטוקן נוסף רק כשמותר. */
function view(p: Party, withToken: string | null) {
  return {
    id: p.id, no: p.no, label: p.label, kind: p.kind,
    email: p.email, phone: p.phone, role: p.role, joinedAt: p.joinedAt,
    ...(withToken ? { token: withToken } : {}),
  };
}

export default async (req: Request) => {
  const trip = tripIdOf(req);
  if (!trip) return fail(NO_TRIP, 400);

  const db = getDatabase();
  const me = await accessTo(db, req, trip);
  if (!me) return fail("אין לך גישה לטיול הזה", 403);
  const isAdmin = me.role === "admin";

  /* ------------------------------------------------------------ GET */
  if (req.method === "GET") {
    try {
      const rows = await partiesIn(db, trip);
      const tokens = isAdmin
        ? ((await db.sql`SELECT id, token FROM parties WHERE trip_id = ${trip}`) as Record<string, unknown>[])
        : [];
      const byId = new Map(tokens.map((r) => [String(r.id), String(r.token)]));
      return json({
        role: me.role,
        unclaimed: me.unclaimed,
        meId: me.party?.id ?? null,
        parties: rows.map((p) => view(p, byId.get(p.id) ?? null)),
      });
    } catch (err) {
      console.error("parties: הקריאה נכשלה", err);
      return fail("טעינת המשתתפים נכשלה", 500);
    }
  }

  /* ----------------------------------------------------------- POST */
  if (req.method === "POST") {
    let body: Record<string, unknown>;
    try { body = (await req.json()) as Record<string, unknown>; }
    catch { return fail("גוף הבקשה אינו JSON תקין", 400); }

    /* ---- רישום עצמי: חבורה קובעת את שמה ואת השמות שבתוכה ---- */
    if (body.self) {
      const mine = me.party;
      if (!mine) return fail("אין לך חבורה בטיול הזה", 409);
      const label = String(body.label ?? "").trim().slice(0, 60);
      if (!label) return fail("צריך שם", 422);

      const names = (Array.isArray(body.names) ? body.names : [])
        .map((n) => String(n ?? "").trim().slice(0, 40))
        .filter(Boolean)
        .slice(0, 4);

      try {
        await db.sql`
          UPDATE parties
             SET label = ${label},
                 email = ${cleanContact(body.email, "email") || mine.email},
                 phone = ${cleanContact(body.phone, "phone") || mine.phone}
           WHERE id = ${mine.id} AND trip_id = ${trip}
        `;
        /* השמות נכנסים לטבלת המטיילים עם מספר החבורה — זה מה שהקיזוז
           מחשב לפיו. DO NOTHING כדי שרישום חוזר לא ייפול על כפילות. */
        for (const [i, name] of names.entries()) {
          await db.sql`
            INSERT INTO travellers (trip_id, name, couple_group, sort_order)
            VALUES (${trip}, ${name}, ${mine.no}, ${mine.no * 10 + i})
            ON CONFLICT (trip_id, name) DO NOTHING
          `;
        }
        const after = (await partiesIn(db, trip)).find((x) => x.id === mine.id)!;
        return json(view(after, null));
      } catch (err) {
        console.error("parties: רישום עצמי נכשל", err);
        return fail("הרישום נכשל", 500);
      }
    }

    if (!isAdmin) return fail("רק מנהל הטיול יכול לשנות את רשימת המשתתפים", 403);

    const id = typeof body.id === "string" ? body.id : "";
    const label = String(body.label ?? "").trim().slice(0, 60);
    const kind = String(body.kind) === "single" ? "single" : "couple";
    const email = cleanContact(body.email, "email");
    const phone = cleanContact(body.phone, "phone");
    const role = String(body.role) === "admin" ? "admin" : "member";

    try {
      /* ---- עדכון חבורה קיימת ---- */
      if (id) {
        const cur = (await partiesIn(db, trip)).find((p) => p.id === id);
        if (!cur) return fail("החבורה אינה שייכת לטיול הזה", 404);

        // מנהל אחרון אינו יכול להוריד את עצמו: טיול בלי מנהל הוא טיול
        // שאיש אינו יכול לשנות, וזה מצב שאי אפשר לצאת ממנו מהאפליקציה
        if (cur.role === "admin" && role !== "admin") {
          const admins = (await partiesIn(db, trip)).filter((p) => p.role === "admin");
          if (admins.length <= 1) return fail("זה המנהל היחיד בטיול", 409);
        }

        await db.sql`
          UPDATE parties
             SET label = ${label || cur.label},
                 kind  = ${kind},
                 email = ${email},
                 phone = ${phone},
                 role  = ${role}
           WHERE id = ${id} AND trip_id = ${trip}
        `;
        const after = (await partiesIn(db, trip)).find((p) => p.id === id)!;
        const [tok] = (await db.sql`SELECT token FROM parties WHERE id = ${id}`) as Record<string, unknown>[];
        return json(view(after, String(tok.token)));
      }

      /* ---- חבורה חדשה ---- */
      const all = await partiesIn(db, trip);
      if (all.length >= MAX_PARTIES) return fail("יותר מדי משתתפים בטיול", 409);
      /* תווית ריקה מותרת בכוונה: אפשר להזמין בלי לדעת איך לקרוא להם,
         והם קובעים בעצמם בכניסה הראשונה */
      const no = all.length ? Math.max(...all.map((p) => p.no)) + 1 : 1;
      const token = newToken();
      const pid = newId();

      await db.sql`
        INSERT INTO parties (id, trip_id, no, label, kind, email, phone, role, token)
        VALUES (${pid}, ${trip}, ${no}, ${label}, ${kind}, ${email}, ${phone}, ${role}, ${token})
      `;
      const made = (await partiesIn(db, trip)).find((p) => p.id === pid)!;
      return json(view(made, token));
    } catch (err) {
      console.error("parties: השמירה נכשלה", err);
      return fail("שמירת המשתתף נכשלה", 500);
    }
  }

  /* --------------------------------------------------------- DELETE */
  if (req.method === "DELETE") {
    if (!isAdmin) return fail("רק מנהל הטיול יכול להסיר משתתפים", 403);
    const id = new URL(req.url).searchParams.get("id")?.trim() ?? "";
    if (!id) return fail("חסר מזהה משתתף", 400);

    try {
      const all = await partiesIn(db, trip);
      const cur = all.find((p) => p.id === id);
      if (!cur) return fail("החבורה אינה שייכת לטיול הזה", 404);
      if (cur.role === "admin" && all.filter((p) => p.role === "admin").length <= 1) {
        return fail("זה המנהל היחיד בטיול", 409);
      }
      await db.sql`DELETE FROM parties WHERE id = ${id} AND trip_id = ${trip}`;
      return json({ id, deleted: true });
    } catch (err) {
      console.error("parties: המחיקה נכשלה", err);
      return fail("הסרת המשתתף נכשלה", 500);
    }
  }

  return fail("שיטה לא נתמכת", 405);
};

export const config: Config = {
  path: "/api/parties",
};
