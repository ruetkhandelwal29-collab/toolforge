import { useState, useEffect, useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import {
  Play,
  Loader2,
  Copy,
  CheckCheck,
  Download,
  RotateCcw,
  Coins,
  Terminal,
  AlertCircle,
  CheckCircle2,
  Clock,
  History,
  Sparkles,
  Zap,
  Info,
  ChevronDown,
  ChevronUp,
} from 'lucide-react'
import apiClient from '../../services/apiClient'
import { useAuth } from '../../contexts/AuthContext'
import Badge from '../ui/Badge'
import toast from 'react-hot-toast'
import { clsx } from 'clsx'

function timeAgo(dateStr) {
  if (!dateStr) return ''
  const diff = Date.now() - new Date(dateStr).getTime()
  const m = Math.floor(diff / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.floor(h / 24)
  return `${d}d ago`
}

export default function ToolExecutionWorkspace({ tool, onClose }) {
  const { isAuthenticated, user } = useAuth()
  const queryClient = useQueryClient()
  const [executionState, setExecutionState] = useState('ready') // 'ready' | 'validating' | 'executing' | 'success' | 'failed'
  const [executionResult, setExecutionResult] = useState(null)
  const [executionError, setExecutionError] = useState(null)
  const [copied, setCopied] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [executionDuration, setExecutionDuration] = useState(0)
  const timerRef = useRef(null)

  const schema = tool.input_schema ?? []
  const isPaid = tool.pricing_type === 'credits' || tool.pricing_type === 'paid'
  const creditCost = isPaid ? Math.max(Number(tool.credits_per_run) || 1, 1) : 0

  // Query live credit balance
  const { data: creditData } = useQuery({
    queryKey: ['credits'],
    queryFn: () => apiClient.get('/api/credits').then((r) => r.data),
    enabled: isAuthenticated,
    staleTime: 1000 * 30,
  })
  const currentBalance = Number(creditData?.balance ?? 0)

  // Query execution history for this user
  const { data: historyData } = useQuery({
    queryKey: ['run-history'],
    queryFn: () => apiClient.get('/api/users/history').then((r) => r.data),
    enabled: isAuthenticated && showHistory,
    staleTime: 1000 * 60,
  })
  const runs = historyData?.runs ?? []

  // Idempotency Key initialization
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : null
  )

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm()

  // Execution Timer
  useEffect(() => {
    if (executionState === 'executing') {
      const startTime = Date.now()
      timerRef.current = setInterval(() => {
        setExecutionDuration(Date.now() - startTime)
      }, 100)
    } else {
      if (timerRef.current) clearInterval(timerRef.current)
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [executionState])

  // Execution Mutation
  const executeMutation = useMutation({
    mutationFn: (inputs) => {
      setExecutionState('executing')
      setExecutionError(null)
      const headers = idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}
      return apiClient.post(`/api/execute/${tool.id}`, { inputs }, { headers }).then((r) => r.data)
    },
    onSuccess: (data) => {
      setExecutionState('success')
      setExecutionResult(data)
      setExecutionError(null)

      // Cycle idempotency key for next run
      if (typeof crypto !== 'undefined' && crypto.randomUUID) {
        setIdempotencyKey(crypto.randomUUID())
      }

      // Invalidate relevant queries
      queryClient.invalidateQueries({ queryKey: ['credits'] })
      queryClient.invalidateQueries({ queryKey: ['run-history'] })
      queryClient.invalidateQueries({ queryKey: ['credit-transactions'] })
      queryClient.invalidateQueries({ queryKey: ['tool', tool.slug] })

      if (data.credits_charged > 0) {
        toast.success(`Executed successfully (${data.credits_charged} credits used)`)
      } else {
        toast.success('Tool executed successfully!')
      }
    },
    onError: (err) => {
      setExecutionState('failed')
      setExecutionResult(null)
      const errorMsg = err.response?.data?.error || err.message || 'Execution failed'
      setExecutionError(errorMsg)

      // Cycle idempotency key to prevent stale locks
      if (typeof crypto !== 'undefined' && crypto.randomUUID) {
        setIdempotencyKey(crypto.randomUUID())
      }

      queryClient.invalidateQueries({ queryKey: ['credits'] })
      queryClient.invalidateQueries({ queryKey: ['run-history'] })
      toast.error(errorMsg)
    },
  })

  function onSubmit(values) {
    if (!isAuthenticated) {
      toast.error('Please sign in to execute tools')
      return
    }

    if (creditCost > 0 && currentBalance < creditCost) {
      toast.error(`Insufficient credits. Required: ${creditCost}, Available: ${currentBalance}`)
      return
    }

    setExecutionState('validating')
    // Brief validation stage for visual transparency
    setTimeout(() => {
      executeMutation.mutate(values)
    }, 150)
  }

  async function handleCopyOutput() {
    if (!executionResult?.output) return
    const text = typeof executionResult.output === 'string'
      ? executionResult.output
      : JSON.stringify(executionResult.output, null, 2)
    await navigator.clipboard.writeText(text)
    setCopied(true)
    toast.success('Output copied to clipboard')
    setTimeout(() => setCopied(false), 2000)
  }

  function handleDownloadOutput() {
    if (!executionResult?.output) return
    const isJson = typeof executionResult.output === 'object'
    const content = isJson
      ? JSON.stringify(executionResult.output, null, 2)
      : String(executionResult.output)
    const blob = new Blob([content], { type: isJson ? 'application/json' : 'text/markdown' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${tool.slug}-output-${Date.now()}.${isJson ? 'json' : 'md'}`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    toast.success('Download initialized')
  }

  function handleReset() {
    setExecutionState('ready')
    setExecutionResult(null)
    setExecutionError(null)
    setExecutionDuration(0)
    reset()
  }

  const rawOutputText = executionResult?.output
    ? typeof executionResult.output === 'string'
      ? executionResult.output
      : JSON.stringify(executionResult.output, null, 2)
    : ''

  return (
    <div className="w-full rounded-2xl bg-[#0D0D11] border border-white/10 overflow-hidden shadow-[0_20px_50px_rgba(0,0,0,0.7)]">
      {/* Workspace Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-6 py-4 bg-[#0A0A0E] border-b border-white/[0.08]">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-white/[0.05] border border-white/10 flex items-center justify-center text-zinc-300">
            <Zap size={18} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-[#FAFAFA] tracking-tight">{tool.name}</h2>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-white/[0.04] border border-white/10 text-zinc-400">
                {tool.model || 'gemini-2.5-flash'}
              </span>
            </div>
            <p className="text-xs text-zinc-400 tracking-tight line-clamp-1">{tool.description}</p>
          </div>
        </div>

        {/* Live Credit Telemetry Pill */}
        <div className="flex items-center gap-2 self-start sm:self-auto">
          {isAuthenticated ? (
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/[0.04] border border-white/10 text-xs font-mono text-zinc-300">
              <Coins size={12} className="text-zinc-400" />
              <span>Balance: <strong className="text-white">{currentBalance}</strong> cr</span>
            </div>
          ) : (
            <span className="text-xs text-zinc-500 font-mono">Sign in to execute</span>
          )}

          {onClose && (
            <button
              onClick={onClose}
              className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] transition-transform active:scale-90 cursor-pointer"
              title="Close workspace"
              aria-label="Close workspace"
            >
              <RotateCcw size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Main Two-Panel Workspace Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.08]">
        {/* ── LEFT PANEL: Dynamic Inputs & Execution Controller (5 cols) ── */}
        <div className="lg:col-span-5 p-6 space-y-6 flex flex-col justify-between bg-[#07070D]/90">
          <div className="space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-white/[0.08]">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                <Sparkles size={12} className="text-violet-400" />
                <span>Input Parameters</span>
              </h3>
              <span className="text-[11px] font-mono text-zinc-500">
                {schema.length} Parameter{schema.length !== 1 ? 's' : ''}
              </span>
            </div>

            {/* Dynamic Form */}
            <form id="tool-execution-form" onSubmit={handleSubmit(onSubmit)} className="space-y-4">
              {schema.length === 0 ? (
                <div className="p-4 rounded-xl bg-[#101018] border border-white/[0.08] text-xs text-zinc-400 leading-relaxed">
                  <p>This tool accepts zero dynamic user inputs. It will execute directly using pre-configured system instructions.</p>
                </div>
              ) : (
                schema.map((field) => (
                  <div key={field.name} className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label htmlFor={field.name} className="block text-xs font-medium text-zinc-200 tracking-tight">
                        {field.label || field.name}
                        {field.required && <span className="text-rose-400 ml-1">*</span>}
                      </label>
                      <span className="text-[10px] font-mono text-zinc-500">
                        {field.required ? 'required' : 'optional'}
                      </span>
                    </div>

                    {/* Field Types */}
                    {field.type === 'textarea' ? (
                      <textarea
                        id={field.name}
                        {...register(field.name, {
                          required: field.required ? `${field.label || field.name} is required` : false,
                        })}
                        placeholder={field.placeholder || `Enter ${field.label || field.name}...`}
                        rows={4}
                        disabled={executionState === 'executing'}
                        className="w-full text-xs p-3 rounded-xl bg-[#09090D] text-zinc-100 placeholder:text-zinc-600 border border-white/[0.08] hover:border-white/20 focus:border-white/30 focus:ring-1 focus:ring-white/20 outline-none transition-all resize-none font-mono disabled:opacity-60"
                      />
                    ) : field.type === 'select' ? (
                      <select
                        id={field.name}
                        {...register(field.name, {
                          required: field.required ? `${field.label || field.name} is required` : false,
                        })}
                        defaultValue={field.default ?? ''}
                        disabled={executionState === 'executing'}
                        className="w-full text-xs h-10 px-3 rounded-xl bg-[#09090D] text-zinc-100 border border-white/[0.08] hover:border-white/20 focus:border-white/30 focus:ring-1 focus:ring-white/20 outline-none transition-all cursor-pointer disabled:opacity-60"
                      >
                        {!field.required && <option value="" className="bg-[#101018] text-zinc-400">Select option…</option>}
                        {field.required && <option value="" disabled className="bg-[#101018] text-zinc-500">Select {field.label || field.name}…</option>}
                        {field.options?.map((opt) => (
                          <option key={opt} value={opt} className="bg-[#101018] text-[#FAFAFA]">
                            {opt}
                          </option>
                        ))}
                      </select>
                    ) : field.type === 'number' ? (
                      <input
                        type="number"
                        id={field.name}
                        {...register(field.name, {
                          required: field.required ? `${field.label || field.name} is required` : false,
                          valueAsNumber: true,
                        })}
                        placeholder={field.placeholder || '0'}
                        defaultValue={field.default}
                        disabled={executionState === 'executing'}
                        className="w-full text-xs h-10 px-3 rounded-xl bg-[#09090D] text-zinc-100 placeholder:text-zinc-600 border border-white/[0.08] hover:border-white/20 focus:border-white/30 focus:ring-1 focus:ring-white/20 outline-none transition-all font-mono disabled:opacity-60"
                      />
                    ) : field.type === 'boolean' ? (
                      <div className="flex items-center gap-2.5 p-3 rounded-xl bg-[#09090D] border border-white/[0.08]">
                        <input
                          type="checkbox"
                          id={field.name}
                          {...register(field.name)}
                          defaultChecked={Boolean(field.default)}
                          disabled={executionState === 'executing'}
                          className="w-4 h-4 rounded border-white/[0.1] bg-[#0A0A10] text-zinc-200 focus:ring-0 cursor-pointer"
                        />
                        <label htmlFor={field.name} className="text-xs text-zinc-300 select-none cursor-pointer">
                          {field.placeholder || `Enable ${field.label || field.name}`}
                        </label>
                      </div>
                    ) : (
                      <input
                        type="text"
                        id={field.name}
                        {...register(field.name, {
                          required: field.required ? `${field.label || field.name} is required` : false,
                        })}
                        placeholder={field.placeholder || `Enter ${field.label || field.name}...`}
                        defaultValue={field.default}
                        disabled={executionState === 'executing'}
                        className="w-full text-xs h-10 px-3 rounded-xl bg-[#09090D] text-zinc-100 placeholder:text-zinc-600 border border-white/[0.08] hover:border-white/20 focus:border-white/30 focus:ring-1 focus:ring-white/20 outline-none transition-all font-mono disabled:opacity-60"
                      />
                    )}

                    {/* Inline Validation Error */}
                    {errors[field.name] && (
                      <p className="text-[11px] text-rose-400 flex items-center gap-1 font-medium mt-1">
                        <AlertCircle size={11} />
                        <span>{errors[field.name].message}</span>
                      </p>
                    )}
                  </div>
                ))
              )}
            </form>
          </div>

          {/* Pricing & Execute Action Controls */}
          <div className="pt-5 border-t border-white/[0.08] space-y-4">
            <div className="flex items-center justify-between text-xs">
              <span className="text-zinc-400">Execution Compute Cost:</span>
              <span className="font-mono font-semibold text-zinc-200">
                {creditCost > 0 ? `${creditCost} Credits / run` : 'Free (0 Credits)'}
              </span>
            </div>

            <button
              type="submit"
              form="tool-execution-form"
              disabled={executionState === 'executing'}
              className="btn-sheen pressable w-full inline-flex items-center justify-center gap-2 h-11 px-5 rounded-xl bg-white text-black text-xs font-semibold tracking-tight hover:bg-zinc-200 active:scale-[0.98] transition-all cursor-pointer shadow-md disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {executionState === 'executing' ? (
                <>
                  <Loader2 size={15} className="animate-spin text-black" />
                  <span>Executing on Gemini Runtime…</span>
                </>
              ) : (
                <>
                  <Play size={14} className="fill-current" />
                  <span>Execute Tool ({creditCost} cr)</span>
                </>
              )}
            </button>

            <div className="flex items-center justify-between text-[11px] text-zinc-500 font-mono">
              <span>Atomic deduction with auto-refund on failure</span>
              {executionState !== 'ready' && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="text-zinc-400 hover:text-white underline cursor-pointer"
                >
                  Reset Form
                </button>
              )}
            </div>
          </div>
        </div>

        {/* ── RIGHT PANEL: Output Workspace & Status (7 cols) ── */}
        <div className="lg:col-span-7 p-6 flex flex-col justify-between bg-[#05050A]/95 space-y-5">
          <div className="space-y-4">
            {/* Output Workspace Control Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.08]">
              <div className="flex items-center gap-2.5">
                <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                  <Terminal size={12} className="text-violet-400" />
                  <span>Execution Output</span>
                </span>

                {/* Status Indicator */}
                {executionState === 'ready' && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#101018] border border-white/[0.08] text-[10px] font-mono text-zinc-400">
                    <span className="w-1.5 h-1.5 rounded-full bg-zinc-500" />
                    Ready
                  </span>
                )}
                {executionState === 'validating' && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-950/40 border border-amber-500/40 text-[10px] font-mono text-amber-300 shadow-[0_0_12px_rgba(245,158,11,0.25)]">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                    Validating…
                  </span>
                )}
                {executionState === 'executing' && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-violet-950/40 border border-violet-500/40 text-[10px] font-mono text-violet-300 shadow-[0_0_16px_rgba(139,92,246,0.25)]">
                    <span className="w-1.5 h-1.5 rounded-full bg-violet-400 animate-ping shadow-[0_0_6px_#8B5CF6]" />
                    Running {(executionDuration / 1000).toFixed(1)}s
                  </span>
                )}
                {executionState === 'success' && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-950/40 border border-emerald-500/40 text-[10px] font-mono text-emerald-300 shadow-[0_0_20px_rgba(16,185,129,0.3)]">
                    <CheckCircle2 size={11} className="shadow-sm" />
                    Successful
                  </span>
                )}
                {executionState === 'failed' && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-rose-950/40 border border-rose-500/40 text-[10px] font-mono text-rose-300 shadow-[0_0_20px_rgba(239,68,68,0.3)]">
                    <AlertCircle size={11} />
                    Failed
                  </span>
                )}
              </div>

              {/* Action Buttons: Copy, Download, Clear */}
              {executionResult?.output && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyOutput}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.05] text-zinc-300 hover:text-white border border-white/10 hover:border-white/20 active:scale-95 transition-all cursor-pointer"
                  >
                    {copied ? (
                      <>
                        <CheckCheck size={12} className="text-emerald-400 animate-check-pop" />
                        <span className="text-emerald-400">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy size={12} />
                        <span>Copy</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleDownloadOutput}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.05] text-zinc-300 hover:text-white border border-white/10 hover:border-white/20 active:scale-95 transition-all cursor-pointer"
                    title="Download output file"
                  >
                    <Download size={12} />
                    <span>Download</span>
                  </button>
                </div>
              )}
            </div>

            {/* Output Display Container */}
            <div className="min-h-[320px] max-h-[540px] rounded-xl bg-[#07070A] border border-white/[0.08] overflow-hidden flex flex-col shadow-inner">
              {executionState === 'ready' && (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
                  <div className="w-12 h-12 rounded-xl bg-white/[0.04] border border-white/10 flex items-center justify-center text-zinc-400">
                    <Terminal size={22} />
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold text-zinc-300 tracking-tight">
                      Awaiting Execution Parameters
                    </h4>
                    <p className="text-xs text-zinc-500 mt-1 max-w-sm leading-relaxed">
                      Fill out the input parameters on the left and click Execute Tool to initiate a real-time Gemini foundation model run.
                    </p>
                  </div>
                </div>
              )}

              {executionState === 'executing' && (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4">
                  <div className="w-12 h-12 rounded-xl bg-white/[0.05] border border-white/10 flex items-center justify-center text-zinc-200">
                    <Loader2 size={24} className="animate-spin text-zinc-200" />
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold text-zinc-200 tracking-tight">
                      Synthesizing Output via Gemini 2.5
                    </h4>
                    <p className="text-xs text-zinc-400 mt-1 font-mono">
                      Elapsed: {(executionDuration / 1000).toFixed(1)}s · Provider: Google
                    </p>
                  </div>
                  <div className="w-48 h-1 bg-[#101018] rounded-full overflow-hidden">
                    <div className="w-full h-full bg-zinc-400 animate-pulse" />
                  </div>
                </div>
              )}

              {executionState === 'success' && executionResult && (
                <div className="flex-1 flex flex-col">
                  {/* Result Telemetry Strip */}
                  <div className="flex items-center justify-between px-4 py-2 bg-[#0A0A0E] border-b border-white/[0.08] text-[11px] font-mono text-zinc-400">
                    <span className="text-zinc-300">Model: {executionResult.model || tool.model}</span>
                    <div className="flex items-center gap-3">
                      {executionResult.tokens_used !== undefined && (
                        <span>Tokens: {executionResult.tokens_used}</span>
                      )}
                      <span className="text-zinc-300">Charged: {executionResult.credits_charged} cr</span>
                    </div>
                  </div>

                  {/* Output Code / Content Area */}
                  <div className="flex-1 p-4 overflow-y-auto">
                    <pre className="text-xs text-zinc-100 font-mono leading-relaxed whitespace-pre-wrap select-text">
                      {rawOutputText}
                    </pre>
                  </div>
                </div>
              )}

              {executionState === 'failed' && (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
                  <div className="w-12 h-12 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center text-rose-400 shadow-sm">
                    <AlertCircle size={22} />
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold text-rose-300 tracking-tight">
                      Execution Error
                    </h4>
                    <p className="text-xs text-zinc-400 mt-1 max-w-md font-mono leading-relaxed">
                      {executionError || 'An error occurred during runtime execution.'}
                    </p>
                    <p className="text-[11px] text-zinc-500 mt-2">
                      Zero credits were deducted from your account balance.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleReset}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium bg-[#101018] text-white border border-white/[0.08] hover:border-white/20 active:scale-95 transition-all cursor-pointer"
                  >
                    <RotateCcw size={12} />
                    <span>Try Again</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Collapsible Execution History Drawer with smooth accordion */}
          <div className="border-t border-white/[0.08] pt-4">
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              className="w-full flex items-center justify-between text-xs text-zinc-400 hover:text-white transition-colors cursor-pointer select-none active:scale-[0.99]"
            >
              <span className="flex items-center gap-1.5 font-medium">
                <History size={13} className="text-zinc-400" />
                <span>Recent Execution History</span>
              </span>
              <span className="flex items-center gap-1 text-[11px] text-zinc-500 font-mono">
                {showHistory ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </span>
            </button>

            <div
              className={clsx(
                'grid transition-all duration-300 ease-in-out',
                showHistory ? 'grid-rows-[1fr] opacity-100 mt-3' : 'grid-rows-[0fr] opacity-0 mt-0 pointer-events-none'
              )}
            >
              <div className="overflow-hidden">
                <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                  {runs.length === 0 ? (
                    <p className="text-[11px] text-zinc-600 font-mono py-2 text-center">
                      No recent executions found in your account history.
                    </p>
                  ) : (
                    runs.slice(0, 5).map((r) => (
                      <div
                        key={r.id}
                        className="flex items-center justify-between p-2.5 rounded-xl bg-[#09090D] border border-white/[0.06] text-[11px] font-mono text-zinc-400 hover:border-white/20 transition-colors"
                      >
                        <div className="flex items-center gap-2 truncate">
                          <span
                            className={clsx(
                              'w-1.5 h-1.5 rounded-full',
                              r.status === 'completed' ? 'bg-emerald-400' : 'bg-rose-400'
                            )}
                          />
                          <span className="text-zinc-200 truncate">{r.tool_name || 'Tool'}</span>
                          <span className="text-zinc-500 text-[10px]">({r.model || 'model'})</span>
                        </div>
                        <div className="flex items-center gap-3 shrink-0 text-[10px] text-zinc-500">
                          {r.duration_ms && <span>{r.duration_ms}ms</span>}
                          <span>{timeAgo(r.created_at)}</span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
