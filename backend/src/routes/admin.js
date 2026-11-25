import { Router } from 'express'
import { requireAuth } from '../middleware/auth.js'
import { requireRole } from '../middleware/requireRole.js'
import { query, getClient } from '../config/database.js'

const router = Router()
router.use(requireAuth, requireRole('admin'))

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function recordAuditLog(adminId, action, targetType, targetId, details = {}) {
  try {
    await query(
      `INSERT INTO audit_logs (admin_id, action, target_type, target_id, details)
       VALUES ($1, $2, $3, $4, $5)`,
      [adminId, action, targetType, String(targetId), JSON.stringify(details)]
    )
  } catch (err) {
    console.error('Failed to record audit log:', err)
  }
}

// ── 1. Admin Platform Overview Metrics ─────────────────────────────
router.get('/stats', async (req, res, next) => {
  try {
    const [
      usersRes,
      creatorsRes,
      allToolsRes,
      publishedToolsRes,
      approvedToolsRes,
      pendingToolsRes,
      pendingAgentsRes,
      pendingCreatorAppsRes,
      runsRes,
      reportsRes
    ] = await Promise.all([
      query('SELECT COUNT(*) FROM profiles'),
      query("SELECT COUNT(*) FROM profiles WHERE role = 'creator'"),
      query('SELECT COUNT(*) FROM tools'),
      query('SELECT COUNT(*) FROM tools WHERE is_published = TRUE'),
      query('SELECT COUNT(*) FROM tools WHERE is_approved = TRUE'),
      query('SELECT COUNT(*) FROM tools WHERE is_published = TRUE AND is_approved = FALSE'),
      query('SELECT COUNT(*) FROM agents WHERE is_published = TRUE AND is_approved = FALSE'),
      query("SELECT COUNT(*) FROM creator_applications WHERE status = 'pending'"),
      query("SELECT COUNT(*) FROM tool_runs WHERE status = 'completed'"),
      query("SELECT COUNT(*) FROM reports WHERE status IN ('pending', 'open')")
    ])

    res.json({
      total_users: Number(usersRes.rows[0].count),
      total_creators: Number(creatorsRes.rows[0].count),
      total_tools: Number(allToolsRes.rows[0].count),
      published_tools: Number(publishedToolsRes.rows[0].count),
      approved_tools: Number(approvedToolsRes.rows[0].count),
      pending_tools: Number(pendingToolsRes.rows[0].count),
      pending_agents: Number(pendingAgentsRes.rows[0].count),
      pending_creator_applications: Number(pendingCreatorAppsRes.rows[0].count),
      total_runs: Number(runsRes.rows[0].count),
      open_reports: Number(reportsRes.rows[0].count),
    })
  } catch (err) { next(err) }
})

