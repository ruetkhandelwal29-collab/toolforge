import { useState, useDeferredValue, useEffect } from 'react'
import { useSearchParams, Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  SlidersHorizontal,
  Star,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  Plus,
  Compass,
  Search as SearchIcon,
  AlertTriangle,
  Sparkles,
  ChevronDown,
} from 'lucide-react'
import apiClient from '../services/apiClient'
import ToolCard from '../components/marketplace/ToolCard'
import ToolCardSkeleton from '../components/marketplace/ToolCardSkeleton'
import CategoryNav from '../components/marketplace/CategoryNav'
import SearchBar from '../components/marketplace/SearchBar'
import { clsx } from 'clsx'

const SORT_OPTIONS = [
  { value: 'newest', label: 'Newest' },
  { value: 'popular', label: 'Most Popular' },
  { value: 'rating', label: 'Highest Rated' },
]

const PAGE_SIZE = 12

const SAMPLE_PREVIEW_TOOLS = [
  {
    id: 'sample-1',
    slug: 'code-security-auditor',
    name: 'Code Security Auditor',
    description: 'Performs static AST vulnerability analysis and checks for OWASP Top 10 security flaws with remediations.',
    category: { id: 4, name: 'Coding', slug: 'coding' },
    creator: { id: 'c1', username: 'security_lead', avatar_url: null },
    pricing_type: 'credits',
    credits_per_run: 2,
    avg_rating: 4.9,
    review_count: 38,
    run_count: 1420,
    is_featured: true,
    is_favorited: false,
  },
  {
    id: 'sample-2',
    slug: 'executive-summary-generator',
    name: 'Executive Summary Generator',
    description: 'Synthesizes complex documents, technical roadmaps, and briefs into structured executive summaries.',
    category: { id: 3, name: 'Writing', slug: 'writing' },
    creator: { id: 'c2', username: 'product_ai', avatar_url: null },
    pricing_type: 'free',
    credits_per_run: 0,
    avg_rating: 4.8,
    review_count: 52,
    run_count: 3200,
    is_featured: false,
    is_favorited: true,
  },
  {
    id: 'sample-3',
    slug: 'sql-query-optimizer',
    name: 'SQL Query Optimizer',
    description: 'Analyzes query execution plans, recommends index placement, and rewrites inefficient joins.',
    category: { id: 4, name: 'Coding', slug: 'coding' },
    creator: { id: 'c3', username: 'db_architect', avatar_url: null },
    pricing_type: 'credits',
    credits_per_run: 1,
    avg_rating: 5.0,
    review_count: 19,
    run_count: 890,
    is_featured: false,
    is_favorited: false,
  },
  {
    id: 'sample-4',
    slug: 'technical-documentation-writer',
    name: 'Technical Documentation Writer',
    description: 'Generates API references, type definition annotations, and markdown documentation from codebases.',
    category: { id: 1, name: 'Text Generation', slug: 'text-generation' },
    creator: { id: 'c4', username: 'devrel_pro', avatar_url: null },
    pricing_type: 'credits',
    credits_per_run: 1,
    avg_rating: 4.7,
    review_count: 27,
    run_count: 1150,
    is_featured: false,
    is_favorited: false,
  },
]

