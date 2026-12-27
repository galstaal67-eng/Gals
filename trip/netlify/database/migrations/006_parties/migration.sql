-- מטיול של זוג אחד לאפליקציה שיתופית.
--
-- עד כאן "מי נוסע" היה רשימת שמות עם couple_group של 1 או 2, ו-/api/trips
-- החזיר לכל מי שפתח את הכתובת את כל הטיולים שבמסד. כלומר לא היה משתמש,
-- ולכן גם לא היה למי לתת הרשאה.
--
-- parties היא **יחידת ההשתתפות**: זוג או יחיד. היא גם יחידת הכסף (הקיזוז
-- כבר עובד לפי קבוצה), גם יחידת הגישה (טוקן אחד לחבורה, כי הקישור נשלח
-- לחבורה), וגם יחידת ההרשאה. אדם בודד אינו יחידה כזו: בני זוג חולקים
-- ארנק וקישור, ולהפריד ביניהם היה מייצר שתי זהויות למי שהוא אחד.
--
-- הטוקן הוא המפתח. הוא נוצר בשרת, הוא היחיד שמזהה, והמייל או הנייד הם
-- הכתובת שאליה הוא נשלח — לא הוכחה.

CREATE TABLE IF NOT EXISTS parties (
  id         UUID PRIMARY KEY,
  trip_id    TEXT NOT NULL REFERENCES trips (id) ON DELETE CASCADE,
  -- מספר החבורה בתוך הטיול. זהה ל-travellers.couple_group, ולכן הקיזוז
  -- הקיים ממשיך לעבוד בלי לגעת בו.
  no         INT  NOT NULL CHECK (no BETWEEN 1 AND 40),
  label      TEXT NOT NULL DEFAULT '',
  kind       TEXT NOT NULL DEFAULT 'couple' CHECK (kind IN ('couple', 'single')),
  -- אחד מהם או שניהם; ריק הוא חבורה שעדיין לא הוזמנה
  email      TEXT NOT NULL DEFAULT '',
  phone      TEXT NOT NULL DEFAULT '',
  role       TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  -- סוד. 32 תווים מ-crypto, נוצר בשרת בלבד.
  token      TEXT NOT NULL UNIQUE CHECK (length(token) >= 20),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- מתי נכנסו בפועל דרך הקישור. NULL = הוזמנו ועוד לא הצטרפו.
  joined_at  TIMESTAMPTZ,
  UNIQUE (trip_id, no)
);

-- כל בקשה מזוהה מגיעה עם טוקן, ולכן זו השאילתה החמה ביותר
CREATE INDEX IF NOT EXISTS parties_token_idx ON parties (token);
CREATE INDEX IF NOT EXISTS parties_trip_idx  ON parties (trip_id, no);

-- ---------------------------------------------------------------------
-- המטיילים: עד 40 חבורות במקום 9.
-- המגבלה של 9 נכתבה כשהשאלה הייתה "זוג אחד או שניים". טיול של עשרה
-- זוגות הוא טיול לגיטימי, והמסד לא אמור להיות זה שמסרב לו.

ALTER TABLE travellers DROP CONSTRAINT IF EXISTS travellers_couple_group_check;
ALTER TABLE travellers ADD  CONSTRAINT travellers_couple_group_check
  CHECK (couple_group BETWEEN 1 AND 40);

-- הטיולים הקיימים נשארים **בלי חבורות** בכוונה.
--
-- טיול בלי אף חבורה הוא "עדיין לא נתבע", והשרת מתייחס לכל פונה אליו
-- כאל מנהל. המכשיר שכבר מחזיק אותו מקומית תובע אותו בפתיחה הבאה דרך
-- ‎/api/claim ומקבל טוקן מנהל — ומאותו רגע הטיול נעול לחברים בלבד.
-- לכתוב כאן טוקן קבוע היה אומר להכניס סוד לקובץ שנמצא ב-git.
