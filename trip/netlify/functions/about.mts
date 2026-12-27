import type { Config } from "@netlify/functions";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { fail, resolveApiKey, streamJson, StreamError } from "../lib/shared.mts";

/**
 * POST /api/about — מה המקום הזה, ולמה הוא שווה את העצירה.
 *
 * ── למה לא /api/ask ──
 * ‎ask מחפש ברשת, וחיפוש עולה כסף בכל לחיצה. "מה זה מנזר ג'ברי" אינה
 * שאלה שמשתנה מהבוקר: זה ידע כללי, והמודל יודע אותו. מה שכן משתנה —
 * שעות פתיחה, מחיר כרטיס — נשאר ב-ask, ששם נמצא גם החיפוש.
 *
 * ── קצר ומפורט, ולא אחד מהם ──
 * המשתמש ביקש "הסבר מפורט או הסבר מתומצת", וזו אותה בקשה: בתחנה רוצים
 * משפט, ובערב רוצים לקרוא. לכן התשובה מביאה את שניהם בקריאה אחת —
 * שתי קריאות היו עולות כפול ומכריחות להמתין פעמיים.
 *
 * ── הסכמה קטנה בכוונה ──
 * structured outputs מהדר את הסכמה לדקדוק שיש לו תקרת גודל, וחריגה
 * מפילה **כל** בקשה ב-400. ראו scripts/grammar-size.mjs.
 */

const About = z.object({
  short: z
    .string()
    .describe("משפט אחד או שניים: מה המקום הזה ולמה הוא מעניין. בעברית."),
  full: z
    .array(z.string())
    .describe(
      "2–4 פסקאות קצרות בעברית: מה זה, מתי ולמה נבנה או נוצר, מה רואים " +
        "שם בפועל, ומה הסיפור שכדאי לדעת לפני שנכנסים."
    ),
  tip: z
    .string()
    .nullable()
    .describe("טיפ מעשי אחד למבקר — מה לא לפספס, מאיפה הנוף, מה כדאי. אחרת null"),
});

const SYSTEM = `אתה מדריך טיולים שמסביר מקומות למטיילים ישראלים.

כתוב בעברית, בגוף שני רבים, בלי התלהבות מוגזמת ובלי מילות שיווק.
קונקרטי: שמות, תאריכים, מספרים, מה באמת רואים שם.

אם אינך בטוח במקום — אל תמציא. כתוב מה שידוע לך ברמה כללית, ואל
תוסיף פרטים שאתה לא בטוח בהם. מקום שאתה לא מכיר כלל: אמור זאת
במשפט אחד ב-short, והשאר את full ריק.`;

interface Body {
  name?: unknown;
  city?: unknown;
  country?: unknown;
  kind?: unknown;
  note?: unknown;
  code?: unknown;
}

export default async (req: Request) => {
  if (req.method !== "POST") return fail("שיטה לא נתמכת", 405);

  let body: Body;
  try { body = (await req.json()) as Body; }
  catch { return fail("גוף הבקשה אינו JSON תקין", 400); }

  const name = String(body.name ?? "").trim().slice(0, 120);
  if (!name) return fail("חסר שם המקום", 422);

  const gate = process.env.AI_ACCESS_CODE;
  if (gate && String(body.code ?? "") !== gate) return fail("קוד גישה שגוי", 403);

  const key = resolveApiKey();
  if (!key) return fail("העוזר אינו מוגדר בשרת", 503);

  const where = [String(body.city ?? "").trim(), String(body.country ?? "").trim()]
    .filter(Boolean).join(", ").slice(0, 120);
  const note = String(body.note ?? "").trim().slice(0, 300);

  return streamJson(async () => {
    const client = new Anthropic({ apiKey: key });
    const ask =
      `ספר על: ${name}` +
      (where ? `\nאיפה: ${where}` : "") +
      (note ? `\nמה שכתוב עליו בתוכנית הטיול: ${note}` : "") +
      (body.kind ? `\nסוג: ${String(body.kind).slice(0, 40)}` : "");

    try {
      const res = await client.beta.messages.parse({
        model: "claude-opus-5-5",
        max_tokens: 1400,
        system: SYSTEM,
        messages: [{ role: "user", content: ask }],
        output_config: { effort: "low", format: zodOutputFormat(About) },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      });
      const out = res.parsed_output;
      if (!out) throw new StreamError("לא הצלחנו להביא הסבר על המקום.");
      return {
        name,
        short: out.short,
        full: (out.full || []).filter((p) => p && p.trim()),
        tip: out.tip || null,
      };
    } catch (err) {
      if (err instanceof StreamError) throw err;
      console.error("about: נכשל", err);
      throw new StreamError("לא הצלחנו להביא הסבר על המקום. נסו שוב.");
    }
  });
};

export const config: Config = { path: "/api/about" };
