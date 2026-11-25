-- ========================================================================
-- ToolForge — Phase 15B Migration: Creator Applications & Agent Moderation
-- ========================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. creator_applications table
CREATE TABLE IF NOT EXISTS creator_applications (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  bio             TEXT,
  portfolio_url   TEXT,
  reason          TEXT,
  admin_notes     TEXT,
  reviewed_by     UUID REFERENCES profiles(id) ON DELETE SET NULL,
  reviewed_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for creator_applications
CREATE INDEX IF NOT EXISTS idx_creator_apps_user_id ON creator_applications(user_id);
CREATE INDEX IF NOT EXISTS idx_creator_apps_status ON creator_applications(status);

-- 2. Add rejection_reason column to agents
ALTER TABLE agents ADD COLUMN IF NOT EXISTS rejection_reason TEXT;

-- 3. Update agents status check constraint to include 'rejected'
DO $$
BEGIN
  -- Drop existing status check constraint if it exists
  ALTER TABLE agents DROP CONSTRAINT IF EXISTS agents_status_check;
  -- Re-create status constraint with 'rejected' included
  ALTER TABLE agents ADD CONSTRAINT agents_status_check
    CHECK (status IN ('draft', 'published', 'disabled', 'archived', 'rejected'));
END $$;

-- 4. Helpful indexes for moderation queues
CREATE INDEX IF NOT EXISTS idx_agents_moderation ON agents(is_published, is_approved, status);
