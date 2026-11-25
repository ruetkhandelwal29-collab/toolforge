# ToolForge — Master Database Role Matrix
## Specification of 8 ToolForge Roles Provisioned by Migration 009

**Project:** ToolForge — Enterprise AI Marketplace & Runtime  
**Workspace:** `C:\Users\ruetk\OneDrive\Desktop\Ai-SaaS`  
**Milestone:** A — Secure Database Foundation (Batch 2)  
**Date:** November 24, 2026  
**Status:** ARCHITECTURAL SPECIFICATION  

---

## 1. Overview

Migration `009_bootstrap_roles_and_transfer_ownership.sql` established a least-privilege, multi-role security architecture inside PostgreSQL to replace monolithic `postgres` / `service_role` execution. 

This document defines the definitive role matrix for all 8 ToolForge roles, their login attributes, schema authorizations, privilege boundaries, and operational constraints.

---

## 2. Master Role Specification Table

| Role Identifier | Login? | Password Lifecycle | Allowed Schemas | Object Ownership | Primary Execution Scope | Membership Restrictions |
|---|---|---|---|---|---|---|
| **`toolforge_migrator`** | `YES` | Provisioned out-of-band via `provision-credentials.js` | `public`, `audit`, `security`, `execution`, `analytics` | **Owner of all 22 public tables, 3 sequences, and `schema_migrations`** | DDL migrations (010+), schema management, default ACL configuration. | `NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`, `NOINHERIT` |
| **`toolforge_app`** | `YES` | Provisioned out-of-band via `provision-credentials.js` | `public` (restricted) | None (zero object ownership) | API Gateway runtime queries (CRUD operations authorized via least-privilege policy). | `NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`, `NOINHERIT` |
| **`toolforge_executor`** | `YES` | Provisioned out-of-band (future phase) | `public` (restricted), `execution` | None (zero object ownership) | Isolated Python/AI sandbox runtime. Status updates on runs only. | `NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`, `NOINHERIT` |
| **`toolforge_signer`** | `NOLOGIN` | N/A (Group role / Internal) | `security` | None | Cryptographic signing authority for tool payloads and execution tokens. | `NOSUPERUSER`, `NOCREATEROLE` |
| **`toolforge_recovery`** | `YES` | Provisioned out-of-band (future phase) | `public` (restricted), `audit` | None | Background daemon for stale execution detection and automated refund reconciliation. | `NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`, `NOINHERIT` |
| **`toolforge_admin`** | `YES` | Provisioned out-of-band (restricted to SecOps) | All schemas | None | Emergency administrative queries, moderation review, audit log inspection. | `NOSUPERUSER`, `NOCREATEROLE` |
| **`toolforge_readonly`** | `YES` | Provisioned out-of-band (read-only reporting) | `public`, `analytics` | None | Read-only analytics, BI reporting, and metrics aggregation. | `NOSUPERUSER`, `NOCREATEROLE`, `NOINHERIT` |
| **`toolforge_monitor`** | `YES` | Provisioned out-of-band (health check probe) | None (connect only) | None | Zero table access. Runs `SELECT 1` for container and health probes. | `NOSUPERUSER`, `NOCREATEROLE`, `NOINHERIT` |

---

## 3. Detailed Role Profiles

### 3.1 `toolforge_migrator` (Schema DDL & Lifecycle Owner)
- **Role Purpose:** Dedicated deployment identity that owns all database objects in `public` and executes future schema migrations (`010_agent_run_refund_uniqueness.sql`, `011_toolforge_migrator_default_privileges.sql`, etc.).
- **Login Attribute:** `LOGIN`.
- **Initial Migration 009 State:** `PASSWORD NULL`.
- **Credential Provisioning:** Authenticated over direct port 5432 using `TOOLFORGE_MIGRATOR_DATABASE_URL` after passwords are assigned via `provision-credentials.js`.
- **Ownership:** Transferred ownership of all 22 public tables, 3 sequences (`categories_id_seq`, `favorites_id_seq`, `user_credits_id_seq`), and `public.schema_migrations`.
- **Default Privileges:** Migration 011 revoked all default privileges for `toolforge_migrator` on tables, sequences, and routines from `anon`, `authenticated`, and `PUBLIC`. All new objects created by `toolforge_migrator` fail closed.
- **Constraints:** Cannot create roles, cannot create databases, cannot access postgres superuser capabilities.

### 3.2 `toolforge_app` (API Gateway Runtime Identity)
- **Role Purpose:** Dedicated database connection identity used exclusively by the Express API backend (`backend/src/config/database.js`) via `DATABASE_APP_URL`.
- **Login Attribute:** `LOGIN`.
- **Initial Migration 009 State:** `PASSWORD NULL`.
- **Credential Provisioning:** Authenticated over direct port 5432 using `DATABASE_APP_URL`.
- **Ownership:** Owns zero tables, zero views, and zero sequences.
- **Privilege Boundary:**
  - Zero DDL privileges (`CREATE`, `DROP`, `ALTER`).
  - Zero access to `public.schema_migrations`.
  - Zero direct `DELETE` or `UPDATE` access to `transactions` (ledger is strictly append-only).
  - Zero direct update access to `profiles.role` or `profiles.is_active` (preventing unauthorized privilege escalation).
  - Access to `user_credits` must be mediated through atomic conditional statements or database routines.

### 3.3 `toolforge_executor` (Isolated Sandbox Identity)
- **Role Purpose:** Used by the child/daemon process executing AI tool runs and agents (`backend/src/executor/`).
- **Privilege Boundary:**
  - Cannot read user financial balances or creator revenue.
  - Cannot modify tool configurations or user profiles.
  - Restricted to updating execution status (`tool_runs.status`, `agent_runs.status`) and writing output payloads.

### 3.4 `toolforge_recovery` (Stale Execution & Refund Daemon)
- **Role Purpose:** Used by background recovery workers to detect abandoned or timed-out tool and agent executions and issue compensatory balance refunds.
- **Privilege Boundary:**
  - Authorized to read and update `tool_runs` / `agent_runs` where status is `running` and heartbeat is stale.
  - Authorized to issue refund transactions via atomic credit restoration.

### 3.5 `toolforge_monitor` (Zero-Privilege Health Prober)
- **Role Purpose:** Health check endpoint probe (`/health/db`).
- **Privilege Boundary:**
  - Zero `SELECT`, `INSERT`, `UPDATE`, or `DELETE` on any application table.
  - Only authorized to execute `SELECT 1` to verify TCP socket connectivity and PostgreSQL responsiveness.

---

## 4. Privilege Boundary Rules & Safety Invariants

1. **No Superuser Operations:** None of the 8 ToolForge roles possess `SUPERUSER`.
2. **No Role Creation:** None of the roles possess `CREATEROLE`.
3. **No Database Creation:** None of the roles possess `CREATEDB`.
4. **No Privilege Inheritance:** Application and migrator roles are defined with `NOINHERIT` to prevent accidental grant propagation through role nesting.
5. **Session Identity Invariance:** All client connections enforce `session_user === current_user`.
6. **No Client Role Switching:** The `SET ROLE` command cannot be used as an authentication substitute because Migration 009 revoked role memberships between `postgres` and ToolForge roles.
