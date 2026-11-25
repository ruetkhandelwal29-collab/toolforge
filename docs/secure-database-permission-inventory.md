# ToolForge — Comprehensive Database Permission Inventory & Identity Trust Analysis
## Exhaustive Audit of Backend Database Operations & Trust Boundary Investigation

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Milestone:** A — Secure Database Foundation (Task M-A.6)  
**Date:** November 24, 2026  
**Status:** ARCHITECTURAL SPECIFICATION & SECURITY INVESTIGATION  

---

## 1. Executive Summary

This document performs an exhaustive, source-level audit of every SQL query and database operation across the ToolForge backend (API routes, services, middleware, executor, and background recovery workers).

It addresses the fundamental security requirement of Task M-A.6: establishing a verifiable least-privilege permission model for `toolforge_app` without granting blanket CRUD permissions, and investigating the database identity trust problem.

### Key Finding & Architectural Decision
- **GUC Vulnerability:** Caller-writable PostgreSQL settings (`SET app.current_user_id = '...'`) cannot enforce database-level authorization. An attacker with SQL injection or a compromised API process can manipulate GUCs to impersonate any user.
- **Ledger Protection:** Granting direct `UPDATE` or `DELETE` on financial tables (`transactions`, `user_credits`) destroys auditability and allows ledger forgery.
- **Decision:** **Migration 012 is DEFERRED and documented as BLOCKED.** Table grants must not be applied until an approved Cryptographic Identity Assertion Mechanism or Procedural Database Facade is implemented.

---

## 2. Table-by-Table Operation Inventory

### 2.1 Table: `profiles`
| Component | Object | Operation | Columns Accessed | Identity Needed | Tenant Boundary | Risk Analysis | Proposed Narrowest Permission |
|---|---|---|---|---|---|---|---|
| `middleware/auth.js` | `profiles` | `SELECT` | `id, username, full_name, avatar_url, role, is_active` | Authenticated user | `WHERE id = $1` | PII leakage if unrestricted | `SELECT (id, username, full_name, avatar_url, role, is_active)` |
| `middleware/auth.js` | `profiles` | `INSERT` | `id, username, full_name, avatar_url, role` | New user | `VALUES ($1, ..., 'user')` | Privilege escalation if role can be set to admin | `INSERT (id, username, full_name, avatar_url)` with default role |
| `routes/users.js` | `profiles` | `UPDATE` | `username, full_name, avatar_url, updated_at` | Authenticated user | `WHERE id = $1` | Unauthorized profile takeover | `UPDATE (username, full_name, avatar_url, updated_at)` |
| `routes/admin.js` | `profiles` | `SELECT` | `id, username, full_name, avatar_url, role, is_active, created_at` | Admin | Filter by status / role | Unauthorized administrative data dump | Restricted to administrative view or procedure |
| `routes/admin.js` | `profiles` | `UPDATE` | `role, is_active, updated_at` | Admin | `WHERE id = $1` | **CRITICAL:** Privilege escalation if caller can update `role` | Must require explicit administrative procedure |

### 2.2 Table: `categories`
| Component | Object | Operation | Columns Accessed | Identity Needed | Tenant Boundary | Risk Analysis | Proposed Narrowest Permission |
|---|---|---|---|---|---|---|---|
| `routes/categories.js` | `categories` | `SELECT` | `id, name, slug, icon, description` | Public / Any | Catalog is global | Low risk (public metadata) | `SELECT ON categories` |

