-- PostgreSQL. All money columns are whole rupees. Timestamps are stored as timestamptz and returned as UTC;
-- last_date and deadline are IST calendar dates.

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE CHECK (email = lower(email)), -- the API lowercases it, so lookups are case-insensitive
  phone         TEXT,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('student', 'college', 'brand', 'admin', 'agent')),
  is_active     INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  referred_by_agent_id INTEGER REFERENCES users(id),
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  deleted_at    TIMESTAMPTZ -- set when the owner deletes the account; it can be restored until the undo token expires
);

CREATE TABLE IF NOT EXISTS student_profiles (
  user_id          INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  city             TEXT NOT NULL,
  state            TEXT NOT NULL DEFAULT 'Uttar Pradesh',
  education_level  TEXT,
  instagram_handle TEXT,
  youtube_channel  TEXT,
  followers_count  INTEGER NOT NULL DEFAULT 0 CHECK (followers_count >= 0)
);

CREATE TABLE IF NOT EXISTS college_profiles (
  user_id      INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  college_name TEXT NOT NULL,
  city         TEXT NOT NULL,
  state        TEXT NOT NULL DEFAULT 'Uttar Pradesh',
  address      TEXT,
  website      TEXT,
  verified     INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0, 1))
);

CREATE TABLE IF NOT EXISTS brand_profiles (
  user_id      INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  company_name TEXT NOT NULL,
  industry     TEXT NOT NULL,
  city         TEXT,
  website      TEXT,
  verified     INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0, 1))
);

CREATE TABLE IF NOT EXISTS agent_profiles (
  user_id       INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  city          TEXT NOT NULL,
  state         TEXT NOT NULL DEFAULT 'Uttar Pradesh',
  referral_code TEXT NOT NULL UNIQUE,
  verified      INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0, 1))
);

CREATE TABLE IF NOT EXISTS admission_posts (
  id              SERIAL PRIMARY KEY,
  college_id      INTEGER NOT NULL REFERENCES college_profiles(user_id) ON DELETE CASCADE,
  title           TEXT NOT NULL,
  course_name     TEXT NOT NULL,
  course_category TEXT NOT NULL CHECK (course_category IN
                    ('Pharmacy', 'Nursing/Paramedical', 'BBA', 'BCA', 'Polytechnic', 'Diploma', 'UG')),
  eligibility     TEXT NOT NULL,
  annual_fee      INTEGER NOT NULL CHECK (annual_fee >= 0),
  seats           INTEGER NOT NULL CHECK (seats > 0),
  benefit_amount  INTEGER NOT NULL DEFAULT 0 CHECK (benefit_amount >= 0),
  benefit_terms   TEXT NOT NULL,
  last_date       DATE NOT NULL,
  status          TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Closed')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS admission_applications (
  id             SERIAL PRIMARY KEY,
  post_id        INTEGER NOT NULL REFERENCES admission_posts(id) ON DELETE CASCADE,
  student_id     INTEGER NOT NULL REFERENCES student_profiles(user_id) ON DELETE CASCADE,
  message        TEXT,
  status         TEXT NOT NULL DEFAULT 'Applied' CHECK (status IN ('Applied', 'Contacted', 'Admitted', 'Rejected')),
  -- Snapshot of the offer the student saw; later edits to the post must not change it.
  benefit_amount INTEGER NOT NULL CHECK (benefit_amount >= 0),
  benefit_terms  TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (post_id, student_id)
);

