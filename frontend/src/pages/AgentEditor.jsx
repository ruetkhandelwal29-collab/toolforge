import { useState, useEffect } from 'react'
import { useParams, useNavigate, Link } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Bot, Save, ArrowLeft, Eye, EyeOff, Sparkles,
  AlertTriangle, Loader2, Info
} from 'lucide-react'
import apiClient from '../services/apiClient'
import CapabilitySelector from '../components/agents/CapabilitySelector'
import LoadingSpinner from '../components/common/LoadingSpinner'
import toast from 'react-hot-toast'

export default function AgentEditor() {
  const { id } = useParams()
  const isEdit = Boolean(id)
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  // Form State
  const [formData, setFormData] = useState({
    name: '',
    description: '',
    system_prompt: '',
    avatar_url: '',
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite',
    pricing_type: 'free',
    credits_per_run: 0,
    max_steps: 10,
    max_budget_credits: 50,
  })

  const [formErrors, setFormErrors] = useState({})

  // Fetch Agent data in edit mode
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['agent-editor', id],
    queryFn: () => apiClient.get(`/api/agents/${id}`).then(r => r.data),
    enabled: isEdit,
  })

  const agent = data?.agent

  useEffect(() => {
    if (agent) {
      setFormData({
        name: agent.name || '',
        description: agent.description || '',
        system_prompt: agent.system_prompt || '',
        avatar_url: agent.avatar_url || '',
        provider: agent.provider || 'gemini',
        model: agent.model || 'gemini-3.5-flash-lite',
        pricing_type: agent.pricing_type || 'free',
        credits_per_run: agent.credits_per_run || 0,
        max_steps: agent.max_steps || 10,
        max_budget_credits: agent.max_budget_credits || 50,
      })
    }
  }, [agent])

  // Create Mutation
  const createMutation = useMutation({
    mutationFn: (payload) => apiClient.post('/api/agents', payload).then(r => r.data),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['creator-agents'] })
      toast.success('Agent draft created!')
      navigate(`/creator/agents/${data.agent.id}/edit`)
    },
    onError: (err) => {
      toast.error(err.message || 'Failed to create agent')
    },
  })

  // Update Mutation
  const updateMutation = useMutation({
    mutationFn: (payload) => apiClient.patch(`/api/agents/${id}`, payload).then(r => r.data),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['creator-agents'] })
      queryClient.invalidateQueries({ queryKey: ['agent-editor', id] })
      queryClient.invalidateQueries({ queryKey: ['agent-detail', id] })
      toast.success(data.message || 'Agent configuration saved')
      if (data.re_review_required) {
        toast('Substantive changes require administrative re-review.', { icon: '⚠️' })
      }
    },
    onError: (err) => {
      toast.error(err.message || 'Failed to update agent')
    },
  })

  // Publish / Unpublish Mutation
  const publishMutation = useMutation({
    mutationFn: (is_published) =>
      apiClient.patch(`/api/agents/${id}/publish`, { is_published }).then(r => r.data),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['creator-agents'] })
      queryClient.invalidateQueries({ queryKey: ['agent-editor', id] })
      queryClient.invalidateQueries({ queryKey: ['agent-detail', id] })
      refetch()
      toast.success(data.message || 'Publication status updated')
    },
    onError: (err) => {
      toast.error(err.message || 'Failed to update publication status')
    },
  })

  function validate() {
    const errors = {}
    if (!formData.name.trim()) errors.name = 'Agent name is required'
    else if (formData.name.length > 120) errors.name = 'Name cannot exceed 120 characters'

    if (!formData.description.trim()) errors.description = 'Description is required'
    else if (formData.description.length < 10) errors.description = 'Description must be at least 10 characters'
    else if (formData.description.length > 2000) errors.description = 'Description cannot exceed 2000 characters'

    if (!formData.system_prompt.trim()) errors.system_prompt = 'Agent instructions (system prompt) are required'
    else if (formData.system_prompt.length < 10) errors.system_prompt = 'System prompt must be at least 10 characters'
    else if (formData.system_prompt.length > 10000) errors.system_prompt = 'System prompt cannot exceed 10,000 characters'

    if (formData.pricing_type === 'credits' && Number(formData.credits_per_run) < 0) {
      errors.credits_per_run = 'Credits cannot be negative'
    }

    if (Number(formData.max_steps) < 1 || Number(formData.max_steps) > 30) {
      errors.max_steps = 'Max steps must be between 1 and 30'
    }

    if (Number(formData.max_budget_credits) < 0) {
      errors.max_budget_credits = 'Budget credits cannot be negative'
    }

    setFormErrors(errors)
    return Object.keys(errors).length === 0
  }

  function handleSubmit(e) {
    e.preventDefault()
    if (!validate()) return

    const payload = {
      name: formData.name.trim(),
      description: formData.description.trim(),
      system_prompt: formData.system_prompt.trim(),
      avatar_url: formData.avatar_url.trim() || null,
      provider: formData.provider,
      model: formData.model,
      pricing_type: formData.pricing_type,
      credits_per_run: formData.pricing_type === 'free' ? 0 : Number(formData.credits_per_run),
      max_steps: Number(formData.max_steps),
      max_budget_credits: Number(formData.max_budget_credits),
    }

    if (isEdit) {
      updateMutation.mutate(payload)
    } else {
      createMutation.mutate(payload)
    }
  }

  if (isEdit && isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[50vh]">
        <LoadingSpinner size="lg" />
      </div>
    )
  }

  const isSaving = createMutation.isPending || updateMutation.isPending

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      {/* ── Breadcrumb / Header ── */}
      <div className="flex items-center justify-between">
        <Link
          to="/creator/agents"
          className="text-xs font-medium text-gray-400 hover:text-white flex items-center gap-1.5 transition-colors"
        >
          <ArrowLeft size={14} /> Back to Agent Studio
        </Link>

        {isEdit && agent && (
          <div className="flex items-center gap-2">
            <Link
              to={`/agents/${agent.id}/run`}
              className="btn-secondary py-1.5 px-3 text-xs gap-1.5"
            >
              Test Run
            </Link>
            <button
              type="button"
              onClick={() => publishMutation.mutate(!agent.is_published)}
              disabled={publishMutation.isPending}
              className={`btn-secondary py-1.5 px-3 text-xs gap-1.5 ${
                agent.is_published ? 'hover:text-amber-300' : 'hover:text-emerald-300'
              }`}
            >
              {agent.is_published ? <EyeOff size={14} /> : <Eye size={14} />}
              {agent.is_published ? 'Unpublish' : 'Publish Agent'}
            </button>
          </div>
        )}
      </div>

      {/* ── Page Title ── */}
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight flex items-center gap-3">
          <Bot size={28} className="text-brand-400" />
          {isEdit ? `Edit Agent: ${agent?.name || ''}` : 'Create New AI Agent'}
        </h1>
        <p className="text-sm text-gray-400 mt-1">
          {isEdit
            ? 'Configure autonomous agent settings, execution limits, and capability allowlists.'
            : 'Define your agent\'s identity, operating instructions, and planning constraints.'}
        </p>
      </div>

      {/* ── Re-review Warning for Approved Agents ── */}
      {isEdit && agent?.is_approved && (
        <div className="card p-4 border-amber-500/20 bg-amber-950/20 flex items-start gap-3">
          <AlertTriangle size={18} className="text-amber-400 shrink-0 mt-0.5" />
          <p className="text-xs text-amber-200/90 leading-relaxed">
            <strong>Moderation Policy:</strong> Substantive modifications to instructions, model, or capabilities on an approved agent will reset its approval status and require administrative re-review before public marketplace discovery.
          </p>
        </div>
      )}

      {/* ── Main Form ── */}
      <form onSubmit={handleSubmit} className="space-y-8">
        {/* Section 1: Identity & Description */}
        <div className="card p-6 border-white/8 space-y-4">
          <h2 className="text-base font-semibold text-white flex items-center gap-2">
            <Sparkles size={16} className="text-brand-400" />
            Agent Identity
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="label">Agent Name *</label>
              <input
                type="text"
                placeholder="e.g. Market Research Analyst"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                maxLength={120}
                className="input"
              />
              {formErrors.name && <p className="text-xs text-red-400 mt-1">{formErrors.name}</p>}
            </div>

            <div className="sm:col-span-2">
              <label className="label">Short Description *</label>
              <textarea
                rows={2}
                placeholder="Briefly describe what this agent does and how it solves user goals..."
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                maxLength={2000}
                className="input resize-none"
              />
              <div className="flex items-center justify-between mt-1">
                {formErrors.description ? (
                  <p className="text-xs text-red-400">{formErrors.description}</p>
                ) : <span />}
                <span className="text-[11px] text-gray-500">{formData.description.length}/2000</span>
              </div>
            </div>

            <div className="sm:col-span-2">
              <label className="label">Avatar Image URL (optional)</label>
              <input
                type="url"
                placeholder="https://example.com/avatar.png"
                value={formData.avatar_url}
                onChange={(e) => setFormData({ ...formData, avatar_url: e.target.value })}
                maxLength={1000}
                className="input"
              />
            </div>
          </div>
        </div>

        {/* Section 2: Autonomous Operating Instructions (System Prompt) */}
        <div className="card p-6 border-white/8 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <Bot size={16} className="text-brand-400" />
              Operating Instructions (System Prompt) *
            </h2>
            <p className="text-xs text-gray-400 mt-1">
              Give your agent clear planning rules, output formatting guidelines, and instructions on how to use its attached capabilities.
            </p>
          </div>

          <textarea
            rows={8}
            placeholder={`You are a specialized Market Research Agent. Your goal is to gather data, synthesize competitive insights, and produce structured summaries.

Follow these rules:
1. Always analyze the user's objective first.
2. Use your attached tools to fetch relevant details before concluding.
3. Provide a clear, actionable final summary with cited findings.`}
            value={formData.system_prompt}
            onChange={(e) => setFormData({ ...formData, system_prompt: e.target.value })}
            maxLength={10000}
            className="input font-mono text-xs leading-relaxed"
          />

          <div className="flex items-center justify-between">
            {formErrors.system_prompt ? (
              <p className="text-xs text-red-400">{formErrors.system_prompt}</p>
            ) : (
              <p className="text-xs text-gray-500 flex items-center gap-1">
                <Info size={13} /> Minimum 10 characters. Kept private from public marketplace viewers.
              </p>
            )}
            <span className="text-[11px] text-gray-500">{formData.system_prompt.length}/10,000</span>
          </div>
        </div>

        {/* Section 3: Execution Limits & AI Engine */}
        <div className="card p-6 border-white/8 space-y-4">
          <h2 className="text-base font-semibold text-white">
            Execution Constraints & Engine
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="label">AI Model</label>
              <input
                type="text"
                disabled
                value="Google Gemini (gemini-3.5-flash-lite)"
                className="input bg-white/5 opacity-80 cursor-not-allowed text-xs"
              />
              <p className="text-[11px] text-gray-500 mt-1">
                Powered by Gemini 3.5 Flash Lite autonomous planning.
              </p>
            </div>

            <div>
              <label className="label">Maximum Planning Steps (1–30)</label>
              <input
                type="number"
                min={1}
                max={30}
                value={formData.max_steps}
                onChange={(e) => setFormData({ ...formData, max_steps: e.target.value })}
                className="input"
              />
              {formErrors.max_steps && <p className="text-xs text-red-400 mt-1">{formErrors.max_steps}</p>}
            </div>

            <div>
              <label className="label">Maximum Budget per Run (Credits)</label>
              <input
                type="number"
                min={0}
                value={formData.max_budget_credits}
                onChange={(e) => setFormData({ ...formData, max_budget_credits: e.target.value })}
                className="input"
              />
              <p className="text-[11px] text-gray-500 mt-1">
                Safety cap: run terminates if step charges exceed this limit.
              </p>
              {formErrors.max_budget_credits && <p className="text-xs text-red-400 mt-1">{formErrors.max_budget_credits}</p>}
            </div>

            <div>
              <label className="label">Pricing Model</label>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setFormData({ ...formData, pricing_type: 'free', credits_per_run: 0 })}
                  className={`flex-1 py-2 rounded-lg text-xs font-semibold border transition-all ${
                    formData.pricing_type === 'free'
                      ? 'border-brand-500 bg-brand-500/10 text-brand-300'
                      : 'border-white/8 bg-white/5 text-gray-400 hover:text-white'
                  }`}
                >
                  Free
                </button>
                <button
                  type="button"
                  onClick={() => setFormData({ ...formData, pricing_type: 'credits' })}
                  className={`flex-1 py-2 rounded-lg text-xs font-semibold border transition-all ${
                    formData.pricing_type === 'credits'
                      ? 'border-brand-500 bg-brand-500/10 text-brand-300'
                      : 'border-white/8 bg-white/5 text-gray-400 hover:text-white'
                  }`}
                >
                  Charge Credits
                </button>
              </div>

              {formData.pricing_type === 'credits' && (
                <div className="mt-3">
                  <label className="text-xs text-gray-300 block mb-1">Credits Per Run</label>
                  <input
                    type="number"
                    min={0}
                    value={formData.credits_per_run}
                    onChange={(e) => setFormData({ ...formData, credits_per_run: e.target.value })}
                    className="input text-xs py-1.5"
                  />
                  {formErrors.credits_per_run && <p className="text-xs text-red-400 mt-1">{formErrors.credits_per_run}</p>}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Section 4: Capabilities (only available in edit mode after creation) */}
        {isEdit && (
          <div className="card p-6 border-white/8">
            <CapabilitySelector
              agentId={id}
              capabilities={agent?.capabilities || []}
              onCapabilityChange={refetch}
            />
          </div>
        )}

        {/* Form Action Footer */}
        <div className="flex items-center justify-between pt-4 border-t border-white/8">
          <Link to="/creator/agents" className="btn-secondary py-2 px-4 text-xs">
            Cancel
          </Link>
          <button
            type="submit"
            disabled={isSaving}
            className="btn-primary py-2 px-6 text-xs font-semibold gap-2 shadow-lg shadow-brand-600/25"
          >
            {isSaving ? (
              <><Loader2 size={14} className="animate-spin" /> Saving Agent...</>
            ) : (
              <><Save size={14} /> {isEdit ? 'Save Changes' : 'Create Agent & Add Capabilities'}</>
            )}
          </button>
        </div>
      </form>
    </div>
  )
}
