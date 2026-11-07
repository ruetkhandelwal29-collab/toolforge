import { useParams, Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  Bot, Play, Wrench, GitBranch, Coins,
  ArrowLeft, Edit, Layers, Sparkles
} from 'lucide-react'
import apiClient from '../services/apiClient'
import { useAuth } from '../contexts/AuthContext'
import LoadingSpinner from '../components/common/LoadingSpinner'
import Badge from '../components/common/Badge'

export default function AgentDetail() {
  const { id } = useParams()
  const { user, profile } = useAuth()

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['agent-detail', id],
    queryFn: () => apiClient.get(`/api/agents/${id}`).then(r => r.data),
    enabled: !!id,
    retry: 1,
  })

  const agent = data?.agent
  const isOwner = user && agent && agent.creator_id === user.id
  const isAdmin = profile?.role === 'admin'
  const isFree = agent?.pricing_type === 'free' || Number(agent?.credits_per_run) === 0
  const capabilities = agent?.capabilities || []

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[50vh]">
        <LoadingSpinner size="lg" />
      </div>
    )
  }

  if (isError || !agent) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center mx-auto text-gray-500">
          <Bot size={28} />
        </div>
        <h2 className="text-xl font-bold text-white">Agent Not Available</h2>
        <p className="text-sm text-gray-400">
          {error?.message || 'This agent could not be found or is awaiting publication and approval.'}
        </p>
        <Link to="/agents" className="btn-secondary py-2 px-4 text-xs inline-flex items-center gap-1.5">
          <ArrowLeft size={14} /> Back to Marketplace
        </Link>
      </div>
    )
  }

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      {/* ── Breadcrumb / Back ── */}
      <div className="flex items-center justify-between">
        <Link
          to="/agents"
          className="text-xs font-medium text-gray-400 hover:text-white flex items-center gap-1.5 transition-colors"
        >
          <ArrowLeft size={14} /> Back to Agent Marketplace
        </Link>
        {(isOwner || isAdmin) && (
          <Link
            to={`/creator/agents/${agent.id}/edit`}
            className="btn-secondary py-1.5 px-3 text-xs gap-1.5"
          >
            <Edit size={13} /> Edit in Studio
          </Link>
        )}
      </div>

      {/* ── Main Header Card ── */}
      <div className="card p-6 sm:p-8 border-white/10 relative overflow-hidden bg-gradient-to-br from-surface-800 to-surface-900">
        <div className="flex flex-col sm:flex-row items-start gap-6">
          {agent.avatar_url ? (
            <img
              src={agent.avatar_url}
              alt={agent.name}
              className="w-20 h-20 rounded-2xl object-cover border border-white/15 bg-surface-800 shrink-0 shadow-lg"
              onError={(e) => { e.currentTarget.style.display = 'none' }}
            />
          ) : (
            <div className="w-20 h-20 rounded-2xl bg-gradient-to-br from-brand-600/30 to-brand-800/40 border border-brand-500/30 flex items-center justify-center text-brand-400 shrink-0 shadow-lg">
              <Bot size={40} />
            </div>
          )}

          <div className="flex-1 min-w-0 space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
                {agent.name}
              </h1>
              {agent.is_published ? (
                <Badge variant="success">Published</Badge>
              ) : (
                <Badge variant="neutral">Draft</Badge>
              )}
              {agent.is_featured && (
                <span className="badge bg-amber-500/10 text-amber-300 border border-amber-500/20 text-[10px]">
                  Featured
                </span>
              )}
            </div>

            <p className="text-xs text-gray-400">
              Created by <span className="text-gray-200 font-medium">@{agent.creator_username || 'creator'}</span>
              {' · '}
              Updated {new Date(agent.updated_at || agent.created_at).toLocaleDateString()}
            </p>

            <p className="text-sm text-gray-300 leading-relaxed pt-1">
              {agent.description}
            </p>
          </div>

          {/* Pricing & Run CTA Box */}
          <div className="w-full sm:w-auto sm:min-w-[200px] p-4 rounded-xl bg-black/25 border border-white/8 space-y-3 flex flex-col justify-between shrink-0">
            <div>
              <p className="text-[11px] text-gray-400 uppercase tracking-wider font-semibold">
                Execution Pricing
              </p>
              <div className="flex items-baseline gap-1 mt-1">
                {isFree ? (
                  <span className="text-xl font-bold text-emerald-400">Free</span>
                ) : (
                  <>
                    <Coins size={18} className="text-amber-400 inline" />
                    <span className="text-xl font-bold text-white">{agent.credits_per_run}</span>
                    <span className="text-xs text-gray-400">credits / run</span>
                  </>
                )}
              </div>
            </div>

            <Link
              to={`/agents/${agent.id}/run`}
              className="btn-primary w-full py-2.5 text-xs font-semibold gap-2 justify-center shadow-md shadow-brand-600/30"
            >
              <Play size={14} className="fill-white" /> Run Agent Now
            </Link>
          </div>
        </div>
      </div>

      {/* ── Details Grid ── */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Left Column: Capabilities (2 cols) */}
        <div className="md:col-span-2 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              <Layers size={18} className="text-brand-400" />
              Attached Capabilities ({capabilities.length})
            </h2>
          </div>

          {capabilities.length === 0 ? (
            <div className="card p-8 text-center space-y-2 border-white/8">
              <Layers size={28} className="mx-auto text-gray-600" />
              <p className="text-sm text-gray-300">No capabilities enabled for this agent.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {capabilities.map((cap) => {
                const isTool = cap.capability_type === 'tool'
                const title = cap.label || cap.tool_name || cap.workflow_name || (isTool ? 'Tool' : 'Workflow')
                const desc = cap.description || cap.tool_description || cap.workflow_description || ''
                return (
                  <div
                    key={cap.id}
                    className="card p-4 border-white/8 hover:border-white/15 transition-all flex items-start gap-3.5"
                  >
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                      isTool
                        ? 'bg-white/[0.06] text-zinc-300 border border-white/15'
                        : 'bg-purple-500/10 text-purple-400 border border-purple-500/20'
                    }`}>
                      {isTool ? <Wrench size={18} /> : <GitBranch size={18} />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <h4 className="text-sm font-semibold text-white">{title}</h4>
                        <span className="text-[10px] uppercase font-bold tracking-wider px-1.5 py-0.2 rounded bg-white/5 text-gray-400">
                          {cap.capability_type}
                        </span>
                      </div>
                      {desc && (
                        <p className="text-xs text-gray-400 mt-1 leading-relaxed">
                          {desc}
                        </p>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Right Column: Execution Configuration & Limits */}
        <div className="space-y-6">
          <div className="card p-5 border-white/8 space-y-4">
            <h3 className="text-sm font-bold text-white uppercase tracking-wider text-gray-400">
              Execution Limits
            </h3>

            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between py-1.5 border-b border-white/5">
                <span className="text-gray-400">Max Planning Steps</span>
                <span className="font-semibold text-white">{agent.max_steps || 10} steps</span>
              </div>
              <div className="flex items-center justify-between py-1.5 border-b border-white/5">
                <span className="text-gray-400">Max Credit Budget</span>
                <span className="font-semibold text-white">{agent.max_budget_credits || 50} credits</span>
              </div>
              <div className="flex items-center justify-between py-1.5 border-b border-white/5">
                <span className="text-gray-400">Total Runs</span>
                <span className="font-semibold text-white">{Number(agent.run_count || 0).toLocaleString()}</span>
              </div>
              <div className="flex items-center justify-between py-1.5 border-b border-white/5">
                <span className="text-gray-400">AI Provider</span>
                <span className="font-semibold text-white capitalize">{agent.provider || 'Gemini'}</span>
              </div>
              <div className="flex items-center justify-between py-1.5">
                <span className="text-gray-400">Model Engine</span>
                <span className="font-mono text-xs text-brand-300">{agent.model || 'gemini-3.8-flash'}</span>
              </div>
            </div>
          </div>

          <div className="card p-5 border-white/8 bg-brand-950/20 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-brand-300">
              <Sparkles size={14} /> Autonomous Loop Protection
            </div>
            <p className="text-[11px] text-gray-400 leading-relaxed">
              Execution is guarded by atomic budget reservations, bounded step limits, and strict capability sandboxing to ensure safe, deterministic operations.
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
