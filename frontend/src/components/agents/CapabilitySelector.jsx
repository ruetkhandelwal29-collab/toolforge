import { useState } from 'react'
import { useQuery, useMutation } from '@tanstack/react-query'
import {
  Layers, Wrench, GitBranch, Plus, Trash2, X, Search,
  CheckCircle2, Loader2, Coins
} from 'lucide-react'
import apiClient from '../../services/apiClient'
import toast from 'react-hot-toast'

export default function CapabilitySelector({
  agentId,
  capabilities = [],
  onCapabilityChange,
  readOnly = false,
}) {
  const [modalOpen, setModalOpen] = useState(false)
  const [activeTab, setActiveTab] = useState('tool') // 'tool' | 'workflow'
  const [search, setSearch] = useState('')
  const [selectedTarget, setSelectedTarget] = useState(null)
  const [customLabel, setCustomLabel] = useState('')
  const [customDesc, setCustomDesc] = useState('')

  // 1. Fetch available tools (published & approved)
  const { data: toolsData, isLoading: toolsLoading } = useQuery({
    queryKey: ['available-tools-for-agent'],
    queryFn: () => apiClient.get('/api/tools?limit=100').then(r => r.data),
    enabled: modalOpen && activeTab === 'tool',
  })

  // 2. Fetch available workflows (published)
  const { data: workflowsData, isLoading: workflowsLoading } = useQuery({
    queryKey: ['available-workflows-for-agent'],
    queryFn: () => apiClient.get('/api/workflows/public?limit=100').then(r => r.data),
    enabled: modalOpen && activeTab === 'workflow',
  })

  // 3. Attach Mutation
  const attachMutation = useMutation({
    mutationFn: (payload) =>
      apiClient.post(`/api/agents/${agentId}/capabilities`, payload).then(r => r.data),
    onSuccess: (data) => {
      toast.success('Capability attached to agent.')
      if (data.re_review_required) {
        toast('Substantive changes require administrative re-review.', { icon: '⚠️' })
      }
      setModalOpen(false)
      setSelectedTarget(null)
      setCustomLabel('')
      setCustomDesc('')
      onCapabilityChange?.()
    },
    onError: (err) => {
      toast.error(err.message || 'Failed to attach capability')
    },
  })

  // 4. Remove Mutation
  const removeMutation = useMutation({
    mutationFn: (capId) =>
      apiClient.delete(`/api/agents/${agentId}/capabilities/${capId}`).then(r => r.data),
    onSuccess: () => {
      toast.success('Capability removed.')
      onCapabilityChange?.()
    },
    onError: (err) => {
      toast.error(err.message || 'Failed to remove capability')
    },
  })

  const attachedToolIds = new Set(capabilities.filter(c => c.capability_type === 'tool').map(c => c.tool_id))
  const attachedWfIds = new Set(capabilities.filter(c => c.capability_type === 'workflow').map(c => c.workflow_id))

  const availableTools = (toolsData?.tools || [])
    .filter(t => !attachedToolIds.has(t.id))
    .filter(t => !search || t.name.toLowerCase().includes(search.toLowerCase()) || t.description?.toLowerCase().includes(search.toLowerCase()))

  const availableWorkflows = (workflowsData?.workflows || [])
    .filter(w => !attachedWfIds.has(w.id))
    .filter(w => !search || w.name.toLowerCase().includes(search.toLowerCase()) || w.description?.toLowerCase().includes(search.toLowerCase()))

  function handleAttach() {
    if (!selectedTarget) return
    const payload = {
      capability_type: activeTab,
      tool_id: activeTab === 'tool' ? selectedTarget.id : undefined,
      workflow_id: activeTab === 'workflow' ? selectedTarget.id : undefined,
      label: customLabel.trim() || undefined,
      description: customDesc.trim() || undefined,
    }
    attachMutation.mutate(payload)
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-base font-semibold text-white flex items-center gap-2">
            <Layers size={18} className="text-brand-400" />
            Empowered Capabilities
          </h3>
          <p className="text-xs text-gray-400 mt-0.5">
            Tools and workflows this agent can autonomously invoke during execution.
          </p>
        </div>
        {!readOnly && (
          <button
            type="button"
            onClick={() => {
              setModalOpen(true)
              setSelectedTarget(null)
              setSearch('')
            }}
            className="btn-secondary py-1.5 px-3 text-xs gap-1.5"
          >
            <Plus size={14} /> Attach Capability
          </button>
        )}
      </div>

      {/* Capabilities List */}
      {capabilities.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/10 p-6 text-center bg-white/[0.01]">
          <Layers size={28} className="mx-auto text-gray-600 mb-2" />
          <p className="text-sm font-medium text-gray-300">No capabilities attached yet</p>
          <p className="text-xs text-gray-500 mt-1 max-w-sm mx-auto">
            An agent must have at least one approved tool or workflow capability attached before it can be published.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {capabilities.map((cap) => {
            const isTool = cap.capability_type === 'tool'
            const title = cap.label || cap.tool_name || cap.workflow_name || (isTool ? 'Tool' : 'Workflow')
            const desc = cap.description || cap.tool_description || cap.workflow_description || ''
            return (
              <div
                key={cap.id}
                className="card p-3.5 flex items-start justify-between gap-3 border-white/8 bg-surface-800/80 hover:border-white/15 transition-colors"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 bg-white/[0.06] text-zinc-300 border border-white/15">
                    {isTool ? <Wrench size={15} /> : <GitBranch size={15} />}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-semibold text-white truncate max-w-[180px]">
                        {title}
                      </span>
                      <span className="text-[10px] uppercase font-bold tracking-wider px-1.5 py-0.2 rounded bg-white/5 text-gray-400">
                        {cap.capability_type}
                      </span>
                    </div>
                    {desc && (
                      <p className="text-xs text-gray-400 line-clamp-2 mt-1 leading-snug">
                        {desc}
                      </p>
                    )}
                  </div>
                </div>

                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => removeMutation.mutate(cap.id)}
                    disabled={removeMutation.isPending}
                    title="Remove capability"
                    className="text-gray-500 hover:text-red-400 p-1 rounded hover:bg-white/5 transition-colors shrink-0"
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Attach Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="card w-full max-w-xl max-h-[85vh] flex flex-col border-white/15 shadow-2xl bg-surface-900 overflow-hidden">
            {/* Modal Header */}
            <div className="p-4 border-b border-white/8 flex items-center justify-between">
              <div>
                <h4 className="text-base font-semibold text-white">Attach Capability</h4>
                <p className="text-xs text-gray-400">Select an approved tool or workflow to empower this agent</p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-gray-400 hover:text-white p-1 rounded-lg hover:bg-white/5"
              >
                <X size={18} />
              </button>
            </div>

            {/* Type Tabs */}
            <div className="px-4 pt-3 flex gap-2 border-b border-white/8">
              <button
                type="button"
                onClick={() => { setActiveTab('tool'); setSelectedTarget(null) }}
                className={`flex items-center gap-2 pb-2.5 px-3 text-xs font-medium border-b-2 transition-colors ${
                  activeTab === 'tool'
                    ? 'border-brand-500 text-brand-400'
                    : 'border-transparent text-gray-400 hover:text-white'
                }`}
              >
                <Wrench size={14} /> Tools Marketplace
              </button>
              <button
                type="button"
                onClick={() => { setActiveTab('workflow'); setSelectedTarget(null) }}
                className={`flex items-center gap-2 pb-2.5 px-3 text-xs font-medium border-b-2 transition-colors ${
                  activeTab === 'workflow'
                    ? 'border-brand-500 text-brand-400'
                    : 'border-transparent text-gray-400 hover:text-white'
                }`}
              >
                <GitBranch size={14} /> Workflows Library
              </button>
            </div>

            {/* Search Input */}
            <div className="p-4 pb-2">
              <div className="relative">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
                <input
                  type="text"
                  placeholder={`Search available ${activeTab}s...`}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="input pl-9 text-xs py-2"
                />
              </div>
            </div>

            {/* Target List */}
            <div className="px-4 py-2 flex-1 overflow-y-auto space-y-2 min-h-[180px]">
              {activeTab === 'tool' && toolsLoading && (
                <div className="flex items-center justify-center py-10 text-gray-500 text-xs gap-2">
                  <Loader2 size={16} className="animate-spin" /> Loading tools...
                </div>
              )}
              {activeTab === 'workflow' && workflowsLoading && (
                <div className="flex items-center justify-center py-10 text-gray-500 text-xs gap-2">
                  <Loader2 size={16} className="animate-spin" /> Loading workflows...
                </div>
              )}

              {activeTab === 'tool' && !toolsLoading && availableTools.length === 0 && (
                <p className="text-center py-10 text-xs text-gray-500">
                  {search ? 'No matching tools found.' : 'No more tools available to attach.'}
                </p>
              )}
              {activeTab === 'workflow' && !workflowsLoading && availableWorkflows.length === 0 && (
                <p className="text-center py-10 text-xs text-gray-500">
                  {search ? 'No matching workflows found.' : 'No more workflows available to attach.'}
                </p>
              )}

              {(activeTab === 'tool' ? availableTools : availableWorkflows).map((item) => {
                const isSelected = selectedTarget?.id === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedTarget(item)}
                    className={`w-full text-left p-3 rounded-lg border transition-all flex items-start justify-between gap-3 ${
                      isSelected
                        ? 'border-brand-500 bg-brand-500/10'
                        : 'border-white/5 bg-white/[0.02] hover:bg-white/[0.05] hover:border-white/10'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-white truncate">{item.name}</span>
                        {item.pricing_type && item.pricing_type !== 'free' && (
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-500/10 text-amber-300 flex items-center gap-1">
                            <Coins size={10} /> {item.credits_per_run} credits
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-gray-400 line-clamp-1 mt-0.5">{item.description}</p>
                    </div>
                    {isSelected && (
                      <CheckCircle2 size={16} className="text-brand-400 shrink-0 mt-0.5" />
                    )}
                  </button>
                )
              })}
            </div>

            {/* Optional Custom Label & Description */}
            {selectedTarget && (
              <div className="p-4 border-t border-white/8 bg-black/20 space-y-3">
                <div>
                  <label className="text-xs text-gray-300 font-medium block mb-1">
                    Custom Label (optional)
                  </label>
                  <input
                    type="text"
                    value={customLabel}
                    onChange={(e) => setCustomLabel(e.target.value)}
                    placeholder={`e.g. ${selectedTarget.name}`}
                    maxLength={120}
                    className="input text-xs py-1.5"
                  />
                </div>
                <div>
                  <label className="text-xs text-gray-300 font-medium block mb-1">
                    Custom Capability Description (optional)
                  </label>
                  <input
                    type="text"
                    value={customDesc}
                    onChange={(e) => setCustomDesc(e.target.value)}
                    placeholder="Instructions for the agent planner on when to use this capability..."
                    maxLength={1000}
                    className="input text-xs py-1.5"
                  />
                </div>
              </div>
            )}

            {/* Modal Actions */}
            <div className="p-4 border-t border-white/8 flex items-center justify-end gap-2 bg-surface-900">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="btn-secondary py-1.5 px-3 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleAttach}
                disabled={!selectedTarget || attachMutation.isPending}
                className="btn-primary py-1.5 px-4 text-xs gap-1.5"
              >
                {attachMutation.isPending ? (
                  <><Loader2 size={13} className="animate-spin" /> Attaching...</>
                ) : (
                  'Confirm Attachment'
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
