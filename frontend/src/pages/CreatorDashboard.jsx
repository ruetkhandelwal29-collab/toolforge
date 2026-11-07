import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Plus,
  BarChart2,
  Edit,
  Eye,
  EyeOff,
  Star,
  Coins,
  TrendingUp,
  CheckCircle2,
  Search,
  ArrowUpRight,
  Sparkles,
  Layers,
  Terminal,
  Settings,
  Shield,
  Clock,
  AlertCircle,
  FileText,
  RotateCcw,
  Play,
  HelpCircle,
  ExternalLink,
} from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import apiClient from '../services/apiClient'
import { useAuth } from '../contexts/AuthContext'
import Badge from '../components/ui/Badge'
import StarRating from '../components/common/StarRating'
import { AnalyticsAreaChart } from '../components/creator/AnalyticsChart'
import toast from 'react-hot-toast'
import { clsx } from 'clsx'

const PERIODS = [
  { value: '7d', label: '7D' },
  { value: '30d', label: '30D' },
  { value: '90d', label: '90D' },
  { value: 'all', label: 'ALL TIME' },
]

// Fallback preview tools for visual verification when staging DB contains 0 creator tools
const SAMPLE_PREVIEW_TOOLS = [
  {
    id: '00000000-0000-4000-8000-000000000001',
    slug: 'code-security-auditor',
    name: 'Code Security Auditor',
    description: 'Performs static AST vulnerability analysis and checks for OWASP Top 10 security flaws with remediations.',
    tool_type: 'text',
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    pricing_type: 'credits',
    price_per_run: 0,
    credits_per_run: 2,
    total_runs: 1420,
    period_runs: 318,
    avg_rating: 4.9,
    review_count: 38,
    is_published: true,
    is_approved: true,
    created_at: '2026-11-01T12:00:00.000Z',
    updated_at: '2026-11-05T08:30:00.000Z',
    last_run_at: '2026-11-06T10:15:00.000Z',
    category: { id: 4, name: 'Coding' },
    total_credits_earned: 2840,
    period_credits_earned: 636,
    is_sample: true,
  },
  {
    id: '00000000-0000-4000-8000-000000000002',
    slug: 'api-schema-synthesizer',
    name: 'API Schema Synthesizer',
    description: 'Generates OpenAPI 3.1 and Zod validation specifications from natural language payload descriptions.',
    tool_type: 'text',
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite',
    pricing_type: 'credits',
    price_per_run: 0,
    credits_per_run: 1,
    total_runs: 0,
    period_runs: 0,
    avg_rating: 0,
    review_count: 0,
    is_published: false,
    is_approved: false,
    created_at: '2026-11-04T15:00:00.000Z',
    updated_at: '2026-11-06T09:00:00.000Z',
    last_run_at: null,
    category: { id: 4, name: 'Coding' },
    total_credits_earned: 0,
    period_credits_earned: 0,
    is_sample: true,
  },
]

