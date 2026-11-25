-- ========================================================================
-- ToolForge — Phase 12 Migration: AI Workflows & Tool Composition
-- Creates: workflows, workflow_steps, workflow_runs, workflow_step_runs
-- ========================================================================

-- 1. workflows table
CREATE TABLE IF NOT EXISTS workflows (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id    UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  name          TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  description   TEXT CHECK (char_length(description) <= 2000),
  is_published  BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. workflow_steps table
CREATE TABLE IF NOT EXISTS workflow_steps (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id     UUID NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
  tool_id         UUID NOT NULL REFERENCES tools(id) ON DELETE RESTRICT,
  step_order      INTEGER NOT NULL CHECK (step_order >= 1),
  label           TEXT CHECK (char_length(label) <= 120),
  input_mappings  JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workflow_id, step_order)
);

-- 3. workflow_runs table
CREATE TABLE IF NOT EXISTS workflow_runs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id   UUID NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending','running','completed','failed','partial')),
  user_inputs   JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_msg     TEXT,
  credits_total INTEGER NOT NULL DEFAULT 0,
  started_at    TIMESTAMPTZ,
  completed_at  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. workflow_step_runs table
CREATE TABLE IF NOT EXISTS workflow_step_runs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_run_id UUID NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
  workflow_step_id UUID NOT NULL REFERENCES workflow_steps(id) ON DELETE CASCADE,
  tool_run_id     UUID REFERENCES tool_runs(id) ON DELETE SET NULL,
  step_order      INTEGER NOT NULL,
  status          TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','running','completed','failed','skipped')),
  resolved_inputs JSONB NOT NULL DEFAULT '{}'::jsonb,
  output          TEXT,
  error_msg       TEXT,
  credits_charged INTEGER NOT NULL DEFAULT 0,
  started_at      TIMESTAMPTZ,
  completed_at    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Indexes for workflows
CREATE INDEX IF NOT EXISTS idx_workflows_creator     ON workflows(creator_id);
CREATE INDEX IF NOT EXISTS idx_workflows_published   ON workflows(is_published) WHERE is_published = TRUE;
CREATE INDEX IF NOT EXISTS idx_workflow_steps_wf     ON workflow_steps(workflow_id, step_order);
CREATE INDEX IF NOT EXISTS idx_workflow_runs_user    ON workflow_runs(user_id);
CREATE INDEX IF NOT EXISTS idx_workflow_runs_wf      ON workflow_runs(workflow_id);
CREATE INDEX IF NOT EXISTS idx_workflow_runs_status  ON workflow_runs(status);
CREATE INDEX IF NOT EXISTS idx_wf_step_runs_run      ON workflow_step_runs(workflow_run_id, step_order);
