-- התראות שמגיעות גם כשהאפליקציה סגורה.
--
-- ── מפתחות ה-VAPID יושבים כאן ולא במשתנה סביבה ──
-- Web Push דורש זוג מפתחות שהשרת חותם איתו. משתנה סביבה היה מחייב
-- שמישהו יראה את המפתח הפרטי כדי להדביק אותו — ומפתח שעבר דרך צ'אט,
-- מסך או לוח גזירים הוא מפתח שיצא מהשרת. כאן הוא נוצר בשרת בפעם
-- הראשונה שצריך אותו, נשמר, ואינו עוזב.
CREATE TABLE IF NOT EXISTS push_keys (
  id          TEXT PRIMARY KEY,
  public_key  TEXT        NOT NULL,
  private_key TEXT        NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- המנויים: דפדפן אחד של חבורה אחת בטיול אחד.
--
-- לא "משתמש" אלא **מכשיר**: אותו זוג יכול להיות על שני טלפונים, ושניהם
-- רוצים את התזכורת. ה-endpoint הוא הכתובת שאליה שירות הדחיפה של הדפדפן
-- מוסר את ההודעה, והוא המפתח הטבעי — מנוי שנרשם פעמיים מאותו דפדפן הוא
-- אותו מנוי.
CREATE TABLE IF NOT EXISTS push_subs (
  id         UUID PRIMARY KEY,
  trip_id    TEXT NOT NULL REFERENCES trips (id)   ON DELETE CASCADE,
  party_id   UUID NOT NULL REFERENCES parties (id) ON DELETE CASCADE,
  endpoint   TEXT NOT NULL UNIQUE,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- מתי נשלחה אליו הודעה בפעם האחרונה, כדי לא לשלוח פעמיים ביום
  sent_on    DATE,
  -- מנוי שהדפדפן כבר לא מכיר (404/410) מסומן ואינו נמחק מיד: מחיקה
  -- מיידית הייתה מוחקת גם מנוי שנפל לרגע בגלל תקלת רשת
  failed_at  TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS push_subs_trip_idx ON push_subs (trip_id) WHERE failed_at IS NULL;
