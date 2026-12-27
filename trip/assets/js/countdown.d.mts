/* הטיפוסים של המודול המשותף. הוא נכתב ב-JS כי הדפדפן טוען אותו ישירות
   מתוך assets, והשרת מייבא את אותו קובץ — טיפוס נפרד הוא המחיר. */

export declare const WINDOW: number;

export interface CountdownMessage {
  title: string;
  body: string;
  dayN: number | null;
  kind: "day" | "tip" | "pack" | "todo" | "none";
}

export declare function daysWord(d: number): string;

export declare function compose(
  doc: unknown,
  left: number,
  packed?: Record<string, unknown>
): CountdownMessage;

export declare function daysLeft(doc: unknown, todayISO: string): number | null;
