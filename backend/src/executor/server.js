import express from 'express'
import { z } from 'zod'
import { internalAuthMiddleware } from './auth.js'
import { IsolatedToolExecutor } from './IsolatedToolExecutor.js'
import { executorConfig } from './config.js'

export function createExecutorApp(options = {}) {
  const app = express()
  const executor = options.executor || new IsolatedToolExecutor({
    timeoutMs: options.timeoutMs || executorConfig.EXECUTION_TIMEOUT_MS,
    providerOverride: options.providerOverride,
  })

  app.use(express.json({ limit: '5mb' }))

  // 1. Internal Health Probe
  app.get('/internal/health', (req, res) => {
    res.json({
      status: 'ok',
      service: 'toolforge-executor',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    })
  })

  // 2. Request Payload Schema for Internal Tool Execution
  const internalExecutionSchema = z.object({
    runId:          z.string().optional().default(() => 'mock-run-' + Date.now()),
    toolId:         z.string().min(1, 'toolId is required'),
    provider:       z.string().min(1, 'provider is required'),
    model:          z.string().min(1, 'model is required'),
    promptTemplate: z.string().min(1, 'promptTemplate is required'),
    config:         z.record(z.any()).optional().default({}),
    inputSchema:    z.array(z.any()).optional().default([]),
    inputs:         z.record(z.any()).optional().default({}),
  })

  // 3. Authenticated Internal Execution Route (all verbs authenticated via middleware)
  app.use('/internal/execute', internalAuthMiddleware)

  app.post('/internal/execute', async (req, res) => {
    const parseResult = internalExecutionSchema.safeParse(req.body)
    if (!parseResult.success) {
      return res.status(422).json({
        error: 'Invalid internal execution payload: ' + parseResult.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join(', '),
        code: 'INVALID_INTERNAL_PAYLOAD',
      })
    }

    const {
      runId,
      provider,
      model,
      promptTemplate,
      config,
      inputSchema,
      inputs,
    } = parseResult.data

    try {
      const result = await executor.execute({
        runId,
        provider,
        model,
        promptTemplate,
        config,
        inputSchema,
        inputs,
        correlationId: req.correlationId,
      })

      res.json(result)
    } catch (err) {
      const statusCode = err.status || 500
      res.status(statusCode).json({
        error: err.message,
        code: err.code || 'EXECUTION_FAILED',
        status: 'failed',
        durationMs: err.durationMs || 0,
        runId: err.runId || runId,
      })
    }
  })

  // Fallback 404 for unknown internal routes
  app.use((req, res) => {
    res.status(404).json({ error: `Internal route ${req.method} ${req.path} not found` })
  })

  return app
}
