import type { Config } from "@netlify/functions";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { fail, resolveApiKey, streamJson, StreamError } from "../lib/shared.mts";

/**
 * POST /api/costs — אומדן עלויות לטיול, לחבורה אחת.
 *
 * ── למה נתיב נפרד ולא שדה בעוזר ──
 * structured outputs מהדר את הסכמה לדקדוק שיש לו תקרת גודל, וחריגה
 * מפילה **כל** בקשה ב-400 — זה כבר קרה כאן פעם אחת. מדידה
 * (scripts/grammar-size.mjs) הראתה שהוספת העלויות לנתיב המסמכים של
 * העוזר מקפיצה אותו מ-1.03x ל-1.35x מהבסיס שעובד, בעוד שהנתיב הזה
 * לבדו הוא שבריר מזה. סכמה קטנה ונפרדת עולה קריאה אחת; סכמה גדולה
 * מדי עולה את העוזר כולו.
 *
 * ── ולמה "לחבורה" ולא לכולם ──
 * כל זוג משלם מהארנק שלו, והקיזוז באפליקציה ממילא עובד לפי חבורה.
 * אומדן שמחבר את כולם יחד אינו עונה על השאלה שבאמת נשאלת — "כמה זה
 * יעלה לנו".
 *
 * ── ומה שלא נכנס לכאן ──
 * מה שכבר שולם. הוצאה אמיתית נרשמת בלשונית ההוצאות עם סכום, מטבע
 * ומשלם, ואומדן אינו מחליף אותה. השניים נפגשים במסך אחד, ולא בשדה
 * אחד.
 */

const KEYS = ["flights", "hotel", "transport", "activities", "food"] as const;

const Line = z.object({
  key: z.enum(KEYS).describe("אחת מחמש הקטגוריות"),
  low: z.number().describe("הקצה הנמוך של הטווח, במטבע שנמסר"),
  high: z.number().describe("הקצה הגבוה"),
  note: z.string().describe("שורה אחת: מה נכלל ולפי מה חושב. בעברית."),
});

const Costs = z.object({
  note: z.string().describe("משפט אחד שמסביר למי ולפי מה האומדן. בעברית."),
  lines: z.array(Line).describe("שורה לכל קטגוריה שרלוונטית"),
});

const SYSTEM = `אתה מתכנן תקציבי טיולים למטיילים ישראלים.

תן טווח מחירים ריאלי לכל קטגוריה, **לחבורה אחת** (מספר האנשים נמסר
בתדריך), לכל הטיול — לא ליום ולא לאדם, אלא אם נאמר אחרת.

הטווח צריך להיות שימושי: הקצה הנמוך הוא מה שמשלמים כשמזמינים מראש
ובוחרים בשיקול דעת, והקצה הגבוה הוא מה שמשלמים כשלא. טווח רחב מדי
אינו אומר כלום.

התחשב בעונה, ביעד, ברמת הלינה ובקצב שנמסרו. היה קונקרטי ב-note: "שתי
מיטות בבוקטיק במרכז" עדיף על "לינה".

מטבע: השתמש **רק** במטבע שנמסר בתדריך, ואל תמיר.

קטגוריה שאינה רלוונטית לטיול הזה — פשוט אל תחזיר לה שורה. טיסות
בטיול שנוסעים אליו ברכב הן שורה מיותרת.`;

interface Body {
  brief?: unknown;
  code?: unknown;
}

const str = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);

export default async (req: Request) => {
  if (req.method !== "POST") return fail("שיטה לא נתמכת", 405);

  let body: Body;
  try { body = (await req.json()) as Body; }
  catch { return fail("גוף הבקשה אינו JSON תקין", 400); }

  const gate = process.env.AI_ACCESS_CODE?.trim();
  if (gate && str(body.code, 80) !== gate) return fail("קוד גישה שגוי", 403);

  const key = resolveApiKey();
  if (!key) return fail("העוזר אינו מוגדר בשרת", 503);

  const b = (body.brief ?? {}) as Record<string, unknown>;
  const title = str(b.title, 80);
  if (!title) return fail("חסר תיאור הטיול", 422);

  /* התדריך נבנה כאן ולא מתקבל כטקסט חופשי: מה שמגיע מהלקוח הוא נתונים,
     והפרומפט הוא שלנו. */
  const days = Array.isArray(b.days) ? b.days.slice(0, 40) : [];
  const lines = [
    `הטיול: ${title}`,
    b.countries ? `מדינות: ${str(b.countries, 120)}` : "",
    `תאריכים: ${str(b.from, 10)} עד ${str(b.to, 10)} — ${days.length} ימים, ${Math.max(0, days.length - 1)} לילות`,
    `החבורה שעבורה האומדן: ${Math.max(1, Math.min(12, Number(b.party) || 2))} אנשים`,
    `מטבע: ${str(b.currency, 3) || "€"}`,
    b.lodging ? `רמת לינה: ${str(b.lodging, 40)}` : "",
    b.budget ? `רמת תקציב: ${str(b.budget, 40)}` : "",
    b.kind ? `סוג הטיול: ${str(b.kind, 40)}` : "",
    b.driveKm ? `נסיעה מצטברת: ${Number(b.driveKm)} ק"מ` : "",
    days.length
      ? "לוח הימים:\n" +
        days
          .map((d) => {
            const o = (d || {}) as Record<string, unknown>;
            return `  יום ${Number(o.n) || 0}: ${str(o.title, 70)}${
              o.hotel ? ` · לינה: ${str(o.hotel, 50)}` : ""
            }${o.stops ? ` · ${Number(o.stops)} עצירות` : ""}`;
          })
          .join("\n")
      : "",
    b.flights ? `טיסות: ${str(b.flights, 160)}` : "",
  ].filter(Boolean).join("\n");

  return streamJson(async () => {
    const client = new Anthropic({ apiKey: key });
    try {
      const res = await client.beta.messages.parse({
        model: "claude-opus-5-5",
        max_tokens: 1600,
        system: SYSTEM,
        messages: [{ role: "user", content: lines }],
        output_config: { effort: "low", format: zodOutputFormat(Costs) },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      });
      const out = res.parsed_output;
      if (!out) throw new StreamError("לא הצלחנו לבנות אומדן עלויות.");

      /* הגבולות נאכפים כאן ולא נסמכים על המודל: טווח הפוך או סכום
         אבסורדי הוא שורה שמשבשת את כל המסך. */
      const clean = (out.lines || [])
        .filter((l) => KEYS.includes(l.key))
        .map((l) => {
          const lo = Math.max(0, Math.min(5_000_000, Number(l.low) || 0));
          const hi = Math.max(0, Math.min(5_000_000, Number(l.high) || 0));
          return {
            key: l.key,
            low: Math.min(lo, hi),
            high: Math.max(lo, hi),
            note: String(l.note || "").slice(0, 160),
          };
        });

      return { note: String(out.note || "").slice(0, 240), lines: clean };
    } catch (err) {
      if (err instanceof StreamError) throw err;
      console.error("costs: נכשל", err);
      throw new StreamError("בניית אומדן העלויות נכשלה. נסו שוב.");
    }
  });
};

export const config: Config = { path: "/api/costs" };
