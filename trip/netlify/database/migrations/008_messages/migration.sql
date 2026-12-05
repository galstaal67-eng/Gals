-- שיחת התכנון.
--
-- תכנון של טיול משותף אינו החלטה של אדם אחד שהשאר מקבלים. מישהו ירצה
-- שיום שני יהיה רגוע יותר, מישהו יזכיר שהוא לא אוכל דגים, ומישהו ישאל
-- אם אפשר להחליף את המוזיאון בשוק. בלי מקום לזה בתוך האפליקציה זה קורה
-- בוואטסאפ, ושם זה נבלע בין הודעות אחרות ואף אחד לא יודע מה כבר טופל.
--
-- ── למה "טופל" ולא רק הודעה ──
-- בקשה לשינוי אינה פטפוט: יש לה שני מצבים. מנהל הטיול מסמן מה כבר
-- נכנס לתוכנית, וכך השרשור הוא גם רשימת המשימות של התכנון ולא רק
-- היסטוריה.

CREATE TABLE IF NOT EXISTS messages (
  id         UUID PRIMARY KEY,
  trip_id    TEXT NOT NULL REFERENCES trips (id) ON DELETE CASCADE,
  -- החבורה שכתבה. SET NULL ולא CASCADE: חבורה שהוסרה מהטיול לא מוחקת
  -- את מה שאמרה, והשם נשמר בנפרד בדיוק בשביל זה.
  party_id   UUID REFERENCES parties (id) ON DELETE SET NULL,
  author     TEXT NOT NULL DEFAULT '',
  body       TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- מתי המנהל סימן שהבקשה נכנסה לתוכנית. NULL = פתוחה.
  done_at    TIMESTAMPTZ,
  done_by    UUID REFERENCES parties (id) ON DELETE SET NULL,
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS messages_trip_idx
  ON messages (trip_id, created_at) WHERE deleted_at IS NULL;
