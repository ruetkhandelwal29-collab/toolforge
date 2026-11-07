import { useState } from 'react'
import { useParams, Link, useSearchParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Star,
  Heart,
  Play,
  ArrowLeft,
  User,
  BarChart2,
  Zap,
  Loader2,
  Flag,
  X,
  Code,
  Shield,
  Coins,
  Cpu,
  Layers,
  Sparkles,
  ExternalLink,
  CheckCircle2,
  AlertCircle,
  HelpCircle,
  Terminal,
} from 'lucide-react'
import apiClient from '../services/apiClient'
import { useAuth } from '../contexts/AuthContext'
import Badge from '../components/ui/Badge'
import DynamicToolRunner from '../components/tool/DynamicToolRunner'
import ReviewList from '../components/reviews/ReviewList'
import ToolCard from '../components/marketplace/ToolCard'
import toast from 'react-hot-toast'
import { clsx } from 'clsx'

function formatCount(n) {
  if (!n) return '0'
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M'
  if (n >= 1_000) return (n / 1_000).toFixed(1) + 'K'
  return String(n)
}

// Fallback preview tool for visual verification when staging DB contains 0 published tools
const SAMPLE_PREVIEW_TOOL = {
  id: '00000000-0000-4000-8000-000000000001',
  slug: 'code-security-auditor',
  name: 'Code Security Auditor',
  description: 'Performs static AST vulnerability analysis and checks for OWASP Top 10 security flaws with remediations.',
  long_description: `The Code Security Auditor analyzes source code fragments, function declarations, and infrastructure configurations to detect common vulnerability patterns including SQL injection, cross-site scripting (XSS), insecure deserialization, and unvalidated redirects.

It generates structured markdown reports highlighting affected line numbers, vulnerability severity levels (Critical, High, Medium, Low), and verified drop-in remediations powered by Google Gemini 2.5 Flash with strict JSON schema validation.`,
  thumbnail_url: null,
  tool_type: 'analysis',
  provider: 'gemini',
  model: 'gemini-2.5-flash',
  pricing_type: 'credits',
  price_per_run: 0,
  credits_per_run: 2,
  run_count: 1420,
  avg_rating: 4.9,
  review_count: 38,
  is_featured: true,
  is_favorited: false,
  created_at: '2026-11-01T12:00:00.000Z',
  category: { id: 4, name: 'Coding' },
  creator: {
    id: 'creator-sample-1',
    username: 'security_lead',
    avatar_url: null,
    bio: 'Enterprise security researcher specializing in automated AST vulnerability detection and secure runtime architecture.',
  },
  input_schema: [
    {
      name: 'target_code',
      label: 'Target Source Code',
      type: 'textarea',
      required: true,
      placeholder: 'Paste JavaScript/TypeScript or Python code to audit...',
    },
    {
      name: 'severity_threshold',
      label: 'Minimum Severity Threshold',
      type: 'select',
      required: false,
      options: ['All', 'Low+', 'Medium+', 'High+', 'Critical Only'],
      default: 'Medium+',
    },
    {
      name: 'include_remediations',
      label: 'Generate Remediations',
      type: 'boolean',
      required: false,
      default: true,
      placeholder: 'Include drop-in patch recommendations in the output',
    },
  ],
}

