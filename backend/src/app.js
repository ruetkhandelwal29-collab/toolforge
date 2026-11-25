import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import morgan from 'morgan'
import { env } from './config/env.js'
import { query } from './config/database.js'
import { requestIdMiddleware } from './middleware/requestId.js'
import { globalLimiter } from './middleware/rateLimiter.js'
import { errorHandler } from './middleware/errorHandler.js'
import authRoutes from './routes/auth.js'
import categoryRoutes from './routes/categories.js'
import toolRoutes from './routes/tools.js'
import executeRoutes from './routes/execute.js'
import favoriteRoutes from './routes/favorites.js'
import userRoutes from './routes/users.js'
import creatorRoutes from './routes/creators.js'
import reviewRoutes from './routes/reviews.js'
import creditRoutes from './routes/credits.js'
import adminRoutes from './routes/admin.js'
import workflowRoutes from './routes/workflows.js'
import agentRoutes from './routes/agents.js'
import { executionClient } from './services/ExecutionClient.js'

const app = express()

// Configure reverse-proxy trust according to deployment topology
if (env.TRUST_PROXY === 'true' || env.TRUST_PROXY === '1') {
  app.set('trust proxy', 1)
} else if (env.TRUST_PROXY !== 'false') {
  app.set('trust proxy', isNaN(Number(env.TRUST_PROXY)) ? env.TRUST_PROXY : Number(env.TRUST_PROXY))
} else {
  app.set('trust proxy', false)
}

app.use(requestIdMiddleware)

/**
 * Builds the allowed CORS origins list dynamically based on NODE_ENV.
 *
 * @param {string} [nodeEnv]
 * @param {string} [frontendUrl]
 * @returns {string[]}
 */
export function resolveCorsOrigins(nodeEnv = env.NODE_ENV, frontendUrl = env.FRONTEND_URL) {
  const isProd = nodeEnv === 'production'
  const origins = []

  if (frontendUrl) {
    origins.push(...frontendUrl.split(',').map((s) => s.trim()).filter(Boolean))
  }

  // Only permit localhost ports in non-production environments (development, test)
  if (!isProd) {
    origins.push(
      'http://localhost:5173',
      'http://localhost:5174',
      'http://127.0.0.1:5173',
      'http://127.0.0.1:5174'
    )
  }

  return [...new Set(origins)]
}

app.use(helmet())
app.use(cors({
  origin: (origin, callback) => {
    // 1. Allow requests with no Origin header (curl, mobile apps, server-to-server)
    if (!origin) return callback(null, true)

    // 2. Dynamically check against allowed origins for current environment
    const currentAllowed = resolveCorsOrigins(process.env.NODE_ENV, env.FRONTEND_URL)
    if (currentAllowed.includes(origin)) {
      return callback(null, true)
    }

    // 3. Reject disallowed origin (browser will block cross-origin request)
    return callback(null, false)
  },
  credentials: true,
}))
app.use(express.json({ limit: '2mb' }))
app.use(express.urlencoded({ extended: true }))
if (env.NODE_ENV !== 'test') app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'))

// ── Health & Readiness Probes (Unthrottled) ──────────────────────────────────
// Legacy / general health endpoint
app.get('/health', (req, res) => res.json({ status: 'ok', timestamp: new Date().toISOString() }))

// Liveness probe: verifies process event loop is responsive without querying dependencies
app.get('/health/live', (req, res) => res.json({
  status: 'ok',
  uptime: process.uptime(),
  timestamp: new Date().toISOString(),
}))

// Readiness probe: verifies live connection to PostgreSQL database pool and isolated AI executor
app.get('/health/ready', async (req, res) => {
  const timestamp = new Date().toISOString()
  let dbOk = false
  let executorOk = false

  try {
    await query('SELECT 1')
    dbOk = true
  } catch {
    dbOk = false
  }

  try {
    const execHealth = await executionClient.checkHealth({ timeoutMs: 2000 })
    executorOk = execHealth.ok === true
  } catch {
    executorOk = false
  }

  const isReady = dbOk && executorOk

  if (isReady) {
    return res.status(200).json({
      status: 'ready',
      database: 'connected',
      executor: 'connected',
      timestamp,
    })
  }

  return res.status(503).json({
    status: 'unavailable',
    database: dbOk ? 'connected' : 'disconnected',
    executor: executorOk ? 'connected' : 'disconnected',
    error: !dbOk && !executorOk
      ? 'Database and AI executor services are unavailable'
      : (!dbOk ? 'Database service is unavailable' : 'AI executor service is unavailable'),
    timestamp,
  })
})

app.use(globalLimiter)
app.use('/api/auth',       authRoutes)
app.use('/api/categories', categoryRoutes)
app.use('/api/tools',      toolRoutes)
app.use('/api/execute',    executeRoutes)
app.use('/api/favorites',  favoriteRoutes)
app.use('/api/credits',    creditRoutes)
app.use('/api/users',      userRoutes)
app.use('/api/creators',   creatorRoutes)
app.use('/api/reviews',    reviewRoutes)
app.use('/api/admin',      adminRoutes)
app.use('/api/workflows',  workflowRoutes)
app.use('/api/agents',     agentRoutes)
app.use('/{*path}', (req, res) => res.status(404).json({ error: `Route ${req.method} ${req.originalUrl} not found` }))
app.use(errorHandler)
export default app
