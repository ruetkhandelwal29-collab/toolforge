import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import {
  Bot, Plus, Search, Play, Edit, Trash2,
  AlertCircle, Eye, EyeOff, Coins,
  Layers, RefreshCw, Sparkles
} from 'lucide-react'
import apiClient from '../services/apiClient'
import Badge from '../components/common/Badge'
import toast from 'react-hot-toast'

export default function AgentStudio() {
  const queryClient = useQueryClient()
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')

  // 1. Fetch Creator's Agents
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['creator-agents'],
    queryFn: () => apiClient.get('/api/agents/mine').then(r => r.data),
  })

  const agents = data?.agents ?? []

  // 2. Publish / Unpublish Mutation
  const publishMutation = useMutation({
    mutationFn: ({ id, is_published }) =>
      apiClient.patch(`/api/agents/${id}/publish`, { is_published }).then(r => r.data),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['creator-agents'] })
      queryClient.invalidateQueries({ queryKey: ['agent-marketplace'] })
      toast.success(data.message || 'Publication status updated')
    },
    onError: (err) => {
      toast.error(err.message || 'Failed to update publication status')
    },
  })

  // 3. Delete Mutation
  const deleteMutation = useMutation({
    mutationFn: (id) => apiClient.delete(`/api/agents/${id}`).then(r => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['creator-agents'] })
      queryClient.invalidateQueries({ queryKey: ['agent-marketplace'] })
      toast.success('Agent deleted successfully')
    },
    onError: (err) => {
      toast.error(err.message || 'Failed to delete agent')
    },
  })

  function handleDelete(agent) {
    if (window.confirm(`Are you sure you want to delete "${agent.name}"? This action cannot be undone.`)) {
      deleteMutation.mutate(agent.id)
    }
  }

  // Filter agents locally for quick responsiveness
  const filteredAgents = agents
    .filter(a => {
      if (statusFilter === 'all') return true
      if (statusFilter === 'published') return a.is_published
      if (statusFilter === 'draft') return !a.is_published && a.status === 'draft'
      if (statusFilter === 'disabled') return a.status === 'disabled'
      return true
    })
    .filter(a => {
      if (!search) return true
      const q = search.toLowerCase()
      return a.name.toLowerCase().includes(q) || a.description?.toLowerCase().includes(q)
    })

  // Metrics
  const totalAgents = agents.length
  const publishedCount = agents.filter(a => a.is_published).length
  const draftCount = agents.filter(a => !a.is_published).length
  const totalRuns = agents.reduce((acc, a) => acc + Number(a.run_count || 0), 0)

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      {/* ── Studio Header ── */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-white/8">
        <div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-brand-500/10 text-brand-300 border border-brand-500/20 mb-2">
            <Sparkles size={12} /> Creator Studio
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
            AI Agent Studio
          </h1>
          <p className="text-sm text-gray-400 mt-1">
            Build, configure, attach capabilities, and publish autonomous AI agents.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => refetch()}
            disabled={isFetching}
            title="Refresh agents"
            className="btn-secondary py-2 px-3 text-xs"
          >
            <RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} />
          </button>
          <Link
            to="/creator/agents/new"
            className="btn-primary py-2 px-4 text-xs font-semibold gap-1.5 shadow-md shadow-brand-600/20"
          >
            <Plus size={15} /> Create Agent
          </Link>
        </div>
      </div>

      {/* ── Stats Row ── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="card p-4 border-white/8 bg-surface-800/60">
          <p className="text-xs text-gray-400 font-medium">Total Agents</p>
          <p className="text-2xl font-bold text-white mt-1">{totalAgents}</p>
        </div>
        <div className="card p-4 border-white/8 bg-surface-800/60">
          <p className="text-xs text-gray-400 font-medium">Published</p>
          <p className="text-2xl font-bold text-emerald-400 mt-1">{publishedCount}</p>
        </div>
        <div className="card p-4 border-white/8 bg-surface-800/60">
          <p className="text-xs text-gray-400 font-medium">Drafts</p>
          <p className="text-2xl font-bold text-amber-400 mt-1">{draftCount}</p>
        </div>
        <div className="card p-4 border-white/8 bg-surface-800/60">
          <p className="text-xs text-gray-400 font-medium">Total Runs</p>
          <p className="text-2xl font-bold text-brand-300 mt-1">{totalRuns.toLocaleString()}</p>
        </div>
      </div>

      {/* ── Search & Filter Row ── */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative flex-1 max-w-sm">
          <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500" />
          <input
            type="text"
            placeholder="Search your agents..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="input pl-9 text-xs py-2 bg-surface-800/80 border-white/8"
          />
        </div>

        <div className="flex items-center gap-1.5 bg-surface-800 p-0.5 rounded-lg border border-white/8 text-xs font-medium">
          <button
            onClick={() => setStatusFilter('all')}
            className={`px-3 py-1.5 rounded-md transition-colors ${
              statusFilter === 'all' ? 'bg-brand-600 text-white' : 'text-gray-400 hover:text-white'
            }`}
          >
            All ({totalAgents})
          </button>
          <button
            onClick={() => setStatusFilter('published')}
            className={`px-3 py-1.5 rounded-md transition-colors ${
              statusFilter === 'published' ? 'bg-brand-600 text-white' : 'text-gray-400 hover:text-white'
            }`}
          >
            Published ({publishedCount})
          </button>
          <button
            onClick={() => setStatusFilter('draft')}
            className={`px-3 py-1.5 rounded-md transition-colors ${
              statusFilter === 'draft' ? 'bg-brand-600 text-white' : 'text-gray-400 hover:text-white'
            }`}
          >
            Drafts ({draftCount})
          </button>
        </div>
      </div>

      {/* ── Agents List / Table ── */}
      {isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="card p-5 animate-pulse flex items-center justify-between">
              <div className="space-y-2 flex-1">
                <div className="h-4 bg-white/5 rounded w-1/4" />
                <div className="h-3 bg-white/5 rounded w-1/2" />
              </div>
              <div className="h-8 bg-white/5 rounded w-24" />
            </div>
          ))}
        </div>
      ) : isError ? (
        <div className="card p-10 text-center space-y-3 border-red-500/20 bg-red-950/10">
          <AlertCircle size={32} className="mx-auto text-red-400" />
          <h3 className="text-base font-semibold text-white">Failed to load your agents</h3>
          <p className="text-xs text-gray-400 max-w-sm mx-auto">{error?.message}</p>
          <button onClick={() => refetch()} className="btn-secondary py-1.5 px-4 text-xs">
            Try Again
          </button>
        </div>
      ) : filteredAgents.length === 0 ? (
        <div className="card p-12 text-center space-y-3 border-white/8">
          <Bot size={36} className="mx-auto text-gray-600" />
          <h3 className="text-base font-semibold text-white">
            {search ? 'No matching agents found' : 'You have not created any agents yet'}
          </h3>
          <p className="text-xs text-gray-400 max-w-sm mx-auto">
            {search
              ? `No agents matched "${search}". Try adjusting your search query.`
              : 'Create your first autonomous agent and empower it with specialized tools and workflows.'}
          </p>
          {!search && (
            <Link to="/creator/agents/new" className="btn-primary py-2 px-4 text-xs inline-flex items-center gap-1.5 mt-2">
              <Plus size={14} /> Create Your First Agent
            </Link>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {filteredAgents.map((agent) => {
            const isFree = agent.pricing_type === 'free' || Number(agent.credits_per_run) === 0
            const capCount = agent.capabilities_count ?? 0

            return (
              <div
                key={agent.id}
                className="card p-5 border-white/8 hover:border-white/15 transition-all flex flex-col md:flex-row md:items-center justify-between gap-4"
              >
                {/* Agent info */}
                <div className="flex items-start gap-4 min-w-0 flex-1">
                  {agent.avatar_url ? (
                    <img
                      src={agent.avatar_url}
                      alt={agent.name}
                      className="w-12 h-12 rounded-xl object-cover border border-white/10 shrink-0 bg-surface-800"
                      onError={(e) => { e.currentTarget.style.display = 'none' }}
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-brand-600/30 to-brand-800/40 border border-brand-500/20 flex items-center justify-center text-brand-400 shrink-0">
                      <Bot size={24} />
                    </div>
                  )}

                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Link
                        to={`/creator/agents/${agent.id}/edit`}
                        className="text-base font-semibold text-white hover:text-brand-400 transition-colors"
                      >
                        {agent.name}
                      </Link>
                      {agent.is_published ? (
                        <Badge variant="success">Published</Badge>
                      ) : (
                        <Badge variant="neutral">Draft</Badge>
                      )}
                      {agent.is_approved ? (
                        <span className="badge bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 text-[10px]">
                          Approved
                        </span>
                      ) : (
                        <span className="badge bg-amber-500/10 text-amber-300 border border-amber-500/20 text-[10px]">
                          Pending Review
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-gray-400 line-clamp-1 max-w-xl">
                      {agent.description}
                    </p>

                    <div className="flex items-center gap-3 text-xs text-gray-500 pt-1 flex-wrap">
                      <span className="flex items-center gap-1">
                        <Layers size={12} className="text-brand-400" />
                        {capCount} {capCount === 1 ? 'capability' : 'capabilities'}
                      </span>
                      <span>·</span>
                      <span className="flex items-center gap-1">
                        <Coins size={12} className={isFree ? 'text-emerald-400' : 'text-amber-400'} />
                        {isFree ? 'Free' : `${agent.credits_per_run} credits/run`}
                      </span>
                      <span>·</span>
                      <span>Max {agent.max_steps} steps</span>
                      <span>·</span>
                      <span>{Number(agent.run_count || 0).toLocaleString()} runs</span>
                    </div>
                  </div>
                </div>

                {/* Actions */}
                <div className="flex items-center gap-2 shrink-0 pt-3 md:pt-0 border-t md:border-t-0 border-white/5">
                  <Link
                    to={`/agents/${agent.id}/run`}
                    title="Run & test agent"
                    className="btn-secondary py-1.5 px-3 text-xs gap-1"
                  >
                    <Play size={13} className="text-brand-400" /> Run
                  </Link>

                  <Link
                    to={`/creator/agents/${agent.id}/edit`}
                    title="Edit agent settings and capabilities"
                    className="btn-secondary py-1.5 px-3 text-xs gap-1"
                  >
                    <Edit size={13} /> Edit
                  </Link>

                  <button
                    onClick={() => publishMutation.mutate({ id: agent.id, is_published: !agent.is_published })}
                    disabled={publishMutation.isPending}
                    title={agent.is_published ? 'Unpublish agent' : 'Publish agent'}
                    className={`btn-ghost py-1.5 px-2.5 text-xs gap-1 border border-white/5 ${
                      agent.is_published ? 'hover:text-amber-300' : 'hover:text-emerald-300'
                    }`}
                  >
                    {agent.is_published ? <EyeOff size={14} /> : <Eye size={14} />}
                    {agent.is_published ? 'Unpublish' : 'Publish'}
                  </button>

                  <button
                    onClick={() => handleDelete(agent)}
                    disabled={deleteMutation.isPending}
                    title="Delete agent"
                    className="text-gray-500 hover:text-red-400 p-2 rounded-lg hover:bg-white/5 transition-colors"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
