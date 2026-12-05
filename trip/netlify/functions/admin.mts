import type { Config } from "@netlify/functions";
import { getDatabase } from "@netlify/database";
import { pbkdf2, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { json, fail, tripIdOf, NO_TRIP } from "../lib/shared.mts";
import { accessTo, partiesIn } from "../lib/access.mts";

/**
 * /api/admin — כניסת מנהל בסיסמה.
 *
 * GET                      מה מצב הדלת: יש סיסמה? נעולה? איך מאפסים?
 * POST {action:"set"}      קביעת סיסמה (מנהל, או כשאין עדיין סיסמה)
 * POST {action:"enter"}    כניסה — מקדמת את החבורה שלי ל-admin
 * POST {action:"leave"}    יציאה — מחזירה אותי ל-member
 * POST {action:"reset"}    איפוס בהוכחת הקשר של החבורה הראשונה
 *
 * ── העיקרון ──
 * כל החבורות שוות. הניהול אינו תכונה של חבורה אלא **מצב** שנכנסים
 * אליו בסיסמה ויוצאים ממנו בלחיצה. זה מה שמונע את הנעילה שהמודל
 * הקודם ייצר: אין מפתח יחיד שאפשר לאבד.
 *
 * ── האיפוס, בלי לייפות ──
 * אנחנו לא יכולים לשלוח SMS או מייל. לכן האיפוס אינו "קוד שנשלח
 * לנייד" אלא **הוכחת ידיעה**: מי שמבקש לאפס צריך להיות חבר בטיול
 * **וגם** להקליד במדויק את המייל או הנייד שאיתם נרשמה החבורה
 * הראשונה — זו שפתחה את הטיול. זה חלש מקישור איפוס אמיתי, והמסך
 * אומר את זה במילים ולא ברמז.
 */

const pbkdf2Async = promisify(pbkdf2);
const ROUNDS = 120_000;
const MAX_FAILS = 5;
const LOCK_MIN = 15;

const str = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

async function hash(password: string, salt: string): Promise<string> {
  const buf = await pbkdf2Async(password.normalize("NFKC"), salt, ROUNDS, 32, "sha256");
  return buf.toString("base64");
}

/** השוואה בזמן קבוע — הפרש זמן הוא גם מידע */
function same(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

/** "0501234567" -> "05*****567", "a@b.com" -> "a***@b.com" */
function maskHint(email: string, phone: string): string {
  if (phone) {
    const d = phone.replace(/\D/g, "");
    if (d.length >= 6) return `${d.slice(0, 3)}${"*".repeat(d.length - 6)}${d.slice(-3)}`;
    return "*".repeat(d.length);
  }
  if (email) {
    const [u, dom] = email.split("@");
    if (!dom) return "***";
    return `${u.slice(0, 1)}${"*".repeat(Math.max(1, u.length - 1))}@${dom}`;
  }
  return "";
}

/** השוואת קשר סלחנית: רווחים, מקפים וקידומת +972/0 אינם ההבדל */
function contactMatches(given: string, email: string, phone: string): boolean {
  const g = given.trim().toLowerCase();
  if (!g) return false;
  if (email && g === email.trim().toLowerCase()) return true;
  if (!phone) return false;
  const norm = (s: string) => s.replace(/\D/g, "").replace(/^972/, "0").replace(/^(?!0)/, "0");
  return norm(g) === norm(phone);
}

interface Row { [k: string]: unknown }

export default async (req: Request) => {
  const trip = tripIdOf(req);
  if (!trip) return fail(NO_TRIP, 400);

  const db = getDatabase();
  const me = await accessTo(db, req, trip);
  if (!me) return fail("אין לך גישה לטיול הזה", 403);

  const rows = (await db.sql`
    SELECT admin_hash, admin_salt, admin_set_at, admin_fails, admin_until
    FROM trips WHERE id = ${trip}
  `) as Row[];
  if (!rows.length) return fail("הטיול אינו קיים", 404);

  const t = rows[0];
  const hasPassword = Boolean(t.admin_hash);
  const lockedUntil = t.admin_until ? new Date(String(t.admin_until)) : null;
  const locked = Boolean(lockedUntil && lockedUntil > new Date());

  /* החבורה הראשונה — היא זו שאפשר לאפס דרכה */
  const all = await partiesIn(db, trip);
  const first = [...all].sort((a, b) => Number(a.no) - Number(b.no))[0] || null;

  /* ------------------------------------------------------------- GET */
  if (req.method === "GET") {
    return json({
      hasPassword,
      locked,
      lockedUntil: locked ? lockedUntil!.toISOString() : null,
      amAdmin: me.role === "admin",
      /* רמז בלבד, ממוסך. הוא נועד להזכיר במה להשתמש, לא לחשוף אותו. */
      resetHint: first ? maskHint(String(first.email || ""), String(first.phone || "")) : "",
      resetWho: first ? String(first.label || `חבורה ${first.no}`) : "",
      canReset: Boolean(first && (first.email || first.phone)),
    });
  }

  if (req.method !== "POST") return fail("שיטה לא נתמכת", 405);

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("גוף הבקשה אינו JSON תקין", 400);
  }

  const action = str(body.action, 20);

  /* ----------------------------------------------------------- leave */
  if (action === "leave") {
    if (!me.party) return json({ ok: true, role: me.role });
    await db.sql`UPDATE parties SET role = 'member' WHERE id = ${me.party.id}`;
    return json({ ok: true, role: "member" });
  }

  const password = String(body.password ?? "");

  /* ------------------------------------------------------------- set */
  if (action === "set") {
    /* מותר למנהל, או לכל חבר כשעוד לא נקבעה סיסמה: טיול בלי סיסמה
       הוא טיול שדלת הניהול שלו פתוחה, וזה נאמר במסך. */
    if (hasPassword && me.role !== "admin") {
      return fail("רק מי שנמצא במצב מנהל יכול להחליף את הסיסמה", 403);
    }
    if (password.length < 4 || password.length > 64) {
      return fail("סיסמה באורך 4 עד 64 תווים", 422);
    }

    const salt = randomBytes(16).toString("base64");
    const h = await hash(password, salt);
    await db.sql`
      UPDATE trips SET admin_hash = ${h}, admin_salt = ${salt},
                       admin_set_at = NOW(), admin_fails = 0, admin_until = NULL
      WHERE id = ${trip}
    `;
    /* מי שקבע את הסיסמה נכנס מיד — אחרת הוא היה צריך להקליד אותה שוב */
    if (me.party) {
      await db.sql`UPDATE parties SET role = 'admin' WHERE id = ${me.party.id}`;
    }
    return json({ ok: true, role: "admin" });
  }

  /* ----------------------------------------------------------- enter */
  if (action === "enter") {
    if (!hasPassword) return fail("לטיול הזה עוד לא נקבעה סיסמת מנהל", 409);
    if (locked) {
      return fail(
        `יותר מדי ניסיונות. אפשר לנסות שוב אחרי ${lockedUntil!.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" })}`,
        429
      );
    }

    const got = await hash(password, String(t.admin_salt));
    if (!same(got, String(t.admin_hash))) {
      const fails = Number(t.admin_fails || 0) + 1;
      if (fails >= MAX_FAILS) {
        await db.sql`
          UPDATE trips SET admin_fails = 0,
                 admin_until = NOW() + (${LOCK_MIN} || ' minutes')::INTERVAL
          WHERE id = ${trip}
        `;
        return fail(`יותר מדי ניסיונות. הדלת נעולה ל-${LOCK_MIN} דקות`, 429);
      }
      await db.sql`UPDATE trips SET admin_fails = ${fails} WHERE id = ${trip}`;
      return fail(`סיסמה שגויה. נשארו ${MAX_FAILS - fails} ניסיונות`, 401);
    }

    await db.sql`UPDATE trips SET admin_fails = 0, admin_until = NULL WHERE id = ${trip}`;
    if (me.party) {
      await db.sql`UPDATE parties SET role = 'admin' WHERE id = ${me.party.id}`;
    }
    return json({ ok: true, role: "admin" });
  }

  /* ----------------------------------------------------------- reset */
  if (action === "reset") {
    if (!first || (!first.email && !first.phone)) {
      return fail("לחבורה הראשונה אין מייל או נייד רשומים, ולכן אין דרך לאפס", 409);
    }
    if (locked) return fail("יותר מדי ניסיונות. נסו שוב בעוד רבע שעה", 429);

    const given = str(body.contact, 120);
    if (!contactMatches(given, String(first.email || ""), String(first.phone || ""))) {
      const fails = Number(t.admin_fails || 0) + 1;
      if (fails >= MAX_FAILS) {
        await db.sql`
          UPDATE trips SET admin_fails = 0,
                 admin_until = NOW() + (${LOCK_MIN} || ' minutes')::INTERVAL
          WHERE id = ${trip}
        `;
        return fail(`יותר מדי ניסיונות. נעול ל-${LOCK_MIN} דקות`, 429);
      }
      await db.sql`UPDATE trips SET admin_fails = ${fails} WHERE id = ${trip}`;
      return fail("הפרטים אינם תואמים לחבורה שפתחה את הטיול", 401);
    }

    if (password.length < 4 || password.length > 64) {
      return fail("סיסמה חדשה באורך 4 עד 64 תווים", 422);
    }

    const salt = randomBytes(16).toString("base64");
    const h = await hash(password, salt);
    await db.sql`
      UPDATE trips SET admin_hash = ${h}, admin_salt = ${salt},
                       admin_set_at = NOW(), admin_fails = 0, admin_until = NULL
      WHERE id = ${trip}
    `;
    if (me.party) {
      await db.sql`UPDATE parties SET role = 'admin' WHERE id = ${me.party.id}`;
    }
    return json({ ok: true, role: "admin", reset: true });
  }

  return fail("פעולה לא מוכרת", 400);
};

export const config: Config = { path: "/api/admin" };
