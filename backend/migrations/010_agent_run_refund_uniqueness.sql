-- ========================================================================
-- ToolForge — Migration 010: Agent Run Refund Uniqueness
-- ========================================================================
-- Architectural Context:
-- - Migration 003 introduced 'agent_id' and 'agent_run_id' onto the transactions table.
-- - Migration 007 created partial unique index 'idx_transactions_tool_run_refund'
--   on 'tool_run_id' WHERE status = 'refunded' AND tool_run_id IS NOT NULL.
-- - This migration establishes the symmetrical database-level guarantee for
--   agent runs: an agent run cannot have multiple transactions marked as refunded.
--
-- Security & Financial Invariants:
-- - Prevents duplicate refund transactions referencing the same non-null agent_run_id.
-- - Excludes null agent_run_id references so tool runs or other transactions are unaffected.
-- - Strictly partial: applies only to status = 'refunded'.
-- - Idempotent creation via CREATE UNIQUE INDEX IF NOT EXISTS.
-- - Executed as 'toolforge_migrator' (post-009 owner of table 'transactions').
-- ========================================================================

CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_agent_run_refund
ON transactions(agent_run_id)
WHERE status = 'refunded'
  AND agent_run_id IS NOT NULL;