### 2.3 Table: `tools`
| Component | Object | Operation | Columns Accessed | Identity Needed | Tenant Boundary | Risk Analysis | Proposed Narrowest Permission |
|---|---|---|---|---|---|---|---|
| `routes/tools.js` | `tools` | `SELECT` | `id, creator_id, name, slug, description, tool_type, pricing_type, price_credits, input_schema, output_schema` | Public / User | `WHERE is_published = TRUE AND is_approved = TRUE` | Prompt leakage if `system_prompt` is exposed to public | `SELECT` excluding `system_prompt` for non-creators |
| `routes/tools.js` | `tools` | `INSERT` | `creator_id, category_id, name, slug, description, tool_type, pricing_type, price_credits, system_prompt, input_schema, output_schema` | Creator | `creator_id = auth.uid()` | Unauthorized tool creation | `INSERT` on creator columns |
| `routes/tools.js` | `tools` | `UPDATE` | Configuration, schemas, prompts | Creator | `WHERE id = $1 AND creator_id = $2` | Overwriting another creator's tool | `UPDATE` restricted to owner |
| `routes/tools.js` | `tools` | `DELETE` | `id` | Creator | `WHERE id = $1 AND creator_id = $2` | Deleting competitor tools | `DELETE` restricted to owner |
| `services/ToolExecutor.js` | `tools` | `UPDATE` | `run_count` | System / Executor | `WHERE id = $1` | Counter tampering | Incremental update procedure |
| `routes/admin.js` | `tools` | `UPDATE` | `is_approved, is_published` | Admin | `WHERE id = $1` | Unauthorized tool approval | Administrative procedure |

### 2.4 Table: `tool_runs`
| Component | Object | Operation | Columns Accessed | Identity Needed | Tenant Boundary | Risk Analysis | Proposed Narrowest Permission |
|---|---|---|---|---|---|---|---|
| `services/ToolExecutor.js` | `tool_runs` | `INSERT` | `tool_id, user_id, inputs, status, provider, model` | Authenticated user | `user_id = auth.uid()` | Forging execution history | `INSERT (tool_id, user_id, inputs, status, provider, model)` |
| `services/ToolExecutor.js` | `tool_runs` | `SELECT` | `*` | Execution client | `WHERE id = $1` | Cross-tenant execution inspection | `SELECT` on own runs |
| `services/ToolExecutor.js` | `tool_runs` | `UPDATE` | `status, outputs, tokens_used, duration_ms, error_msg` | Executor / System | `WHERE id = $1` | Tampering with run status or results | `UPDATE` on output fields |

### 2.5 Table: `user_credits` (CRITICAL FINANCIAL STATE)
| Component | Object | Operation | Columns Accessed | Identity Needed | Tenant Boundary | Risk Analysis | Proposed Narrowest Permission |
|---|---|---|---|---|---|---|---|
| `services/CreditService.js` | `user_credits` | `SELECT` | `balance` | Authenticated user | `WHERE user_id = $1` | Balance snooping | `SELECT (balance) WHERE user_id = auth.uid()` |
| `services/CreditService.js` | `user_credits` | `INSERT` | `user_id, balance` | System (new account) | Initial zero balance | Initial balance inflation | `INSERT (user_id, balance)` restricted |
| `services/CreditService.js` | `user_credits` | `UPDATE` | `balance = balance - $1` | System (atomic deduction) | `WHERE user_id = $2 AND balance >= $1` | **CRITICAL:** Balance theft or inflation | **NO DIRECT UPDATE.** Must use atomic procedural deduction function |
| `services/CreditService.js` | `user_credits` | `UPDATE` | `balance = balance + $1` | System (refund / top-up) | `WHERE user_id = $2` | **CRITICAL:** Counterfeiting credits | **NO DIRECT UPDATE.** Must use atomic procedural credit function |

### 2.6 Table: `transactions` (CRITICAL IMMUTABLE FINANCIAL LEDGER)
| Component | Object | Operation | Columns Accessed | Identity Needed | Tenant Boundary | Risk Analysis | Proposed Narrowest Permission |
|---|---|---|---|---|---|---|---|
| `services/CreditService.js` | `transactions` | `INSERT` | `user_id, amount, currency, status, provider_tx_id, tool_run_id, agent_run_id, description, balance_after` | System (ledger write) | `user_id = $1` | Forged transaction records | **APPEND-ONLY.** `INSERT` only; zero `UPDATE`, zero `DELETE` |
| `services/CreditService.js` | `transactions` | `SELECT` | `id, amount, currency, status, provider_tx_id, created_at, balance_after` | Authenticated user | `WHERE user_id = $1` | Financial privacy violation | `SELECT WHERE user_id = auth.uid()` |
| `services/CreditService.js` | `transactions` | `UPDATE` | **NONE** | **FORBIDDEN** | **NEVER ALLOWED** | History revision / fraud | **ZERO UPDATE PRIVILEGES** |
| `services/CreditService.js` | `transactions` | `DELETE` | **NONE** | **FORBIDDEN** | **NEVER ALLOWED** | Destruction of audit trail | **ZERO DELETE PRIVILEGES** |

