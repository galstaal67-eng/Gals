import type { Config } from "@netlify/functions";
import { getDatabase } from "@netlify/database";
import { json, fail, newId, tripIdOf, NO_TRIP } from "../lib/shared.mts";
import { accessTo } from "../lib/access.mts";
import { vapid, sendTo } from "../lib/push.mts";

/**
 * /api/chat — שיחת התכנון של הטיול.
 *
 * GET    כל ההודעות, הישנה ראשונה. לכל חבר בטיול.
 * POST   הודעה חדשה, או סימון בקשה כ"טופלה" (מנהל בלבד).
 * DELETE מחיקה רכה: הכותב מוחק את עצמו, והמנהל כל אחת.
 *
 * ההודעות הן של **חבורה** ולא של אדם, כמו כל השאר כאן: מי שכותב הוא
 * הזוג או היחיד שמחזיק את הקישור.
 */

const MAX = 300;

interface Row { [k: string]: unknown }

function view(r: Row) {
  return {
    id: String(r.id),
    partyId: r.party_id ? String(r.party_id) : null,
    author: String(r.author ?? ""),
    body: String(r.body ?? ""),
    at: new Date(String(r.created_at)).toISOString(),
    doneAt: r.done_at ? new Date(String(r.done_at)).toISOString() : null,
  };
}

export default async (req: Request) => {
  const trip = tripIdOf(req);
  if (!trip) return fail(NO_TRIP, 400);

  const db = getDatabase();
  const me = await accessTo(db, req, trip);
  if (!me) return fail("אין לך גישה לטיול הזה", 403);

  try {
    /* ------------------------------------------------------------ GET */
    if (req.method === "GET") {
      const rows = (await db.sql`
        SELECT id, party_id, author, body, created_at, done_at
          FROM messages
         WHERE trip_id = ${trip} AND deleted_at IS NULL
         ORDER BY created_at
         LIMIT ${MAX}
      `) as Row[];
      return json({
        role: me.role,
        meId: me.party?.id ?? null,
        messages: rows.map(view),
      });
    }

    /* ----------------------------------------------------------- POST */
    if (req.method === "POST") {
      let body: Record<string, unknown>;
      try { body = (await req.json()) as Record<string, unknown>; }
      catch { return fail("גוף הבקשה אינו JSON תקין", 400); }

      /* ---- סימון בקשה כטופלה ---- */
      if (body.id) {
        if (me.role !== "admin") {
          return fail("רק מנהל הטיול מסמן מה נכנס לתוכנית", 403);
        }
        const done = body.done !== false;
        await db.sql`
          UPDATE messages
             SET done_at = ${done ? new Date().toISOString() : null},
                 done_by = ${done ? me.party?.id ?? null : null}
           WHERE id = ${String(body.id)} AND trip_id = ${trip}
        `;
        return json({ ok: true });
      }

      /* ---- הודעה חדשה ---- */
      const text = String(body.body ?? "").trim().slice(0, 2000);
      if (!text) return fail("ההודעה ריקה", 422);

      const id = newId();
      const author = me.party?.label || "משתתף";
      await db.sql`
        INSERT INTO messages (id, trip_id, party_id, author, body)
        VALUES (${id}, ${trip}, ${me.party?.id ?? null}, ${author}, ${text})
      `;

      /* הודעה בשיחה היא בדיוק מה שאנשים לא פותחים אפליקציה כדי לראות.
         נשלחת לכל השאר — לא לכותב, שכבר יודע מה כתב. */
      notify(db, trip, me.party?.id ?? null, author, text).catch((err) =>
        console.error("chat: ההתראה נכשלה", err)
      );

      return json({ id, ok: true });
    }

    /* --------------------------------------------------------- DELETE */
    if (req.method === "DELETE") {
      const id = new URL(req.url).searchParams.get("id") || "";
      if (!id) return fail("חסר מזהה הודעה", 400);
      const rows = (await db.sql`
        SELECT party_id FROM messages WHERE id = ${id} AND trip_id = ${trip}
      `) as Row[];
      if (!rows.length) return json({ ok: true });

      const mine = rows[0].party_id && String(rows[0].party_id) === me.party?.id;
      if (!mine && me.role !== "admin") {
        return fail("אפשר למחוק רק הודעה שכתבתם", 403);
      }
      await db.sql`
        UPDATE messages SET deleted_at = NOW() WHERE id = ${id} AND trip_id = ${trip}
      `;
      return json({ ok: true });
    }

    return fail("שיטה לא נתמכת", 405);
  } catch (err) {
    console.error("chat: נכשל", err);
    return fail("הפעולה נכשלה", 500);
  }
};

/** התראה לכל החבורות חוץ מהכותבת */
async function notify(
  db: ReturnType<typeof getDatabase>,
  trip: string, fromParty: string | null, author: string, text: string
) {
  const subs = (await db.sql`
    SELECT id, endpoint, p256dh, auth, party_id
      FROM push_subs
     WHERE trip_id = ${trip} AND failed_at IS NULL
  `) as Row[];
  const others = subs.filter((s) => !fromParty || String(s.party_id) !== fromParty);
  if (!others.length) return;

  const keys = await vapid(db);
  const short = text.length > 120 ? text.slice(0, 119) + "…" : text;

  for (const s of others) {
    const res = await sendTo(keys, {
      id: String(s.id), endpoint: String(s.endpoint),
      p256dh: String(s.p256dh), auth: String(s.auth),
    }, { title: `💬 ${author}`, body: short, tag: `chat-${trip}`, chat: true });
    if (res === "gone") {
      await db.sql`UPDATE push_subs SET failed_at = NOW() WHERE id = ${String(s.id)}`;
    }
  }
}

export const config: Config = { path: "/api/chat" };
