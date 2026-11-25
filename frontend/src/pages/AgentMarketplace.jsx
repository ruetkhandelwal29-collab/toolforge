import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Bot, Search, Sparkles, ArrowUpDown, RefreshCw, AlertCircle
} from 'lucide-react'
import apiClient from '../services/apiClient'
import AgentCard from '../components/agents/AgentCard'

const PAGE_SIZE = 24

export default function AgentMarketplace() {
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [sort, setSort] = useState('popular')
  const [pricing, setPricing] = useState('all')
  const [page, setPage] = useState(0)

  // Debounce search
  const handleSearchChange = (e) => {
    const val = e.target.value
    setSearch(val)
    setPage(0)
    clearTimeout(window._searchTimer)
    window._searchTimer = setTimeout(() => {
      setDebouncedSearch(val)
    }, 300)
  }

  const offset = page * PAGE_SIZE

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['agent-marketplace', debouncedSearch, sort, pricing, page],
    queryFn: () => {
      const params = new URLSearchParams({
        limit: PAGE_SIZE,
        offset,
        sort,
      })
      if (debouncedSearch) params.set('q', debouncedSearch)
      if (pricing !== 'all') params.set('pricing', pricing)
      return apiClient.get(`/api/agents?${params.toString()}`).then(r => r.data)
    },
    staleTime: 60000,
  })

  const agents = data?.agents ?? []
  const total = data?.total ?? 0
  const totalPages = Math.ceil(total / PAGE_SIZE)

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      {/* ── Marketplace Hero Banner ── */}
      <div className="relative overflow-hidden rounded-2xl border border-white/8 bg-surface-900 p-8 sm:p-10">
        <div className="relative z-10 max-w-2xl space-y-3">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-brand-500/10 text-brand-300 border border-brand-500/20">
            <Sparkles size={13} /> Autonomous Intelligence
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
            AI Agent Marketplace
          </h1>
          <p className="text-gray-300 text-sm sm:text-base leading-relaxed">
            Discover and execute goal-driven AI agents equipped with multi-step reasoning, specialized tools, and composable workflows.
          </p>
        </div>
      </div>

      {/* ── Search & Filter Controls ── */}
      <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between pb-2">
        {/* Search */}
        <div className="relative flex-1 max-w-md">
          <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500" />
          <input
            type="text"
            placeholder="Search agents by name or capability..."
            value={search}
            onChange={handleSearchChange}
            className="input pl-10 text-sm py-2.5 bg-surface-800/80 border-white/8"
          />
        </div>

        {/* Filters and Sort */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* Pricing filter */}
          <div className="flex items-center bg-surface-800 rounded-lg p-0.5 border border-white/8 text-xs font-medium">
            <button
              onClick={() => { setPricing('all'); setPage(0) }}
              className={`px-3 py-1.5 rounded-md transition-colors ${
                pricing === 'all' ? 'bg-brand-600 text-white' : 'text-gray-400 hover:text-white'
              }`}
            >
              All
            </button>
            <button
              onClick={() => { setPricing('free'); setPage(0) }}
              className={`px-3 py-1.5 rounded-md transition-colors ${
                pricing === 'free' ? 'bg-brand-600 text-white' : 'text-gray-400 hover:text-white'
              }`}
            >
              Free
            </button>
            <button
              onClick={() => { setPricing('credits'); setPage(0) }}
              className={`px-3 py-1.5 rounded-md transition-colors ${
                pricing === 'credits' ? 'bg-brand-600 text-white' : 'text-gray-400 hover:text-white'
              }`}
            >
              Credits
            </button>
          </div>

          {/* Sort dropdown */}
          <div className="flex items-center gap-1.5 bg-surface-800 rounded-lg px-2.5 py-1.5 border border-white/8 text-xs text-gray-300">
            <ArrowUpDown size={13} className="text-gray-400" />
            <select
              value={sort}
              onChange={(e) => { setSort(e.target.value); setPage(0) }}
              className="bg-transparent text-xs text-gray-200 focus:outline-none cursor-pointer"
            >
              <option value="popular" className="bg-surface-800">Most Popular</option>
              <option value="newest" className="bg-surface-800">Newest</option>
              <option value="name" className="bg-surface-800">Name (A-Z)</option>
            </select>
          </div>

          {/* Refresh */}
          <button
            onClick={() => refetch()}
            disabled={isFetching}
            title="Refresh agents"
            className="btn-secondary p-2 text-xs"
          >
            <RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* ── Content Grid ── */}
      {isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="card p-5 space-y-4 animate-pulse">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-xl bg-white/5" />
                <div className="space-y-1.5 flex-1">
                  <div className="h-4 bg-white/5 rounded w-3/4" />
                  <div className="h-3 bg-white/5 rounded w-1/2" />
                </div>
              </div>
              <div className="h-10 bg-white/5 rounded" />
              <div className="h-8 bg-white/5 rounded" />
            </div>
          ))}
        </div>
      ) : isError ? (
        <div className="card p-10 text-center space-y-3 border-red-500/20 bg-red-950/10">
          <AlertCircle size={32} className="mx-auto text-red-400" />
          <h3 className="text-base font-semibold text-white">Failed to load agents</h3>
          <p className="text-xs text-gray-400 max-w-sm mx-auto">{error?.message || 'Network error occurred'}</p>
          {error?.requestId && (
            <p className="text-[10px] text-gray-500 font-mono">Request ID: {error.requestId}</p>
          )}
          <button onClick={() => refetch()} className="btn-secondary py-1.5 px-4 text-xs">
            Try Again
          </button>
        </div>
      ) : agents.length === 0 ? (
        <div className="card p-12 text-center space-y-3 border-white/8">
          <Bot size={36} className="mx-auto text-gray-600" />
          <h3 className="text-base font-semibold text-white">No published agents found</h3>
          <p className="text-xs text-gray-400 max-w-sm mx-auto">
            {debouncedSearch
              ? `No agents matched "${debouncedSearch}". Try adjusting your search term or filters.`
              : 'There are currently no published AI agents in the marketplace. Check back soon!'}
          </p>
          {debouncedSearch && (
            <button
              onClick={() => { setSearch(''); setDebouncedSearch(''); setPricing('all') }}
              className="btn-ghost text-xs"
            >
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {agents.map((agent) => (
              <AgentCard key={agent.id} agent={agent} />
            ))}
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between pt-6 border-t border-white/8 text-xs text-gray-400">
              <p>
                Showing {offset + 1}–{Math.min(offset + PAGE_SIZE, total)} of {total} agents
              </p>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  disabled={page === 0}
                  className="btn-secondary py-1.5 px-3 text-xs disabled:opacity-40"
                >
                  Previous
                </button>
                <span className="px-2 text-gray-300 font-medium">
                  {page + 1} / {totalPages}
                </span>
                <button
                  onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                  disabled={page >= totalPages - 1}
                  className="btn-secondary py-1.5 px-3 text-xs disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