### 2.7 Table: `favorites`
| Component | Object | Operation | Columns Accessed | Identity Needed | Tenant Boundary | Risk Analysis | Proposed Narrowest Permission |
|---|---|---|---|---|---|---|---|
| `routes/favorites.js` | `favorites` | `SELECT` | `id, user_id, tool_id, created_at` | Authenticated user | `WHERE user_id = $1` | Privacy violation | `SELECT WHERE user_id = auth.uid()` |
| `routes/favorites.js` | `favorites` | `INSERT` | `user_id, tool_id` | Authenticated user | `user_id = auth.uid()` | Spamming favorites | `INSERT (user_id, tool_id)` |
| `routes/favorites.js` | `favorites` | `DELETE` | `id` | Authenticated user | `WHERE user_id = $1 AND tool_id = $2` | Unfavoriting other users' tools | `DELETE WHERE user_id = auth.uid()` |

### 2.8 Table: `reviews`
| Component | Object | Operation | Columns Accessed | Identity Needed | Tenant Boundary | Risk Analysis | Proposed Narrowest Permission |
|---|---|---|---|---|---|---|---|
| `routes/reviews.js` | `reviews` | `SELECT` | `id, user_id, tool_id, rating, comment, created_at` | Public | Associated with published tools | Low risk | `SELECT` |
| `routes/reviews.js` | `reviews` | `INSERT` | `user_id, tool_id, rating, comment` | Authenticated user | `user_id = auth.uid()` | Review spoofing | `INSERT` with constraint checks |
| `routes/reviews.js` | `reviews` | `DELETE` | `id` | Author or Admin | `WHERE user_id = auth.uid()` | Censoring negative reviews | `DELETE WHERE user_id = auth.uid()` |

### 2.9 Tables: `workflows`, `workflow_steps`, `workflow_runs`, `workflow_step_runs`
- Operations follow identical patterns to `tools` and `tool_runs`:
  - `workflows` / `workflow_steps`: CRUD restricted to creator.
  - `workflow_runs` / `workflow_step_runs`: Execution records created by user, updated by orchestrator.

### 2.10 Tables: `agents`, `agent_capabilities`, `agent_runs`, `agent_run_steps`
- Operations follow identical patterns:
  - `agents`: CRUD restricted to creator.
  - `agent_runs`: Created by user, state updated by planner/executor.
  - `agent_run_refund_uniqueness`: Protected by Migration 010.

### 2.11 Table: `creator_applications`
| Component | Object | Operation | Columns Accessed | Identity Needed | Tenant Boundary | Risk Analysis | Proposed Narrowest Permission |
|---|---|---|---|---|---|---|---|
| `routes/creators.js` | `creator_applications` | `INSERT` | `user_id, portfolio_url, bio, status` | Authenticated user | `user_id = auth.uid()` | Spoofed applications | `INSERT (user_id, portfolio_url, bio, status)` |
| `routes/creators.js` | `creator_applications` | `SELECT` | `id, status, created_at` | Authenticated user | `WHERE user_id = auth.uid()` | Status snooping | `SELECT WHERE user_id = auth.uid()` |
| `routes/admin.js` | `creator_applications` | `UPDATE` | `status, reviewer_id, reviewed_at` | Admin | Administrative queue | Unauthorized self-approval | Admin procedure |

### 2.12 Table: `audit_logs` (IMMUTABLE ADMINISTRATIVE RECORD)
| Component | Object | Operation | Columns Accessed | Identity Needed | Tenant Boundary | Risk Analysis | Proposed Narrowest Permission |
|---|---|---|---|---|---|---|---|
| `routes/admin.js` | `audit_logs` | `INSERT` | `admin_id, action, target_type, target_id, details` | Admin | System audit trail | Forging admin actions | `INSERT` only |
| `routes/admin.js` | `audit_logs` | `SELECT` | `*` | Admin | Administrative review | Privacy violation | `SELECT` restricted to admin |
| `routes/admin.js` | `audit_logs` | `UPDATE` / `DELETE` | **NONE** | **FORBIDDEN** | **NEVER ALLOWED** | Tampering with forensic logs | **ZERO UPDATE / DELETE** |

