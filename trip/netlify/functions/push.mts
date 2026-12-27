import type { Config } from "@netlify/functions";
import { getDatabase } from "@netlify/database";
import { json, fail, tripIdOf, NO_TRIP } from "../lib/shared.mts";
import { accessTo } from "../lib/access.mts";
import { vapid, saveSub } from "../lib/push.mts";
import { WINDOW } from "../../assets/js/countdown.mjs";

/**
 * /api/push — הרשמה להתראות ספירה לאחור.
 *
 * GET    מחזיר את המפתח הציבורי, שבלעדיו הדפדפן אינו יכול להירשם.
 * POST   רושם את המנוי של הדפדפן הזה לחבורה הזו.
 * DELETE מסיר אותו.
 *
 * ההרשמה היא של **מכשיר** ולא של אדם: אותו זוג על שני טלפונים הוא שני
 * מנויים, ושניהם רוצים את התזכורת.
 */
export default async (req: Request) => {
  const db = getDatabase();

  if (req.method === "GET") {
    try {
      const { publicKey } = await vapid(db);
      /* מתוך כמה ימים לפני היציאה מתחילות התזכורות. נקרא מאותו מודול
         שמחולל את הטקסט, כדי שהאפליקציה לא תבטיח חלון אחר מזה שבשרת. */
      return json({ publicKey, window: WINDOW });
    } catch (err) {
      console.error("push: מפתח ציבורי נכשל", err);
      return fail("ההתראות אינן זמינות כרגע", 503);
    }
  }

  const trip = tripIdOf(req);
  if (!trip) return fail(NO_TRIP, 400);

  try {
    const me = await accessTo(db, req, trip);
    if (!me) return fail("אין לך גישה לטיול הזה", 403);
    /* חבורה היא מי שמקבל. בטיול שעוד לא נתבע אין למי לרשום — וזה
       מצב ביניים שנסגר ברגע שמישהו תובע אותו. */
    if (!me.party) return fail("הטיול הזה עדיין בלי משתתפים", 409);

    if (req.method === "POST") {
      let body: Record<string, unknown>;
      try { body = (await req.json()) as Record<string, unknown>; }
      catch { return fail("גוף הבקשה אינו JSON תקין", 400); }

      const endpoint = String(body.endpoint ?? "").trim();
      const keys = (body.keys ?? {}) as Record<string, unknown>;
      const p256dh = String(keys.p256dh ?? "").trim();
      const auth = String(keys.auth ?? "").trim();

      if (!/^https:\/\/[^\s]{10,900}$/.test(endpoint) || !p256dh || !auth) {
        return fail("פרטי ההרשמה אינם תקינים", 422);
      }
      await saveSub(db, trip, me.party.id, { endpoint, p256dh, auth });
      return json({ ok: true });
    }

    if (req.method === "DELETE") {
      const endpoint = new URL(req.url).searchParams.get("endpoint") || "";
      if (!endpoint) return fail("חסרה כתובת המנוי", 400);
      await db.sql`DELETE FROM push_subs WHERE endpoint = ${endpoint} AND trip_id = ${trip}`;
      return json({ ok: true });
    }

    return fail("שיטה לא נתמכת", 405);
  } catch (err) {
    console.error("push: נכשל", err);
    return fail("הפעולה נכשלה", 500);
  }
};

export const config: Config = { path: "/api/push" };