export default function Marketplace() {
  const [searchParams, setSearchParams] = useSearchParams()

  const initialSearch = searchParams.get('q') || ''
  const initialCategory = searchParams.get('category') ? Number(searchParams.get('category')) : null
  const initialSort = searchParams.get('sort') || 'newest'
  const initialFeatured = searchParams.get('featured') === 'true'
  const initialPage = searchParams.get('page') ? Math.max(1, Number(searchParams.get('page'))) : 1

  const [search, setSearch] = useState(initialSearch)
  const [categoryId, setCategoryId] = useState(initialCategory)
  const [sort, setSort] = useState(initialSort)
  const [featuredOnly, setFeaturedOnly] = useState(initialFeatured)
  const [page, setPage] = useState(initialPage)

  const deferredSearch = useDeferredValue(search)

  // Sync state to URL search parameters without page reloads
  useEffect(() => {
    const params = new URLSearchParams()
    const previewVal = searchParams.get('preview')
    if (previewVal) params.set('preview', previewVal)
    if (deferredSearch) params.set('q', deferredSearch)
    if (categoryId) params.set('category', String(categoryId))
    if (sort && sort !== 'newest') params.set('sort', sort)
    if (featuredOnly) params.set('featured', 'true')
    if (page > 1) params.set('page', String(page))
    setSearchParams(params, { replace: true })
  }, [deferredSearch, categoryId, sort, featuredOnly, page, searchParams, setSearchParams])

  // Reset page to 1 whenever search, category, or sorting filters change
  useEffect(() => {
    setPage(1)
  }, [deferredSearch, categoryId, sort, featuredOnly])

  const offset = (page - 1) * PAGE_SIZE

  // Query tools with filters
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['tools', deferredSearch, categoryId, sort, featuredOnly, page],
    queryFn: () => {
      const params = new URLSearchParams({
        sort,
        limit: String(PAGE_SIZE),
        offset: String(offset),
      })
      if (deferredSearch) params.set('q', deferredSearch)
      if (categoryId) params.set('category', String(categoryId))
      if (featuredOnly) params.set('featured', 'true')
      return apiClient.get(`/api/tools?${params}`).then((r) => r.data)
    },
    staleTime: 1000 * 60 * 2,
    placeholderData: (prev) => prev,
    retry: false,
  })

  // Query real categories for directory statistics
  const { data: categoriesData } = useQuery({
    queryKey: ['categories'],
    queryFn: () => apiClient.get('/api/categories').then((r) => r.data.categories),
    staleTime: 1000 * 60 * 10,
  })

  // Diagnostic preview mode for design inspection when staging DB has 0 tools
  const isPreview = searchParams.get('preview') === 'cards'
  const realTools = data?.tools ?? []
  const realTotal = data?.total ?? 0

  const tools = isPreview && realTools.length === 0 ? SAMPLE_PREVIEW_TOOLS : realTools
  const total = isPreview && realTotal === 0 ? SAMPLE_PREVIEW_TOOLS.length : realTotal
  const totalPages = Math.ceil(total / PAGE_SIZE)
  const categoriesCount = categoriesData?.length ?? 11
  const hasActiveFilters = Boolean(deferredSearch || categoryId || featuredOnly || sort !== 'newest')

  function handleResetFilters() {
    setSearch('')
    setCategoryId(null)
    setSort('newest')
    setFeaturedOnly(false)
    setPage(1)
  }

  return (
    <div className="min-h-screen bg-transparent text-[#FAFAFA] relative">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-12">
        {/* Marketplace Header */}
        <div className="relative flex flex-col md:flex-row md:items-end justify-between gap-6 pb-8 border-b border-white/[0.08] mb-8">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/[0.04] border border-white/10 text-xs font-medium text-zinc-300 mb-3 tracking-tight shadow-sm">
              <Sparkles size={12} className="text-zinc-400" />
              <span>Curated Directory</span>
            </div>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[#FAFAFA]">
              AI Tool Marketplace
            </h1>
            <p className="text-sm sm:text-base text-zinc-400 mt-2 max-w-2xl leading-relaxed tracking-tight">
              Discover and execute specialized AI tools built with verified schemas, zero API key exposure, and deterministic output streaming.
            </p>

            {/* Accurate Directory Statistics backed by API */}
            <div className="flex flex-wrap items-center gap-2.5 mt-4 text-xs">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#0D0D12] border border-white/10 text-zinc-300 font-mono text-[11px]">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
                {total} Published Tool{total !== 1 ? 's' : ''}
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#0D0D12] border border-white/10 text-zinc-300 font-mono text-[11px]">
                <span className="w-1.5 h-1.5 rounded-full bg-zinc-400"></span>
                {categoriesCount} Categories
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#0D0D12] border border-white/10 text-zinc-300 font-mono text-[11px]">
                <span className="w-1.5 h-1.5 rounded-full bg-zinc-400"></span>
                Deterministic Schema Runtime
              </span>
            </div>
          </div>

          {/* Creator Submission CTA */}
          <div className="shrink-0">
            <Link
              to="/creator/tools/new"
              className="btn-sheen pressable inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white text-black text-xs font-semibold tracking-tight hover:bg-zinc-200 active:scale-[0.98] transition-all shadow-md cursor-pointer"
            >
              <Plus size={14} />
              <span>Build Custom Tool</span>
            </Link>
          </div>
        </div>

        {/* Search, Sort & Filter Bar */}
        <div className="flex flex-col sm:flex-row gap-3 mb-6">
          <div className="flex-1">
            <SearchBar
              value={search}
              onChange={setSearch}
              placeholder="Search tools by name or description… (Press ⌘K)"
            />
          </div>

          <div className="flex items-center gap-2.5 flex-wrap shrink-0">
            {/* Featured Only Filter */}
            <button
              type="button"
              onClick={() => setFeaturedOnly((v) => !v)}
              className={clsx(
                'inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl text-xs font-medium transition-all border select-none cursor-pointer tracking-tight active:scale-[0.985]',
                featuredOnly
                  ? 'bg-[#F4F4F5] text-[#09090B] border-white font-medium shadow-sm'
                  : 'bg-[#101012] text-zinc-400 border-white/[0.08] hover:text-white hover:border-white/20'
              )}
              title="Filter by featured tools"
            >
              <Star
                size={13}
                className={featuredOnly ? 'fill-[#09090B] text-[#09090B]' : 'text-zinc-500'}
              />
              <span>Featured</span>
            </button>

            {/* Sort Dropdown */}
            <div className="relative inline-flex items-center">
              <div className="absolute left-3 pointer-events-none text-zinc-400">
                <SlidersHorizontal size={13} />
              </div>
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value)}
                className="h-10 pl-8 pr-8 text-xs font-medium bg-[#101012] text-[#FAFAFA] border border-white/[0.08] hover:border-white/20 focus:border-white/30 rounded-xl outline-none appearance-none transition-all cursor-pointer tracking-tight shadow-sm"
                aria-label="Sort tools"
              >
                {SORT_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value} className="bg-[#101012] text-[#FAFAFA]">
                    {o.label}
                  </option>
                ))}
              </select>
              <div className="absolute right-2.5 pointer-events-none text-zinc-500">
                <ChevronDown size={12} />
              </div>
            </div>

            {/* Reset Filters CTA */}
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex items-center gap-1.5 h-10 px-3 rounded-xl text-xs font-medium text-zinc-300 hover:text-white bg-[#101012] border border-white/[0.08] hover:border-white/20 active:scale-[0.985] transition-all cursor-pointer tracking-tight"
                title="Reset all filters"
              >
                <RotateCcw size={12} />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>

        {/* Category Navigation Bar */}
        <div className="mb-8">
          <CategoryNav selected={categoryId} onSelect={setCategoryId} />
        </div>

        {/* Loading State: Skeleton Grid */}
        {isLoading && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
            {Array.from({ length: 8 }).map((_, i) => (
              <ToolCardSkeleton key={i} />
            ))}
          </div>
        )}

        {/* Error State */}
        {isError && (
          <div className="card-spotlight rounded-2xl border border-rose-500/20 bg-[#101012] p-10 text-center max-w-md mx-auto my-12 shadow-xl">
            <div className="w-12 h-12 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-400 flex items-center justify-center mx-auto mb-4">
              <AlertTriangle size={22} className="text-rose-400" />
            </div>
            <h3 className="text-base font-semibold text-[#FAFAFA] tracking-tight">
              Could Not Load Tools
            </h3>
            <p className="text-xs text-zinc-400 mt-1.5 leading-relaxed tracking-tight">
              {error?.message || 'Check your staging backend connection and try again.'}
            </p>
            {error?.requestId && (
              <p className="text-[11px] text-zinc-500 font-mono mt-2">
                Request ID: {error.requestId}
              </p>
            )}
            <button
              onClick={() => refetch()}
              className="mt-5 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#161618] text-zinc-200 hover:text-white border border-white/10 hover:border-white/20 active:scale-[0.985] text-xs font-medium transition-all shadow-sm cursor-pointer"
            >
              <RotateCcw size={13} />
              <span>Retry Query</span>
            </button>
          </div>
        )}

        {/* Empty State */}
        {!isLoading && !isError && tools.length === 0 && (
          <div className="card-spotlight rounded-2xl border border-white/[0.08] bg-[#101012] p-10 sm:p-14 text-center max-w-lg mx-auto my-10 shadow-xl">
            {hasActiveFilters ? (
              <>
                <div className="w-12 h-12 rounded-xl bg-white/[0.05] border border-white/10 text-zinc-300 flex items-center justify-center mx-auto mb-4 shadow-sm">
                  <SearchIcon size={20} />
                </div>
                <h3 className="text-base font-semibold text-[#FAFAFA] tracking-tight">
                  No Tools Match Your Criteria
                </h3>
                <p className="text-xs sm:text-sm text-zinc-400 mt-1.5 max-w-sm mx-auto leading-relaxed tracking-tight">
                  {deferredSearch ? (
                    <>
                      No tools found matching <strong className="text-white">"{deferredSearch}"</strong> in this category.
                    </>
                  ) : (
                    'No tools found matching your current filter selection.'
                  )}
                </p>
                <div className="mt-6 flex items-center justify-center gap-3">
                  <button
                    onClick={handleResetFilters}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white text-black text-xs font-semibold tracking-tight hover:bg-zinc-200 active:scale-95 transition-all shadow-sm cursor-pointer"
                  >
                    <RotateCcw size={13} />
                    <span>Clear All Filters</span>
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="w-14 h-14 rounded-2xl bg-white/[0.05] border border-white/10 text-zinc-300 flex items-center justify-center mx-auto mb-4 shadow-sm">
                  <Compass size={24} className="text-zinc-300" />
                </div>
                <h3 className="text-base sm:text-lg font-semibold text-[#FAFAFA] tracking-tight">
                  No Published Tools Yet in Staging
                </h3>
                <p className="text-xs sm:text-sm text-zinc-400 mt-1.5 max-w-md mx-auto leading-relaxed tracking-tight">
                  Be the first creator to design, configure typed Zod schemas, and publish an AI tool on the ToolForge marketplace.
                </p>
                <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                  <Link
                    to="/creator/tools/new"
                    className="btn-sheen pressable inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white text-black text-xs font-semibold tracking-tight hover:bg-zinc-200 active:scale-95 transition-all shadow-md cursor-pointer"
                  >
                    <Plus size={14} />
                    <span>Build Custom Tool</span>
                  </Link>
                  <Link
                    to="/agents"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#111118] text-zinc-300 border border-white/[0.08] hover:border-white/20 hover:text-white text-xs font-medium tracking-tight transition-all active:scale-95"
                  >
                    <span>Explore Agents</span>
                  </Link>
                </div>
              </>
            )}
          </div>
        )}

        {/* Tool Grid + Results Count + Pagination */}
        {!isLoading && !isError && tools.length > 0 && (
          <div className={isFetching ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
            <div className="flex items-center justify-between mb-5 pb-3 border-b border-[#1C1C1F]">
              <p className="text-xs font-mono text-zinc-400">
                Showing {offset + 1}–{Math.min(offset + tools.length, total)} of {total} tool{total !== 1 ? 's' : ''}
                {isFetching && <span className="ml-2 text-zinc-500 animate-pulse">updating…</span>}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
              {tools.map((tool) => (
                <ToolCard key={tool.id} tool={tool} />
              ))}
            </div>

            {/* Pagination Controls */}
            {totalPages > 1 && (
              <div className="flex items-center justify-center gap-3 mt-10 pt-6 border-t border-[#1C1C1F]">
                <button
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page <= 1}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#090909] text-zinc-300 border border-[#27272A] hover:border-zinc-700 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                >
                  <ChevronLeft size={14} /> Previous
                </button>

                <span className="text-xs text-zinc-400 px-2 font-mono">
                  Page <strong className="text-[#FAFAFA] font-semibold">{page}</strong> of{' '}
                  <strong className="text-[#FAFAFA] font-semibold">{totalPages}</strong>
                </span>

                <button
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={page >= totalPages}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#090909] text-zinc-300 border border-[#27272A] hover:border-zinc-700 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                >
                  Next <ChevronRight size={14} />
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
