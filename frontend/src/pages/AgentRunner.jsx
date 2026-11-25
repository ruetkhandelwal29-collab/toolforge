import { useState, useEffect, useRef } from 'react'
import { useParams, useSearchParams, Link } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Bot, Play, Loader2, CheckCircle2, XCircle, Clock,
  SkipForward, Copy, CheckCheck, ChevronDown, ChevronUp,
  Coins, ArrowLeft, RefreshCw, AlertCircle, Sparkles, Terminal
} from 'lucide-react'
import apiClient from '../services/apiClient'
import toast from 'react-hot-toast'

function StepStatusIcon({ status, size = 16 }) {
  if (status === 'completed') return <CheckCircle2 size={size} className="text-emerald-400 shrink-0" />
  if (status === 'failed')    return <XCircle size={size} className="text-red-400 shrink-0" />
  if (status === 'running')   return <Loader2 size={size} className="text-brand-400 animate-spin shrink-0" />
  if (status === 'skipped')   return <SkipForward size={size} className="text-gray-500 shrink-0" />
  return <Clock size={size} className="text-gray-500 shrink-0" />
}

function TimelineStepCard({ step }) {
  const [expanded, setExpanded] = useState(step.status === 'completed' || step.status === 'failed')
  const [copied, setCopied] = useState(false)

  const title = step.tool_name || step.workflow_name || step.capability_label || (step.step_type === 'finish' ? 'Synthesis & Final Answer' : `Action Step ${step.step_order}`)

  async function copyOutput() {
    const text = typeof step.action_output === 'string'
      ? step.action_output
      : JSON.stringify(step.action_output, null, 2)
    await navigator.clipboard.writeText(text || '')
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className={`card border transition-colors ${
      step.status === 'completed' ? 'border-emerald-800/40 bg-surface-800/90' :
      step.status === 'failed'    ? 'border-red-800/40 bg-surface-800/90' :
      step.status === 'running'   ? 'border-brand-500/40 bg-brand-950/20' :
      'border-white/5 bg-surface-800/40 opacity-75'
    }`}>
      <button
        type="button"
        onClick={() => setExpanded(v => !v)}
        className="w-full flex items-center gap-3 px-4 py-3 text-left"
      >
        <StepStatusIcon status={step.status} />

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-mono text-gray-400">Step {step.step_order}</span>
            <span className="text-sm font-semibold text-white truncate max-w-[280px]">
              {title}
            </span>
            {step.capability_type && (
              <span className="text-[10px] uppercase font-bold tracking-wider px-1.5 py-0.2 rounded bg-white/5 text-gray-400">
                {step.capability_type}
              </span>
            )}
          </div>
          <div className="flex items-center gap-3 text-xs text-gray-500 mt-0.5">
            {step.duration_ms > 0 && <span>{(step.duration_ms / 1000).toFixed(1)}s</span>}
            {step.credits_charged > 0 && (
              <span className="text-amber-400/90 font-medium">{step.credits_charged} credits</span>
            )}
          </div>
        </div>

        {expanded ? <ChevronUp size={14} className="text-gray-400" /> : <ChevronDown size={14} className="text-gray-400" />}
      </button>

      {expanded && (
        <div className="border-t border-white/5 px-4 py-3 space-y-2 text-xs">
          {/* Action Input (sanitized) */}
          {step.action_input && Object.keys(step.action_input).length > 0 && (
            <div>
              <p className="text-[11px] text-gray-500 uppercase tracking-wider font-semibold mb-1">Inputs</p>
              <pre className="bg-black/40 rounded-lg p-2.5 font-mono text-gray-300 overflow-x-auto text-[11px] border border-white/5 max-h-36">
                {JSON.stringify(step.action_input, null, 2)}
              </pre>
            </div>
          )}

          {/* Action Output (sanitized) */}
          {step.action_output && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <p className="text-[11px] text-gray-500 uppercase tracking-wider font-semibold">Output</p>
                <button
                  type="button"
                  onClick={copyOutput}
                  className="text-[11px] text-gray-400 hover:text-white flex items-center gap-1"
                >
                  {copied ? <CheckCheck size={12} className="text-emerald-400" /> : <Copy size={12} />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
              <div className="bg-black/40 rounded-lg p-2.5 font-mono text-gray-300 overflow-x-auto text-[11px] border border-white/5 max-h-48 leading-relaxed whitespace-pre-wrap">
                {typeof step.action_output === 'string'
                  ? step.action_output
                  : JSON.stringify(step.action_output, null, 2)}
              </div>
            </div>
          )}

          {/* Error Message (sanitized) */}
          {step.status === 'failed' && step.error_msg && (
            <div className="p-2.5 rounded-lg bg-red-950/30 border border-red-500/20 text-red-300">
              <p className="font-semibold text-xs mb-0.5">Step Execution Failed:</p>
              <p className="text-xs">{step.error_msg}</p>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export default function AgentRunner() {
  const { id, runId: routeRunId } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const queryRunId = searchParams.get('runId')
  const activeRunId = routeRunId || queryRunId

  const queryClient = useQueryClient()

  // State
  const [goal, setGoal] = useState('')
  const [syncMode, setSyncMode] = useState(false)
  const [submittedRunId, setSubmittedRunId] = useState(activeRunId || null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [copiedResult, setCopiedResult] = useState(false)

  // Polling ref to ensure clean teardown
  const pollingTimerRef = useRef(null)

  // Fetch Agent Details (if id is present)
  const { data: agentData } = useQuery({
    queryKey: ['agent-for-run', id],
    queryFn: () => apiClient.get(`/api/agents/${id}`).then(r => r.data.agent),
    enabled: Boolean(id),
  })

  const agent = agentData

  // Fetch Run Details (when runId exists)
  const { data: runData, refetch: refetchRun } = useQuery({
    queryKey: ['agent-run-details', submittedRunId],
    queryFn: () => apiClient.get(`/api/agents/runs/${submittedRunId}`).then(r => r.data.run),
    enabled: Boolean(submittedRunId),
    staleTime: 1000,
  })

  const currentRun = runData
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : null
  )

  // Synchronous Execution Mutation
  const executeSyncMutation = useMutation({
    mutationFn: (payload) => {
      const headers = idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}
      return apiClient.post(`/api/agents/${id}/run`, payload, { headers }).then(r => r.data)
    },
    onSuccess: (data) => {
      setSubmittedRunId(data.run?.id)
      setIsSubmitting(false)
      if (typeof crypto !== 'undefined' && crypto.randomUUID) {
        setIdempotencyKey(crypto.randomUUID())
      }
      queryClient.invalidateQueries({ queryKey: ['credits'] })
      queryClient.invalidateQueries({ queryKey: ['user-agent-runs'] })
      toast.success('Agent execution completed!')
    },
    onError: (err) => {
      setIsSubmitting(false)
      toast.error(err.message || 'Execution failed')
    },
  })

  // Asynchronous Execution Mutation
  const executeAsyncMutation = useMutation({
    mutationFn: (payload) => {
      const headers = idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}
      return apiClient.post(`/api/agents/${id}/run`, payload, { headers }).then(r => r.data)
    },
    onSuccess: (data) => {
      setSubmittedRunId(data.run_id)
      setSearchParams({ runId: data.run_id })
      setIsSubmitting(false)
      if (typeof crypto !== 'undefined' && crypto.randomUUID) {
        setIdempotencyKey(crypto.randomUUID())
      }
      queryClient.invalidateQueries({ queryKey: ['credits'] })
      queryClient.invalidateQueries({ queryKey: ['user-agent-runs'] })
      toast.success('Agent goal queued for execution!')
    },
    onError: (err) => {
      setIsSubmitting(false)
      toast.error(err.message || 'Failed to queue execution')
    },
  })

  // Polling Manager for Asynchronous Runs
  useEffect(() => {
    if (!submittedRunId) return

    const terminalStatuses = ['completed', 'failed', 'timeout', 'cancelled']
    const isTerminal = currentRun && terminalStatuses.includes(currentRun.status)

    if (isTerminal) {
      if (pollingTimerRef.current) {
        clearInterval(pollingTimerRef.current)
        pollingTimerRef.current = null
      }
      queryClient.invalidateQueries({ queryKey: ['credits'] })
      return
    }

    // Start polling every 2 seconds
    if (!pollingTimerRef.current) {
      pollingTimerRef.current = setInterval(() => {
        refetchRun()
      }, 2000)
    }

    return () => {
      if (pollingTimerRef.current) {
        clearInterval(pollingTimerRef.current)
        pollingTimerRef.current = null
      }
    }
  }, [submittedRunId, currentRun?.status, refetchRun, queryClient])

  function handleStartRun(e) {
    e.preventDefault()
    if (!goal.trim()) {
      toast.error('Please specify a goal for the agent.')
      return
    }

    setIsSubmitting(true)
    const payload = {
      goal: goal.trim(),
      sync: syncMode,
    }

    if (syncMode) {
      executeSyncMutation.mutate(payload)
    } else {
      executeAsyncMutation.mutate(payload)
    }
  }

  function handleReset() {
    setSubmittedRunId(null)
    setGoal('')
    if (searchParams.get('runId')) {
      const nextParams = new URLSearchParams(searchParams)
      nextParams.delete('runId')
      setSearchParams(nextParams)
    }
  }

  async function copyFinalResult() {
    if (!currentRun?.final_result) return
    await navigator.clipboard.writeText(currentRun.final_result)
    setCopiedResult(true)
    setTimeout(() => setCopiedResult(false), 2000)
  }

  const isRunning = currentRun?.status === 'running' || currentRun?.status === 'pending' || isSubmitting
  const isFailed = currentRun?.status === 'failed' || currentRun?.status === 'timeout'

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      {/* ── Breadcrumb ── */}
      <div className="flex items-center justify-between">
        <Link
          to={id ? `/agents/${id}` : '/agents'}
          className="text-xs font-medium text-gray-400 hover:text-white flex items-center gap-1.5 transition-colors"
        >
          <ArrowLeft size={14} /> Back to {agent?.name || 'Agent'}
        </Link>
        <Link
          to="/agents/history"
          className="text-xs text-brand-400 hover:text-brand-300 font-medium"
        >
          View Execution History →
        </Link>
      </div>

      {/* ── Agent Header ── */}
      <div className="card p-6 border-white/8 bg-surface-800/80 flex flex-col sm:flex-row items-start justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          {agent?.avatar_url ? (
            <img
              src={agent.avatar_url}
              alt={agent.name}
              className="w-12 h-12 rounded-xl object-cover border border-white/10 shrink-0 bg-surface-800"
              onError={(e) => { e.currentTarget.style.display = 'none' }}
            />
          ) : (
            <div className="w-12 h-12 rounded-xl bg-brand-600/30 border border-brand-500/30 flex items-center justify-center text-brand-400 shrink-0">
              <Bot size={24} />
            </div>
          )}
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-white truncate">
              {agent?.name || currentRun?.agent_name || 'Autonomous Agent'}
            </h1>
            <p className="text-xs text-gray-400 line-clamp-1 mt-0.5">
              {agent?.description || 'Goal-driven multi-step AI execution'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
          <span className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg bg-white/5 text-gray-300 border border-white/8">
            <Coins size={12} className="text-amber-400" />
            {agent?.pricing_type === 'free' ? 'Free Execution' : `${agent?.credits_per_run || 0} credits/run`}
          </span>
          <span className="text-xs px-2.5 py-1 rounded-lg bg-white/5 text-gray-400 border border-white/8">
            Max {agent?.max_steps || 10} steps
          </span>
        </div>
      </div>

      {/* ── Goal Submission Form (Shown when no run is active, or if user wants to run another) ── */}
      {!submittedRunId ? (
        <form onSubmit={handleStartRun} className="card p-6 border-white/8 space-y-6">
          <div>
            <label className="label text-base font-semibold text-white flex items-center gap-2">
              <Sparkles size={16} className="text-brand-400" />
              Specify Your Goal *
            </label>
            <p className="text-xs text-gray-400 mb-2">
              Describe what you want the agent to accomplish. The agent planner will dynamically formulate action steps, call its attached tools/workflows, and synthesize a final answer.
            </p>
            <textarea
              rows={4}
              placeholder="e.g. Conduct competitive analysis for an AI SaaS platform in the legal tech space and summarize top 3 differentiator strategies..."
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              maxLength={5000}
              className="input text-sm leading-relaxed"
              disabled={isSubmitting}
            />
            <div className="flex items-center justify-between mt-1">
              <span className="text-[11px] text-gray-500">
                Be specific with instructions or desired output formats.
              </span>
              <span className="text-[11px] text-gray-500">{goal.length}/5000</span>
            </div>
          </div>

          {/* Execution Mode Controls */}
          <div className="pt-2 border-t border-white/5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="text-xs text-gray-300 font-medium">Execution Mode:</span>
              <div className="inline-flex bg-white/5 p-0.5 rounded-lg border border-white/8 text-xs">
                <button
                  type="button"
                  onClick={() => setSyncMode(false)}
                  className={`px-3 py-1 rounded-md transition-colors ${
                    !syncMode ? 'bg-brand-600 text-white font-medium' : 'text-gray-400 hover:text-white'
                  }`}
                >
                  Asynchronous (Recommended)
                </button>
                <button
                  type="button"
                  onClick={() => setSyncMode(true)}
                  className={`px-3 py-1 rounded-md transition-colors ${
                    syncMode ? 'bg-brand-600 text-white font-medium' : 'text-gray-400 hover:text-white'
                  }`}
                >
                  Synchronous
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting || !goal.trim()}
              className="btn-primary py-2.5 px-6 text-xs font-semibold gap-2 shadow-lg shadow-brand-600/25 w-full sm:w-auto justify-center"
            >
              {isSubmitting ? (
                <><Loader2 size={14} className="animate-spin" /> Launching Agent...</>
              ) : (
                <><Play size={14} className="fill-white" /> Start Execution</>
              )}
            </button>
          </div>
        </form>
      ) : (
        /* ── Execution View & Live Progress ── */
        <div className="space-y-6">
          {/* Run Header Status */}
          <div className="card p-5 border-white/8 bg-surface-800/90 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-white">Active Run Status:</h3>
                <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium ${
                  currentRun?.status === 'completed' ? 'bg-emerald-900/40 text-emerald-300 border border-emerald-500/20' :
                  currentRun?.status === 'failed'    ? 'bg-red-900/40 text-red-300 border border-red-500/20' :
                  currentRun?.status === 'running'   ? 'bg-brand-900/40 text-brand-300 border border-brand-500/20' :
                  'bg-white/5 text-gray-400 border border-white/8'
                }`}>
                  <StepStatusIcon status={currentRun?.status || 'pending'} size={12} />
                  <span className="capitalize">{currentRun?.status || 'Initializing...'}</span>
                </span>
              </div>
              <p className="text-xs text-gray-400 line-clamp-2 italic">
                "{currentRun?.goal || goal}"
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {isRunning && (
                <div className="flex items-center gap-1.5 text-xs text-brand-400 font-medium animate-pulse">
                  <Loader2 size={13} className="animate-spin" /> Autonomous planner executing...
                </div>
              )}
              {!isRunning && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="btn-secondary py-1.5 px-3 text-xs gap-1.5"
                >
                  <RefreshCw size={13} /> Run Another Goal
                </button>
              )}
            </div>
          </div>

          {/* Final Result Card (if completed or failed) */}
          {currentRun?.final_result && (
            <div className="card p-6 border-emerald-500/20 bg-gradient-to-br from-surface-800 to-surface-900 space-y-4 shadow-xl">
              <div className="flex items-center justify-between border-b border-white/8 pb-3">
                <div className="flex items-center gap-2">
                  <CheckCircle2 size={18} className="text-emerald-400" />
                  <h3 className="text-base font-bold text-white">Synthesized Result</h3>
                </div>
                <button
                  type="button"
                  onClick={copyFinalResult}
                  className="btn-secondary py-1 px-2.5 text-xs gap-1"
                >
                  {copiedResult ? <CheckCheck size={13} className="text-emerald-400" /> : <Copy size={13} />}
                  {copiedResult ? 'Copied' : 'Copy Answer'}
                </button>
              </div>

              <div className="p-4 rounded-xl bg-black/30 border border-white/5 max-h-96 overflow-y-auto leading-relaxed text-sm text-gray-200 whitespace-pre-wrap font-sans">
                {currentRun.final_result}
              </div>

              {/* Execution Metrics Footer */}
              <div className="pt-2 flex items-center justify-between text-xs text-gray-400 flex-wrap gap-2">
                <div className="flex items-center gap-4">
                  <span>Steps executed: <strong className="text-white">{currentRun.steps_count || currentRun.steps?.length || 0}</strong></span>
                  {currentRun.credits_total !== undefined && (
                    <span>Credits billed: <strong className="text-amber-400">{currentRun.credits_total}</strong></span>
                  )}
                  {currentRun.tokens_used > 0 && (
                    <span>Tokens: <strong className="text-white">{currentRun.tokens_used.toLocaleString()}</strong></span>
                  )}
                </div>
                <span className="text-[11px] text-gray-500">
                  Completed in {currentRun.completed_at ? `${Math.round((new Date(currentRun.completed_at) - new Date(currentRun.started_at || currentRun.created_at)) / 1000)}s` : '—'}
                </span>
              </div>
            </div>
          )}

          {/* Failure Alert */}
          {isFailed && currentRun?.error_msg && (
            <div className="card p-5 border-red-500/20 bg-red-950/20 space-y-2">
              <div className="flex items-center gap-2 text-red-400 text-sm font-semibold">
                <AlertCircle size={16} /> Execution Failed
              </div>
              <p className="text-xs text-red-200/90 leading-relaxed">
                {currentRun.error_msg}
              </p>
            </div>
          )}

          {/* Execution Timeline */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-white uppercase tracking-wider text-gray-400 flex items-center gap-2">
                <Terminal size={15} className="text-brand-400" />
                Execution Steps Timeline ({currentRun?.steps?.length || 0})
              </h4>
              {isRunning && (
                <span className="text-xs text-brand-400 flex items-center gap-1 font-medium">
                  <Loader2 size={12} className="animate-spin" /> Live polling updates...
                </span>
              )}
            </div>

            {(!currentRun?.steps || currentRun.steps.length === 0) ? (
              <div className="card p-8 text-center space-y-2 border-white/8 bg-surface-800/40">
                <Loader2 size={24} className="mx-auto text-brand-400 animate-spin" />
                <p className="text-xs text-gray-400">Initializing planner and dispatching first capability step...</p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {currentRun.steps.map((step, idx) => (
                  <TimelineStepCard key={step.id || idx} step={step} idx={idx} />
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