CREATE TABLE IF NOT EXISTS campaigns (
  id                  SERIAL PRIMARY KEY,
  brand_id            INTEGER NOT NULL REFERENCES brand_profiles(user_id) ON DELETE CASCADE,
  title               TEXT NOT NULL,
  brief               TEXT NOT NULL,
  content_type        TEXT NOT NULL CHECK (content_type IN ('Instagram Reel', 'YouTube Short', 'Story', 'UGC Video')),
  deliverables        TEXT NOT NULL,
  payout              INTEGER NOT NULL CHECK (payout > 0),
  creator_slots       INTEGER NOT NULL CHECK (creator_slots > 0),
  min_followers       INTEGER NOT NULL DEFAULT 0 CHECK (min_followers >= 0),
  city                TEXT, -- NULL: open to all cities
  deadline            DATE NOT NULL,
  status              TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Closed')),
  disclosure_required INTEGER NOT NULL DEFAULT 1 CHECK (disclosure_required = 1),
  disclosure_tag      TEXT NOT NULL DEFAULT '#Ad' CHECK (disclosure_tag IN ('#Ad', '#PaidPartnership')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS campaign_applications (
  id                   SERIAL PRIMARY KEY,
  campaign_id          INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  student_id           INTEGER NOT NULL REFERENCES student_profiles(user_id) ON DELETE CASCADE,
  pitch                TEXT,
  status               TEXT NOT NULL DEFAULT 'Applied'
                         CHECK (status IN ('Applied', 'Selected', 'Rejected', 'Submitted', 'Approved')),
  content_url          TEXT,
  disclosure_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (disclosure_confirmed IN (0, 1)),
  applied_at           TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  submitted_at         TIMESTAMPTZ,
  approved_at          TIMESTAMPTZ,
  UNIQUE (campaign_id, student_id),
  CHECK (status NOT IN ('Submitted', 'Approved') OR (content_url IS NOT NULL AND disclosure_confirmed = 1))
);

-- Ledger rows reference history, so deleting a student or paid application is blocked.
CREATE TABLE IF NOT EXISTS wallet_transactions (
  id                      SERIAL PRIMARY KEY,
  student_id              INTEGER NOT NULL REFERENCES student_profiles(user_id) ON DELETE RESTRICT,
  type                    TEXT NOT NULL CHECK (type IN ('credit', 'debit')),
  amount                  INTEGER NOT NULL CHECK (amount > 0),
  description             TEXT NOT NULL,
  campaign_application_id INTEGER UNIQUE REFERENCES campaign_applications(id) ON DELETE RESTRICT,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS notifications (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       TEXT NOT NULL CHECK (type IN ('admission', 'campaign', 'wallet', 'opportunity')),
  title      TEXT NOT NULL,
  message    TEXT NOT NULL,
  link       TEXT,
  is_read    INTEGER NOT NULL DEFAULT 0 CHECK (is_read IN (0, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_posts_college ON admission_posts(college_id);
CREATE INDEX IF NOT EXISTS idx_posts_open ON admission_posts(status, last_date);
CREATE INDEX IF NOT EXISTS idx_admission_apps_student ON admission_applications(student_id);
CREATE INDEX IF NOT EXISTS idx_campaigns_brand ON campaigns(brand_id);
CREATE INDEX IF NOT EXISTS idx_campaigns_open ON campaigns(status, deadline);
CREATE INDEX IF NOT EXISTS idx_campaign_apps_student ON campaign_applications(student_id);
CREATE INDEX IF NOT EXISTS idx_wallet_student ON wallet_transactions(student_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, id DESC);

CREATE TABLE IF NOT EXISTS auth_tokens (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE, -- SHA-256 of the emailed token; the token itself is never stored
  purpose    TEXT NOT NULL CHECK (purpose IN ('verify_email', 'magic_login', 'reset_password')),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_user ON auth_tokens(user_id, purpose);

-- Upgrades for databases created before the agent role. CREATE TABLE IF NOT EXISTS never alters an existing
-- table, so these run on every start and change nothing once applied.
ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_by_agent_id INTEGER REFERENCES users(id);
CREATE INDEX IF NOT EXISTS idx_users_referred_by ON users(referred_by_agent_id);
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'users_role_check' AND conrelid = 'users'::regclass AND pg_get_constraintdef(oid) LIKE '%agent%'
  ) THEN
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
    ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('student', 'college', 'brand', 'admin', 'agent'));
  END IF;
END $$;

-- Accounts that already exist were created without email verification, so they start verified.
-- Only accounts registered from now on (column default FALSE) must verify.
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE users ALTER COLUMN email_verified SET DEFAULT FALSE;

-- Databases created before password reset still carry the two-purpose CHECK. Dropping it by its default name
-- and adding it back is safe to repeat.
ALTER TABLE auth_tokens DROP CONSTRAINT IF EXISTS auth_tokens_purpose_check;
ALTER TABLE auth_tokens ADD CONSTRAINT auth_tokens_purpose_check
  CHECK (purpose IN ('verify_email', 'magic_login', 'reset_password'));

ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