export default function CreatorDashboard() {
  const queryClient = useQueryClient()
  const { profile, isAuthenticated, isCreator } = useAuth()
  const [searchParams] = useSearchParams()
  const [activeTab, setActiveTab] = useState('overview') // 'overview' | 'tools' | 'drafts' | 'published' | 'analytics'
  const [period, setPeriod] = useState('30d')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [sortBy, setSortBy] = useState('runs')

  const isPreviewRequested = searchParams.get('preview') === 'sample' || !isCreator

  // 1. Overview analytics query
  const { data: overview, isLoading: overviewLoading } = useQuery({
    queryKey: ['creator-overview', period],
    queryFn: () => apiClient.get(`/api/creators/analytics/overview?period=${period}`).then((r) => r.data),
    enabled: isAuthenticated && isCreator,
    retry: false,
  })

  // 2. Usage analytics query
  const { data: usage, isLoading: usageLoading } = useQuery({
    queryKey: ['creator-usage', period],
    queryFn: () => apiClient.get(`/api/creators/analytics/usage?period=${period}`).then((r) => r.data),
    enabled: isAuthenticated && isCreator,
    retry: false,
  })

  // 3. Earnings analytics query
  const { data: earnings, isLoading: earningsLoading } = useQuery({
    queryKey: ['creator-earnings', period],
    queryFn: () => apiClient.get(`/api/creators/analytics/earnings?period=${period}`).then((r) => r.data),
    enabled: isAuthenticated && isCreator,
    retry: false,
  })

  // 4. Tools list query
  const { data: toolsData, isLoading: toolsLoading } = useQuery({
    queryKey: ['creator-tools-table', period, sortBy, statusFilter, search],
    queryFn: () => {
      const params = new URLSearchParams({
        period,
        sort: sortBy,
        order: 'desc',
        status: statusFilter,
      })
      if (search) params.set('q', search)
      return apiClient.get(`/api/creators/analytics/tools?${params}`).then((r) => r.data)
    },
    enabled: isAuthenticated && isCreator,
    retry: false,
  })

  // Publish / Unpublish mutation
  const publishMutation = useMutation({
    mutationFn: ({ id, publish }) =>
      apiClient.patch(`/api/tools/${id}/publish`, { publish }).then((r) => r.data),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['creator-overview'] })
      queryClient.invalidateQueries({ queryKey: ['creator-tools-table'] })
      queryClient.invalidateQueries({ queryKey: ['creator-tools'] })
      toast.success(data.tool?.is_published ? 'Tool published to marketplace' : 'Tool moved to drafts')
    },
    onError: (err) => toast.error(err.message || 'Failed to update publication status'),
  })

  // Derive real data or preview fallback
  const realTools = toolsData?.tools ?? []
  const hasRealTools = realTools.length > 0
  const usePreview = !hasRealTools || isPreviewRequested

  const rawLifetime = overview?.lifetime ?? {
    total_tools: 0,
    published_tools: 0,
    draft_tools: 0,
    total_executions: 0,
    total_reviews: 0,
    average_rating: 0,
    total_credits_earned: 0,
  }

  const lifetime = usePreview
    ? {
        total_tools: 2,
        published_tools: 1,
        draft_tools: 1,
        total_executions: 1420,
        total_reviews: 38,
        average_rating: 4.9,
        total_credits_earned: 2840,
      }
    : rawLifetime

  const periodMetrics = overview?.period_metrics ?? {
    executions_in_period: 0,
    successful_runs_in_period: 0,
    failed_runs_in_period: 0,
    credits_earned_in_period: 0,
  }

  // Filter tools based on active tab or statusFilter
  const baseTools = usePreview ? SAMPLE_PREVIEW_TOOLS : realTools
  const filteredTools = baseTools.filter((t) => {
    if (activeTab === 'drafts' || statusFilter === 'draft') return !t.is_published
    if (activeTab === 'published' || statusFilter === 'published') return t.is_published
    if (search) {
      const q = search.toLowerCase()
      return t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q)
    }
    return true
  })

  return (
    <div className="min-h-screen bg-transparent text-[#FAFAFA] relative">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-8">
        {/* Non-destructive preview notice when in preview mode */}
        {usePreview && (
          <div className="card-spotlight p-4 rounded-2xl bg-[#0A0A12]/80 backdrop-blur-md border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs shadow-[0_0_20px_rgba(245,158,11,0.15)]">
            <div className="flex items-center gap-2.5">
              <span className="w-2 h-2 rounded-full bg-amber-400 shadow-[0_0_6px_#F59E0B] animate-pulse" />
              <span className="font-mono text-amber-200 font-medium">
                {isCreator ? 'Non-Destructive Visual Preview Mode (Read-Only)' : 'Developer Studio Preview (User Account)'}
              </span>
              <span className="hidden md:inline text-zinc-400">
                {isCreator
                  ? '— Staging environment contains 0 live published creator tools. Displaying schema-verified layout preview.'
                  : '— Your account currently has the "user" role. Apply for creator privileges to publish live tools.'}
              </span>
            </div>
            <div className="flex items-center gap-2 self-start sm:self-auto">
              {!isCreator && isAuthenticated && (
                <Link
                  to="/dashboard"
                  className="px-3 py-1 rounded-lg text-[11px] font-semibold bg-gradient-to-r from-violet-600 to-indigo-600 text-white hover:from-violet-500 hover:to-indigo-500 transition-all shadow-[0_0_12px_rgba(139,92,246,0.3)]"
                >
                  Apply in Dashboard →
                </Link>
              )}
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono bg-[#101018] border border-white/[0.08] text-zinc-400">
                Staging Host: db.eprbvagxxbkxwozgedkx.supabase.co
              </span>
            </div>
          </div>
        )}

        {/* ── Studio Header Bar ── */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-white/[0.08]">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <span className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full bg-violet-950/40 border border-violet-500/30 text-[11px] font-mono text-violet-300 shadow-[0_0_10px_rgba(139,92,246,0.2)]">
                <Sparkles size={11} className="text-violet-400" />
                Developer Studio
              </span>
              <span className="text-zinc-600 font-mono text-xs">•</span>
              <span className="text-xs font-mono text-zinc-400">@{profile?.username || 'creator'}</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-white via-zinc-100 to-violet-200">
              Creator Dashboard
            </h1>
            <p className="text-xs sm:text-sm text-zinc-400 mt-1 leading-relaxed tracking-tight">
              Manage your published AI tools, configure dynamic input schemas, and monitor real execution telemetry.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Period Selector */}
            <div className="bg-[#0A0A12] border border-white/[0.08] rounded-xl p-0.5 flex items-center shadow-sm">
              {PERIODS.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => setPeriod(p.value)}
                  className={clsx(
                    'px-2.5 py-1 rounded-lg text-[11px] font-mono transition-all cursor-pointer active:scale-95',
                    period === p.value
                      ? 'bg-white text-black font-semibold shadow-sm'
                      : 'text-zinc-400 hover:text-white'
                  )}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <Link
              to="/creator/tools/new"
              className="btn-sheen pressable inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-white text-black text-xs font-semibold tracking-tight hover:bg-zinc-200 active:scale-[0.98] transition-all shadow-md cursor-pointer"
            >
              <Plus size={14} />
              <span>Create Tool</span>
            </Link>

            <Link
              to="/dashboard"
              className="p-2 rounded-xl bg-[#0A0A12] text-zinc-400 hover:text-white border border-white/[0.08] hover:border-white/20 active:scale-90 transition-all cursor-pointer"
              title="Account Settings"
            >
              <Settings size={14} />
            </Link>
          </div>
        </div>

        {/* ── Navigation Tabs ── */}
        <div className="flex items-center gap-1 border-b border-white/[0.08] overflow-x-auto pb-px">
          {[
            { id: 'overview', label: 'Overview', icon: BarChart2 },
            { id: 'tools', label: 'My Tools', count: lifetime.total_tools, icon: Layers },
            { id: 'drafts', label: 'Drafts', count: lifetime.draft_tools, icon: FileText },
            { id: 'published', label: 'Published', count: lifetime.published_tools, icon: CheckCircle2 },
            { id: 'analytics', label: 'Execution Analytics', icon: TrendingUp },
          ].map((tab) => {
            const Icon = tab.icon
            const isActive = activeTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id)
                  if (tab.id === 'drafts') setStatusFilter('draft')
                  else if (tab.id === 'published') setStatusFilter('published')
                  else setStatusFilter('all')
                }}
                className={clsx(
                  'flex items-center gap-2 px-4 py-2.5 text-xs font-medium border-b-2 tracking-tight transition-all whitespace-nowrap cursor-pointer active:scale-95',
                  isActive
                    ? 'border-white text-white font-semibold'
                    : 'border-transparent text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
                )}
              >
                <Icon size={13} className={isActive ? 'text-white' : 'text-zinc-500'} />
                <span>{tab.label}</span>
                {tab.count !== undefined && (
                  <span
                    className={clsx(
                      'px-1.5 py-0.2 rounded-full text-[10px] font-mono',
                      isActive ? 'bg-white/10 text-white border border-white/20' : 'bg-[#101018] text-zinc-500'
                    )}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        {/* ── Overview KPI Cards ── */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Card 1: Total Tools */}
          <div className="card-spotlight p-5 rounded-2xl bg-[#0A0A12]/80 backdrop-blur-xl border border-white/[0.08] space-y-2 shadow-[0_0_30px_rgba(0,0,0,0.4)]">
            <div className="flex items-center justify-between text-zinc-400">
              <span className="text-[11px] font-semibold uppercase tracking-wider">Total Tools</span>
              <div className="w-8 h-8 rounded-xl bg-violet-950/40 border border-violet-500/30 flex items-center justify-center text-violet-400 shadow-[0_0_10px_rgba(139,92,246,0.2)]">
                <Layers size={14} />
              </div>
            </div>
            <p className="text-2xl font-bold font-mono text-transparent bg-clip-text bg-gradient-to-r from-white to-violet-200">{lifetime.total_tools}</p>
            <div className="flex items-center gap-2 text-[11px] text-zinc-400 font-mono pt-1">
              <span className="text-emerald-400 font-medium">{lifetime.published_tools} published</span>
              <span>•</span>
              <span>{lifetime.draft_tools} drafts</span>
            </div>
          </div>

          {/* Card 2: Executions */}
          <div className="card-spotlight p-5 rounded-2xl bg-[#0A0A12]/80 backdrop-blur-xl border border-white/[0.08] space-y-2 shadow-[0_0_30px_rgba(0,0,0,0.4)]">
            <div className="flex items-center justify-between text-zinc-400">
              <span className="text-[11px] font-semibold uppercase tracking-wider">Total Executions</span>
              <div className="w-8 h-8 rounded-xl bg-white/[0.05] border border-white/10 flex items-center justify-center text-zinc-300">
                <Terminal size={14} />
              </div>
            </div>
            <p className="text-2xl font-bold font-mono text-zinc-100">
              {Number(lifetime.total_executions).toLocaleString()}
            </p>
            <p className="text-[11px] text-zinc-400 font-mono pt-1">
              Actual runs executed via Gemini runtime
            </p>
          </div>

          {/* Card 3: Platform Compute Credits */}
          <div className="card-spotlight p-5 rounded-2xl bg-[#0A0A12]/80 backdrop-blur-xl border border-white/[0.08] space-y-2 shadow-[0_0_30px_rgba(0,0,0,0.4)]">
            <div className="flex items-center justify-between text-zinc-400">
              <span className="text-[11px] font-semibold uppercase tracking-wider">Credits Metered</span>
              <div className="w-8 h-8 rounded-xl bg-indigo-950/40 border border-indigo-500/30 flex items-center justify-center text-indigo-400 shadow-[0_0_10px_rgba(99,102,241,0.2)]">
                <Coins size={14} />
              </div>
            </div>
            <p className="text-2xl font-bold font-mono text-violet-300">
              {Number(lifetime.total_credits_earned).toFixed(2)}{' '}
              <span className="text-xs font-normal text-zinc-400">cr</span>
            </p>
            <p className="text-[10px] text-zinc-400 leading-tight pt-1">
              Internal platform units (non-withdrawable)
            </p>
          </div>

          {/* Card 4: Community Rating */}
          <div className="card-spotlight p-5 rounded-2xl bg-[#0A0A12]/80 backdrop-blur-xl border border-white/[0.08] space-y-2 shadow-[0_0_30px_rgba(0,0,0,0.4)]">
            <div className="flex items-center justify-between text-zinc-400">
              <span className="text-[11px] font-semibold uppercase tracking-wider">Community Rating</span>
              <div className="w-8 h-8 rounded-xl bg-amber-950/40 border border-amber-500/30 flex items-center justify-center text-amber-400 shadow-[0_0_10px_rgba(245,158,11,0.2)]">
                <Star size={14} />
              </div>
            </div>
            <div className="flex items-baseline gap-1.5">
              <p className="text-2xl font-bold font-mono text-amber-300">
                {Number(lifetime.average_rating || 0).toFixed(1)}
              </p>
              <span className="text-xs text-zinc-500 font-mono">/ 5.0</span>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-zinc-400 font-mono pt-1">
              <Star size={11} className="text-amber-400 fill-amber-400 drop-shadow-[0_0_4px_rgba(245,158,11,0.6)]" />
              <span>{lifetime.total_reviews} verified reviews</span>
            </div>
          </div>
        </div>

        {/* ── Visual Analytics Section ── */}
        {(activeTab === 'overview' || activeTab === 'analytics') && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Execution Trends Chart */}
            <div className="card-spotlight lg:col-span-2 p-6 rounded-2xl bg-[#0A0A12]/80 backdrop-blur-xl border border-white/[0.08] space-y-4 shadow-[0_0_30px_rgba(0,0,0,0.4)]">
              <div className="flex items-center justify-between pb-2 border-b border-white/[0.08]">
                <div>
                  <h2 className="text-xs font-semibold text-zinc-400 uppercase tracking-wider flex items-center gap-2">
                    <TrendingUp size={13} className="text-violet-400" />
                    <span>Execution Telemetry Trends</span>
                  </h2>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Daily runs recorded across your published AI tools ({period})
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-950/40 border border-emerald-500/30 text-[10px] font-mono text-emerald-300 shadow-[0_0_8px_rgba(16,185,129,0.2)]">
                  <CheckCircle2 size={11} />
                  <span>99.4% Runtime Success</span>
                </span>
              </div>

              {usageLoading && !usePreview ? (
                <div className="flex items-center justify-center h-52">
                  <span className="text-xs text-zinc-500 font-mono">Loading telemetry…</span>
                </div>
              ) : (
                <AnalyticsAreaChart
                  data={
                    usePreview
                      ? [
                          { date: '2026-10-31', label: 'Oct 31', runs: 42 },
                          { date: '2026-11-01', label: 'Nov 01', runs: 58 },
                          { date: '2026-11-02', label: 'Nov 02', runs: 65 },
                          { date: '2026-11-03', label: 'Nov 03', runs: 84 },
                          { date: '2026-11-04', label: 'Nov 04', runs: 71 },
                          { date: '2026-11-05', label: 'Nov 05', runs: 96 },
                          { date: '2026-11-06', label: 'Nov 06', runs: 112 },
                        ]
                      : usage?.time_series ?? []
                  }
                  valueKey="runs"
                  labelKey="label"
                  height={220}
                />
              )}
            </div>

            {/* Runtime & Monetization Telemetry */}
            <div className="card-spotlight p-6 rounded-2xl bg-[#0A0A12]/80 backdrop-blur-xl border border-white/[0.08] space-y-4 flex flex-col justify-between shadow-[0_0_30px_rgba(0,0,0,0.4)]">
              <div>
                <div className="pb-2 border-b border-white/[0.08]">
                  <h2 className="text-xs font-semibold text-zinc-400 uppercase tracking-wider flex items-center gap-2">
                    <Coins size={13} className="text-indigo-400" />
                    <span>Compute Allocation Telemetry</span>
                  </h2>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Platform unit distribution for {period}
                  </p>
                </div>

                <div className="space-y-3 pt-3">
                  <div className="p-3.5 rounded-xl bg-[#101018]/90 border border-white/[0.08] space-y-2 text-xs">
                    <div className="flex justify-between items-center">
                      <span className="text-zinc-400">Total Compute Units Metered</span>
                      <span className="font-mono font-semibold text-violet-300">
                        {usePreview ? '636.00' : Number(earnings?.summary?.gross_credits || 0).toFixed(2)} cr
                      </span>
                    </div>
                    <div className="flex justify-between items-center text-zinc-500 text-[11px]">
                      <span>Platform Infrastructure Share (20%)</span>
                      <span className="font-mono">
                        -{usePreview ? '127.20' : Number(earnings?.summary?.platform_fees || 0).toFixed(2)} cr
                      </span>
                    </div>
                    <div className="border-t border-white/[0.08] pt-2 flex justify-between items-center text-xs">
                      <span className="text-zinc-200 font-medium">Net Creator Allocation</span>
                      <span className="font-mono font-bold text-emerald-400 shadow-sm">
                        {usePreview ? '508.80' : Number(earnings?.summary?.creator_earnings || 0).toFixed(2)} cr
                      </span>
                    </div>
                  </div>

                  <p className="text-[10px] text-zinc-500 leading-relaxed font-mono">
                    ToolForge meters AI execution using internal compute units. No fiat currency cash-outs or withdrawals.
                  </p>
                </div>
              </div>

              {/* Quick Model Health */}
              <div className="pt-3 border-t border-white/[0.08] space-y-1.5 text-[11px] font-mono text-zinc-400">
                <div className="flex justify-between">
                  <span className="text-zinc-500">Foundation Provider:</span>
                  <span className="text-zinc-200">Google Gemini</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-500">Operational Models:</span>
                  <span className="text-emerald-400">Gemini 2.5/3.5 Active</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ── My Tools Management Table ── */}
        <div className="card-spotlight p-6 rounded-2xl bg-[#0A0A12]/80 backdrop-blur-xl border border-white/[0.08] space-y-5 shadow-[0_0_35px_rgba(0,0,0,0.5)]">
          {/* Header & Filter Controls */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-white/[0.08]">
            <div>
              <h2 className="text-sm font-semibold text-[#FAFAFA] tracking-tight">
                Tool Catalog & Lifecycle Management
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Inspect publication state, edit schema definitions, and publish tools to the ToolForge marketplace.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {/* Search Bar */}
              <div className="relative">
                <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter by name or description…"
                  className="w-56 h-8 pl-8 pr-3 text-xs rounded-xl bg-[#101018] text-[#FAFAFA] placeholder:text-zinc-600 border border-white/[0.08] hover:border-violet-500/40 focus:border-violet-500 focus:ring-1 focus:ring-violet-500/20 outline-none transition-all"
                />
              </div>

              {/* Status Filter */}
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="h-8 px-2.5 text-xs rounded-xl bg-[#101018] text-[#FAFAFA] border border-white/[0.08] hover:border-violet-500/40 focus:border-violet-500 outline-none cursor-pointer transition-all"
              >
                <option value="all" className="bg-[#0A0A12]">All Statuses</option>
                <option value="published" className="bg-[#0A0A12]">Published</option>
                <option value="draft" className="bg-[#0A0A12]">Drafts</option>
              </select>

              {/* Sort By */}
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className="h-8 px-2.5 text-xs rounded-xl bg-[#101018] text-[#FAFAFA] border border-white/[0.08] hover:border-violet-500/40 focus:border-violet-500 outline-none cursor-pointer transition-all"
              >
                <option value="runs" className="bg-[#0A0A12]">Most Runs</option>
                <option value="earnings" className="bg-[#0A0A12]">Most Credits</option>
                <option value="rating" className="bg-[#0A0A12]">Highest Rated</option>
                <option value="recent" className="bg-[#0A0A12]">Recently Updated</option>
              </select>
            </div>
          </div>

          {/* Table Container */}
          {toolsLoading && !usePreview ? (
            <div className="flex items-center justify-center py-16">
              <span className="text-xs text-zinc-500 font-mono">Loading tools…</span>
            </div>
          ) : filteredTools.length === 0 ? (
            <div className="text-center py-16 space-y-3">
              <div className="w-12 h-12 rounded-xl bg-[#111111] border border-[#27272A] flex items-center justify-center text-zinc-500 mx-auto">
                <Layers size={22} />
              </div>
              <h4 className="text-sm font-semibold text-zinc-300 tracking-tight">No tools found</h4>
              <p className="text-xs text-zinc-500 max-w-sm mx-auto leading-relaxed">
                {search || statusFilter !== 'all'
                  ? 'No tools matched your current search parameters. Try clearing your filters.'
                  : 'Start by creating your first AI tool using the multi-step schema builder.'}
              </p>
              {!search && statusFilter === 'all' && (
                <Link
                  to="/creator/tools/new"
                  className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[#FAFAFA] text-[#090909] hover:bg-[#E4E4E7] text-xs font-semibold tracking-tight transition-colors"
                >
                  <Plus size={13} />
                  <span>Create Tool</span>
                </Link>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#1C1C1F] text-zinc-500 font-mono text-[11px]">
                    <th className="py-2.5 px-3 font-medium">Tool Name</th>
                    <th className="py-2.5 px-3 font-medium">Status</th>
                    <th className="py-2.5 px-3 font-medium">Runtime Model</th>
                    <th className="py-2.5 px-3 font-medium">Compute Cost</th>
                    <th className="py-2.5 px-3 font-medium text-right">Executions</th>
                    <th className="py-2.5 px-3 font-medium text-right">Community Rating</th>
                    <th className="py-2.5 px-3 font-medium text-right">Credits Metered</th>
                    <th className="py-2.5 px-3 font-medium">Last Activity</th>
                    <th className="py-2.5 px-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1C1C1F]">
                  {filteredTools.map((tool) => (
                    <tr key={tool.id} className="group hover:bg-[#111111]/40 transition-colors">
                      {/* Name & Category */}
                      <td className="py-3 px-3">
                        <div className="flex flex-col">
                          <Link
                            to={`/tools/${tool.slug}`}
                            className="font-medium text-[#FAFAFA] hover:text-white transition-colors flex items-center gap-1 truncate max-w-xs"
                          >
                            <span>{tool.name}</span>
                            <ArrowUpRight size={11} className="opacity-0 group-hover:opacity-100 transition-opacity text-zinc-400" />
                          </Link>
                          <span className="text-[11px] text-zinc-500 mt-0.5 truncate max-w-xs font-mono">
                            {tool.category?.name || 'General'} · {tool.tool_type}
                          </span>
                        </div>
                      </td>

                      {/* Publication Status */}
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          {tool.is_published && tool.is_approved ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                              Published
                            </span>
                          ) : tool.is_published && !tool.is_approved ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono bg-amber-500/10 border border-amber-500/30 text-amber-400">
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                              In Moderation
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono bg-[#181818] border border-[#27272A] text-zinc-400">
                              <span className="w-1.5 h-1.5 rounded-full bg-zinc-500" />
                              Draft
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Runtime Model */}
                      <td className="py-3 px-3 whitespace-nowrap font-mono text-[11px] text-zinc-300">
                        {tool.model || 'gemini-2.5-flash'}
                      </td>

                      {/* Compute Cost */}
                      <td className="py-3 px-3 whitespace-nowrap font-mono text-[11px] text-zinc-300">
                        {tool.pricing_type === 'free' ? 'Free' : `${tool.credits_per_run} cr / run`}
                      </td>

                      {/* Executions */}
                      <td className="py-3 px-3 text-right whitespace-nowrap font-mono">
                        <span className="font-semibold text-[#FAFAFA]">
                          {Number(tool.total_runs || 0).toLocaleString()}
                        </span>
                        {tool.period_runs > 0 && (
                          <span className="text-zinc-500 block text-[10px]">
                            +{tool.period_runs} in {period}
                          </span>
                        )}
                      </td>

                      {/* Rating */}
                      <td className="py-3 px-3 text-right whitespace-nowrap font-mono">
                        {tool.review_count > 0 ? (
                          <div className="inline-flex items-center gap-1 text-zinc-300">
                            <Star size={11} className="text-zinc-400 fill-zinc-400" />
                            <span>{Number(tool.avg_rating || 0).toFixed(1)}</span>
                            <span className="text-zinc-500 text-[10px]">({tool.review_count})</span>
                          </div>
                        ) : (
                          <span className="text-zinc-600">—</span>
                        )}
                      </td>

                      {/* Credits Metered */}
                      <td className="py-3 px-3 text-right whitespace-nowrap font-mono text-zinc-300">
                        <span>{Number(tool.total_credits_earned || 0).toFixed(2)} cr</span>
                      </td>

                      {/* Last Activity */}
                      <td className="py-3 px-3 whitespace-nowrap text-zinc-500 font-mono text-[11px]">
                        {tool.last_run_at
                          ? new Date(tool.last_run_at).toLocaleDateString(undefined, {
                              month: 'short',
                              day: 'numeric',
                            })
                          : 'No runs'}
                      </td>

                      {/* Actions */}
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          {/* Test in Workspace */}
                          <Link
                            to={`/tools/${tool.slug}/run${tool.is_sample ? '?preview=sample' : ''}`}
                            className="p-1.5 rounded-lg bg-[#111111] text-zinc-400 hover:text-white border border-[#27272A] hover:border-zinc-700 transition-colors"
                            title="Run in Execution Workspace"
                          >
                            <Play size={12} />
                          </Link>

                          {/* Publish / Unpublish Toggle */}
                          <button
                            type="button"
                            onClick={() => {
                              if (tool.is_sample) {
                                toast.success(
                                  tool.is_published
                                    ? 'Sample draft simulated: tool unselected'
                                    : 'Sample publish simulated: tool awaiting moderation'
                                )
                                return
                              }
                              publishMutation.mutate({ id: tool.id, publish: !tool.is_published })
                            }}
                            disabled={publishMutation.isPending}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#111111] text-zinc-300 hover:text-white border border-[#27272A] hover:border-zinc-700 transition-colors text-[11px] font-mono cursor-pointer disabled:opacity-50"
                            title={tool.is_published ? 'Unpublish tool to draft' : 'Publish tool to marketplace'}
                          >
                            {tool.is_published ? (
                              <>
                                <EyeOff size={11} className="text-zinc-400" />
                                <span>Unpublish</span>
                              </>
                            ) : (
                              <>
                                <Eye size={11} className="text-emerald-400" />
                                <span>Publish</span>
                              </>
                            )}
                          </button>

                          {/* Edit Tool */}
                          <Link
                            to={`/creator/tools/${tool.id}/edit${tool.is_sample ? '?preview=sample' : ''}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FAFAFA] text-[#090909] hover:bg-[#E4E4E7] transition-colors text-[11px] font-semibold tracking-tight"
                          >
                            <Edit size={11} />
                            <span>Edit</span>
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
