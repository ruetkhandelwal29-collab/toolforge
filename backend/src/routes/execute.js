import { Router } from 'express'
import { requireAuth } from '../middleware/auth.js'
import { executeLimiter } from '../middleware/rateLimiter.js'
import { executionIdempotency } from '../middleware/idempotency.js'
import { executionClient } from '../services/ExecutionClient.js'

const router = Router()

router.post(
  '/:toolId',
  requireAuth,
  executeLimiter,
  executionIdempotency({ resourceType: 'tool', getResourceId: (req) => req.params.toolId }),
  async (req, res, next) => {
    try {
      const { toolId } = req.params
      const { inputs = {} } = req.body
      if (!req.user?.id) return res.status(401).json({ error: 'Authentication required' })
      const result = await executionClient.execute(toolId, req.user.id, inputs)
      res.json({
        output: result.output,
        run_id: result.runId,
        tokens_used: result.tokensUsed,
        credits_charged: result.creditsCharged,
        remaining_credits: result.remainingCredits,
        model: result.model,
      })
    } catch (err) { next(err) }
  }
)

export default router