### 2.13 Table: `idempotency_keys`
| Component | Object | Operation | Columns Accessed | Identity Needed | Tenant Boundary | Risk Analysis | Proposed Narrowest Permission |
|---|---|---|---|---|---|---|---|
| `middleware/idempotency.js` | `idempotency_keys` | `INSERT`, `SELECT`, `UPDATE` | `key, user_id, route, request_hash, status, response_body, expires_at` | Authenticated request | `WHERE user_id = auth.uid()` | Replay attacks / payload corruption | Scoped to active request key |

### 2.14 Table: `schema_migrations`
| Component | Object | Operation | Columns Accessed | Identity Needed | Tenant Boundary | Risk Analysis | Proposed Narrowest Permission |
|---|---|---|---|---|---|---|---|
| `scripts/migrate.js` | `schema_migrations` | `SELECT`, `INSERT` | `name, applied_at, checksum` | `toolforge_migrator` | Database lifecycle | Falsifying migration history | **ZERO ACCESS FOR `toolforge_app`** |

---

## 3. The Identity Trust Problem & Threat Modeling

### 3.1 The Inherent Flaw in Caller-Writable GUCs
A common pattern in multi-tenant PostgreSQL systems is setting custom configuration parameters:
```sql
SET app.current_user_id = 'user-uuid';
SET app.is_admin = 'false';
```
And defining RLS policies:
```sql
CREATE POLICY user_isolation_policy ON user_credits
  USING (user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);
```

#### Why This Fails Closed Under Threat Modeling:
1. **Client Control:** Any SQL client connected as `toolforge_app` can execute `SET` or `set_config()`.
2. **SQL Injection Vulnerability:** If any endpoint in the API has a SQL injection defect, the adversary can execute:
   ```sql
   '; SET app.current_user_id = 'victim-uuid'; SELECT balance FROM user_credits WHERE '1'='1
   ```
3. **Privilege Escalation:** An attacker can execute:
   ```sql
   '; SET app.is_admin = 'true'; UPDATE profiles SET role = 'admin' WHERE id = 'attacker-uuid'; --
   ```
4. **No Database Proof:** PostgreSQL has no cryptographic or session proof that the GUC value actually originated from a verified Supabase Auth JWT. The database simply trusts whatever string the client sent.

---

## 4. Architectural Alternatives for Least-Privilege Trust

### Option A: Procedural Routine Facade (`SECURITY DEFINER` API)
Instead of granting table-level `SELECT`, `INSERT`, `UPDATE`, `DELETE` to `toolforge_app`:
1. Tables remain strictly default-deny with zero client CRUD grants.
2. `toolforge_migrator` defines specialized stored functions in schema `public`:
   - `toolforge_deduct_credits(p_user_id uuid, p_amount int, p_idempotency_key text)`
   - `toolforge_record_refund(p_run_id uuid, p_amount int)`
   - `toolforge_create_tool(...)`
3. Functions validate constraints, verify transaction atomicity, and maintain append-only audit logs.
4. `toolforge_app` is granted `EXECUTE` only on these routines.

### Option B: Cryptographic Identity Assertion (HMAC-Signed Claims)
1. The API generates an ephemeral token signed with `INTERNAL_RPC_SECRET` containing `(user_id, role, expiry)`.
2. PostgreSQL verifies the signature using `pgcrypto.hmac(token, secret)` before accepting `user_id`.
3. If the signature is invalid or expired, all queries fail closed.

---

## 5. Decision & Blocker Declaration

**Decision on Migration 012:**
- Migration 012 will **NOT** be created as a blanket table grant.
- Application table grants are **DEFERRED** until either Option A (Procedural Routine Facade) or Option B (Cryptographic Assertion) is reviewed and approved by the project architect.
- This preserves the absolute integrity of financial ledgers and prevents premature exposure of the database foundation.
