import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  Bot,
  GitBranch,
  ShieldCheck,
  Cpu,
  CheckCircle2,
  Compass,
  Database,
  Lock,
  Sparkles,
} from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../contexts/AuthContext'
import apiClient from '../services/apiClient'
import ToolCard from '../components/marketplace/ToolCard'
import Button from '../components/ui/Button'
import Badge from '../components/ui/Badge'
import EmptyState from '../components/ui/EmptyState'
import LoadingSpinner from '../components/ui/LoadingSpinner'

export default function Landing() {
  const { isAuthenticated, isCreator } = useAuth()
  const [activeTab, setActiveTab] = useState('discovery')

  // Fetch featured tools from live API
  const { data: toolsData, isLoading: toolsLoading } = useQuery({
    queryKey: ['landing-tools'],
    queryFn: () => apiClient.get('/api/tools?limit=6').then((r) => r.data),
    staleTime: 1000 * 60 * 5,
  })

  const featuredTools = toolsData?.tools ?? []

  return (
    <div className="relative overflow-x-hidden text-[#FAFAFA] selection:bg-violet-500/30 selection:text-white">
      {/* ── SECTION 2: HERO ────────────────────────────────────────── */}
      <section className="relative pt-24 pb-16 sm:pt-32 sm:pb-24 lg:pt-36 lg:pb-28 overflow-hidden">
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          {/* Announcement Pill */}
          <div className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-white/[0.04] border border-white/10 text-xs text-zinc-300 font-medium mb-8 shadow-sm">
            <span className="w-1.5 h-1.5 rounded-full bg-zinc-300" />
            <span>Introducing ToolForge 2.0</span>
            <span className="text-zinc-600">·</span>
            <span className="text-zinc-200 flex items-center gap-1 font-mono text-[11px]">
              Autonomous Agent Runtime <ArrowRight size={11} />
            </span>
          </div>

          {/* Large, Beautifully Typeset Futuristic Headline */}
          <h1 className="text-4xl sm:text-6xl lg:text-7xl font-extrabold tracking-tight max-w-4xl mx-auto leading-[1.08] break-words text-gradient-futuristic drop-shadow-[0_10px_40px_rgba(0,0,0,0.8)]">
            Discover AI. Build Without Limits.
          </h1>

          {/* Supporting Copy */}
          <p className="max-w-2xl mx-auto text-base sm:text-lg lg:text-xl text-[#A1A1AA] mt-6 leading-relaxed tracking-tight">
            Explore specialized AI tools, combine them into deterministic workflows, and orchestrate autonomous agents on an enterprise-grade runtime.
          </p>

          {/* Hero CTAs */}
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 sm:gap-4 mt-9">
            <Link to="/marketplace" className="w-full sm:w-auto">
              <Button variant="primary" size="lg" className="w-full sm:w-auto px-7 h-11 text-sm font-semibold">
                <Sparkles size={16} className="text-zinc-700" />
                <span>Explore Marketplace</span>
                <ArrowRight size={15} />
              </Button>
            </Link>
            <Link to="/agents" className="w-full sm:w-auto">
              <Button variant="secondary" size="lg" className="w-full sm:w-auto px-7 h-11 text-sm font-medium">
                <Bot size={16} className="text-zinc-300" />
                <span>Explore AI Agents</span>
              </Button>
            </Link>
          </div>

          {/* Architectural Trust Chips */}
          <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2.5 mt-12 text-xs text-zinc-400 tracking-tight max-w-2xl mx-auto px-2">
            <span className="flex items-center gap-1.5 shrink-0 px-2.5 py-1 rounded-full bg-white/[0.03] border border-white/[0.06] backdrop-blur-md">
              <ShieldCheck size={14} className="text-zinc-300" />
              Zero API Key Exposure
            </span>
            <span className="text-zinc-700 hidden sm:inline">•</span>
            <span className="flex items-center gap-1.5 shrink-0 px-2.5 py-1 rounded-full bg-white/[0.03] border border-white/[0.06] backdrop-blur-md">
              <Cpu size={14} className="text-zinc-300" />
              Google Gemini Powered
            </span>
            <span className="text-zinc-700 hidden sm:inline">•</span>
            <span className="flex items-center gap-1.5 shrink-0 px-2.5 py-1 rounded-full bg-white/[0.03] border border-white/[0.06] backdrop-blur-md">
              <Database size={14} className="text-indigo-400" />
              Strict Schema Validation
            </span>
            <span className="text-zinc-700 hidden sm:inline">•</span>
            <span className="flex items-center gap-1.5 shrink-0 px-2.5 py-1 rounded-full bg-white/[0.03] border border-white/[0.06] backdrop-blur-md">
              <Lock size={14} className="text-teal-400" />
              PostgreSQL RLS
            </span>
          </div>

          {/* Refined Product Studio Composition Mockup */}
          <div className="mt-14 sm:mt-18 max-w-5xl mx-auto relative rounded-2xl border border-white/10 bg-[#0A0A14]/90 shadow-[0_25px_70px_-15px_rgba(0,0,0,0.9)] overflow-hidden text-left backdrop-blur-2xl">
            {/* Top Hairline Light Reflection */}
            <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/15 to-transparent pointer-events-none" />

            {/* Top Window Titlebar */}
            <div className="h-10 px-4 border-b border-white/[0.08] bg-[#0E0E1B] flex items-center justify-between gap-2 overflow-hidden">
              <div className="flex items-center gap-2 shrink-0">
                <div className="flex items-center gap-1.5">
                  <div className="w-2.5 h-2.5 rounded-full bg-rose-500/60" />
                  <div className="w-2.5 h-2.5 rounded-full bg-amber-500/60" />
                  <div className="w-2.5 h-2.5 rounded-full bg-emerald-500/60" />
                </div>
                <span className="text-xs font-mono text-zinc-400 ml-2 hidden sm:inline">
                  toolforge / studio / competitor-intelligence
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="px-2 py-0.5 rounded text-[10px] font-mono text-zinc-300 bg-white/[0.04] border border-white/10">
                  gemini-2.5-flash
                </span>
                <span className="px-2 py-0.5 rounded text-[10px] font-mono text-zinc-300 bg-white/[0.04] border border-white/10 hidden sm:inline">
                  1 Credit
                </span>
              </div>
            </div>

            {/* Split Canvas Workspace */}
            <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.08]">
              {/* Left Pane: Tool Blueprint Specification */}
              <div className="lg:col-span-5 p-5 sm:p-6 bg-[#080810]/70 space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    Tool Blueprint
                  </span>
                  <span className="text-[10px] font-mono text-emerald-400 flex items-center gap-1.5 shadow-[0_0_8px_rgba(16,185,129,0.2)]">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_6px_#10B981]" />
                    Ready
                  </span>
                </div>

                <div className="rounded-xl bg-[#10101C]/90 border border-white/[0.08] p-3.5 space-y-2 shadow-[0_4px_16px_rgba(0,0,0,0.4)]">
                  <p className="text-xs font-medium text-white">Competitor Intelligence Digest</p>
                  <p className="text-[11px] text-zinc-400 leading-relaxed">
                    Synthesizes feature sets, market trajectory, and positioning from input variables.
                  </p>
                  <div className="flex items-center gap-2 pt-1 text-[10px] font-mono text-zinc-500">
                    <span>Model: gemini-2.5-flash</span>
                    <span>·</span>
                    <span className="text-zinc-300">Schema: Zod</span>
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-[11px] font-medium text-zinc-400 uppercase tracking-wider block">
                    Parameter: topic
                  </label>
                  <div className="p-2.5 rounded-lg bg-[#0D0D17] border border-white/10 text-xs font-mono text-zinc-300 truncate shadow-inner">
                    AI Developer Tooling &amp; Agent Platforms
                  </div>
                </div>

                <div className="pt-2 flex items-center justify-between text-xs text-zinc-400">
                  <span className="font-mono text-violet-300">Balance: 50.00 Credits</span>
                  <Button variant="secondary" size="xs">
                    Test Run
                  </Button>
                </div>
              </div>

              {/* Right Pane: Execution Pipeline & Structured Output */}
              <div className="lg:col-span-7 p-5 sm:p-6 space-y-4 bg-[#080810]/70">
                <div className="flex items-center justify-between text-xs text-zinc-400">
                  <span className="font-semibold uppercase tracking-wider text-zinc-400">
                    Execution Pipeline
                  </span>
                  <span className="font-mono text-emerald-400 text-[11px] flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_#10B981]" />
                    Completed
                  </span>
                </div>

                <div className="space-y-2 font-mono text-xs">
                  {/* Step 1 */}
                  <div className="p-2.5 rounded-xl bg-[#10101C]/80 border border-white/[0.08] flex items-center justify-between hover:border-violet-500/30 transition-colors">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-5 h-5 rounded-md bg-violet-600/20 border border-violet-500/30 text-violet-300 flex items-center justify-center text-[10px] font-bold shrink-0">
                        01
                      </span>
                      <span className="text-zinc-200 text-xs truncate">Input Schema Validation</span>
                    </div>
                    <span className="text-[10px] text-emerald-400 shrink-0 font-mono">Passed</span>
                  </div>

                  {/* Step 2 */}
                  <div className="p-2.5 rounded-xl bg-[#10101C]/80 border border-white/[0.08] flex items-center justify-between hover:border-white/20 transition-colors">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-5 h-5 rounded-md bg-white/[0.06] border border-white/15 text-zinc-200 flex items-center justify-center text-[10px] font-bold shrink-0">
                        02
                      </span>
                      <span className="text-zinc-200 text-xs truncate">Gemini Model Inference</span>
                    </div>
                    <span className="text-[10px] text-zinc-300 shrink-0 font-mono">Completed</span>
                  </div>

                  {/* Step 3 */}
                  <div className="p-2.5 rounded-xl bg-[#10101C]/80 border border-white/[0.08] flex items-center justify-between hover:border-indigo-500/30 transition-colors">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-5 h-5 rounded-md bg-indigo-600/20 border border-indigo-500/30 text-indigo-300 flex items-center justify-center text-[10px] font-bold shrink-0">
                        03
                      </span>
                      <span className="text-zinc-200 text-xs truncate">Credit Escrow Reconciliation</span>
                    </div>
                    <span className="text-[10px] text-violet-300 shrink-0 font-mono">Settled (1 cr)</span>
                  </div>
                </div>

                {/* Structured Output Preview */}
                <div className="p-3.5 rounded-xl bg-[#0D0D17] border border-white/10 text-[11px] font-mono text-zinc-300 leading-relaxed overflow-x-auto max-w-full shadow-inner">
                  <span className="text-zinc-500 block mb-1"># Output Payload</span>
                  <p className="text-zinc-200">
                    {`{ "status": "completed", "topic": "AI Developer Tooling & Agent Platforms", "analysis": "Convergence observed around deterministic agent step limits and strict input validation schemas." }`}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── SECTION 3: PRODUCT SHOWCASE ───────────────────────────── */}
      <section className="py-20 sm:py-28 border-t border-white/[0.08] relative overflow-hidden bg-transparent">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-3xl mx-auto mb-12 sm:mb-16">
            <Badge variant="brand" size="sm" className="mb-4">
              Platform Architecture
            </Badge>
            <h2 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-[#FAFAFA]">
              Engineered for Deterministic AI Execution
            </h2>
            <p className="text-sm sm:text-base text-[#A1A1AA] mt-3 leading-relaxed tracking-tight">
              A unified foundation for tool discovery, serverless execution, multi-step autonomous agents, and sequential workflows.
            </p>
          </div>

          {/* Futuristic Segmented Navigation */}
          <div className="flex justify-start sm:justify-center mb-10 overflow-x-auto pb-2 scrollbar-none max-w-full px-2">
            <div className="inline-flex p-1.5 rounded-xl bg-[#0B0B14]/80 border border-white/10 gap-1 shrink-0 backdrop-blur-xl shadow-lg">
              {[
                { id: 'discovery', label: 'Tool Discovery' },
                { id: 'execution', label: 'Tool Execution' },
                { id: 'agents', label: 'Autonomous Agents' },
                { id: 'workflows', label: 'Workflow Pipelines' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium transition-all select-none cursor-pointer tracking-tight active:scale-95 ${
                    activeTab === tab.id
                      ? 'bg-white text-black font-semibold shadow-sm'
                      : 'text-zinc-400 hover:text-white hover:bg-white/[0.04]'
                  }`}
                >
                  <span>{tab.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Showcase Panels */}
          <div className="max-w-5xl mx-auto rounded-2xl bg-[#0A0A14]/85 border border-white/10 p-6 sm:p-8 shadow-[0_25px_60px_-15px_rgba(0,0,0,0.9)] backdrop-blur-2xl">
            {activeTab === 'discovery' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-center">
                <div className="space-y-4">
                  <span className="text-xs font-mono uppercase tracking-wider text-zinc-400">
                    Discovery Engine
                  </span>
                  <h3 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
                    Instant Search, Verified Ratings &amp; Categorization
                  </h3>
                  <p className="text-xs sm:text-sm text-[#A1A1AA] leading-relaxed tracking-tight">
                    Filter specialized AI tools across 11 functional domains including Writing, Coding, Marketing, and Data Analysis. Review verified community ratings and real execution counts.
                  </p>
                  <ul className="space-y-2 text-xs text-zinc-300">
                    <li className="flex items-center gap-2">
                      <CheckCircle2 size={14} className="text-emerald-400" />
                      11 Curated category domains
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 size={14} className="text-zinc-300" />
                      Verified community ratings and execution history
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 size={14} className="text-zinc-300" />
                      Keyboard-driven catalog search
                    </li>
                  </ul>
                  <div className="pt-2">
                    <Link to="/marketplace">
                      <Button variant="secondary" size="sm">
                        Browse Catalog <ArrowRight size={14} />
                      </Button>
                    </Link>
                  </div>
                </div>

                <div className="rounded-xl bg-[#0D0D17] border border-white/10 p-4 space-y-3 font-mono text-xs shadow-inner">
                  <div className="flex items-center justify-between pb-2 border-b border-white/[0.08] text-[11px] text-zinc-500">
                    <span className="text-zinc-300">GET /api/tools?category=Writing</span>
                    <span className="text-emerald-400 font-bold">200 OK</span>
                  </div>
                  <div className="space-y-2">
                    <div className="p-3 rounded-lg bg-[#11111E]/80 border border-white/[0.08] flex items-center justify-between hover:border-violet-500/30 transition-colors">
                      <div>
                        <p className="text-white font-sans font-medium text-xs">Executive Summary Generator</p>
                        <p className="text-zinc-500 font-sans text-[11px]">by @analyst · <span className="text-amber-400">4.9 ★</span></p>
                      </div>
                      <Badge variant="free" size="sm">Free</Badge>
                    </div>
                    <div className="p-3 rounded-lg bg-[#11111E]/80 border border-white/[0.08] flex items-center justify-between hover:border-violet-500/30 transition-colors">
                      <div>
                        <p className="text-white font-sans font-medium text-xs">Technical Documentation Writer</p>
                        <p className="text-zinc-500 font-sans text-[11px]">by @engineer · <span className="text-amber-400">4.8 ★</span></p>
                      </div>
                      <Badge variant="credits" size="sm">1 cr</Badge>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'execution' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-center">
                <div className="space-y-4">
                  <span className="text-xs font-mono uppercase tracking-wider text-violet-400">
                    Serverless Runtime
                  </span>
                  <h3 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
                    Strict Schema Enforcement with Real-Time Execution
                  </h3>
                  <p className="text-xs sm:text-sm text-[#A1A1AA] leading-relaxed tracking-tight">
                    Every tool defines a formal JSON Schema enforced with Zod. Client inputs are validated, sanitized, and executed via Google Gemini foundation models with automatic credit deduction.
                  </p>
                  <ul className="space-y-2 text-xs text-zinc-300">
                    <li className="flex items-center gap-2">
                      <CheckCircle2 size={14} className="text-zinc-300" />
                      Dynamic form generation from input schemas
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 size={14} className="text-zinc-300" />
                      Atomic credit escrow with refund protection
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 size={14} className="text-emerald-400" />
                      Deterministic output serialization
                    </li>
                  </ul>
                  <div className="pt-2">
                    <Link to="/marketplace">
                      <Button variant="secondary" size="sm">
                        Try Live Tools <ArrowRight size={14} />
                      </Button>
                    </Link>
                  </div>
                </div>

                <div className="rounded-xl bg-[#0D0D17] border border-white/10 p-4 space-y-3 font-mono text-xs shadow-inner">
                  <div className="p-3 rounded-lg bg-[#11111E]/80 border border-white/[0.08] space-y-2">
                    <span className="text-[10px] text-zinc-500 uppercase tracking-wider block font-sans">
                      Request Payload (POST /api/execute/run)
                    </span>
                    <p className="text-zinc-300 text-[11px] break-all">
                      {`{ "tool_id": "...", "inputs": { "target_audience": "DevOps Engineers", "tone": "Technical" } }`}
                    </p>
                  </div>
                  <div className="p-3 rounded-lg bg-[#11111E]/80 border border-white/[0.08] text-zinc-300 space-y-1">
                    <span className="text-[10px] text-zinc-500 uppercase tracking-wider block font-sans">
                      Response Payload
                    </span>
                    <p className="text-[11px] text-zinc-300 font-sans leading-relaxed break-words">
                      "Declarative cluster configurations generated with deterministic validation constraints..."
                    </p>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'agents' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-center">
                <div className="space-y-4">
                  <span className="text-xs font-mono uppercase tracking-wider text-zinc-400">
                    Autonomous Intelligence
                  </span>
                  <h3 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
                    Multi-Step Reasoning &amp; Tool Delegation
                  </h3>
                  <p className="text-xs sm:text-sm text-[#A1A1AA] leading-relaxed tracking-tight">
                    Agents decompose complex objectives into structured intermediate steps, delegating tasks to permitted marketplace tools within strict step and credit bounds.
                  </p>
                  <ul className="space-y-2 text-xs text-zinc-300">
                    <li className="flex items-center gap-2">
                      <CheckCircle2 size={14} className="text-zinc-300" />
                      Strict capability whitelisting per agent
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 size={14} className="text-zinc-300" />
                      Configurable step limits (up to 30 steps)
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 size={14} className="text-emerald-400" />
                      Complete step reasoning trace transparency
                    </li>
                  </ul>
                  <div className="pt-2">
                    <Link to="/agents">
                      <Button variant="secondary" size="sm">
                        Explore Agents <ArrowRight size={14} />
                      </Button>
                    </Link>
                  </div>
                </div>

                <div className="rounded-xl bg-[#0D0D17] border border-white/10 p-4 space-y-2.5 font-mono text-xs shadow-inner">
                  <div className="p-2.5 rounded-lg bg-[#11111E]/80 border border-white/[0.08]">
                    <span className="text-[10px] text-violet-400 font-bold">THOUGHT 1:</span>
                    <p className="text-[11px] text-zinc-300 font-sans mt-0.5 break-words">
                      Need market sizing data before formulating recommendations.
                    </p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#11111E]/80 border border-white/[0.08]">
                    <span className="text-[10px] text-zinc-300 font-bold">TOOL CALL:</span>
                    <p className="text-[11px] text-zinc-300 font-sans mt-0.5 break-all">
                      Invoking 'market-size-estimator' with params: {`{ "sector": "AI SaaS" }`}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#11111E]/80 border border-white/[0.08]">
                    <span className="text-[10px] text-emerald-400 font-bold">SYNTHESIS:</span>
                    <p className="text-[11px] text-zinc-300 font-sans mt-0.5 break-words">
                      Compiled comprehensive analysis across 2 tool invocations. 2 of 10 steps used.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'workflows' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-center">
                <div className="space-y-4">
                  <span className="text-xs font-mono uppercase tracking-wider text-teal-400">
                    Composable Pipelines
                  </span>
                  <h3 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
                    Chain Tools in Deterministic Sequences
                  </h3>
                  <p className="text-xs sm:text-sm text-[#A1A1AA] leading-relaxed tracking-tight">
                    Connect individual AI tools into continuous execution pipelines. The output of step one feeds directly into the parameters of step two with zero glue code.
                  </p>
                  <ul className="space-y-2 text-xs text-zinc-300">
                    <li className="flex items-center gap-2">
                      <CheckCircle2 size={14} className="text-teal-400" />
                      Visual workflow builder with step sequencing
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 size={14} className="text-zinc-300" />
                      Automatic data mapping between inputs &amp; outputs
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 size={14} className="text-emerald-400" />
                      Atomic credit deduction for whole pipeline
                    </li>
                  </ul>
                  <div className="pt-2">
                    <Link to="/workflows">
                      <Button variant="secondary" size="sm">
                        Browse Workflows <ArrowRight size={14} />
                      </Button>
                    </Link>
                  </div>
                </div>

                <div className="rounded-xl bg-[#0D0D17] border border-white/10 p-4 space-y-3 font-mono text-xs shadow-inner">
                  <div className="flex items-center gap-3 p-3 rounded-lg bg-[#11111E]/80 border border-white/[0.08]">
                    <div className="w-6 h-6 rounded-md bg-violet-600/30 border border-violet-500/40 text-violet-300 flex items-center justify-center font-bold text-[11px]">1</div>
                    <div>
                      <p className="text-white font-sans text-xs">Transcript Summarizer</p>
                      <p className="text-[10px] text-zinc-500 font-sans">Extracts key decisions and open questions</p>
                    </div>
                  </div>
                  <div className="flex justify-center -my-1 text-violet-400 animate-pulse">↓</div>
                  <div className="flex items-center gap-3 p-3 rounded-lg bg-[#11111E]/80 border border-white/[0.08]">
                    <div className="w-6 h-6 rounded-md bg-white/[0.08] border border-white/20 text-zinc-200 flex items-center justify-center font-bold text-[11px]">2</div>
                    <div>
                      <p className="text-white font-sans text-xs">Action Item Formatter</p>
                      <p className="text-[10px] text-zinc-500 font-sans">Converts decisions into assigned GitHub tasks</p>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* ── SECTION 4: MARKETPLACE ─────────────────────────────────── */}
      <section className="py-20 sm:py-28 border-t border-white/[0.08] relative overflow-hidden bg-transparent">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-12">
            <div>
              <Badge variant="default" size="sm" className="mb-3">
                Curated Catalog
              </Badge>
              <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-[#FAFAFA]">
                Every AI Tool. One Ecosystem.
              </h2>
              <p className="text-xs sm:text-sm text-[#A1A1AA] mt-2 max-w-xl tracking-tight leading-relaxed">
                Discover specialized AI tools built by creators and executed on the ToolForge runtime with verified schemas.
              </p>
            </div>
            <Link to="/marketplace" className="shrink-0">
              <Button variant="secondary" size="sm">
                View Full Marketplace <ArrowRight size={14} />
              </Button>
            </Link>
          </div>

          {/* Tools Grid or Realistic Empty State */}
          {toolsLoading ? (
            <div className="flex justify-center py-16">
              <LoadingSpinner size="lg" />
            </div>
          ) : featuredTools.length === 0 ? (
            <EmptyState
              icon={<Compass size={22} className="text-violet-400" />}
              title="No published tools yet in staging"
              description="Be the first creator to design, configure, and publish an AI tool on the ToolForge marketplace."
              action={
                <Link to="/marketplace">
                  <Button variant="secondary" size="xs">
                    Browse Marketplace
                  </Button>
                </Link>
              }
              secondaryAction={
                <Link to="/register">
                  <Button variant="secondary" size="xs">
                    Become a Creator
                  </Button>
                </Link>
              }
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {featuredTools.slice(0, 6).map((tool) => (
                <ToolCard key={tool.id} tool={tool} />
              ))}
            </div>
          )}
        </div>
      </section>

      {/* ── SECTION 5: AI AGENTS ───────────────────────────────────── */}
      <section className="py-20 sm:py-28 border-t border-white/[0.08] relative overflow-hidden bg-transparent">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-6 space-y-6">
              <Badge variant="indigo" size="sm">
                Autonomous Agents
              </Badge>
              <h2 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-[#FAFAFA] leading-tight">
                Move Beyond Individual Tools.
              </h2>
              <p className="text-sm sm:text-base text-[#A1A1AA] leading-relaxed tracking-tight">
                Single prompts cannot solve complex multi-step problems. ToolForge Autonomous Agents reason dynamically across sequential steps, delegating tasks to permitted tools within deterministic step and credit budgets.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                <div className="p-4 rounded-xl bg-[#0D0D18]/80 border border-white/[0.08] backdrop-blur-md space-y-1.5 hover:border-violet-500/30 transition-all">
                  <h4 className="text-sm font-semibold text-white tracking-tight flex items-center gap-1.5">
                    <Sparkles size={14} className="text-violet-400" />
                    Step-by-Step Reasoning
                  </h4>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    Decomposes high-level objectives into observable intermediate thoughts and tool invocations.
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-[#0D0D18]/80 border border-white/[0.08] backdrop-blur-md space-y-1.5 hover:border-white/20 transition-all">
                  <h4 className="text-sm font-semibold text-white tracking-tight flex items-center gap-1.5">
                    <Cpu size={14} className="text-zinc-300" />
                    Strict Budget Bounds
                  </h4>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    Configurable step bounds (up to 30 steps) and hard credit limits ensure deterministic cost.
                  </p>
                </div>
              </div>

              <div className="pt-2 flex items-center gap-3">
                <Link to="/agents">
                  <Button variant="primary" size="md">
                    Explore Autonomous Agents <ArrowRight size={15} />
                  </Button>
                </Link>
              </div>
            </div>

            {/* Agent Visual Composition */}
            <div className="lg:col-span-6">
              <div className="rounded-2xl bg-[#0A0A14]/90 border border-white/10 p-5 sm:p-6 shadow-[0_25px_60px_-10px_rgba(0,0,0,0.9),0_0_30px_rgba(99,102,241,0.15)] space-y-4 backdrop-blur-2xl relative">
                {/* Hairline reflection */}
                <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-violet-400/30 to-transparent pointer-events-none" />

                <div className="flex items-center justify-between pb-3 border-b border-white/[0.08]">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-lg bg-gradient-to-tr from-violet-600 to-indigo-600 border border-white/20 flex items-center justify-center text-white shadow-[0_0_12px_rgba(139,92,246,0.3)]">
                      <Bot size={16} />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-white tracking-tight">Market Research Sentinel</p>
                      <p className="text-[11px] text-zinc-400 font-mono">max_steps: 10 · budget: 15 cr</p>
                    </div>
                  </div>
                  <span className="text-[10px] font-mono text-emerald-400 flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_#10B981]" />
                    Active
                  </span>
                </div>

                <div className="space-y-2.5 font-mono text-xs">
                  <div className="p-3 rounded-xl bg-[#0E0E1B] border border-white/10 space-y-1 shadow-inner">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-zinc-300 font-bold">GOAL</span>
                      <span className="text-zinc-500">USER INPUT</span>
                    </div>
                    <p className="text-zinc-200 font-sans text-xs break-words">
                      "Analyze developer trends in modern web frameworks and extract benchmark data."
                    </p>
                  </div>

                  <div className="p-3 rounded-xl bg-[#0E0E1B] border border-white/10 space-y-1 shadow-inner">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-violet-400 font-bold">STEP 1 · REASONING</span>
                      <span className="text-emerald-400 text-[10px]">SUCCESS</span>
                    </div>
                    <p className="text-[11px] text-zinc-400 font-sans break-words">
                      Calling permitted tool 'framework-benchmarks' to retrieve raw latency and memory metrics.
                    </p>
                  </div>

                  <div className="p-3 rounded-xl bg-[#0E0E1B] border border-white/10 space-y-1 shadow-inner">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-indigo-400 font-bold">STEP 2 · SYNTHESIS</span>
                      <span className="text-zinc-300 text-[10px]">COMPLETE</span>
                    </div>
                    <p className="text-[11px] text-zinc-400 font-sans break-words">
                      Synthesizing metrics and compiling summary. Step budget: 2 of 10 used.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── SECTION 6: WORKFLOWS ───────────────────────────────────── */}
      <section className="py-20 sm:py-28 border-t border-white/[0.08] relative overflow-hidden bg-transparent">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-3xl mx-auto mb-16">
            <Badge variant="teal" size="sm" className="mb-4">
              Workflow Pipelines
            </Badge>
            <h2 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-[#FAFAFA]">
              Connect Tools. Create Workflows.
            </h2>
            <p className="text-sm sm:text-base text-[#A1A1AA] mt-3 leading-relaxed tracking-tight">
              Sequential tool orchestration with zero glue code. Pass structured outputs directly from one AI tool to the next in a unified execution run.
            </p>
          </div>

          {/* 3-Step Flow Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 relative">
            <div className="rounded-2xl bg-[#0D0D18]/80 border border-white/[0.08] p-6 space-y-3 backdrop-blur-xl hover:border-white/20 hover:-translate-y-1 transition-all duration-300 shadow-lg">
              <div className="w-8 h-8 rounded-lg bg-white/[0.06] border border-white/15 text-zinc-200 flex items-center justify-center font-bold text-xs font-mono">
                01
              </div>
              <h3 className="text-base font-semibold text-white tracking-tight">Input Ingestion</h3>
              <p className="text-xs text-[#A1A1AA] leading-relaxed tracking-tight">
                Define global pipeline input parameters. Strict schema validation ensures every downstream step receives typed data.
              </p>
            </div>

            <div className="rounded-2xl bg-[#0D0D18]/80 border border-white/[0.08] p-6 space-y-3 backdrop-blur-xl hover:border-violet-500/30 hover:-translate-y-1 transition-all duration-300 shadow-lg">
              <div className="w-8 h-8 rounded-lg bg-violet-600/20 border border-violet-500/30 text-violet-300 flex items-center justify-center font-bold text-xs font-mono shadow-[0_0_10px_rgba(139,92,246,0.2)]">
                02
              </div>
              <h3 className="text-base font-semibold text-white tracking-tight">Sequential Execution</h3>
              <p className="text-xs text-[#A1A1AA] leading-relaxed tracking-tight">
                Run individual Gemini models in deterministic sequence. Output fields automatically map to next step inputs with atomic escrow.
              </p>
            </div>

            <div className="rounded-2xl bg-[#0D0D18]/80 border border-white/[0.08] p-6 space-y-3 backdrop-blur-xl hover:border-indigo-500/30 hover:-translate-y-1 transition-all duration-300 shadow-lg">
              <div className="w-8 h-8 rounded-lg bg-indigo-600/20 border border-indigo-500/30 text-indigo-300 flex items-center justify-center font-bold text-xs font-mono shadow-[0_0_10px_rgba(99,102,241,0.2)]">
                03
              </div>
              <h3 className="text-base font-semibold text-white tracking-tight">Structured Output</h3>
              <p className="text-xs text-[#A1A1AA] leading-relaxed tracking-tight">
                Receive final synthesized deliverables formatted in clean markdown or JSON, ready for immediate use.
              </p>
            </div>
          </div>

          <div className="mt-12 text-center">
            <Link to="/workflows">
              <Button variant="secondary" size="md">
                Explore Workflow Library <ArrowRight size={14} />
              </Button>
            </Link>
          </div>
        </div>
      </section>

      {/* ── SECTION 7: CREATOR ECOSYSTEM ───────────────────────────── */}
      <section id="creators" className="py-20 sm:py-28 border-t border-white/[0.08] relative overflow-hidden bg-transparent">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-6 space-y-6">
              <Badge variant="violet" size="sm">
                Creator Studio
              </Badge>
              <h2 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-[#FAFAFA] leading-tight">
                Build Custom Tools. Publish to the Marketplace.
              </h2>
              <p className="text-sm sm:text-base text-[#A1A1AA] leading-relaxed tracking-tight">
                Turn your prompt engineering into reusable, production-ready AI tools. Author custom parameter schemas, configure foundation models, and share your tools across the ToolForge community.
              </p>

              <div className="space-y-4 pt-2">
                <div className="flex items-start gap-3.5">
                  <div className="w-6 h-6 rounded-md bg-violet-600/20 border border-violet-500/30 flex items-center justify-center text-xs font-bold font-mono text-violet-300 shrink-0 mt-0.5">
                    1
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold text-white tracking-tight">Prompt Templating with Variables</h4>
                    <p className="text-xs text-[#A1A1AA] leading-relaxed tracking-tight mt-0.5">
                      Author system instructions using Handlebars variables (`{'{{variable}}'}`) with automatic prompt interpolation at execution time.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3.5">
                  <div className="w-6 h-6 rounded-md bg-white/[0.06] border border-white/15 flex items-center justify-center text-xs font-bold font-mono text-zinc-300 shrink-0 mt-0.5">
                    2
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold text-white tracking-tight">Strict Schema Validation</h4>
                    <p className="text-xs text-[#A1A1AA] leading-relaxed tracking-tight mt-0.5">
                      Define typed input schemas with Zod to enforce required parameters, constraints, and automatic UI form generation.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3.5">
                  <div className="w-6 h-6 rounded-md bg-indigo-600/20 border border-indigo-500/30 flex items-center justify-center text-xs font-bold font-mono text-indigo-300 shrink-0 mt-0.5">
                    3
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold text-white tracking-tight">Marketplace &amp; Agent Inclusion</h4>
                    <p className="text-xs text-[#A1A1AA] leading-relaxed tracking-tight mt-0.5">
                      Published tools are discoverable in the catalog and can be whitelisted by creators for invocation inside autonomous agents.
                    </p>
                  </div>
                </div>
              </div>

              {/* Dynamic Auth-Aware CTA (Accurate, No payout promises) */}
              <div className="pt-4">
                {isCreator ? (
                  <Link to="/creator/dashboard">
                    <Button variant="primary" size="md">
                      Open Creator Studio <ArrowRight size={15} />
                    </Button>
                  </Link>
                ) : isAuthenticated ? (
                  <Link to="/dashboard">
                    <Button variant="primary" size="md">
                      Go to Dashboard <ArrowRight size={15} />
                    </Button>
                  </Link>
                ) : (
                  <Link to="/register">
                    <Button variant="primary" size="md">
                      Get Started as a Creator <ArrowRight size={15} />
                    </Button>
                  </Link>
                )}
              </div>
            </div>

            {/* Creator Studio Card Graphic */}
            <div className="lg:col-span-6">
              <div className="rounded-2xl bg-[#0A0A14]/90 border border-white/10 p-6 shadow-2xl space-y-5 backdrop-blur-2xl">
                <div className="flex items-center justify-between pb-3 border-b border-white/[0.08]">
                  <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    Creator Studio Blueprint
                  </span>
                  <Badge variant="brand" size="sm">Template</Badge>
                </div>

                <div className="space-y-3 font-mono text-xs">
                  <div className="space-y-1">
                    <label className="text-[10px] uppercase tracking-wider text-zinc-500 block">
                      System Prompt Definition
                    </label>
                    <div className="p-3 rounded-xl bg-[#0E0E1B] border border-white/10 text-zinc-300 text-[11px] leading-relaxed break-words shadow-inner">
                      "You are a code security analyst. Given the query <span className="text-zinc-200 font-semibold">{`{{target_code}}`}</span>, perform static security analysis and identify potential vulnerabilities..."
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div className="p-3 rounded-xl bg-[#0E0E1B] border border-white/10 shadow-inner">
                      <span className="text-[10px] text-zinc-500 uppercase tracking-wider block">Model</span>
                      <p className="text-zinc-200 font-medium text-xs mt-1">gemini-2.5-flash</p>
                    </div>
                    <div className="p-3 rounded-xl bg-[#0E0E1B] border border-white/10 shadow-inner">
                      <span className="text-[10px] text-zinc-500 uppercase tracking-wider block">Compute Unit</span>
                      <p className="text-violet-300 font-medium text-xs mt-1">1 Credit / run</p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── SECTION 8: FINAL CTA ──────────────────────────────────── */}
      <section className="py-24 sm:py-32 border-t border-white/[0.08] relative overflow-hidden text-center bg-transparent">
        <div className="relative max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
          <Badge variant="brand" size="sm">
            ToolForge Platform
          </Badge>

          <h2 className="text-3xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight text-gradient-futuristic leading-tight">
            Your Next Idea Starts Here.
          </h2>

          <p className="max-w-xl mx-auto text-sm sm:text-base text-[#A1A1AA] leading-relaxed tracking-tight">
            Explore specialized tools, compose sequential pipelines, or build custom AI capabilities on an enterprise runtime.
          </p>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-4">
            <Link to="/marketplace" className="w-full sm:w-auto">
              <Button variant="primary" size="lg" className="w-full sm:w-auto px-8 h-11 text-sm font-semibold">
                <span>Explore Marketplace</span>
                <ArrowRight size={15} />
              </Button>
            </Link>
            <Link to="/agents" className="w-full sm:w-auto">
              <Button variant="secondary" size="lg" className="w-full sm:w-auto px-8 h-11 text-sm font-medium">
                <span>Explore AI Agents</span>
              </Button>
            </Link>
          </div>
        </div>
      </section>
    </div>
  )
}
