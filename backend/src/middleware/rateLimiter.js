import rateLimit from 'express-rate-limit'

const isTestEnv = () => process.env.NODE_ENV === 'test'

export const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  skip: isTestEnv,
  message: { error: 'Too many requests, please try again later.' },
})

export const executeLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || req.ip,
  validate: { keyGeneratorIpFallback: false },
  skip: isTestEnv,
  message: { error: 'Too many tool executions. Please wait a moment.' },
})

export const agentLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || req.ip,
  validate: { keyGeneratorIpFallback: false },
  skip: isTestEnv,
  message: { error: 'Too many agent execution requests. Please wait a moment.' },
})

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  skip: isTestEnv,
  message: { error: 'Too many auth attempts.' },
})
