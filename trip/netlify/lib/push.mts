import * as webpush from "web-push";
import { newId } from "./shared.mts";

/*
 * ‎import * as ולא import ברירת מחדל.
 *
 * web-push הוא CommonJS. ‎`import webpush from "web-push"` נכשל בהרצה —
 * "does not provide an export named 'default'" — ו-createRequire נכשל
 * אחרת: הבנאי של Netlify רואה רק ייבוא **סטטי**, ולכן חבילה שנטענת
 * ב-require דינמי אינה נארזת כלל ("Cannot find module"). ייבוא מרחב
 * שמות הוא היחיד שגם נארז וגם נותן את הפונקציות.
 */
import type { Db } from "./access.mts";

/* =========================================================================
   Web Push — התראה שמגיעה גם כשהאפליקציה סגורה.

   ── המפתחות נוצרים כאן ונשארים כאן ──
   VAPID דורש זוג מפתחות שהשרת חותם איתו. משתנה סביבה היה מחייב שמישהו
   יראה את המפתח הפרטי כדי להדביק אותו, ומפתח שעבר דרך מסך הוא מפתח
   שיצא מהשרת. הוא נוצר בפעם הראשונה שצריך אותו, נשמר במסד, ואינו עוזב.

   ── הנושא (subject) ──
   כתובת האתר ולא מייל של אדם. שירותי הדחיפה של הדפדפנים רואים את השדה
   הזה, ואין סיבה למסור להם כתובת פרטית של מישהו.
   ========================================================================= */

const SUBJECT = "https://travveling-app.netlify.app";

let cached: { publicKey: string; privateKey: string } | null = null;

export async function vapid(db: Db) {
  if (cached) return cached;

  const rows = (await db.sql`
    SELECT public_key, private_key FROM push_keys WHERE id = 'vapid'
  `) as Record<string, unknown>[];

  if (rows.length) {
    cached = { publicKey: String(rows[0].public_key), privateKey: String(rows[0].private_key) };
    return cached;
  }

  const made = webpush.generateVAPIDKeys();
  /* ON CONFLICT DO NOTHING ואז קריאה חוזרת: שתי פונקציות שרצות באותו
     רגע היו מייצרות שני זוגות, והמנויים שנרשמו עם האחד היו נדחים
     בחתימה של השני. */
  await db.sql`
    INSERT INTO push_keys (id, public_key, private_key)
    VALUES ('vapid', ${made.publicKey}, ${made.privateKey})
    ON CONFLICT (id) DO NOTHING
  `;
  const after = (await db.sql`
    SELECT public_key, private_key FROM push_keys WHERE id = 'vapid'
  `) as Record<string, unknown>[];
  cached = { publicKey: String(after[0].public_key), privateKey: String(after[0].private_key) };
  return cached;
}

export interface Sub {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/**
 * שולח הודעה אחת למנוי אחד.
 *
 * מחזיר "gone" כשהדפדפן כבר אינו מכיר את המנוי — אפליקציה שהוסרה, או
 * הרשאה שנשללה. זו אינה תקלה אלא עובדה, והקורא מסמן את השורה.
 */
export async function sendTo(
  keys: { publicKey: string; privateKey: string },
  sub: Sub,
  payload: unknown
): Promise<"ok" | "gone" | "fail"> {
  try {
    webpush.setVapidDetails(SUBJECT, keys.publicKey, keys.privateKey);
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify(payload),
      { TTL: 12 * 3600 }
    );
    return "ok";
  } catch (err) {
    const code = (err as { statusCode?: number })?.statusCode;
    if (code === 404 || code === 410) return "gone";
    console.error("push: שליחה נכשלה", code, (err as Error)?.message);
    return "fail";
  }
}

/** רושם מנוי חדש, או מרענן אחד קיים מאותו דפדפן */
export async function saveSub(
  db: Db, tripId: string, partyId: string,
  s: { endpoint: string; p256dh: string; auth: string }
) {
  await db.sql`
    INSERT INTO push_subs (id, trip_id, party_id, endpoint, p256dh, auth)
    VALUES (${newId()}, ${tripId}, ${partyId}, ${s.endpoint}, ${s.p256dh}, ${s.auth})
    ON CONFLICT (endpoint) DO UPDATE
      SET trip_id = EXCLUDED.trip_id,
          party_id = EXCLUDED.party_id,
          p256dh = EXCLUDED.p256dh,
          auth = EXCLUDED.auth,
          failed_at = NULL
  `;
}
