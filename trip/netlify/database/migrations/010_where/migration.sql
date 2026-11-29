-- שיתוף מיקום לשעת חירום.
--
-- ── למה קישור אחד ולא הודעה כל רבע שעה ──
-- דפדפן אינו יכול לשלוח הודעה בעצמו, לא SMS ולא וואטסאפ: כל שליחה
-- דורשת נגיעה של המשתמש. "הודעה כל חצי שעה" היא לכן הבטחה שאי אפשר
-- לקיים באפליקציית אינטרנט, ולהעמיד פנים שכן — בפיצ'ר חירום — זו
-- התקלה הגרועה ביותר שאפשר לבנות.
--
-- מה שכן אפשר, ועדיף: המכשיר דוחף לכאן את מיקומו כל כמה דקות, ואיש
-- הקשר מקבל **קישור אחד** שמראה תמיד את האחרון שהתקבל ומתי. אם
-- המכשיר שתק שעה, הקישור אומר את זה במפורש — וזו בדיוק האינפורמציה
-- שמחפשים כשמישהו לא עונה.
--
-- ── פרטיות ──
-- מי שמחזיק את האסימון רואה את המיקום, ולכן האסימון ארוך ואקראי ואינו
-- נגזר ממזהה הטיול. המעקב נדלק רק ביוזמת המשתמש ונכבה בלחיצה, וכיבוי
-- מוחק את הנקודות. רשומה בת יותר מ-48 שעות אינה מוחזרת.

CREATE TABLE IF NOT EXISTS where_sessions (
  -- האסימון עצמו הוא המפתח: הוא מה שמופיע בקישור.
  token      TEXT PRIMARY KEY CHECK (length(token) BETWEEN 20 AND 80),
  -- שם שמוצג לצופה ("גל"), כדי שמי שפתח יידע את מי הוא רואה.
  label      TEXT NOT NULL DEFAULT '',
  trip_id    TEXT,
  -- כל כמה דקות המכשיר אמור לדווח. הצופה צריך את זה כדי לדעת אם
  -- שתיקה של עשרים דקות היא חריגה או שגרה.
  every_min  SMALLINT NOT NULL DEFAULT 15 CHECK (every_min BETWEEN 1 AND 240),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- מתי המשתמש כיבה. מכאן ואילך הקישור אומר "השיתוף הופסק".
  ended_at   TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS where_pings (
  id         BIGSERIAL PRIMARY KEY,
  token      TEXT NOT NULL REFERENCES where_sessions (token) ON DELETE CASCADE,
  lat        DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng        DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180 AND 180),
  -- דיוק במטרים, כפי שהדפדפן מדווח. נקודה בדיוק של 2 ק"מ אינה
  -- שקר, אבל הצופה חייב לדעת שזו שכונה ולא כתובת.
  accuracy_m INTEGER,
  battery    SMALLINT CHECK (battery BETWEEN 0 AND 100),
  note       TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS where_pings_token_idx
  ON where_pings (token, created_at DESC);
