import { Router } from 'express'
import { z } from 'zod'
import { requireAuth } from '../middleware/auth.js'
import { query } from '../config/database.js'
import { env } from '../config/env.js'

const router = Router()

const creatorApplySchema = z.object({
  bio: z.string().trim().max(1000).optional().nullable(),
  portfolio_url: z.string().trim().url('Invalid portfolio URL').max(500).optional().or(z.literal('')).nullable(),
  reason: z.string().trim().max(2000).optional().nullable(),
})

// ── GET /api/auth/profile ─────────────────────────────────────────
router.get('/profile', requireAuth, (req, res) => {
  res.json({ profile: req.profile })
})

// ── PATCH /api/auth/profile ───────────────────────────────────────
router.patch('/profile', requireAuth, async (req, res, next) => {
  try {
    const { full_name, bio, avatar_url } = req.body
    const result = await query(
      `UPDATE profiles SET full_name = COALESCE($1, full_name), bio = COALESCE($2, bio),
       avatar_url = COALESCE($3, avatar_url), updated_at = NOW() WHERE id = $4 RETURNING *`,
      [full_name, bio, avatar_url, req.user.id]
    )
    res.json({ profile: result.rows[0] })
  } catch (err) { next(err) }
})

// ── GET /api/auth/creator-application ─────────────────────────────
// Returns authenticated user's creator application status
router.get('/creator-application', requireAuth, async (req, res, next) => {
  try {
    if (req.profile.role === 'creator' || req.profile.role === 'admin') {
      return res.json({ status: 'approved', role: req.profile.role, application: null })
    }

    const appRes = await query(
      `SELECT id, status, bio, portfolio_url, reason, admin_notes, created_at, updated_at
       FROM creator_applications
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 1`,
      [req.user.id]
    )

    if (appRes.rows.length === 0) {
      return res.json({ status: 'none', application: null })
    }

    const app = appRes.rows[0]
    res.json({ status: app.status, application: app })
  } catch (err) { next(err) }
})

// ── POST /api/auth/become-creator ─────────────────────────────────
// Submits a creator application for administrative review
router.post('/become-creator', requireAuth, async (req, res, next) => {
  try {
    // 1. Existing creators and admins retain their legitimate status
    if (req.profile.role === 'creator' || req.profile.role === 'admin') {
      return res.json({
        status: 'approved',
        profile: req.profile,
        message: 'You are already an approved creator.',
      })
    }

    // 2. Reject client-supplied role attempts
    if (req.body?.role) {
      delete req.body.role
    }

    // 3. Trusted email verification check from authentication provider
    if (env.NODE_ENV === 'production') {
      const isVerified = Boolean(req.user.email_confirmed_at || req.user.confirmed_at)
      if (!isVerified) {
        return res.status(403).json({
          error: 'Please verify your email address with your account provider before applying for creator status.',
        })
      }
    }

    // 4. Prevent duplicate pending applications
    const pendingCheck = await query(
      `SELECT id, created_at FROM creator_applications WHERE user_id = $1 AND status = 'pending'`,
      [req.user.id]
    )

    if (pendingCheck.rows.length > 0) {
      return res.status(409).json({
        error: 'You already have a creator application under review.',
        status: 'pending',
        submitted_at: pendingCheck.rows[0].created_at,
      })
    }

    // 5. Validate application details
    const parsed = creatorApplySchema.safeParse(req.body || {})
    if (!parsed.success) {
      return res.status(422).json({
        error: 'Validation failed: ' + parsed.error.issues.map(e => e.message).join(', '),
      })
    }

    const { bio, portfolio_url, reason } = parsed.data

    // 6. Record application in pending state (never grants role immediately)
    const result = await query(
      `INSERT INTO creator_applications (user_id, status, bio, portfolio_url, reason)
       VALUES ($1, 'pending', $2, $3, $4)
       RETURNING id, status, bio, portfolio_url, reason, created_at`,
      [req.user.id, bio || null, portfolio_url || null, reason || null]
    )

    res.status(201).json({
      status: 'pending',
      application: result.rows[0],
      message: 'Your creator application has been submitted and is awaiting administrative review.',
    })
  } catch (err) { next(err) }
})

export default router
