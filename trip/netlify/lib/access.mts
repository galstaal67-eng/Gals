/* =========================================================================
   מי אתה, ומה מותר לך.

   ── הטוקן הוא המפתח ──
   לכל חבורה — זוג או יחיד — יש טוקן אחד, סוד שנוצר בשרת. הוא נשלח
   בקישור ההזמנה, הדפדפן שומר אותו, וכל בקשה נושאת אותו בכותרת.
   המייל והנייד הם הכתובת שאליה הקישור נשלח, ולא הוכחה: בלי קוד אימות
   אי אפשר לדעת שמי שהקליד כתובת הוא בעליה, ועדיף לומר את זה בפירוש
   מאשר להעמיד פנים.

   ── מכשיר אחד, כמה טיולים ──
   אותו טלפון יכול להיות מנהל בטיול אחד וצופה בשני. לכן הכותרת נושאת
   רשימת טוקנים, והגישה מחושבת מול טיול מסוים ולא "באופן כללי".

   ── טיול בלי חבורות ──
   טיול שאין לו אף חבורה הוא "עדיין לא נתבע" — מצב ביניים של הטיולים
   שנוצרו לפני שהייתה בכלל הרשאה. פונה אליו מקבל מנהל, וכך המכשיר
   שמחזיק אותו מקומית יכול לתבוע אותו פעם אחת. ברגע שנתבע, הדלת נסגרת.
   ========================================================================= */

import type { getDatabase } from "@netlify/database";

export type Role = "admin" | "member";

export interface Party {
  id: string;
  tripId: string;
  no: number;
  label: string;
  kind: "couple" | "single";
  email: string;
  phone: string;
  role: Role;
  joinedAt: string | null;
}

export interface Access {
  role: Role;
  party: Party | null;   // null כשהטיול עדיין לא נתבע
  unclaimed: boolean;
}

/** כותרת הטוקנים. רשימה מופרדת בפסיקים, כי מכשיר חבר בכמה טיולים. */
export const KEY_HEADER = "x-trip-keys";

const TOKEN_RE = /^[A-Za-z0-9_-]{20,80}$/;

/** טוקן חדש: 32 תווים מ-crypto, base64url בלי ריפוד */
export function newToken(): string {
  const raw = new Uint8Array(24);
  crypto.getRandomValues(raw);
  return btoa(String.fromCharCode(...raw))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/**
 * הטוקנים שהבקשה מציגה.
 * מסוננים לצורה חוקית לפני שהם מגיעים למסד — מחרוזת שאינה בצורה הזו
 * לא יכולה להיות טוקן שלנו, ואין סיבה לשאול עליה.
 */
export function keysOf(req: Request): string[] {
  const raw = req.headers.get(KEY_HEADER) || "";
  const fromUrl = new URL(req.url).searchParams.get("key") || "";
  return [...raw.split(","), fromUrl]
    .map((s) => s.trim())
    .filter((s) => TOKEN_RE.test(s))
    .slice(0, 40);
}

export function isToken(v: unknown): v is string {
  return typeof v === "string" && TOKEN_RE.test(v);
}

/** החיבור כפי ש-@netlify/database מחזיר אותו; לא טיפוס משלנו */
export type Db = ReturnType<typeof getDatabase>;

/** שורות כרשומות גנריות — כל השאילתות כאן קוראות עמודות בשם */
const rows = async (q: unknown): Promise<Record<string, unknown>[]> =>
  (await (q as Promise<unknown>)) as Record<string, unknown>[];

function toParty(r: Record<string, unknown>): Party {
  return {
    id: String(r.id),
    tripId: String(r.trip_id),
    no: Number(r.no),
    label: String(r.label ?? ""),
    kind: (String(r.kind) === "single" ? "single" : "couple"),
    email: String(r.email ?? ""),
    phone: String(r.phone ?? ""),
    role: (String(r.role) === "admin" ? "admin" : "member"),
    joinedAt: r.joined_at ? new Date(String(r.joined_at)).toISOString() : null,
  };
}

/** כל החבורות שהמכשיר הזה חבר בהן, בכל הטיולים */
export async function partiesOf(db: Db, req: Request): Promise<Party[]> {
  const keys = keysOf(req);
  if (!keys.length) return [];
  return (await rows(db.sql`
    SELECT id, trip_id, no, label, kind, email, phone, role, joined_at
      FROM parties
     WHERE token = ANY(${keys})
  `)).map(toParty);
}

/** החבורות של טיול מסוים, לפי הסדר */
export async function partiesIn(db: Db, tripId: string): Promise<Party[]> {
  return (await rows(db.sql`
    SELECT id, trip_id, no, label, kind, email, phone, role, joined_at
      FROM parties
     WHERE trip_id = ${tripId}
     ORDER BY no
  `)).map(toParty);
}

/**
 * מה מותר לפונה בטיול הזה.
 * null פירושו "אין גישה" — לא 404 ולא 403 אלא החלטה של הקורא.
 */
export async function accessTo(db: Db, req: Request, tripId: string): Promise<Access | null> {
  const mine = (await partiesOf(db, req)).find((p) => p.tripId === tripId);
  if (mine) return { role: mine.role, party: mine, unclaimed: false };

  const [count] = await rows(db.sql`
    SELECT COUNT(*)::int AS n FROM parties WHERE trip_id = ${tripId}
  `);

  if (Number(count?.n ?? 0) === 0) return { role: "admin", party: null, unclaimed: true };
  return null;
}

/** טקסט קצר לכתובת: מייל או נייד, מנוקה ומוגבל באורך */
export function cleanContact(raw: unknown, kind: "email" | "phone"): string {
  const s = String(raw ?? "").trim().slice(0, 120);
  if (!s) return "";
  if (kind === "email") return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : "";
  // נייד: ספרות, רווחים, מקפים, סוגריים ו-+ בלבד, ולפחות שבע ספרות
  if (!/^[\d\s()+-]+$/.test(s)) return "";
  return (s.match(/\d/g) || []).length >= 7 ? s : "";
}

/**
 * שומר הסף לנתוני הטיול.
 *
 * מחזיר תשובת שגיאה כשאסור, ו-null כשמותר — כך שהקורא כותב שורה אחת
 * ולא בלוק. החברות נדרשת לכל נתוני הטיול (הוצאות, מטיילים, תכנון
 * עלויות), והתפקיד נבדק בנפרד רק במקומות שבהם הוא באמת שונה: שינוי
 * המסלול ורשימת המשתתפים.
 */
export async function denyUnlessMember(
  db: Db, req: Request, tripId: string
): Promise<Response | null> {
  const me = await accessTo(db, req, tripId);
  if (me) return null;
  return new Response(JSON.stringify({ error: "אין לך גישה לטיול הזה" }), {
    status: 403,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
