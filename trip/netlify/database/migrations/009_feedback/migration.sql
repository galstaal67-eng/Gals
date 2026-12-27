-- משוב על האפליקציה, מסגירת הטיול.
--
-- ── למה טבלה ולא localStorage ──
-- "דירוג האפליקציה עם הערות לשיפור" שנשמר במכשיר של הכותב הוא טקסט
-- שנכתב לעצמו. משוב קיים כדי להגיע למי שמתחזק את האפליקציה, ולכן הוא
-- חייב לעזוב את המכשיר. אם הכתיבה לשרת נכשלת — הדירוג נשמר במסמך
-- הטיול כגיבוי, והסגירה לא נעצרת בגללו.
--
-- ── מה לא נשמר כאן ──
-- אין כאן שם, מייל או טלפון. ‎trip_id נשמר כדי שאפשר יהיה להבין על
-- איזה טיול מדובר (כמה ימים, איזה סוג) — לא כדי לזהות אדם, ואין
-- מפתח זר אליו: משוב שורד את מחיקת הטיול שעליו ניתן.

CREATE TABLE IF NOT EXISTS feedback (
  id         UUID PRIMARY KEY,
  trip_id    TEXT,
  -- 1..5. הדירוג של האפליקציה, לא של הטיול: הטיול נשמר במסמך שלו.
  rating     SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body       TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 2000),
  -- דירוג הטיול עצמו, לצד דירוג האפליקציה: שתי שאלות שונות, ושווה
  -- לדעת אם אפליקציה קיבלה 2 בגלל טיול שהשתבש או בגלל עצמה.
  trip_score SMALLINT CHECK (trip_score BETWEEN 1 AND 5),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS feedback_at_idx ON feedback (created_at DESC);
