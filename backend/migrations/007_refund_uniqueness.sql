-- ========================================================================
-- ToolForge — Phase 15D.3 Migration: Refund Uniqueness & Transaction Integrity
-- Enforces at the database storage level that a tool_run can be refunded at most once.
-- NOTE: Do not apply to hosted database without explicit operator approval.
-- ========================================================================

CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_tool_run_refund
  ON transactions(tool_run_id)
  WHERE status = 'refunded' AND tool_run_id IS NOT NULL;
