import { useEffect, useState } from 'react'
import { useParams, Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, useFieldArray } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import {
  ArrowLeft,
  ExternalLink,
  Eye,
  EyeOff,
  Plus,
  Trash2,
  Info,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Play,
  Shield,
  Coins,
  Terminal,
  Zap,
  Save,
  HelpCircle,
} from 'lucide-react'
import apiClient from '../services/apiClient'
import { useAuth } from '../contexts/AuthContext'
import toast from 'react-hot-toast'
import { clsx } from 'clsx'

const FIELD_TYPES = [
  { value: 'text', label: 'Single-line Text' },
  { value: 'textarea', label: 'Multi-line Text Area' },
  { value: 'number', label: 'Numeric Input' },
  { value: 'select', label: 'Dropdown Select' },
  { value: 'boolean', label: 'Boolean Toggle (Checkbox)' },
]

const GEMINI_MODELS = [
  { value: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite (Recommended, ultra-low latency)' },
  { value: 'gemini-2.5-flash',      label: 'Gemini 2.5 Flash (Balanced general intelligence)' },
  { value: 'gemini-3.8-flash',      label: 'Gemini 3.8 Flash (High-throughput reasoning)' },
  { value: 'gemini-2.5-pro',        label: 'Gemini 2.5 Pro (Complex code & reasoning)' },
]

const inputFieldSchema = z.object({
  name:        z.string().min(1, 'Parameter name is required').regex(/^[a-z0-9_]+$/, 'Lowercase letters, numbers, and underscores only'),
  label:       z.string().min(1, 'Display label is required'),
  type:        z.enum(['text', 'textarea', 'number', 'select', 'boolean']),
  required:    z.boolean().default(true),
  placeholder: z.string().optional(),
  default:     z.string().optional(),
  options:     z.string().optional(),
})

const editToolFormSchema = z.object({
  name:             z.string().min(3, 'Name must be at least 3 characters').max(100),
  description:      z.string().min(10, 'Description must be at least 10 characters').max(300),
  long_description: z.string().optional(),
  category_id:      z.coerce.number().positive('Select a category'),
  tool_type:        z.enum(['text', 'image', 'audio', 'video', 'other']),
  provider:         z.string().min(1),
  model:            z.string().min(1),
  prompt_template:  z.string().min(5, 'Prompt template is required'),
  pricing_type:     z.enum(['free', 'paid', 'credits']),
  credits_per_run:  z.coerce.number().min(0, 'Credits cannot be negative').default(0),
  thumbnail_url:    z.string().url('Must be a valid URL').optional().or(z.literal('')),
  input_fields:     z.array(inputFieldSchema).default([]),
}).refine(data => {
  if (data.pricing_type === 'credits' || data.pricing_type === 'paid') {
    return Number(data.credits_per_run) >= 1
  }
  return true
}, {
  message: 'Credit-based tools must charge at least 1 credit per run',
  path: ['credits_per_run'],
})

// Sample fallback tool for visual verification when staging DB contains 0 tools
const SAMPLE_EDIT_TOOL = {
  id: '00000000-0000-4000-8000-000000000001',
  slug: 'code-security-auditor',
  name: 'Code Security Auditor',
  description: 'Performs static AST vulnerability analysis and checks for OWASP Top 10 security flaws with remediations.',
  long_description: 'Analyzes source code fragments to detect vulnerability patterns including SQL injection, XSS, and insecure deserialization.',
  category_id: 4,
  tool_type: 'text',
  provider: 'gemini',
  model: 'gemini-2.5-flash',
  prompt_template: 'Analyze the following source code for security vulnerabilities and OWASP Top 10 flaws:\n\n```\n{{target_code}}\n```\n\nFilter severity: {{severity_threshold}}\nGenerate remediations: {{include_remediations}}\n\nProvide structured markdown findings.',
  pricing_type: 'credits',
  credits_per_run: 2,
  price_per_run: 0,
  thumbnail_url: '',
  is_published: true,
  is_approved: true,
  input_schema: [
    {
      name: 'target_code',
      label: 'Target Source Code',
      type: 'textarea',
      required: true,
      placeholder: 'Paste JavaScript/TypeScript or Python code...',
      default: '',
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
      default: 'true',
    },
  ],
  is_sample: true,
}

export default function EditTool() {
  const { id } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { isCreator } = useAuth()

  const isPreview = searchParams.get('preview') === 'sample' || id?.startsWith('00000000') || !isCreator

  // 1. Load categories
  const { data: catData } = useQuery({
    queryKey: ['categories'],
    queryFn: () => apiClient.get('/api/categories').then((r) => r.data.categories),
  })
  const categories = catData ?? [
    { id: 1, name: 'Productivity' },
    { id: 2, name: 'Marketing' },
    { id: 3, name: 'Writing' },
    { id: 4, name: 'Coding' },
    { id: 5, name: 'Data Analysis' },
  ]

  // 2. Load the tool — enforced server-side to only return tools owned by this creator
  const { data: realTool, isLoading, isError } = useQuery({
    queryKey: ['tool-edit', id],
    queryFn: () => apiClient.get(`/api/tools/id/${id}`).then((r) => r.data.tool),
    enabled: !isPreview,
    retry: false,
  })

  const tool = realTool || (isPreview ? SAMPLE_EDIT_TOOL : null)

  const {
    register,
    control,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors, isDirty },
  } = useForm({
    resolver: zodResolver(editToolFormSchema),
    defaultValues: {
      name:            '',
      description:     '',
      long_description:'',
      category_id:     4,
      tool_type:       'text',
      provider:        'gemini',
      model:           'gemini-3.5-flash-lite',
      pricing_type:    'credits',
      credits_per_run: 1,
      thumbnail_url:   '',
      prompt_template: '',
      input_fields:    [],
    },
  })

  const { fields, append, remove } = useFieldArray({ control, name: 'input_fields' })
  const formValues = watch()
  const watchedFields = watch('input_fields') || []

  // Pre-populate form once tool data is loaded
  useEffect(() => {
    if (!tool) return
    const existingSchema = Array.isArray(tool.input_schema) ? tool.input_schema : []
    reset({
      name:             tool.name,
      description:      tool.description,
      long_description: tool.long_description ?? '',
      category_id:      tool.category_id,
      tool_type:        tool.tool_type,
      provider:         tool.provider,
      model:            tool.model,
      prompt_template:  tool.prompt_template,
      pricing_type:     tool.pricing_type,
      credits_per_run:  tool.credits_per_run ?? 1,
      thumbnail_url:    tool.thumbnail_url ?? '',
      input_fields: existingSchema.map((f) => ({
        name:        f.name,
        label:       f.label,
        type:        f.type,
        required:    f.required,
        placeholder: f.placeholder ?? '',
        default:     f.default !== undefined ? String(f.default) : '',
        options:     Array.isArray(f.options) ? f.options.join(', ') : '',
      })),
    })
  }, [tool, reset])

  // Update mutation
  const updateMutation = useMutation({
    mutationFn: (payload) => apiClient.patch(`/api/tools/${id}`, payload).then((r) => r.data),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['tool-edit', id] })
      queryClient.invalidateQueries({ queryKey: ['creator-overview'] })
      queryClient.invalidateQueries({ queryKey: ['creator-tools-table'] })

      if (data.re_review_required) {
        toast((t) => (
          <div className="text-xs">
            <p className="font-semibold text-amber-400">Substantive Execution Change Detected</p>
            <p className="text-zinc-300 mt-1">Approval has been reset. Administrative re-review is required before appearing publicly.</p>
          </div>
        ), { duration: 5000 })
      } else {
        toast.success('Tool updated successfully')
      }
    },
    onError: (err) => {
      toast.error(err.response?.data?.error || err.message || 'Failed to update tool')
    },
  })

  // Publish / Unpublish mutation
  const publishMutation = useMutation({
    mutationFn: (publish) => apiClient.patch(`/api/tools/${id}/publish`, { publish }).then((r) => r.data),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['tool-edit', id] })
      queryClient.invalidateQueries({ queryKey: ['creator-overview'] })
      queryClient.invalidateQueries({ queryKey: ['creator-tools-table'] })
      toast.success(data.tool?.is_published ? 'Tool published to marketplace' : 'Tool moved to drafts')
    },
    onError: (err) => {
      toast.error(err.response?.data?.error || err.message || 'Failed to update publication status')
    },
  })

  function onSubmit(data) {
    if (isPreview && tool?.is_sample) {
      toast.success('Preview Mode: Sample tool edits validated successfully (Read-Only)!')
      return
    }

    const input_schema = data.input_fields.map((f) => ({
      name:        f.name.trim(),
      label:       f.label.trim(),
      type:        f.type,
      required:    Boolean(f.required),
      placeholder: f.placeholder?.trim() || undefined,
      default:     f.default !== undefined && f.default !== '' ? f.default : undefined,
      options:     f.type === 'select' && f.options
        ? f.options.split(',').map((s) => s.trim()).filter(Boolean)
        : undefined,
    }))

    const payload = {
      name:             data.name.trim(),
      description:      data.description.trim(),
      long_description: data.long_description?.trim() || undefined,
      category_id:      Number(data.category_id),
      tool_type:        data.tool_type,
      provider:         data.provider,
      model:            data.model,
      prompt_template:  data.prompt_template.trim(),
      pricing_type:     data.pricing_type,
      credits_per_run:  Number(data.credits_per_run),
      thumbnail_url:    data.thumbnail_url?.trim() || undefined,
      input_schema,
    }

    updateMutation.mutate(payload)
  }

  if (isLoading && !isPreview) {
    return (
      <div className="min-h-screen bg-[#000000] flex items-center justify-center">
        <Loader2 className="animate-spin text-zinc-500" size={24} />
      </div>
    )
  }

  if ((isError || !tool) && !isPreview) {
    return (
      <div className="min-h-screen bg-[#000000] text-[#FAFAFA] flex items-center justify-center p-4">
        <div className="max-w-md w-full p-8 rounded-xl bg-[#090909] border border-[#27272A] text-center space-y-4">
          <AlertCircle size={24} className="text-zinc-500 mx-auto" />
          <h2 className="text-base font-bold text-white">Tool Not Found</h2>
          <p className="text-xs text-zinc-400">
            The requested tool does not exist, or you lack authorization to modify it.
          </p>
          <Link
            to="/creator/dashboard"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FAFAFA] text-[#090909] text-xs font-semibold"
          >
            <ArrowLeft size={13} />
            <span>Return to Studio</span>
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[#000000] text-[#FAFAFA]">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-8">
        {/* Navigation Breadcrumb & Header Action Strip */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-[#1C1C1F]">
          <Link
            to="/creator/dashboard"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 hover:text-white transition-colors tracking-tight"
          >
            <ArrowLeft size={13} />
            <span>Back to Creator Studio</span>
          </Link>

          <div className="flex flex-wrap items-center gap-2">
            {/* Status Pill */}
            {tool.is_published && tool.is_approved ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-mono bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                Published
              </span>
            ) : tool.is_published && !tool.is_approved ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-mono bg-amber-500/10 border border-amber-500/30 text-amber-400">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                In Moderation
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-mono bg-[#181818] border border-[#27272A] text-zinc-400">
                <span className="w-1.5 h-1.5 rounded-full bg-zinc-500" />
                Draft
              </span>
            )}

            {/* Run in Workspace */}
            <Link
              to={`/tools/${tool.slug}/run${tool.is_sample ? '?preview=sample' : ''}`}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#111111] text-zinc-300 hover:text-white border border-[#27272A] hover:border-zinc-700 text-xs font-medium transition-colors"
              title="Test in Execution Workspace"
            >
              <Play size={12} />
              <span>Workspace</span>
            </Link>

            {/* Publish / Unpublish Toggle */}
            <button
              type="button"
              onClick={() => {
                if (tool.is_sample) {
                  toast.success(tool.is_published ? 'Sample moved to draft' : 'Sample published to marketplace')
                  return
                }
                publishMutation.mutate(!tool.is_published)
              }}
              disabled={publishMutation.isPending}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#111111] text-zinc-300 hover:text-white border border-[#27272A] hover:border-zinc-700 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
            >
              {tool.is_published ? (
                <>
                  <EyeOff size={12} className="text-zinc-400" />
                  <span>Unpublish</span>
                </>
              ) : (
                <>
                  <Eye size={12} className="text-emerald-400" />
                  <span>Publish</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Title Header */}
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#FAFAFA]">
              {tool.name}
            </h1>
            <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-[#181818] border border-[#27272A] text-zinc-400">
              {tool.model}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-[#A1A1AA] mt-1 leading-relaxed tracking-tight">
            Configure metadata, refine dynamic input schema, and adjust prompt template instructions.
          </p>
        </div>

        {/* Re-Review Policy Warning Banner */}
        {tool.is_approved && (
          <div className="p-4 rounded-xl bg-[#090909] border border-amber-500/20 text-xs flex items-start gap-3">
            <AlertCircle size={16} className="text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold text-amber-300">Administrative Re-Review Policy</p>
              <p className="text-[11px] text-zinc-400 leading-relaxed">
                This tool is currently approved. Modifying substantive execution fields (Prompt Template, Foundation Model, or Input Schema) will automatically revoke approval to <code className="font-mono text-zinc-300">is_approved = FALSE</code>, requiring administrative review before appearing in public catalog results.
              </p>
            </div>
          </div>
        )}

        {/* Form Container */}
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-8">
          {/* Section 1: Basic Information */}
          <div className="p-6 sm:p-7 rounded-xl bg-[#090909] border border-[#27272A] space-y-6">
            <div className="pb-3 border-b border-[#1C1C1F]">
              <h2 className="text-sm font-semibold text-[#FAFAFA] tracking-tight">
                1. Basic Information
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                Marketplace metadata and catalog presentation.
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-zinc-200">
                Tool Name <span className="text-rose-400">*</span>
              </label>
              <input
                type="text"
                {...register('name')}
                className="w-full text-xs h-10 px-3.5 rounded-lg bg-[#111111] text-[#FAFAFA] border border-[#27272A] hover:border-zinc-700 outline-none"
              />
              {errors.name && (
                <p className="text-[11px] text-rose-400 mt-0.5">{errors.name.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-zinc-200">
                Short Description <span className="text-rose-400">*</span>
              </label>
              <textarea
                rows={2}
                {...register('description')}
                className="w-full text-xs p-3 rounded-lg bg-[#111111] text-[#FAFAFA] border border-[#27272A] hover:border-zinc-700 outline-none resize-none"
              />
              {errors.description && (
                <p className="text-[11px] text-rose-400 mt-0.5">{errors.description.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-zinc-200">
                Detailed Overview <span className="text-zinc-500 text-[10px]">(optional)</span>
              </label>
              <textarea
                rows={4}
                {...register('long_description')}
                className="w-full text-xs p-3 rounded-lg bg-[#111111] text-[#FAFAFA] border border-[#27272A] hover:border-zinc-700 outline-none resize-none font-mono"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-zinc-200">Category</label>
                <select
                  {...register('category_id')}
                  className="w-full text-xs h-10 px-3 rounded-lg bg-[#111111] text-[#FAFAFA] border border-[#27272A] outline-none cursor-pointer"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-zinc-200">Tool Type</label>
                <select
                  {...register('tool_type')}
                  className="w-full text-xs h-10 px-3 rounded-lg bg-[#111111] text-[#FAFAFA] border border-[#27272A] outline-none cursor-pointer capitalize"
                >
                  <option value="text">Text / Code Generation</option>
                  <option value="image">Image Analysis / Synthesis</option>
                  <option value="audio">Audio / Speech Processing</option>
                  <option value="video">Video Generation / Editing</option>
                  <option value="other">General Autonomous Tool</option>
                </select>
              </div>
            </div>
          </div>

          {/* Section 2: Input Schema Editor */}
          <div className="p-6 sm:p-7 rounded-xl bg-[#090909] border border-[#27272A] space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#1C1C1F]">
              <div>
                <h2 className="text-sm font-semibold text-[#FAFAFA] tracking-tight">
                  2. Input Schema Specification
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Dynamic variables enforced by Zod validation during tool execution.
                </p>
              </div>

              <button
                type="button"
                onClick={() =>
                  append({
                    name: `param_${fields.length + 1}`,
                    label: `Parameter ${fields.length + 1}`,
                    type: 'text',
                    required: true,
                    placeholder: '',
                    default: '',
                    options: '',
                  })
                }
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#181818] text-zinc-200 hover:text-white border border-[#27272A] text-xs font-medium cursor-pointer self-start sm:self-auto"
              >
                <Plus size={13} />
                <span>Add Parameter</span>
              </button>
            </div>

            <div className="space-y-4">
              {fields.map((field, index) => {
                const fieldType = watchedFields[index]?.type || 'text'
                return (
                  <div
                    key={field.id}
                    className="p-4 sm:p-5 rounded-xl bg-[#111111] border border-[#27272A] space-y-4"
                  >
                    <div className="flex items-center justify-between pb-2 border-b border-[#1C1C1F]">
                      <div className="flex items-center gap-2">
                        <span className="w-5 h-5 rounded-full bg-[#181818] border border-[#27272A] flex items-center justify-center font-mono text-[10px] text-zinc-400">
                          {index + 1}
                        </span>
                        <span className="text-xs font-semibold text-zinc-200">
                          {watchedFields[index]?.label || `Parameter ${index + 1}`}
                        </span>
                        <code className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#181818] text-zinc-400">
                          {`{{${watchedFields[index]?.name || 'var'}}}`}
                        </code>
                      </div>

                      <button
                        type="button"
                        onClick={() => remove(index)}
                        className="p-1 rounded text-zinc-500 hover:text-rose-400 hover:bg-[#181818] transition-colors cursor-pointer"
                        title="Remove parameter"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-zinc-400">Identifier *</label>
                        <input
                          type="text"
                          {...register(`input_fields.${index}.name`)}
                          className="w-full text-xs h-9 px-3 rounded-lg bg-[#090909] text-[#FAFAFA] border border-[#27272A] outline-none font-mono"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-zinc-400">Label *</label>
                        <input
                          type="text"
                          {...register(`input_fields.${index}.label`)}
                          className="w-full text-xs h-9 px-3 rounded-lg bg-[#090909] text-[#FAFAFA] border border-[#27272A] outline-none"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-zinc-400">Type *</label>
                        <select
                          {...register(`input_fields.${index}.type`)}
                          className="w-full text-xs h-9 px-3 rounded-lg bg-[#090909] text-[#FAFAFA] border border-[#27272A] outline-none cursor-pointer"
                        >
                          {FIELD_TYPES.map((t) => (
                            <option key={t.value} value={t.value}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-zinc-400">Placeholder</label>
                        <input
                          type="text"
                          {...register(`input_fields.${index}.placeholder`)}
                          className="w-full text-xs h-9 px-3 rounded-lg bg-[#090909] text-[#FAFAFA] border border-[#27272A] outline-none"
                        />
                      </div>

                      {fieldType === 'select' ? (
                        <div className="space-y-1">
                          <label className="block text-[11px] font-medium text-zinc-400">
                            Options (comma-separated)
                          </label>
                          <input
                            type="text"
                            {...register(`input_fields.${index}.options`)}
                            className="w-full text-xs h-9 px-3 rounded-lg bg-[#090909] text-[#FAFAFA] border border-[#27272A] outline-none font-mono"
                          />
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <label className="block text-[11px] font-medium text-zinc-400">Default Value</label>
                          <input
                            type="text"
                            {...register(`input_fields.${index}.default`)}
                            className="w-full text-xs h-9 px-3 rounded-lg bg-[#090909] text-[#FAFAFA] border border-[#27272A] outline-none"
                          />
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        id={`req_edit_${field.id}`}
                        {...register(`input_fields.${index}.required`)}
                        className="w-3.5 h-3.5 rounded border-[#27272A] bg-[#090909] text-white focus:ring-0 cursor-pointer"
                      />
                      <label htmlFor={`req_edit_${field.id}`} className="text-xs text-zinc-300 select-none cursor-pointer">
                        Required argument
                      </label>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          {/* Section 3: Runtime Prompt Architecture */}
          <div className="p-6 sm:p-7 rounded-xl bg-[#090909] border border-[#27272A] space-y-6">
            <div className="pb-3 border-b border-[#1C1C1F]">
              <h2 className="text-sm font-semibold text-[#FAFAFA] tracking-tight">
                3. Runtime Prompt Template
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                Underlying system prompt executed on Google Gemini foundation models.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-zinc-200">Provider</label>
                <input
                  type="text"
                  value="Google Gemini (Operational)"
                  disabled
                  className="w-full text-xs h-10 px-3.5 rounded-lg bg-[#111111] text-zinc-400 border border-[#27272A] cursor-not-allowed font-mono"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-zinc-200">Model Runtime</label>
                <select
                  {...register('model')}
                  className="w-full text-xs h-10 px-3 rounded-lg bg-[#111111] text-[#FAFAFA] border border-[#27272A] outline-none cursor-pointer font-mono"
                >
                  {GEMINI_MODELS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-zinc-200">
                System Prompt Template <span className="text-rose-400">*</span>
              </label>

              {watchedFields.length > 0 && (
                <div className="p-3 rounded-lg bg-[#111111] border border-[#27272A] space-y-1.5">
                  <p className="text-[10px] text-zinc-400 uppercase tracking-wider font-semibold">
                    Dynamic Parameter Tokens:
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {watchedFields.map((f, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => {
                          const token = `{{${f.name || `param_${i + 1}`}}}`
                          const current = formValues.prompt_template || ''
                          setValue('prompt_template', `${current} ${token}`, { shouldValidate: true })
                          toast.success(`Inserted ${token}`)
                        }}
                        className="px-2 py-0.5 rounded text-[11px] font-mono bg-[#181818] hover:bg-[#27272A] border border-[#27272A] text-zinc-300 hover:text-white transition-colors cursor-pointer"
                      >
                        {`{{${f.name || `param_${i + 1}`}}}`}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <textarea
                rows={8}
                {...register('prompt_template')}
                className="w-full text-xs p-3.5 rounded-xl bg-[#111111] text-[#FAFAFA] border border-[#27272A] hover:border-zinc-700 outline-none resize-none font-mono leading-relaxed"
              />
              {errors.prompt_template && (
                <p className="text-[11px] text-rose-400">{errors.prompt_template.message}</p>
              )}
            </div>

            <div className="p-4 rounded-xl bg-[#111111] border border-[#27272A] flex items-start gap-3">
              <Shield size={16} className="text-zinc-400 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs text-zinc-400">
                <p className="font-semibold text-zinc-200">Protected Creator Intellectual Property</p>
                <p className="text-[11px] text-zinc-500 leading-relaxed">
                  Prompt templates and model configurations are never returned to non-creator marketplace users. Public endpoints strip system prompts to safeguard your prompt engineering.
                </p>
              </div>
            </div>
          </div>

          {/* Section 4: Pricing & Execution Costs */}
          <div className="p-6 sm:p-7 rounded-xl bg-[#090909] border border-[#27272A] space-y-6">
            <div className="pb-3 border-b border-[#1C1C1F]">
              <h2 className="text-sm font-semibold text-[#FAFAFA] tracking-tight">
                4. Pricing & Compute Metering
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                Execution cost in internal platform compute units.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label
                className={clsx(
                  'p-4 rounded-xl border text-left cursor-pointer transition-all space-y-1.5',
                  formValues.pricing_type === 'credits'
                    ? 'bg-[#111111] border-[#FAFAFA]/40'
                    : 'bg-[#090909] border-[#27272A]'
                )}
              >
                <input
                  type="radio"
                  value="credits"
                  {...register('pricing_type')}
                  className="sr-only"
                />
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-white">Platform Credits</span>
                  <Coins size={14} className="text-zinc-400" />
                </div>
                <p className="text-[11px] text-zinc-500">
                  Deducts internal compute units per run. Auto-refunded if model provider fails.
                </p>
              </label>

              <label
                className={clsx(
                  'p-4 rounded-xl border text-left cursor-pointer transition-all space-y-1.5',
                  formValues.pricing_type === 'free'
                    ? 'bg-[#111111] border-[#FAFAFA]/40'
                    : 'bg-[#090909] border-[#27272A]'
                )}
              >
                <input
                  type="radio"
                  value="free"
                  {...register('pricing_type')}
                  className="sr-only"
                />
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-white">Free Tool</span>
                  <Zap size={14} className="text-zinc-400" />
                </div>
                <p className="text-[11px] text-zinc-500">
                  0 Credits per run. Accessible freely to all developers.
                </p>
              </label>
            </div>

            {formValues.pricing_type === 'credits' && (
              <div className="p-4 rounded-xl bg-[#111111] border border-[#27272A] space-y-2">
                <label className="block text-xs font-medium text-zinc-200">
                  Compute Cost (Credits / Run) *
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  {...register('credits_per_run')}
                  className="w-32 text-xs h-10 px-3 rounded-lg bg-[#090909] text-[#FAFAFA] border border-[#27272A] font-mono outline-none"
                />
              </div>
            )}
          </div>

          {/* Action Footer */}
          <div className="flex items-center justify-between pt-4 border-t border-[#1C1C1F]">
            <Link
              to="/creator/dashboard"
              className="text-xs text-zinc-500 hover:text-white transition-colors"
            >
              Cancel
            </Link>

            <button
              type="submit"
              disabled={updateMutation.isPending}
              className="inline-flex items-center gap-2 h-10 px-6 rounded-lg bg-[#FAFAFA] text-[#090909] hover:bg-[#E4E4E7] text-xs font-semibold tracking-tight transition-colors shadow-sm cursor-pointer disabled:opacity-50"
            >
              {updateMutation.isPending ? (
                <>
                  <Loader2 size={14} className="animate-spin text-zinc-800" />
                  <span>Saving Changes…</span>
                </>
              ) : (
                <>
                  <Save size={14} />
                  <span>Save Tool Changes</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