// ── 2. Tools Management & Moderation Queue ─────────────────────────
router.get('/tools', async (req, res, next) => {
  try {
    const { status, q, limit = 50, offset = 0 } = req.query
    const conditions = []
    const params = []

    if (status === 'pending') {
      conditions.push('t.is_published = TRUE AND t.is_approved = FALSE')
    } else if (status === 'approved') {
      conditions.push('t.is_approved = TRUE')
    } else if (status === 'rejected') {
      conditions.push('t.is_approved = FALSE AND t.is_published = FALSE')
    } else if (status === 'draft') {
      conditions.push('t.is_published = FALSE')
    }

    if (q) {
      params.push(`%${q}%`)
      conditions.push(`(t.name ILIKE $${params.length} OR t.description ILIKE $${params.length})`)
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    params.push(Number(limit))
    params.push(Number(offset))

    const sql = `
      SELECT t.id, t.name, t.slug, t.description, t.tool_type, t.pricing_type,
             t.price_per_run, t.credits_per_run, t.run_count, t.avg_rating,
             t.review_count, t.is_published, t.is_approved, t.created_at, t.updated_at,
             json_build_object('id', c.id, 'name', c.name) AS category,
             json_build_object('id', p.id, 'username', p.username, 'full_name', p.full_name) AS creator,
             (SELECT COUNT(*) FROM reports r WHERE r.target_id = t.id::text AND r.status IN ('pending', 'open')) AS pending_reports_count
      FROM tools t
      LEFT JOIN categories c ON c.id = t.category_id
      LEFT JOIN profiles p ON p.id = t.creator_id
      ${where}
      ORDER BY t.created_at DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `

    const countSql = `SELECT COUNT(*) FROM tools t ${where}`
    const countParams = params.slice(0, -2)

    const [toolsRes, countRes] = await Promise.all([
      query(sql, params),
      query(countSql, countParams)
    ])

    res.json({
      tools: toolsRes.rows,
      total: Number(countRes.rows[0].count)
    })
  } catch (err) { next(err) }
})

// Legacy pending endpoint for compatibility
router.get('/tools/pending', async (req, res, next) => {
  try {
    const result = await query(
      `SELECT t.id, t.name, t.description, t.tool_type, t.is_published, t.is_approved, t.created_at,
              json_build_object('id', p.id, 'username', p.username) AS creator
       FROM tools t JOIN profiles p ON p.id = t.creator_id
       WHERE t.is_published = TRUE AND t.is_approved = FALSE
       ORDER BY t.created_at ASC`
    )
    res.json({ tools: result.rows })
  } catch (err) { next(err) }
})

router.patch('/tools/:id/approve', async (req, res, next) => {
  try {
    const { id } = req.params
    if (!UUID_REGEX.test(id)) return res.status(404).json({ error: 'Tool not found' })

    const result = await query(
      `UPDATE tools SET is_approved = TRUE, is_published = TRUE, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [id]
    )
    if (result.rows.length === 0) return res.status(404).json({ error: 'Tool not found' })

    await recordAuditLog(req.user.id, 'tool.approve', 'tool', id, { name: result.rows[0].name })
    res.json({ tool: result.rows[0], message: 'Tool approved' })
  } catch (err) { next(err) }
})

router.patch('/tools/:id/reject', async (req, res, next) => {
  try {
    const { id } = req.params
    if (!UUID_REGEX.test(id)) return res.status(404).json({ error: 'Tool not found' })

    const result = await query(
      `UPDATE tools SET is_approved = FALSE, is_published = FALSE, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [id]
    )
    if (result.rows.length === 0) return res.status(404).json({ error: 'Tool not found' })

    await recordAuditLog(req.user.id, 'tool.reject', 'tool', id, { name: result.rows[0].name })
    res.json({ tool: result.rows[0], message: 'Tool rejected' })
  } catch (err) { next(err) }
})

router.patch('/tools/:id/suspend', async (req, res, next) => {
  try {
    const { id } = req.params
    if (!UUID_REGEX.test(id)) return res.status(404).json({ error: 'Tool not found' })

    const result = await query(
      `UPDATE tools SET is_approved = FALSE, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [id]
    )
    if (result.rows.length === 0) return res.status(404).json({ error: 'Tool not found' })

    await recordAuditLog(req.user.id, 'tool.suspend', 'tool', id, { name: result.rows[0].name })
    res.json({ tool: result.rows[0], message: 'Tool suspended' })
  } catch (err) { next(err) }
})

// ── 3. Reports Management ──────────────────────────────────────────
router.get('/reports', async (req, res, next) => {
  try {
    const { status, limit = 50, offset = 0 } = req.query
    const conditions = []
    const params = []

    if (status && status !== 'all') {
      if (status === 'pending' || status === 'open') {
        conditions.push(`r.status IN ('pending', 'open')`)
      } else {
        params.push(status)
        conditions.push(`r.status = $${params.length}`)
      }
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    params.push(Number(limit))
    params.push(Number(offset))

    const sql = `
      SELECT r.id, r.reporter_id, r.target_type, r.target_id, r.reason, r.details,
             r.status, r.resolution_notes, r.resolved_at, r.created_at, r.updated_at,
             json_build_object('id', rep.id, 'username', rep.username, 'full_name', rep.full_name) AS reporter,
             json_build_object('id', res_p.id, 'username', res_p.username) AS resolver,
             json_build_object('id', t.id, 'name', t.name, 'slug', t.slug, 'is_published', t.is_published, 'is_approved', t.is_approved) AS tool
      FROM reports r
      LEFT JOIN profiles rep ON rep.id = r.reporter_id
      LEFT JOIN profiles res_p ON res_p.id = r.resolved_by
      LEFT JOIN tools t ON t.id::text = r.target_id
      ${where}
      ORDER BY r.created_at DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `

    const countSql = `SELECT COUNT(*) FROM reports r ${where}`
    const countParams = params.slice(0, -2)

    const [reportsRes, countRes] = await Promise.all([
      query(sql, params),
      query(countSql, countParams)
    ])

    res.json({
      reports: reportsRes.rows,
      total: Number(countRes.rows[0].count)
    })
  } catch (err) { next(err) }
})

router.patch('/reports/:id', async (req, res, next) => {
  try {
    const { id } = req.params
    if (!UUID_REGEX.test(id)) return res.status(404).json({ error: 'Report not found' })

    const { status, resolution_notes } = req.body

    if (!['resolved', 'dismissed'].includes(status)) {
      return res.status(422).json({ error: 'Status must be resolved or dismissed' })
    }

    const result = await query(
      `UPDATE reports
       SET status = $1, resolution_notes = $2, resolved_by = $3, resolved_at = NOW(), updated_at = NOW()
       WHERE id = $4
       RETURNING *`,
      [status, resolution_notes ? String(resolution_notes).trim() : null, req.user.id, id]
    )

    if (result.rows.length === 0) return res.status(404).json({ error: 'Report not found' })

    await recordAuditLog(req.user.id, `report.${status}`, 'report', id, {
      resolution_notes,
      target_id: result.rows[0].target_id,
      target_type: result.rows[0].target_type
    })

    res.json({ report: result.rows[0], message: `Report marked as ${status}` })
  } catch (err) { next(err) }
})

// ── 4. User & Creator Management ───────────────────────────────────
router.get('/users', async (req, res, next) => {
  try {
    const { q, role, status, limit = 50, offset = 0 } = req.query
    const conditions = []
    const params = []

    if (q) {
      params.push(`%${q}%`)
      conditions.push(`(p.username ILIKE $${params.length} OR p.full_name ILIKE $${params.length})`)
    }

    if (role && role !== 'all') {
      params.push(role)
      conditions.push(`p.role = $${params.length}`)
    }

    if (status === 'active') {
      conditions.push('p.is_active = TRUE')
    } else if (status === 'suspended') {
      conditions.push('p.is_active = FALSE')
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    params.push(Number(limit))
    params.push(Number(offset))

    const sql = `
      SELECT p.id, p.username, p.full_name, p.avatar_url, p.role, p.is_active, p.created_at, p.updated_at,
             COALESCE(c.balance, 0) AS credit_balance,
             COALESCE(tc.tool_count, 0) AS tool_count,
             COALESCE(rc.run_count, 0) AS run_count
      FROM profiles p
      LEFT JOIN user_credits c ON c.user_id = p.id
      LEFT JOIN (SELECT creator_id, COUNT(*) AS tool_count FROM tools GROUP BY creator_id) tc ON tc.creator_id = p.id
      LEFT JOIN (SELECT user_id, COUNT(*) AS run_count FROM tool_runs GROUP BY user_id) rc ON rc.user_id = p.id
      ${where}
      ORDER BY p.created_at DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `

    const countSql = `SELECT COUNT(*) FROM profiles p ${where}`
    const countParams = params.slice(0, -2)

    const [usersRes, countRes] = await Promise.all([
      query(sql, params),
      query(countSql, countParams)
    ])

    res.json({
      users: usersRes.rows.map(u => ({
        ...u,
        credit_balance: Number(u.credit_balance || 0),
        tool_count: Number(u.tool_count || 0),
        run_count: Number(u.run_count || 0),
      })),
      total: Number(countRes.rows[0].count)
    })
  } catch (err) { next(err) }
})

router.patch('/users/:id', async (req, res, next) => {
  try {
    const { id } = req.params
    if (!UUID_REGEX.test(id)) return res.status(404).json({ error: 'User not found' })

    const { role, is_active } = req.body

    const userCheck = await query('SELECT id, username, role, is_active FROM profiles WHERE id = $1', [id])
    if (userCheck.rows.length === 0) return res.status(404).json({ error: 'User not found' })

    // Security guard: Admin cannot suspend their own account
    if (id === req.user.id && is_active === false) {
      return res.status(400).json({ error: 'You cannot suspend your own admin account' })
    }

    // Security guard: Admin cannot demote their own account
    if (id === req.user.id && role && role !== 'admin') {
      return res.status(400).json({ error: 'You cannot demote your own admin account' })
    }

    // Security guard: Prevent accidental lockout of the last active administrator
    const isTargetAdmin = userCheck.rows[0].role === 'admin'
    const isRemovingAdminStatus = (role !== undefined && role !== 'admin') || is_active === false
    if (isTargetAdmin && isRemovingAdminStatus) {
      const activeAdminsRes = await query(
        "SELECT COUNT(*) FROM profiles WHERE role = 'admin' AND is_active = TRUE"
      )
      const activeCount = Number(activeAdminsRes.rows[0]?.count || 0)
      if (activeCount <= 1) {
        return res.status(400).json({ error: 'Cannot demote or suspend the last active administrator' })
      }
    }

    if (role && !['user', 'creator', 'admin'].includes(role)) {
      return res.status(422).json({ error: 'Invalid role. Must be user, creator, or admin' })
    }

    if (is_active !== undefined && typeof is_active !== 'boolean') {
      return res.status(422).json({ error: 'is_active must be a boolean' })
    }

    const setClauses = []
    const params = []

    if (role !== undefined) {
      params.push(role)
      setClauses.push(`role = $${params.length}`)
    }

    if (is_active !== undefined) {
      params.push(is_active)
      setClauses.push(`is_active = $${params.length}`)
    }

    if (setClauses.length === 0) {
      return res.status(400).json({ error: 'No fields to update' })
    }

    setClauses.push(`updated_at = NOW()`)
    params.push(id)

    const result = await query(
      `UPDATE profiles SET ${setClauses.join(', ')} WHERE id = $${params.length} RETURNING id, username, full_name, role, is_active, created_at, updated_at`,
      params
    )

    // Audit logging for role or status changes
    if (role !== undefined && role !== userCheck.rows[0].role) {
      await recordAuditLog(req.user.id, 'user.role_change', 'user', id, {
        target_username: userCheck.rows[0].username,
        old_role: userCheck.rows[0].role,
        new_role: role
      })
    }
    if (is_active !== undefined && is_active !== userCheck.rows[0].is_active) {
      await recordAuditLog(req.user.id, is_active ? 'user.activate' : 'user.suspend', 'user', id, {
        target_username: userCheck.rows[0].username
      })
    }

    res.json({ user: result.rows[0], message: 'User updated successfully' })
  } catch (err) { next(err) }
})

// ── 5. Moderation Audit Trail ──────────────────────────────────────
router.get('/audit-logs', async (req, res, next) => {
  try {
    const { limit = 50, offset = 0 } = req.query
    const result = await query(
      `SELECT al.id, al.action, al.target_type, al.target_id, al.details, al.created_at,
              json_build_object('id', p.id, 'username', p.username) AS admin
       FROM audit_logs al
       LEFT JOIN profiles p ON p.id = al.admin_id
       ORDER BY al.created_at DESC
       LIMIT $1 OFFSET $2`,
      [Number(limit), Number(offset)]
    )
    const count = await query('SELECT COUNT(*) FROM audit_logs')
    res.json({ logs: result.rows, total: Number(count.rows[0].count) })
  } catch (err) { next(err) }
})

// ── 6. Creator Applications Moderation ─────────────────────────────
router.get('/creators/applications', async (req, res, next) => {
  try {
    const { status = 'all', limit = 50, offset = 0 } = req.query
    const conditions = []
    const params = []

    if (status && status !== 'all') {
      params.push(status)
      conditions.push(`ca.status = $${params.length}`)
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    params.push(Number(limit))
    const limitIdx = params.length
    params.push(Number(offset))
    const offsetIdx = params.length

    const sql = `
      SELECT ca.*,
             json_build_object('id', p.id, 'username', p.username, 'full_name', p.full_name, 'avatar_url', p.avatar_url, 'role', p.role) AS applicant,
             json_build_object('id', rev.id, 'username', rev.username) AS reviewer
      FROM creator_applications ca
      JOIN profiles p ON p.id = ca.user_id
      LEFT JOIN profiles rev ON rev.id = ca.reviewed_by
      ${where}
      ORDER BY ca.created_at DESC
      LIMIT $${limitIdx} OFFSET $${offsetIdx}
    `
    const countSql = `SELECT COUNT(*) FROM creator_applications ca ${where}`
    const countParams = params.slice(0, -2)

    const [appsRes, countRes] = await Promise.all([
      query(sql, params),
      query(countSql, countParams)
    ])

    res.json({
      applications: appsRes.rows,
      total: Number(countRes.rows[0].count)
    })
  } catch (err) { next(err) }
})

router.patch('/creators/applications/:id/approve', async (req, res, next) => {
  const client = await getClient()
  try {
    const { id } = req.params
    if (!UUID_REGEX.test(id)) return res.status(404).json({ error: 'Application not found' })

    const appCheck = await client.query('SELECT * FROM creator_applications WHERE id = $1', [id])
    if (appCheck.rows.length === 0) return res.status(404).json({ error: 'Application not found' })

    const app = appCheck.rows[0]
    // Self-approval guard
    if (app.user_id === req.user.id) {
      return res.status(403).json({ error: 'Administrators cannot approve their own creator application.' })
    }

    await client.query('BEGIN')
    const updatedAppRes = await client.query(
      `UPDATE creator_applications
       SET status = 'approved', reviewed_by = $1, reviewed_at = NOW(), updated_at = NOW()
       WHERE id = $2
       RETURNING *`,
      [req.user.id, id]
    )

    await client.query(
      `UPDATE profiles SET role = 'creator', updated_at = NOW() WHERE id = $1`,
      [app.user_id]
    )
    await client.query('COMMIT')

    await recordAuditLog(req.user.id, 'creator.approve', 'creator_application', id, {
      applicant_id: app.user_id
    })

    res.json({ application: updatedAppRes.rows[0], message: 'Creator application approved successfully.' })
  } catch (err) {
    await client.query('ROLLBACK')
    next(err)
  } finally {
    client.release()
  }
})

router.patch('/creators/applications/:id/reject', async (req, res, next) => {
  try {
    const { id } = req.params
    if (!UUID_REGEX.test(id)) return res.status(404).json({ error: 'Application not found' })

    const appCheck = await query('SELECT * FROM creator_applications WHERE id = $1', [id])
    if (appCheck.rows.length === 0) return res.status(404).json({ error: 'Application not found' })

    const notes = req.body?.admin_notes ? String(req.body.admin_notes).trim().slice(0, 1000) : 'Rejected by administrator'

    const result = await query(
      `UPDATE creator_applications
       SET status = 'rejected', admin_notes = $1, reviewed_by = $2, reviewed_at = NOW(), updated_at = NOW()
       WHERE id = $3
       RETURNING *`,
      [notes, req.user.id, id]
    )

    await recordAuditLog(req.user.id, 'creator.reject', 'creator_application', id, {
      applicant_id: appCheck.rows[0].user_id,
      notes
    })

    res.json({ application: result.rows[0], message: 'Creator application rejected.' })
  } catch (err) { next(err) }
})

// ── 7. Agent Moderation Queue ───────────────────────────────────────
router.get('/agents', async (req, res, next) => {
  try {
    const { status, q, limit = 50, offset = 0 } = req.query
    const conditions = []
    const params = []

    if (status === 'pending') {
      conditions.push('a.is_published = TRUE AND a.is_approved = FALSE')
    } else if (status === 'approved') {
      conditions.push('a.is_approved = TRUE')
    } else if (status === 'rejected') {
      conditions.push("a.status = 'rejected'")
    } else if (status === 'draft') {
      conditions.push('a.is_published = FALSE')
    }

    if (q) {
      params.push(`%${q}%`)
      conditions.push(`(a.name ILIKE $${params.length} OR a.description ILIKE $${params.length})`)
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    params.push(Number(limit))
    const limitIdx = params.length
    params.push(Number(offset))
    const offsetIdx = params.length

    const sql = `
      SELECT a.id, a.name, a.slug, a.description, a.pricing_type, a.credits_per_run,
             a.max_steps, a.max_budget_credits, a.run_count, a.is_published, a.is_approved,
             a.status, a.rejection_reason, a.created_at, a.updated_at,
             json_build_object('id', p.id, 'username', p.username, 'full_name', p.full_name) AS creator,
             COALESCE(COUNT(ac.id), 0)::int AS capabilities_count
      FROM agents a
      JOIN profiles p ON p.id = a.creator_id
      LEFT JOIN agent_capabilities ac ON ac.agent_id = a.id AND ac.is_enabled = TRUE
      ${where}
      GROUP BY a.id, p.id
      ORDER BY a.created_at DESC
      LIMIT $${limitIdx} OFFSET $${offsetIdx}
    `

    const countSql = `SELECT COUNT(*) FROM agents a ${where}`
    const countParams = params.slice(0, -2)

    const [agentsRes, countRes] = await Promise.all([
      query(sql, params),
      query(countSql, countParams)
    ])

    res.json({
      agents: agentsRes.rows,
      total: Number(countRes.rows[0].count)
    })
  } catch (err) { next(err) }
})

router.get('/agents/:id', async (req, res, next) => {
  try {
    const { id } = req.params
    if (!UUID_REGEX.test(id)) return res.status(404).json({ error: 'Agent not found' })

    const agentRes = await query(
      `SELECT a.*,
              json_build_object('id', p.id, 'username', p.username, 'full_name', p.full_name, 'avatar_url', p.avatar_url) AS creator
       FROM agents a
       JOIN profiles p ON p.id = a.creator_id
       WHERE a.id = $1`,
      [id]
    )
    if (agentRes.rows.length === 0) return res.status(404).json({ error: 'Agent not found' })

    const agent = agentRes.rows[0]

    // Load full capabilities with tool/workflow details for admin review
    const capRes = await query(
      `SELECT ac.*,
              t.name AS tool_name, t.slug AS tool_slug, t.description AS tool_description,
              t.pricing_type AS tool_pricing_type, t.credits_per_run AS tool_credits_per_run,
              t.input_schema AS tool_input_schema,
              w.name AS workflow_name, w.description AS workflow_description
       FROM agent_capabilities ac
       LEFT JOIN tools t ON t.id = ac.tool_id
       LEFT JOIN workflows w ON w.id = ac.workflow_id
       WHERE ac.agent_id = $1
       ORDER BY ac.created_at ASC`,
      [agent.id]
    )

    agent.capabilities = capRes.rows
    res.json({ agent })
  } catch (err) { next(err) }
})

router.patch('/agents/:id/approve', async (req, res, next) => {
  try {
    const { id } = req.params
    if (!UUID_REGEX.test(id)) return res.status(404).json({ error: 'Agent not found' })

    const checkRes = await query('SELECT * FROM agents WHERE id = $1', [id])
    if (checkRes.rows.length === 0) return res.status(404).json({ error: 'Agent not found' })

    const agent = checkRes.rows[0]

    // Creator cannot approve their own agent
    if (agent.creator_id === req.user.id) {
      return res.status(403).json({ error: 'Creators cannot approve their own agents. Another administrator must review this agent.' })
    }

    // Must have at least 1 enabled capability
    const capCountRes = await query(
      'SELECT COUNT(*)::int AS count FROM agent_capabilities WHERE agent_id = $1 AND is_enabled = TRUE',
      [id]
    )
    if (capCountRes.rows[0].count === 0) {
      return res.status(400).json({ error: 'Cannot approve agent: agent has no enabled capabilities.' })
    }

    const result = await query(
      `UPDATE agents
       SET is_approved = TRUE,
           is_published = TRUE,
           status = 'published',
           rejection_reason = NULL,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id]
    )

    await recordAuditLog(req.user.id, 'agent.approve', 'agent', id, {
      name: agent.name,
      creator_id: agent.creator_id
    })

    res.json({ agent: result.rows[0], message: 'Agent approved and published to marketplace.' })
  } catch (err) { next(err) }
})

