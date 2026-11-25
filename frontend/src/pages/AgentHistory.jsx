import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  Bot, CheckCircle2, XCircle, AlertTriangle, Clock,
  Coins, Loader2, RefreshCw, Search, ArrowRight
} from 'lucide-react'
import apiClient from '../services/apiClient'
import { useAuth } from '../contexts/AuthContext'

const PAGE_SIZE = 15

function RunStatusBadge({ status }) {
  const map = {
    completed: 'bg-emerald-900/40 text-emerald-300 border-emerald-500/20',
    failed:    'bg-red-900/40 text-red-300 border-red-500/20',
    timeout:   'bg-amber-900/40 text-amber-300 border-amber-500/20',
    running:   'bg-brand-900/40 text-brand-300 border-brand-500/20',
    pending:   'bg-white/8 text-gray-400 border-white/10',
  }

  const icons = {
    completed: <CheckCircle2 size={11} />,
    failed:    <XCircle size={11} />,
    timeout:   <AlertTriangle size={11} />,
    running:   <Loader2 size={11} className="animate-spin" />,
    pending:   <Clock size={11} />,
  }

  return (
    <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium border ${map[status] || map.pending}`}>
      {icons[status] || icons.pending}
      <span className="capitalize">{status}</span>
    </span>
  )
}

function formatDate(ts) {
  if (!ts) return '—'
  const d = new Date(ts)
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export default function AgentHistory() {
  const { isAuthenticated } = useAuth()
  const [page, setPage] = useState(0)
  const [status, setStatus] = useState('all')
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')

  const handleSearchChange = (e) => {
    const val = e.target.value
    setSearch(val)
    setPage(0)
    clearTimeout(window._histTimer)
    window._histTimer = setTimeout(() => {
      setDebouncedSearch(val)
    }, 300)
  }

  const offset = page * PAGE_SIZE

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['user-agent-runs', page, status, debouncedSearch],
    queryFn: () => {
      const params = new URLSearchParams({
        limit: PAGE_SIZE,
        offset,
      })
      if (status !== 'all') params.set('status', status)
      if (debouncedSearch) params.set('q', debouncedSearch)
      return apiClient.get(`/api/agents/user/runs?${params.toString()}`).then(r => r.data)
    },
    enabled: isAuthenticated,
    staleTime: 15000,
  })

  const runs = data?.runs ?? []
  const total = data?.total ?? 0
  const pages = Math.ceil(total / PAGE_SIZE)

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      {/* ── Header ── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-white/8">
        <div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2.5">
            <Bot size={26} className="text-brand-400" />
            Agent Execution History
          </h1>
          <p className="text-sm text-gray-400 mt-1">
            Review past autonomous executions, inspection timelines, and credit usage.
          </p>
        </div>

        <button
          onClick={() => refetch()}
          disabled={isFetching}
          className="btn-secondary py-1.5 px-3 text-xs gap-1.5 self-start sm:self-auto"
        >
          <RefreshCw size={13} className={isFetching ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>

      {/* ── Filters ── */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative flex-1 max-w-sm">
          <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500" />
          <input
            type="text"
            placeholder="Search runs by goal or agent..."
            value={search}
            onChange={handleSearchChange}
            className="input pl-9 text-xs py-2 bg-surface-800/80 border-white/8"
          />
        </div>

        <div className="flex items-center gap-1.5 bg-surface-800 p-0.5 rounded-lg border border-white/8 text-xs font-medium">
          {['all', 'completed', 'running', 'failed'].map((s) => (
            <button
              key={s}
              onClick={() => { setStatus(s); setPage(0) }}
              className={`px-3 py-1.5 rounded-md capitalize transition-colors ${
                status === s ? 'bg-brand-600 text-white' : 'text-gray-400 hover:text-white'
              }`}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      {/* ── Runs List ── */}
      {isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="card p-5 animate-pulse flex items-center justify-between">
              <div className="space-y-2 flex-1">
                <div className="h-4 bg-white/5 rounded w-1/3" />
                <div className="h-3 bg-white/5 rounded w-2/3" />
              </div>
              <div className="h-8 bg-white/5 rounded w-20" />
            </div>
          ))}
        </div>
      ) : isError ? (
        <div className="card p-10 text-center space-y-3 border-red-500/20 bg-red-950/10">
          <h3 className="text-base font-semibold text-white">Failed to load execution history</h3>
          <p className="text-xs text-gray-400">{error?.message}</p>
          <button onClick={() => refetch()} className="btn-secondary py-1.5 px-4 text-xs">
            Try Again
          </button>
        </div>
      ) : runs.length === 0 ? (
        <div className="card p-12 text-center space-y-3 border-white/8">
          <Bot size={36} className="mx-auto text-gray-600" />
          <h3 className="text-base font-semibold text-white">No executions found</h3>
          <p className="text-xs text-gray-400 max-w-sm mx-auto">
            {debouncedSearch || status !== 'all'
              ? 'No runs matched your current search filters.'
              : 'You have not executed any AI agents yet. Discover published agents in the marketplace to get started.'}
          </p>
          <Link to="/agents" className="btn-primary py-2 px-4 text-xs inline-flex items-center gap-1.5 mt-2">
            Explore Agent Marketplace
          </Link>
        </div>
      ) : (
        <div className="space-y-3">
          {runs.map((r) => (
            <div
              key={r.id}
              className="card p-4 sm:p-5 border-white/8 hover:border-white/15 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="flex items-start gap-3.5 min-w-0 flex-1">
                <div className="w-10 h-10 rounded-xl bg-brand-600/20 border border-brand-500/20 flex items-center justify-center text-brand-400 shrink-0 mt-0.5">
                  <Bot size={20} />
                </div>

                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-white truncate max-w-xs">
                      {r.agent_name}
                    </span>
                    <RunStatusBadge status={r.status} />
                  </div>

                  <p className="text-xs text-gray-300 line-clamp-1 italic">
                    "{r.goal}"
                  </p>

                  <div className="flex items-center gap-3 text-xs text-gray-500 pt-1 flex-wrap">
                    <span>{formatDate(r.created_at)}</span>
                    <span>·</span>
                    <span>{r.steps_count || 0} steps</span>
                    {r.credits_total > 0 && (
                      <>
                        <span>·</span>
                        <span className="text-amber-400 font-medium flex items-center gap-1">
                          <Coins size={11} /> {r.credits_total} credits
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Action */}
              <div className="shrink-0 self-end sm:self-center">
                <Link
                  to={`/agents/runs/${r.id}`}
                  className="btn-secondary py-1.5 px-3 text-xs gap-1.5 font-medium"
                >
                  Inspect Run <ArrowRight size={13} />
                </Link>
              </div>
            </div>
          ))}

          {/* Pagination */}
          {pages > 1 && (
            <div className="flex items-center justify-between pt-4 border-t border-white/8 text-xs text-gray-400">
              <p>Page {page + 1} of {pages}</p>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setPage(p => Math.max(0, p - 1))}
                  disabled={page === 0}
                  className="btn-secondary py-1 px-3 text-xs disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  onClick={() => setPage(p => Math.min(pages - 1, p + 1))}
                  disabled={page >= pages - 1}
                  className="btn-secondary py-1 px-3 text-xs disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