export default function ToolDetail({ initialRunnerOpen = false }) {
  const { slug } = useParams()
  const [searchParams] = useSearchParams()
  const { isAuthenticated } = useAuth()
  const queryClient = useQueryClient()
  const [runnerOpen, setRunnerOpen] = useState(initialRunnerOpen || searchParams.get('run') === 'true')
  const [reportModalOpen, setReportModalOpen] = useState(false)
  const [reportReason, setReportReason] = useState('Inappropriate or harmful content')
  const [reportDetails, setReportDetails] = useState('')
  const [isHeartPopping, setIsHeartPopping] = useState(false)

  // Non-destructive preview query parameter or sample slug detection
  const isPreviewRequested = searchParams.get('preview') === 'sample' || slug === 'code-security-auditor'

  // Primary API Query
  const { data: realTool, isLoading, isError } = useQuery({
    queryKey: ['tool', slug],
    queryFn: () => apiClient.get(`/api/tools/${slug}`).then((r) => r.data.tool),
    retry: false,
  })

  // Use real tool if found; otherwise, if preview is requested and tool is absent, use sample tool
  const tool = realTool || (isPreviewRequested && !realTool ? SAMPLE_PREVIEW_TOOL : null)

  // Query Related Tools within same category
  const categoryId = tool?.category?.id
  const { data: relatedData } = useQuery({
    queryKey: ['related-tools', categoryId],
    queryFn: () => apiClient.get(`/api/tools?category=${categoryId}&limit=4`).then((r) => r.data.tools),
    enabled: Boolean(categoryId),
    staleTime: 1000 * 60 * 5,
  })
  const relatedTools = (relatedData ?? []).filter((t) => t.id !== tool?.id)

  // Favorite Mutation
  const favMutation = useMutation({
    mutationFn: () => {
      if (!tool) return
      if (tool.is_favorited) {
        return apiClient.delete(`/api/favorites/${tool.id}`).then((r) => r.data)
      } else {
        return apiClient.post(`/api/favorites/${tool.id}`).then((r) => r.data)
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tool', slug] })
      queryClient.invalidateQueries({ queryKey: ['favorites'] })
      queryClient.invalidateQueries({ queryKey: ['tools'] })
      toast.success(tool?.is_favorited ? 'Removed from favorites' : 'Saved to favorites')
    },
    onError: (err) => toast.error(err.message || 'Failed to update favorite'),
  })

  // Report Mutation
  const reportMutation = useMutation({
    mutationFn: () =>
      apiClient.post(`/api/tools/${tool.id}/report`, {
        reason: reportReason,
        details: reportDetails,
      }),
    onSuccess: () => {
      toast.success('Report submitted to ToolForge moderators.')
      setReportModalOpen(false)
      setReportDetails('')
    },
    onError: (err) => {
      toast.error(err.message || 'Failed to submit report')
    },
  })

  // Loading State
  if (isLoading && !isPreviewRequested) {
    return (
      <div className="min-h-screen bg-[#000000] text-[#FAFAFA]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <div className="h-4 w-32 bg-[#181818] rounded animate-pulse mb-8" />
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            <div className="lg:col-span-2 space-y-6">
              <div className="p-6 rounded-xl bg-[#090909] border border-[#27272A] space-y-4">
                <div className="flex gap-4">
                  <div className="w-16 h-16 rounded-xl bg-[#111111] animate-pulse" />
                  <div className="flex-1 space-y-2">
                    <div className="h-6 w-1/2 bg-[#181818] rounded animate-pulse" />
                    <div className="h-4 w-1/3 bg-[#111111] rounded animate-pulse" />
                  </div>
                </div>
              </div>
              <div className="p-6 rounded-xl bg-[#090909] border border-[#27272A] h-48 animate-pulse" />
            </div>
            <div className="space-y-6">
              <div className="p-6 rounded-xl bg-[#090909] border border-[#27272A] h-64 animate-pulse" />
            </div>
          </div>
        </div>
      </div>
    )
  }

  // Not Found State
  if ((isError || !tool) && !isPreviewRequested) {
    return (
      <div className="min-h-screen bg-[#000000] text-[#FAFAFA] flex items-center justify-center p-4">
        <div className="max-w-md w-full p-8 rounded-xl bg-[#090909] border border-[#27272A] text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-[#181818] border border-[#27272A] text-zinc-400 flex items-center justify-center mx-auto">
            <AlertCircle size={22} className="text-zinc-400" />
          </div>
          <h1 className="text-lg font-bold text-[#FAFAFA] tracking-tight">Tool Not Found</h1>
          <p className="text-xs text-[#A1A1AA] leading-relaxed">
            The requested tool with slug <code className="font-mono text-zinc-300">"{slug}"</code> does not exist or has not been published in this environment.
          </p>
          <div className="pt-2">
            <Link
              to="/marketplace"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FAFAFA] text-[#090909] hover:bg-[#E4E4E7] text-xs font-semibold tracking-tight transition-colors"
            >
              <ArrowLeft size={13} />
              <span>Back to Marketplace</span>
            </Link>
          </div>
        </div>
      </div>
    )
  }

  const pricingLabel =
    tool.pricing_type === 'free'
      ? 'Free'
      : tool.pricing_type === 'credits'
      ? `${tool.credits_per_run} Credit${tool.credits_per_run !== 1 ? 's' : ''} / run`
      : `$${Number(tool.price_per_run).toFixed(2)} / run`

  const schema = tool.input_schema ?? []

  return (
    <div className="min-h-screen bg-transparent text-[#FAFAFA] relative">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
        {runnerOpen ? (
          <div className="space-y-6">
            {/* Navigation Breadcrumb with "Back to Overview" */}
            <div className="flex items-center justify-between pb-6 mb-6 border-b border-white/[0.08]">
              <button
                type="button"
                onClick={() => setRunnerOpen(false)}
                className="inline-flex items-center gap-2 text-xs font-medium text-zinc-400 hover:text-white transition-colors tracking-tight cursor-pointer"
              >
                <ArrowLeft size={13} />
                <span>Back to Tool Overview</span>
              </button>

              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-violet-950/40 border border-violet-500/30 text-[11px] font-mono text-violet-300 shadow-[0_0_12px_rgba(139,92,246,0.2)]">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_#10B981] animate-pulse"></span>
                  Execution Workspace Mode
                </span>
              </div>
            </div>

            {/* Full Width Tool Execution Workspace */}
            <div className="w-full">
              <DynamicToolRunner tool={tool} onClose={() => setRunnerOpen(false)} />
            </div>
          </div>
        ) : (
          <div>
            {/* Navigation Breadcrumb */}
            <div className="flex items-center justify-between pb-6 mb-6 border-b border-white/[0.08]">
              <Link
                to="/marketplace"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 hover:text-white transition-colors tracking-tight"
              >
                <ArrowLeft size={13} />
                <span>Marketplace</span>
                <span className="text-zinc-600">/</span>
                <span className="text-zinc-200">{tool.category?.name || 'Tools'}</span>
              </Link>

              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#0A0A10] border border-emerald-500/30 text-[11px] font-mono text-emerald-300 shadow-[0_0_10px_rgba(16,185,129,0.15)]">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_#10B981]"></span>
                  Verified Schema Runtime
                </span>
              </div>
            </div>

            {/* Main Product Layout: 2 Columns */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
              {/* Left Column (2 Cols): Identity, Overview, Schema, Output Preview, Reviews */}
              <div className="lg:col-span-2 space-y-6">
            {/* 1. Tool Identity Card */}
            <div className="card-spotlight p-6 sm:p-7 rounded-2xl bg-[#0A0A12]/80 backdrop-blur-xl border border-white/[0.08] relative shadow-[0_0_35px_rgba(0,0,0,0.5)]">
              <div className="flex flex-col sm:flex-row items-start gap-5">
                {/* Thumbnail / Icon Container */}
                <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-gradient-to-tr from-violet-600/25 to-indigo-600/20 border border-violet-500/30 flex items-center justify-center shrink-0 overflow-hidden shadow-[0_0_20px_rgba(139,92,246,0.25)]">
                  {tool.thumbnail_url ? (
                    <img src={tool.thumbnail_url} className="w-full h-full object-cover" alt={tool.name} />
                  ) : (
                    <Zap size={32} className="text-violet-300 drop-shadow-[0_0_8px_rgba(139,92,246,0.6)]" />
                  )}
                </div>

                {/* Identity Metadata */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-white via-zinc-100 to-violet-200">
                      {tool.name}
                    </h1>
                    {tool.is_featured && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold tracking-wider uppercase bg-gradient-to-r from-amber-500/20 to-violet-500/20 text-amber-300 border border-amber-500/40 shadow-[0_0_12px_rgba(245,158,11,0.25)]">
                        <Star size={10} className="fill-amber-400 text-amber-400" /> Featured
                      </span>
                    )}
                  </div>

                  <p className="text-xs sm:text-sm text-zinc-300 mt-2 leading-relaxed tracking-tight">
                    {tool.description}
                  </p>

                  <div className="flex flex-wrap items-center gap-3 mt-4 text-xs">
                    <Badge variant="violet" size="sm">
                      {tool.category?.name || 'General'}
                    </Badge>
                    <span className="text-zinc-600">•</span>
                    <span className="text-zinc-400 font-mono text-[11px]">
                      by <strong className="text-violet-300">@{tool.creator?.username || 'creator'}</strong>
                    </span>
                    <span className="text-zinc-600">•</span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/10 text-zinc-300 font-mono text-[11px]">
                      <Cpu size={10} className="text-zinc-400" />
                      Runtime: {tool.model || 'gemini-2.5-flash'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Identity Telemetry Strip */}
              <div className="grid grid-cols-3 gap-3 pt-6 mt-6 border-t border-white/[0.08]">
                <div className="p-3 rounded-xl bg-[#101018]/80 border border-white/[0.06] text-center hover:border-amber-500/30 transition-colors">
                  <p className="text-[11px] text-zinc-400 font-medium">Rating</p>
                  <p className="text-sm font-semibold text-[#FAFAFA] mt-0.5 flex items-center justify-center gap-1">
                    <Star size={12} className="text-amber-400 fill-amber-400 drop-shadow-[0_0_4px_rgba(245,158,11,0.6)]" />
                    <span>{Number(tool.avg_rating || 0).toFixed(1)}</span>
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-[#101018]/80 border border-white/[0.06] text-center hover:border-violet-500/30 transition-colors">
                  <p className="text-[11px] text-zinc-400 font-medium">Executions</p>
                  <p className="text-sm font-semibold text-violet-300 mt-0.5 font-mono">
                    {formatCount(tool.run_count)}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-[#101018]/80 border border-white/[0.06] text-center hover:border-white/20 transition-colors">
                  <p className="text-[11px] text-zinc-400 font-medium">Community Reviews</p>
                  <p className="text-sm font-semibold text-zinc-200 mt-0.5 font-mono">
                    {tool.review_count ?? 0}
                  </p>
                </div>
              </div>
            </div>

            {/* 2. Tool Overview & Capabilities */}
            <div className="card-spotlight p-6 rounded-2xl bg-[#0A0A12]/80 backdrop-blur-xl border border-white/[0.08] space-y-3 shadow-[0_0_30px_rgba(0,0,0,0.4)]">
              <h2 className="text-xs font-semibold text-zinc-400 uppercase tracking-wider flex items-center gap-2">
                <Sparkles size={12} className="text-violet-400" />
                <span>Product Overview</span>
              </h2>
              <div className="text-xs sm:text-sm text-zinc-300 leading-relaxed whitespace-pre-wrap tracking-tight">
                {tool.long_description || tool.description}
              </div>

              {/* Creator Bio (if present) */}
              {tool.creator?.bio && (
                <div className="pt-4 mt-4 border-t border-white/[0.08]">
                  <p className="text-[11px] text-zinc-400 uppercase tracking-wider font-semibold mb-1">
                    Creator Profile
                  </p>
                  <p className="text-xs text-zinc-300 leading-relaxed">
                    {tool.creator.bio}
                  </p>
                </div>
              )}
            </div>

            {/* 3. Input Specification & Parameters (Section 5) */}
            <div className="card-spotlight p-6 rounded-2xl bg-[#0A0A12]/80 backdrop-blur-xl border border-white/[0.08] space-y-4 shadow-[0_0_30px_rgba(0,0,0,0.4)]">
              <div className="flex items-center justify-between pb-2 border-b border-white/[0.08]">
                <div>
                  <h2 className="text-xs font-semibold text-zinc-400 uppercase tracking-wider flex items-center gap-2">
                    <Code size={12} className="text-zinc-400" />
                    <span>Input Schema & Parameters</span>
                  </h2>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Structured fields enforced by the ToolForge execution runtime
                  </p>
                </div>
                <Badge variant="default" size="sm" className="font-mono text-[10px]">
                  Zod Validated
                </Badge>
              </div>

              {schema.length === 0 ? (
                <p className="text-xs text-zinc-400 py-3">
                  This tool accepts no dynamic user arguments. It executes directly with pre-configured creator instructions.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-white/[0.08] text-zinc-400 font-mono text-[11px]">
                        <th className="pb-2.5 font-medium">Parameter</th>
                        <th className="pb-2.5 font-medium">Type</th>
                        <th className="pb-2.5 font-medium">Requirement</th>
                        <th className="pb-2.5 font-medium">Details & Constraints</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {schema.map((field) => (
                        <tr key={field.name} className="group">
                          <td className="py-3 font-mono font-medium text-zinc-200">
                            {field.name}
                          </td>
                          <td className="py-3">
                            <span className="font-mono text-[11px] px-2 py-0.5 rounded-md bg-[#101018] border border-white/[0.08] text-violet-300">
                              {field.type}
                            </span>
                          </td>
                          <td className="py-3">
                            {field.required ? (
                              <span className="inline-flex items-center gap-1 font-mono text-[11px] text-rose-300">
                                <span className="w-1.5 h-1.5 rounded-full bg-rose-400 shadow-[0_0_6px_#EF4444]"></span>
                                Required
                              </span>
                            ) : (
                              <span className="font-mono text-[11px] text-zinc-400">
                                Optional
                              </span>
                            )}
                          </td>
                          <td className="py-3 text-zinc-300 text-xs leading-relaxed max-w-xs">
                            <p>{field.label || field.placeholder || 'No description specified'}</p>
                            {field.options && field.options.length > 0 && (
                              <p className="font-mono text-[10px] text-zinc-400 mt-1">
                                Options: [{field.options.join(', ')}]
                              </p>
                            )}
                            {field.default !== undefined && (
                              <p className="font-mono text-[10px] text-zinc-400 mt-0.5">
                                Default: {String(field.default)}
                              </p>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* 4. Output Preview (Section 8) */}
            <div className="card-spotlight p-6 rounded-2xl bg-[#0A0A12]/80 backdrop-blur-xl border border-white/[0.08] space-y-3 shadow-[0_0_30px_rgba(0,0,0,0.4)]">
              <div className="flex items-center justify-between pb-2 border-b border-white/[0.08]">
                <div>
                  <h2 className="text-xs font-semibold text-zinc-400 uppercase tracking-wider flex items-center gap-2">
                    <Terminal size={12} className="text-violet-400" />
                    <span>Execution Output Preview</span>
                  </h2>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Streaming deterministic response generated via Gemini Foundation Model
                  </p>
                </div>
                <div className="flex items-center gap-1 text-[11px] text-zinc-400 font-mono">
                  <Terminal size={12} />
                  <span>stdout</span>
                </div>
              </div>

              {tool.example_output ? (
                <div className="bg-[#05050A] border border-white/[0.08] rounded-xl p-4 font-mono text-xs text-zinc-200 whitespace-pre-wrap leading-relaxed shadow-inner">
                  {tool.example_output}
                </div>
              ) : (
                <div className="p-6 rounded-xl bg-[#05050A] border border-dashed border-white/[0.08] text-center space-y-2">
                  <Terminal size={20} className="text-zinc-500 mx-auto" />
                  <p className="text-xs font-medium text-zinc-300">
                    Live Dynamic Output
                  </p>
                  <p className="text-[11px] text-zinc-400 max-w-sm mx-auto leading-relaxed">
                    Output is synthesized dynamically at runtime based on your parameter configuration. Run the tool using the workbench to inspect response payloads.
                  </p>
                </div>
              )}
            </div>

            {/* 5. Community Reviews & Ratings (Section 9) */}
            <div className="card-spotlight p-6 rounded-2xl bg-[#0A0A12]/80 backdrop-blur-xl border border-white/[0.08] space-y-5 shadow-[0_0_30px_rgba(0,0,0,0.4)]">
              <div className="flex items-center justify-between pb-3 border-b border-white/[0.08]">
                <div>
                  <h2 className="text-xs font-semibold text-zinc-400 uppercase tracking-wider flex items-center gap-2">
                    <Star size={12} className="text-amber-400" />
                    <span>Community Reviews & Verification</span>
                  </h2>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Verified feedback from developers running this tool
                  </p>
                </div>
                <div className="flex items-center gap-1.5 font-mono text-xs text-zinc-200">
                  <Star size={13} className="text-amber-400 fill-amber-400 drop-shadow-[0_0_4px_rgba(245,158,11,0.6)]" />
                  <span>{Number(tool.avg_rating || 0).toFixed(1)}</span>
                  <span className="text-zinc-500">({tool.review_count || 0})</span>
                </div>
              </div>

              <ReviewList toolId={tool.id} toolSlug={slug} />
            </div>

            {/* 6. Related Tools (Section 10) */}
            {relatedTools.length > 0 && (
              <div className="space-y-4 pt-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">
                    Related Tools in {tool.category?.name}
                  </h2>
                  <Link to="/marketplace" className="text-xs text-violet-400 hover:text-violet-300 transition-colors">
                    View Catalog →
                  </Link>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {relatedTools.slice(0, 2).map((rel) => (
                    <ToolCard key={rel.id} tool={rel} />
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Right Column (1 Col): Sticky Execution Workbench & Metadata Sidebar */}
          <div className="space-y-6">
            {/* Interactive Runner / Action Card */}
            <div className="sticky top-20 space-y-6">
              <div className="card-spotlight p-6 rounded-2xl bg-[#0A0A12]/90 backdrop-blur-xl border border-white/[0.08] space-y-5 shadow-[0_0_40px_rgba(0,0,0,0.6)]">
                <div>
                  <h3 className="text-sm font-semibold text-[#FAFAFA] tracking-tight flex items-center gap-2">
                    <Zap size={14} className="text-violet-400" />
                    <span>Execution Workbench</span>
                  </h3>
                  <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
                    Initialize an isolated runtime session to execute this tool.
                  </p>
                </div>

                {/* Primary CTA (Section 7) */}
                <button
                  onClick={() => {
                    if (!isAuthenticated) {
                      toast.error('Please sign in to run tools on the ToolForge runtime')
                      return
                    }
                    setRunnerOpen(true)
                  }}
                  className="btn-sheen pressable w-full inline-flex items-center justify-center gap-2 h-11 px-4 rounded-xl bg-white text-black text-xs font-semibold tracking-tight hover:bg-zinc-200 active:scale-[0.98] transition-all cursor-pointer shadow-md"
                >
                  <Play size={14} className="fill-current" />
                  <span>Run Tool</span>
                </button>

                  {/* Favorites & Moderation Controls */}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (!isAuthenticated) {
                          toast.error('Sign in to favorite tools')
                          return
                        }
                        setIsHeartPopping(true)
                        setTimeout(() => setIsHeartPopping(false), 380)
                        favMutation.mutate()
                      }}
                      disabled={favMutation.isPending}
                      className={clsx(
                        'flex-1 inline-flex items-center justify-center gap-1.5 h-9 rounded-xl text-xs font-medium border transition-all cursor-pointer active:scale-95',
                        tool.is_favorited
                          ? 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                          : 'bg-[#101018] text-zinc-300 hover:text-white border-white/[0.08] hover:border-white/20',
                        isHeartPopping && 'animate-heart-pop'
                      )}
                    >
                      {favMutation.isPending ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <Heart
                          size={13}
                          className={clsx(
                            tool.is_favorited ? 'fill-rose-400 text-rose-400' : '',
                            isHeartPopping && 'animate-heart-pop'
                          )}
                        />
                      )}
                      <span>{tool.is_favorited ? 'Saved in Favorites' : 'Add to Favorites'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setReportModalOpen(true)}
                      className="p-2.5 rounded-xl bg-[#101018] text-zinc-400 hover:text-rose-400 border border-white/[0.08] hover:border-white/20 active:scale-90 transition-colors cursor-pointer"
                      title="Report tool"
                      aria-label="Report tool"
                    >
                      <Flag size={13} />
                    </button>
                  </div>

                  {/* Pricing & Usage Policy (Section 6) */}
                  <div className="pt-4 border-t border-white/[0.08] space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-zinc-400">Execution Cost</span>
                      <span className="font-mono font-medium text-violet-300">{pricingLabel}</span>
                    </div>

                    <div className="p-3 rounded-xl bg-[#101018] border border-white/[0.08] text-[11px] text-zinc-300 leading-relaxed space-y-1">
                      <div className="flex items-center gap-1.5 text-zinc-200 font-medium">
                        <Coins size={12} className="text-violet-400" />
                        <span>Platform Execution Units</span>
                      </div>
                      <p className="text-[10px] text-zinc-400">
                        Credits represent internal ToolForge platform compute allocation. Non-withdrawable execution units.
                      </p>
                    </div>
                  </div>

                  {/* Technical Specifications Matrix */}
                  <div className="pt-4 border-t border-white/[0.08] space-y-2.5 text-xs text-zinc-300">
                    <div className="flex justify-between">
                      <span className="text-zinc-400">Model Runtime</span>
                      <span className="font-mono text-zinc-200">{tool.model || 'gemini-2.5-flash'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-400">Provider</span>
                      <span className="font-mono text-zinc-200 capitalize">{tool.provider || 'Google'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-400">Tool Type</span>
                      <span className="font-mono text-zinc-200 capitalize">{tool.tool_type || 'Custom'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-400">Input Schema</span>
                      <span className="font-mono text-zinc-200">{schema.length} Parameter{schema.length !== 1 ? 's' : ''}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-400">Row-Level Security</span>
                      <span className="font-mono text-emerald-400 shadow-sm">Enforced</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>

      {/* Moderation / Report Modal */}
      {reportModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="max-w-md w-full p-6 rounded-xl bg-[#090909] border border-[#27272A] space-y-4 shadow-2xl">
            <div className="flex items-center justify-between pb-2 border-b border-[#1C1C1F]">
              <h3 className="text-sm font-semibold text-[#FAFAFA] flex items-center gap-2">
                <Flag size={14} className="text-rose-400" />
                <span>Report Tool</span>
              </h3>
              <button
                onClick={() => setReportModalOpen(false)}
                className="p-1 rounded text-zinc-500 hover:text-white hover:bg-[#181818]"
              >
                <X size={15} />
              </button>
            </div>

            <p className="text-xs text-[#A1A1AA] leading-relaxed">
              Reporting <strong className="text-white">{tool.name}</strong>. Help us maintain safety and schema integrity across the marketplace.
            </p>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-zinc-300">Reason *</label>
              <select
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                className="w-full text-xs h-9 px-3 rounded-lg bg-[#111111] text-[#FAFAFA] border border-[#27272A] outline-none"
              >
                <option value="Inappropriate or harmful content">Inappropriate or harmful content</option>
                <option value="Broken or malfunctioning tool">Broken or malfunctioning tool</option>
                <option value="Misleading or fraudulent description">Misleading or fraudulent description</option>
                <option value="Copyright or IP infringement">Copyright or IP infringement</option>
                <option value="Spam or low quality">Spam or low quality</option>
                <option value="Other">Other</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-zinc-300">
                Additional Details (optional)
              </label>
              <textarea
                value={reportDetails}
                onChange={(e) => setReportDetails(e.target.value)}
                placeholder="Describe why you are reporting this tool..."
                rows={3}
                className="w-full text-xs p-3 rounded-lg bg-[#111111] text-[#FAFAFA] placeholder:text-zinc-600 border border-[#27272A] outline-none resize-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#1C1C1F]">
              <button
                type="button"
                onClick={() => setReportModalOpen(false)}
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-400 hover:text-white bg-[#111111] border border-[#27272A]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => reportMutation.mutate()}
                disabled={reportMutation.isPending}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white transition-colors"
              >
                {reportMutation.isPending ? <Loader2 size={13} className="animate-spin" /> : null}
                <span>Submit Report</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
