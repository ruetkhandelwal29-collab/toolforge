-- ========================================================================
-- ToolForge — Phase 15D.1 Migration: Server-Side Execution Idempotency
-- Forward-only, additive schema migration for request deduplication.
-- ========================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS idempotency_keys (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  idempotency_key  VARCHAR(128) NOT NULL,
  resource_type    VARCHAR(32) NOT NULL, -- 'tool', 'workflow', 'agent'
  resource_id      UUID NOT NULL,
  request_hash     VARCHAR(64) NOT NULL,
  status           VARCHAR(20) NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed', 'failed')),
  response_status  INT,
  response_body    JSONB,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_user_resource_idempotency UNIQUE (user_id, resource_type, idempotency_key)
);

-- Index for high-throughput lookup by user, resource type, and key
CREATE INDEX IF NOT EXISTS idx_idempotency_lookup
  ON idempotency_keys(user_id, resource_type, idempotency_key);

-- Index for cleanup of stale idempotency keys
CREATE INDEX IF NOT EXISTS idx_idempotency_created
  ON idempotency_keys(created_at);
