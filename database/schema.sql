-- ============================================================================
-- TONTINE-LIKILIMBA-THIERRY (Tontine+)
-- Schéma Base de Données PostgreSQL 16+ Complet — Multi-Tenant SaaS
-- Zones : RDC (Goma, Kinshasa, Lubumbashi, Bukavu), Rwanda, Cameroun, Côte d'Ivoire
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. UTILISATEURS & SÉCURITÉ AUTHENTIFICATION
CREATE TABLE IF NOT EXISTS users (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  first_name          VARCHAR(80) NOT NULL,
  last_name           VARCHAR(80) NOT NULL,
  middle_name         VARCHAR(80),
  full_name           VARCHAR(200) NOT NULL,
  email               VARCHAR(180) UNIQUE NOT NULL,
  phone               VARCHAR(32) UNIQUE NOT NULL,
  password_hash       TEXT NOT NULL,
  pin_hash            TEXT NOT NULL,
  role                VARCHAR(24) NOT NULL CHECK (role IN ('SUPER_ADMIN','PRESIDENT','TREASURER','MEMBER','GUEST')),
  avatar_url          TEXT,
  is_verified         BOOLEAN NOT NULL DEFAULT FALSE,
  two_factor_enabled  BOOLEAN NOT NULL DEFAULT FALSE,
  biometric_enabled   BOOLEAN NOT NULL DEFAULT FALSE,
  trust_score         INTEGER NOT NULL DEFAULT 100 CHECK (trust_score BETWEEN 0 AND 100),
  zone                VARCHAR(120) NOT NULL DEFAULT 'Goma, RDC',
  failed_attempts     INTEGER NOT NULL DEFAULT 0,
  locked_until        TIMESTAMPTZ,
  is_suspended        BOOLEAN NOT NULL DEFAULT FALSE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_sessions (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_token_hash  TEXT NOT NULL,
  device_fingerprint  VARCHAR(128) NOT NULL,
  device_label        VARCHAR(120) NOT NULL,
  ip_address          INET,
  expires_at          TIMESTAMPTZ NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_active_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS otp_codes (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target              VARCHAR(180) NOT NULL,
  code_hash           TEXT NOT NULL,
  purpose             VARCHAR(24) NOT NULL CHECK (purpose IN ('REGISTER','LOGIN','RESET_PIN','2FA')),
  attempts            INTEGER NOT NULL DEFAULT 0,
  expires_at          TIMESTAMPTZ NOT NULL,
  consumed_at         TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. TAUX DE CHANGE MULTI-DEVISES (USD, CDF, RWF, FCFA, XAF)
CREATE TABLE IF NOT EXISTS exchange_rates (
  currency            VARCHAR(8) PRIMARY KEY CHECK (currency IN ('USD','CDF','RWF','FCFA','XAF')),
  rate_to_usd         NUMERIC(18,6) NOT NULL CHECK (rate_to_usd > 0),
  symbol              VARCHAR(12) NOT NULL,
  updated_by          UUID REFERENCES users(id),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. SAAS MULTI-TENANT : PLANS & ABONNEMENTS
CREATE TABLE IF NOT EXISTS saas_plans (
  id                    VARCHAR(24) PRIMARY KEY CHECK (id IN ('STARTER','PRO','ENTERPRISE')),
  name                  VARCHAR(100) NOT NULL,
  tagline               TEXT NOT NULL,
  monthly_price_usd     NUMERIC(10,2) NOT NULL DEFAULT 0,
  max_members_per_group INTEGER NOT NULL DEFAULT 10,
  max_active_groups     INTEGER NOT NULL DEFAULT 1,
  features              JSONB NOT NULL DEFAULT '[]'::jsonb
);

-- 4. GROUPES DE TONTINE (LIKELEMBA / LIKILIMBA)
CREATE TABLE IF NOT EXISTS tontine_groups (
  id                             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                           VARCHAR(160) NOT NULL,
  description                    TEXT NOT NULL DEFAULT '',
  zone                           VARCHAR(120) NOT NULL,
  currency                       VARCHAR(8) NOT NULL CHECK (currency IN ('USD','CDF','RWF','FCFA','XAF')),
  contribution_amount            NUMERIC(14,2) NOT NULL CHECK (contribution_amount > 0),
  frequency                      VARCHAR(16) NOT NULL CHECK (frequency IN ('WEEKLY','BIWEEKLY','MONTHLY')),
  start_date                     DATE NOT NULL DEFAULT CURRENT_DATE,
  max_members                    INTEGER NOT NULL DEFAULT 10 CHECK (max_members BETWEEN 2 AND 500),
  order_type                     VARCHAR(16) NOT NULL CHECK (order_type IN ('FIXED','RANDOM','AUCTION')),
  order_locked                   BOOLEAN NOT NULL DEFAULT FALSE,
  penalty_percent                NUMERIC(5,2) NOT NULL DEFAULT 5.00,
  penalty_grace_days             INTEGER NOT NULL DEFAULT 2,
  treasurer_withdrawal_limit_usd NUMERIC(12,2) NOT NULL DEFAULT 500.00,
  rules_text                     TEXT NOT NULL DEFAULT '',
  invite_code                    VARCHAR(32) UNIQUE NOT NULL,
  status                         VARCHAR(16) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','PAUSED','ARCHIVED','BLOCKED','COMPLETED')),
  chat_closed                    BOOLEAN NOT NULL DEFAULT FALSE,
  president_id                   UUID NOT NULL REFERENCES users(id),
  treasurer_id                   UUID NOT NULL REFERENCES users(id),
  current_cycle_number           INTEGER NOT NULL DEFAULT 1,
  plan_id                        VARCHAR(24) REFERENCES saas_plans(id) DEFAULT 'STARTER',
  subscription_status            VARCHAR(16) NOT NULL DEFAULT 'ACTIVE' CHECK (subscription_status IN ('ACTIVE','TRIAL','PAST_DUE','SUSPENDED')),
  avatar_url                     TEXT,
  created_at                     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS saas_subscriptions (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id            UUID UNIQUE NOT NULL REFERENCES tontine_groups(id) ON DELETE CASCADE,
  owner_user_id       UUID NOT NULL REFERENCES users(id),
  plan_id             VARCHAR(24) NOT NULL REFERENCES saas_plans(id),
  status              VARCHAR(16) NOT NULL CHECK (status IN ('ACTIVE','TRIAL','PAST_DUE','SUSPENDED')),
  monthly_fee_usd     NUMERIC(10,2) NOT NULL,
  started_at          DATE NOT NULL DEFAULT CURRENT_DATE,
  renews_at           DATE NOT NULL,
  last_payment_method VARCHAR(32),
  last_tx_id          VARCHAR(120),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS group_members (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id              UUID NOT NULL REFERENCES tontine_groups(id) ON DELETE CASCADE,
  user_id               UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_role            VARCHAR(16) NOT NULL CHECK (group_role IN ('PRESIDENT','TREASURER','MEMBER')),
  status                VARCHAR(16) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','LEFT')),
  rejection_reason      TEXT,
  queue_position        INTEGER NOT NULL DEFAULT 1,
  auction_bid_amount    NUMERIC(14,2) NOT NULL DEFAULT 0,
  trust_score           INTEGER NOT NULL DEFAULT 100,
  total_contributed_usd NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_received_usd    NUMERIC(14,2) NOT NULL DEFAULT 0,
  has_received_main     BOOLEAN NOT NULL DEFAULT FALSE,
  chat_banned           BOOLEAN NOT NULL DEFAULT FALSE,
  joined_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (group_id, user_id)
);

-- 5. CYCLES, TOURS & VOTES COLLECTIFS
CREATE TABLE IF NOT EXISTS tontine_cycles (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id            UUID NOT NULL REFERENCES tontine_groups(id) ON DELETE CASCADE,
  cycle_number        INTEGER NOT NULL,
  started_at          DATE NOT NULL,
  completed_at        DATE,
  status              VARCHAR(16) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','COMPLETED','CANCELLED')),
  UNIQUE (group_id, cycle_number)
);

CREATE TABLE IF NOT EXISTS tontine_rounds (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id              UUID NOT NULL REFERENCES tontine_groups(id) ON DELETE CASCADE,
  cycle_number          INTEGER NOT NULL,
  round_number          INTEGER NOT NULL,
  beneficiary_user_id   UUID NOT NULL REFERENCES users(id),
  due_date              DATE NOT NULL,
  expected_amount       NUMERIC(14,2) NOT NULL,
  collected_amount      NUMERIC(14,2) NOT NULL DEFAULT 0,
  currency              VARCHAR(8) NOT NULL,
  status                VARCHAR(16) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACTIVE','COLLECTED','DISTRIBUTED','OVERDUE')),
  payout_status         VARCHAR(16) CHECK (payout_status IN ('PENDING','IN_PROGRESS','SUCCESS','FAILED')),
  payout_method         VARCHAR(32),
  payout_tx_id          VARCHAR(120),
  payout_date           TIMESTAMPTZ,
  postpone_votes        JSONB NOT NULL DEFAULT '[]'::jsonb,
  postpone_reason       TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (group_id, cycle_number, round_number)
);

CREATE TABLE IF NOT EXISTS order_votes (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id            UUID NOT NULL REFERENCES tontine_groups(id) ON DELETE CASCADE,
  proposed_reason     TEXT NOT NULL,
  voter_ids           JSONB NOT NULL DEFAULT '[]'::jsonb,
  required_votes      INTEGER NOT NULL,
  status              VARCHAR(16) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','APPROVED','EXECUTED')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. PAIEMENTS MOBILE MONEY DIRECTS, DÉCAISSEMENTS & LOGS API
CREATE TABLE IF NOT EXISTS payment_providers (
  id                  VARCHAR(32) PRIMARY KEY,
  label               VARCHAR(100) NOT NULL,
  category            VARCHAR(24) NOT NULL CHECK (category IN ('DIRECT_OPERATOR','AGGREGATOR','MANUAL')),
  countries           JSONB NOT NULL DEFAULT '[]'::jsonb,
  fee_percent         NUMERIC(5,2) NOT NULL DEFAULT 0,
  enabled             BOOLEAN NOT NULL DEFAULT TRUE,
  environment         VARCHAR(12) NOT NULL DEFAULT 'sandbox' CHECK (environment IN ('sandbox','live')),
  endpoint_summary    TEXT NOT NULL,
  base_url_sandbox    TEXT,
  base_url_live       TEXT,
  webhook_path        TEXT,
  priority            INTEGER NOT NULL DEFAULT 10,
  last_test_result    TEXT
);

CREATE TABLE IF NOT EXISTS transactions (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key     VARCHAR(120) UNIQUE NOT NULL,
  group_id            UUID NOT NULL REFERENCES tontine_groups(id) ON DELETE CASCADE,
  round_id            UUID NOT NULL REFERENCES tontine_rounds(id) ON DELETE CASCADE,
  user_id             UUID NOT NULL REFERENCES users(id),
  amount              NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  penalty_amount      NUMERIC(14,2) NOT NULL DEFAULT 0,
  fee_amount          NUMERIC(14,2) NOT NULL DEFAULT 0,
  net_amount          NUMERIC(14,2) NOT NULL,
  currency            VARCHAR(8) NOT NULL,
  method              VARCHAR(32) NOT NULL,
  operator_name       VARCHAR(80) NOT NULL,
  provider_tx_id      VARCHAR(120) NOT NULL,
  status              VARCHAR(24) NOT NULL CHECK (status IN ('INITIATED','PENDING_USSD','PAID','FAILED','REFUNDED','PENDING_VALIDATION')),
  receipt_attachment  TEXT,
  webhook_status      VARCHAR(64) NOT NULL DEFAULT 'PENDING',
  verified_by_user_id UUID REFERENCES users(id),
  refund_reason       TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payouts (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id            UUID UNIQUE NOT NULL REFERENCES tontine_rounds(id) ON DELETE CASCADE,
  group_id            UUID NOT NULL REFERENCES tontine_groups(id) ON DELETE CASCADE,
  beneficiary_user_id UUID NOT NULL REFERENCES users(id),
  approved_by_user_id UUID NOT NULL REFERENCES users(id),
  co_signed_by_id     UUID REFERENCES users(id),
  amount              NUMERIC(14,2) NOT NULL,
  currency            VARCHAR(8) NOT NULL,
  method              VARCHAR(32) NOT NULL,
  provider_tx_id      VARCHAR(120) NOT NULL,
  status              VARCHAR(16) NOT NULL CHECK (status IN ('PENDING','IN_PROGRESS','SUCCESS','FAILED')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS api_logs (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider            VARCHAR(32) NOT NULL,
  action              VARCHAR(24) NOT NULL,
  mode                VARCHAR(24) NOT NULL,
  endpoint            TEXT NOT NULL,
  status_code         INTEGER NOT NULL,
  tx_id               VARCHAR(120) NOT NULL,
  message             TEXT NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. MESSAGERIE TEMPS RÉEL (LARAVEL REVERB / WEBSOCKET) & CHIFFREMENT DM AES-256
CREATE TABLE IF NOT EXISTS chat_rooms (
  room_id             VARCHAR(120) PRIMARY KEY,
  room_type           VARCHAR(12) NOT NULL CHECK (room_type IN ('GROUP','DM')),
  group_id            UUID REFERENCES tontine_groups(id) ON DELETE CASCADE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id              VARCHAR(120) NOT NULL,
  sender_id            UUID NOT NULL REFERENCES users(id),
  type                 VARCHAR(20) NOT NULL CHECK (type IN ('TEXT','SYSTEM','VOICE','IMAGE','PDF','STICKER','POLL','DELAY_REQUEST')),
  content              TEXT NOT NULL,
  reply_to_id          UUID REFERENCES chat_messages(id),
  attachment_url       TEXT,
  attachment_name      VARCHAR(200),
  voice_duration_sec   INTEGER,
  poll_question        TEXT,
  poll_options         JSONB,
  delay_request_status VARCHAR(16),
  delay_days           INTEGER,
  delay_round_id       UUID,
  reactions            JSONB NOT NULL DEFAULT '{}'::jsonb,
  read_by              JSONB NOT NULL DEFAULT '[]'::jsonb,
  reported_by          JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_pinned            BOOLEAN NOT NULL DEFAULT FALSE,
  is_deleted           BOOLEAN NOT NULL DEFAULT FALSE,
  encrypted_key_id     VARCHAR(64),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. NOTIFICATIONS, CONTACT ADMIN WHATSAPP & JOURNAL DE SÉCURITÉ
CREATE TABLE IF NOT EXISTS notifications (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title               VARCHAR(180) NOT NULL,
  body                TEXT NOT NULL,
  channel             VARCHAR(16) NOT NULL CHECK (channel IN ('PUSH','SMS','WEBSOCKET')),
  category            VARCHAR(16) NOT NULL CHECK (category IN ('PAYMENT','ROUND','CHAT','SECURITY','ALERT')),
  is_read             BOOLEAN NOT NULL DEFAULT FALSE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS admin_contact_settings (
  id                       INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  admin_name               VARCHAR(140) NOT NULL DEFAULT 'Thierry Mlisho Sambya',
  admin_phone              VARCHAR(32) NOT NULL DEFAULT '+243815988527',
  whatsapp_number          VARCHAR(32) NOT NULL DEFAULT '+243815988527',
  whatsapp_conditions_text TEXT NOT NULL,
  receive_payment_alerts   BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by               VARCHAR(180),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS security_logs (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID REFERENCES users(id),
  user_email          VARCHAR(180),
  action              VARCHAR(64) NOT NULL,
  severity            VARCHAR(16) NOT NULL CHECK (severity IN ('INFO','WARNING','CRITICAL')),
  ip_address          INET,
  device_fingerprint  VARCHAR(128),
  details             TEXT NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- INDEXES DE PERFORMANCE
CREATE INDEX IF NOT EXISTS idx_group_members_group_status ON group_members(group_id, status);
CREATE INDEX IF NOT EXISTS idx_rounds_group_cycle ON tontine_rounds(group_id, cycle_number, round_number);
CREATE INDEX IF NOT EXISTS idx_transactions_group_user ON transactions(group_id, user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_messages_room_created ON chat_messages(room_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications(user_id, is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_logs_created ON security_logs(created_at DESC);