router.patch('/agents/:id/reject', async (req, res, next) => {
  try {
    const { id } = req.params
    if (!UUID_REGEX.test(id)) return res.status(404).json({ error: 'Agent not found' })

    const checkRes = await query('SELECT * FROM agents WHERE id = $1', [id])
    if (checkRes.rows.length === 0) return res.status(404).json({ error: 'Agent not found' })

    const agent = checkRes.rows[0]
    const rawReason = req.body?.rejection_reason || req.body?.reason
    const reason = rawReason ? String(rawReason).trim().slice(0, 1000) : 'Agent rejected by administrator'

    const result = await query(
      `UPDATE agents
       SET is_approved = FALSE,
           is_published = FALSE,
           status = 'rejected',
           rejection_reason = $1,
           updated_at = NOW()
       WHERE id = $2
       RETURNING *`,
      [reason, id]
    )

    await recordAuditLog(req.user.id, 'agent.reject', 'agent', id, {
      name: agent.name,
      creator_id: agent.creator_id,
      reason
    })

    res.json({ agent: result.rows[0], message: 'Agent rejected.', rejection_reason: reason })
  } catch (err) { next(err) }
})

router.patch('/agents/:id/suspend', async (req, res, next) => {
  try {
    const { id } = req.params
    if (!UUID_REGEX.test(id)) return res.status(404).json({ error: 'Agent not found' })

    const checkRes = await query('SELECT * FROM agents WHERE id = $1', [id])
    if (checkRes.rows.length === 0) return res.status(404).json({ error: 'Agent not found' })

    const result = await query(
      `UPDATE agents
       SET is_approved = FALSE,
           status = 'disabled',
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id]
    )

    await recordAuditLog(req.user.id, 'agent.suspend', 'agent', id, {
      name: checkRes.rows[0].name
    })

    res.json({ agent: result.rows[0], message: 'Agent suspended.' })
  } catch (err) { next(err) }
})

export default router
