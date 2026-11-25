-- ========================================================================
-- ToolForge — Phase 13.3 Migration: Atomic Budget Reservations on agent_runs
-- Forward-only, additive schema migration.
-- ========================================================================

-- Add credits_reserved column to agent_runs for atomic reservation accounting
ALTER TABLE agent_runs
  ADD COLUMN IF NOT EXISTS credits_reserved INT NOT NULL DEFAULT 0 CHECK (credits_reserved >= 0);

-- Partial index for active reservations
CREATE INDEX IF NOT EXISTS idx_agent_runs_reserved
  ON agent_runs(credits_reserved)
  WHERE credits_reserved > 0;
