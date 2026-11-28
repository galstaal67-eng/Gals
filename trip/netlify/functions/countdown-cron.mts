import type { Config } from "@netlify/functions";
import { getDatabase } from "@netlify/database";
import { vapid, sendTo } from "../lib/push.mts";
import { compose, daysLeft, WINDOW } from "../../assets/js/countdown.mjs";

/**
 * תזכורת יומית בשלושת השבועות שלפני היציאה.
 *
 * ── למה בשרת ולא באפליקציה ──
 * ‎TripWatch יודע להתריע, אבל רק כל עוד הדף פתוח. בשלושת השבועות שלפני
 * טיול אף אחד לא משאיר את האפליקציה פתוחה, ותזכורת שמגיעה רק למי
 * שנכנס לבד היא לא תזכורת.
 *
 * ── והטקסט משותף ──
 * ‎countdown.mjs הוא אותו מודול שהקוביה בתוך האפליקציה משתמשת בו. שתי
 * גרסאות של אותו טקסט היו נפרדות תוך שבוע, ואותו אדם היה מקבל שתי
 * הודעות שונות על אותו יום.
 *
 * ── פעם ביום, ולא יותר ──
 * ‎sent_on נבדק ונכתב: הרצה כפולה של ה-cron, או ניסיון חוזר אחרי
 * כישלון, לא ישלחו את אותה תזכורת פעמיים.
 *
 * 16:10 UTC הוא 18:10 בישראל — אחרי העבודה, ולפני הערב.
 */

interface SubRow {
  id: string; endpoint: string; p256dh: string; auth: string;
  trip_id: string; party_id: string;
}

export default async () => {
  const db = getDatabase();
  const today = new Date().toISOString().slice(0, 10);

  let trips: Record<string, unknown>[] = [];
  try {
    trips = (await db.sql`
      SELECT id, doc FROM trips WHERE deleted_at IS NULL
    `) as Record<string, unknown>[];
  } catch (err) {
    console.error("countdown: קריאת הטיולים נכשלה", err);
    return new Response("db", { status: 500 });
  }

  let sent = 0, gone = 0;

  for (const row of trips) {
    const id = String(row.id);
    const doc = (row.doc ?? {}) as Record<string, unknown>;
    const left = daysLeft(doc, today);
    if (left === null || left < 0 || left > WINDOW) continue;

    let subs: SubRow[] = [];
    try {
      subs = (await db.sql`
        SELECT id, endpoint, p256dh, auth, trip_id, party_id
          FROM push_subs
         WHERE trip_id = ${id}
           AND failed_at IS NULL
           AND (sent_on IS NULL OR sent_on < ${today}::date)
      `) as unknown as SubRow[];
    } catch (err) {
      console.error(`countdown: ${id} — קריאת המנויים נכשלה`, err);
      continue;
    }
    if (!subs.length) continue;

    const msg = compose(doc, left);
    const keys = await vapid(db);

    for (const s of subs) {
      const res = await sendTo(keys, s, {
        title: msg.title,
        body: msg.body,
        tag: `countdown-${id}`,
        day: msg.dayN || null,
      });
      if (res === "ok") {
        sent++;
        await db.sql`UPDATE push_subs SET sent_on = ${today}::date WHERE id = ${s.id}`;
      } else if (res === "gone") {
        gone++;
        await db.sql`UPDATE push_subs SET failed_at = NOW() WHERE id = ${s.id}`;
      }
    }
  }

  console.log(`countdown: נשלחו ${sent}, פגי תוקף ${gone}`);
  return new Response(`sent ${sent}`, { status: 200 });
};

export const config: Config = {
  schedule: "10 16 * * *",
};
