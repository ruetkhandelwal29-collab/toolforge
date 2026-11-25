import { useState } from 'react'
import { useNavigate, Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useForm, useFieldArray } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import {
  ArrowLeft,
  ArrowRight,
  Plus,
  Trash2,
  CheckCircle2,
  AlertCircle,
  HelpCircle,
  Sparkles,
  Zap,
  Shield,
  Layers,
  Terminal,
  Coins,
  Cpu,
  Info,
  Loader2,
  Eye,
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
  options:     z.string().optional(), // Comma-separated options for select type
})

const createToolFormSchema = z.object({
  name:             z.string().min(3, 'Name must be at least 3 characters').max(100, 'Max 100 characters'),
  description:      z.string().min(10, 'Description must be at least 10 characters').max(300, 'Max 300 characters'),
  long_description: z.string().optional(),
  category_id:      z.coerce.number().positive('Please select a valid category'),
  tool_type:        z.enum(['text', 'image', 'audio', 'video', 'other']),
  provider:         z.string().min(1),
  model:            z.string().min(1),
  prompt_template:  z.string().min(5, 'Prompt template must be at least 5 characters'),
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

const STEPS = [
  { id: 1, name: 'Basic Info', desc: 'Identity & classification' },
  { id: 2, name: 'Input Schema', desc: 'Dynamic parameters' },
  { id: 3, name: 'Runtime', desc: 'Prompt template & AI model' },
  { id: 4, name: 'Pricing', desc: 'Execution compute cost' },
  { id: 5, name: 'Review', desc: 'Verify & save draft' },
]

export default function CreateTool() {
  const navigate = useNavigate()
  const { isCreator } = useAuth()
  const [searchParams] = useSearchParams()
  const [currentStep, setCurrentStep] = useState(1)
  const isPreview = searchParams.get('preview') === 'sample' || !isCreator

  // Fetch categories from backend
  const { data: catData } = useQuery({
    queryKey: ['categories'],
    queryFn: () => apiClient.get('/api/categories').then(r => r.data.categories),
  })
  const categories = catData ?? [
    { id: 1, name: 'Productivity' },
    { id: 2, name: 'Marketing' },
    { id: 3, name: 'Writing' },
    { id: 4, name: 'Coding' },
    { id: 5, name: 'Data Analysis' },
  ]

  const {
    register,
    control,
    watch,
    handleSubmit,
    setValue,
    trigger,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(createToolFormSchema),
    mode: 'onTouched',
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
      prompt_template: 'You are an enterprise AI assistant on ToolForge.\n\nInput Context:\n{{input_payload}}\n\nPlease analyze and provide a structured technical response.',
      input_fields: [
        {
          name: 'input_payload',
          label: 'Input Content',
          type: 'textarea',
          required: true,
          placeholder: 'Enter content to analyze...',
          default: '',
          options: '',
        },
      ],
    },
  })

  const { fields, append, remove } = useFieldArray({
    control,
    name: 'input_fields',
  })

  const formValues = watch()
  const watchedFields = watch('input_fields') || []

  // Create Tool Mutation
  const createMutation = useMutation({
    mutationFn: (payload) => apiClient.post('/api/tools', payload).then((r) => r.data),
    onSuccess: (data) => {
      toast.success('Tool created successfully! Saved as draft.')
      navigate(`/creator/tools/${data.tool.id}/edit`)
    },
    onError: (err) => {
      toast.error(err.response?.data?.error || err.message || 'Failed to create tool')
    },
  })

  async function handleNextStep() {
    let fieldsToValidate = []
    if (currentStep === 1) {
      fieldsToValidate = ['name', 'description', 'category_id', 'tool_type', 'provider', 'model']
    } else if (currentStep === 2) {
      fieldsToValidate = ['input_fields']
    } else if (currentStep === 3) {
      fieldsToValidate = ['prompt_template']
    } else if (currentStep === 4) {
      fieldsToValidate = ['pricing_type', 'credits_per_run']
    }

    const isValid = await trigger(fieldsToValidate)
    if (isValid) {
      setCurrentStep((s) => Math.min(s + 1, 5))
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }

  function handlePrevStep() {
    setCurrentStep((s) => Math.max(s - 1, 1))
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function onSubmit(data) {
    if (isPreview && !isCreator) {
      toast.success('Preview Mode: Sample tool draft verified successfully!')
      navigate('/creator/dashboard?preview=sample')
      return
    }

    // Convert input_fields → input_schema for backend Zod schema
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

    createMutation.mutate(payload)
  }

  return (
    <div className="min-h-screen bg-[#000000] text-[#FAFAFA]">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-8">
        {/* Navigation Breadcrumb */}
        <div className="flex items-center justify-between pb-6 border-b border-[#1C1C1F]">
          <Link
            to="/creator/dashboard"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 hover:text-white transition-colors tracking-tight"
          >
            <ArrowLeft size={13} />
            <span>Back to Creator Studio</span>
          </Link>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#090909] border border-[#27272A] text-[11px] font-mono text-zinc-400">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
            Multi-Step Schema Builder
          </span>
        </div>

        {/* Stepper Header Bar */}
        <div className="space-y-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#FAFAFA]">
              Create AI Tool
            </h1>
            <p className="text-xs sm:text-sm text-[#A1A1AA] mt-1 leading-relaxed tracking-tight">
              Design a production AI tool, define validated input parameters, and configure Gemini runtime prompts.
            </p>
          </div>

          {/* Stepper Progress Bar */}
          <div className="grid grid-cols-5 gap-2 pt-2">
            {STEPS.map((step) => {
              const isPassed = step.id < currentStep
              const isCurrent = step.id === currentStep
              return (
                <button
                  key={step.id}
                  type="button"
                  onClick={() => {
                    // Allow navigating backward freely, but not jumping forward unvalidated
                    if (step.id < currentStep) setCurrentStep(step.id)
                  }}
                  className={clsx(
                    'p-2.5 rounded-lg border text-left transition-all cursor-pointer',
                    isCurrent
                      ? 'bg-[#111111] border-[#FAFAFA]/40 shadow-sm'
                      : isPassed
                      ? 'bg-[#090909] border-[#27272A] hover:border-zinc-700'
                      : 'bg-[#090909]/40 border-[#1C1C1F] opacity-50 cursor-not-allowed'
                  )}
                >
                  <div className="flex items-center gap-1.5 text-[10px] font-mono">
                    <span
                      className={clsx(
                        'w-4 h-4 rounded-full flex items-center justify-center text-[9px] font-bold',
                        isPassed
                          ? 'bg-emerald-400 text-black'
                          : isCurrent
                          ? 'bg-white text-black'
                          : 'bg-[#181818] text-zinc-500'
                      )}
                    >
                      {isPassed ? '✓' : step.id}
                    </span>
                    <span className={clsx(isCurrent ? 'text-white font-semibold' : 'text-zinc-400')}>
                      {step.name}
                    </span>
                  </div>
                </button>
              )
            })}
          </div>
        </div>

        {/* Form Container */}
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
          {/* ═════════════════════════════════════════════════════════════════
              STEP 1: BASIC INFORMATION
          ══════════════════════════════════════════════════════════════════ */}
          {currentStep === 1 && (
            <div className="p-6 sm:p-7 rounded-xl bg-[#090909] border border-[#27272A] space-y-6">
              <div className="pb-3 border-b border-[#1C1C1F]">
                <h2 className="text-sm font-semibold text-[#FAFAFA] tracking-tight">
                  Step 1: Basic Information & Classification
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Define tool identity, public marketplace presentation, and classification.
                </p>
              </div>

              {/* Tool Name */}
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-zinc-200">
                  Tool Name <span className="text-rose-400">*</span>
                </label>
                <input
                  type="text"
                  {...register('name')}
                  placeholder="e.g. AST Code Security Auditor"
                  className="w-full text-xs h-10 px-3.5 rounded-lg bg-[#111111] text-[#FAFAFA] placeholder:text-zinc-600 border border-[#27272A] hover:border-zinc-700 focus:border-[#FAFAFA] focus:ring-1 focus:ring-[#FAFAFA]/20 outline-none transition-colors"
                />
                {errors.name && (
                  <p className="text-[11px] text-rose-400 flex items-center gap-1 font-medium">
                    <AlertCircle size={11} /> {errors.name.message}
                  </p>
                )}
              </div>

              {/* Short Description */}
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-zinc-200">
                  Short Description <span className="text-rose-400">*</span>
                  <span className="text-zinc-500 font-mono text-[10px] ml-1.5">(10-300 chars)</span>
                </label>
                <textarea
                  rows={2}
                  {...register('description')}
                  placeholder="Concise overview displayed on marketplace tool cards..."
                  className="w-full text-xs p-3 rounded-lg bg-[#111111] text-[#FAFAFA] placeholder:text-zinc-600 border border-[#27272A] hover:border-zinc-700 focus:border-[#FAFAFA] focus:ring-1 focus:ring-[#FAFAFA]/20 outline-none transition-colors resize-none"
                />
                {errors.description && (
                  <p className="text-[11px] text-rose-400 flex items-center gap-1 font-medium">
                    <AlertCircle size={11} /> {errors.description.message}
                  </p>
                )}
              </div>

              {/* Detailed / Long Description */}
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-zinc-200">
                  Detailed Product Description <span className="text-zinc-500 text-[10px]">(optional)</span>
                </label>
                <textarea
                  rows={4}
                  {...register('long_description')}
                  placeholder="In-depth explanation of capabilities, methodology, analysis criteria, and output specifications..."
                  className="w-full text-xs p-3 rounded-lg bg-[#111111] text-[#FAFAFA] placeholder:text-zinc-600 border border-[#27272A] hover:border-zinc-700 focus:border-[#FAFAFA] focus:ring-1 focus:ring-[#FAFAFA]/20 outline-none transition-colors resize-none font-mono"
                />
              </div>

              {/* Category & Tool Type Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-zinc-200">
                    Category <span className="text-rose-400">*</span>
                  </label>
                  <select
                    {...register('category_id')}
                    className="w-full text-xs h-10 px-3 rounded-lg bg-[#111111] text-[#FAFAFA] border border-[#27272A] hover:border-zinc-700 outline-none cursor-pointer"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-zinc-200">
                    Tool Type <span className="text-rose-400">*</span>
                  </label>
                  <select
                    {...register('tool_type')}
                    className="w-full text-xs h-10 px-3 rounded-lg bg-[#111111] text-[#FAFAFA] border border-[#27272A] hover:border-zinc-700 outline-none cursor-pointer capitalize"
                  >
                    <option value="text">Text / Code Generation</option>
                    <option value="image">Image Analysis / Synthesis</option>
                    <option value="audio">Audio / Speech Processing</option>
                    <option value="video">Video Generation / Editing</option>
                    <option value="other">General Autonomous Tool</option>
                  </select>
                </div>
              </div>

              {/* Provider & Model Selection */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[#1C1C1F]">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-zinc-200">
                    AI Foundation Provider <span className="text-rose-400">*</span>
                  </label>
                  <select
                    {...register('provider')}
                    className="w-full text-xs h-10 px-3 rounded-lg bg-[#111111] text-[#FAFAFA] border border-[#27272A] outline-none cursor-pointer"
                  >
                    <option value="gemini">Google Gemini (Operational)</option>
                  </select>
                  <p className="text-[10px] text-zinc-500 font-mono">
                    Google Gemini is the verified operational foundation provider.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-zinc-200">
                    Foundation Model <span className="text-rose-400">*</span>
                  </label>
                  <select
                    {...register('model')}
                    className="w-full text-xs h-10 px-3 rounded-lg bg-[#111111] text-[#FAFAFA] border border-[#27272A] hover:border-zinc-700 outline-none cursor-pointer font-mono"
                  >
                    {GEMINI_MODELS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* ═════════════════════════════════════════════════════════════════
              STEP 2: DYNAMIC INPUT SCHEMA CONFIGURATION
          ══════════════════════════════════════════════════════════════════ */}
          {currentStep === 2 && (
            <div className="p-6 sm:p-7 rounded-xl bg-[#090909] border border-[#27272A] space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#1C1C1F]">
                <div>
                  <h2 className="text-sm font-semibold text-[#FAFAFA] tracking-tight">
                    Step 2: Dynamic Input Schema Builder
                  </h2>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    Define structured arguments required from users to execute this tool.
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
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#181818] text-zinc-200 hover:text-white border border-[#27272A] hover:border-zinc-700 text-xs font-medium transition-colors cursor-pointer self-start sm:self-auto"
                >
                  <Plus size={13} />
                  <span>Add Parameter</span>
                </button>
              </div>

              {fields.length === 0 ? (
                <div className="p-8 rounded-xl bg-[#111111] border border-dashed border-[#27272A] text-center space-y-2">
                  <Terminal size={22} className="text-zinc-600 mx-auto" />
                  <h4 className="text-xs font-medium text-zinc-300">No dynamic parameters defined</h4>
                  <p className="text-[11px] text-zinc-500 max-w-sm mx-auto">
                    This tool will execute using static prompt instructions with no user inputs. Click "Add Parameter" above to accept dynamic variables.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {fields.map((field, index) => {
                    const fieldType = watchedFields[index]?.type || 'text'
                    return (
                      <div
                        key={field.id}
                        className="p-4 sm:p-5 rounded-xl bg-[#111111] border border-[#27272A] space-y-4 relative group"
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
                          {/* Parameter Identifier */}
                          <div className="space-y-1">
                            <label className="block text-[11px] font-medium text-zinc-400">
                              Variable Identifier <span className="text-rose-400">*</span>
                            </label>
                            <input
                              type="text"
                              {...register(`input_fields.${index}.name`)}
                              placeholder="e.g. source_code"
                              className="w-full text-xs h-9 px-3 rounded-lg bg-[#090909] text-[#FAFAFA] placeholder:text-zinc-600 border border-[#27272A] hover:border-zinc-700 outline-none font-mono"
                            />
                            {errors.input_fields?.[index]?.name && (
                              <p className="text-[10px] text-rose-400 mt-0.5">
                                {errors.input_fields[index].name.message}
                              </p>
                            )}
                          </div>

                          {/* Display Label */}
                          <div className="space-y-1">
                            <label className="block text-[11px] font-medium text-zinc-400">
                              Display Label <span className="text-rose-400">*</span>
                            </label>
                            <input
                              type="text"
                              {...register(`input_fields.${index}.label`)}
                              placeholder="e.g. Source Code"
                              className="w-full text-xs h-9 px-3 rounded-lg bg-[#090909] text-[#FAFAFA] placeholder:text-zinc-600 border border-[#27272A] hover:border-zinc-700 outline-none"
                            />
                          </div>

                          {/* Input Type */}
                          <div className="space-y-1">
                            <label className="block text-[11px] font-medium text-zinc-400">
                              Control Type <span className="text-rose-400">*</span>
                            </label>
                            <select
                              {...register(`input_fields.${index}.type`)}
                              className="w-full text-xs h-9 px-3 rounded-lg bg-[#090909] text-[#FAFAFA] border border-[#27272A] hover:border-zinc-700 outline-none cursor-pointer"
                            >
                              {FIELD_TYPES.map((t) => (
                                <option key={t.value} value={t.value}>
                                  {t.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {/* Secondary Options: Placeholder, Default, Select Options */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                          <div className="space-y-1">
                            <label className="block text-[11px] font-medium text-zinc-400">
                              Placeholder Text
                            </label>
                            <input
                              type="text"
                              {...register(`input_fields.${index}.placeholder`)}
                              placeholder="Optional field placeholder..."
                              className="w-full text-xs h-9 px-3 rounded-lg bg-[#090909] text-[#FAFAFA] placeholder:text-zinc-600 border border-[#27272A] outline-none"
                            />
                          </div>

                          {fieldType === 'select' ? (
                            <div className="space-y-1">
                              <label className="block text-[11px] font-medium text-zinc-400">
                                Select Options <span className="text-zinc-500">(comma-separated)</span>
                              </label>
                              <input
                                type="text"
                                {...register(`input_fields.${index}.options`)}
                                placeholder="Low, Medium, High, Critical"
                                className="w-full text-xs h-9 px-3 rounded-lg bg-[#090909] text-[#FAFAFA] placeholder:text-zinc-600 border border-[#27272A] outline-none font-mono"
                              />
                            </div>
                          ) : (
                            <div className="space-y-1">
                              <label className="block text-[11px] font-medium text-zinc-400">
                                Default Value
                              </label>
                              <input
                                type="text"
                                {...register(`input_fields.${index}.default`)}
                                placeholder="Optional prefilled default..."
                                className="w-full text-xs h-9 px-3 rounded-lg bg-[#090909] text-[#FAFAFA] placeholder:text-zinc-600 border border-[#27272A] outline-none"
                              />
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-2 pt-1">
                          <input
                            type="checkbox"
                            id={`req_${field.id}`}
                            {...register(`input_fields.${index}.required`)}
                            className="w-3.5 h-3.5 rounded border-[#27272A] bg-[#090909] text-white focus:ring-0 cursor-pointer"
                          />
                          <label htmlFor={`req_${field.id}`} className="text-xs text-zinc-300 select-none cursor-pointer">
                            Required parameter (execution cannot run without it)
                          </label>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {/* ═════════════════════════════════════════════════════════════════
              STEP 3: RUNTIME CONFIGURATION & PROMPT TEMPLATE
          ══════════════════════════════════════════════════════════════════ */}
          {currentStep === 3 && (
            <div className="p-6 sm:p-7 rounded-xl bg-[#090909] border border-[#27272A] space-y-6">
              <div className="pb-3 border-b border-[#1C1C1F]">
                <h2 className="text-sm font-semibold text-[#FAFAFA] tracking-tight">
                  Step 3: Runtime Prompt Architecture
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Configure instructions dispatched to Gemini at execution time.
                </p>
              </div>

              {/* Prompt Template */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-medium text-zinc-200">
                    System Prompt Template <span className="text-rose-400">*</span>
                  </label>
                  <span className="text-[10px] font-mono text-zinc-500">
                    Min 5 characters
                  </span>
                </div>

                {/* Available Variable Interpolation Pills */}
                {watchedFields.length > 0 && (
                  <div className="p-3 rounded-lg bg-[#111111] border border-[#27272A] space-y-1.5">
                    <p className="text-[10px] text-zinc-400 uppercase tracking-wider font-semibold">
                      Click to insert dynamic parameter token:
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
                  placeholder="Enter system instructions and embed {{parameter_name}} tokens..."
                  className="w-full text-xs p-3.5 rounded-xl bg-[#111111] text-[#FAFAFA] placeholder:text-zinc-600 border border-[#27272A] hover:border-zinc-700 focus:border-[#FAFAFA] focus:ring-1 focus:ring-[#FAFAFA]/20 outline-none transition-colors resize-none font-mono leading-relaxed"
                />
                {errors.prompt_template && (
                  <p className="text-[11px] text-rose-400 flex items-center gap-1 font-medium">
                    <AlertCircle size={11} /> {errors.prompt_template.message}
                  </p>
                )}
              </div>

              {/* Private IP Protection Banner */}
              <div className="p-4 rounded-xl bg-[#111111] border border-[#27272A] flex items-start gap-3">
                <Shield size={16} className="text-zinc-400 shrink-0 mt-0.5" />
                <div className="space-y-1 text-xs text-zinc-400">
                  <p className="font-semibold text-zinc-200">Creator IP Protection & Security Shield</p>
                  <p className="text-[11px] text-zinc-500 leading-relaxed">
                    Prompt templates, system instructions, and provider credentials are strictly guarded by the ToolForge runtime. Public marketplace buyers only receive deterministic execution outputs and never see your underlying prompt engineering.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* ═════════════════════════════════════════════════════════════════
              STEP 4: PRICING CONFIGURATION
          ══════════════════════════════════════════════════════════════════ */}
          {currentStep === 4 && (
            <div className="p-6 sm:p-7 rounded-xl bg-[#090909] border border-[#27272A] space-y-6">
              <div className="pb-3 border-b border-[#1C1C1F]">
                <h2 className="text-sm font-semibold text-[#FAFAFA] tracking-tight">
                  Step 4: Pricing & Execution Units
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Configure internal compute metering per runtime execution.
                </p>
              </div>

              {/* Pricing Type Selector */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label
                  className={clsx(
                    'p-4 rounded-xl border text-left cursor-pointer transition-all space-y-1.5',
                    formValues.pricing_type === 'credits'
                      ? 'bg-[#111111] border-[#FAFAFA]/40'
                      : 'bg-[#090909] border-[#27272A] hover:border-zinc-700'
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
                  <p className="text-[11px] text-zinc-500 leading-relaxed">
                    Charges users internal compute units per execution. Auto-refunded if execution fails.
                  </p>
                </label>

                <label
                  className={clsx(
                    'p-4 rounded-xl border text-left cursor-pointer transition-all space-y-1.5',
                    formValues.pricing_type === 'free'
                      ? 'bg-[#111111] border-[#FAFAFA]/40'
                      : 'bg-[#090909] border-[#27272A] hover:border-zinc-700'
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
                  <p className="text-[11px] text-zinc-500 leading-relaxed">
                    0 Credits per run. Accessible freely to all authenticated ToolForge developers.
                  </p>
                </label>
              </div>

              {/* Credit Cost Input */}
              {formValues.pricing_type === 'credits' && (
                <div className="p-4 rounded-xl bg-[#111111] border border-[#27272A] space-y-2">
                  <label className="block text-xs font-medium text-zinc-200">
                    Execution Compute Cost (Credits / Run) <span className="text-rose-400">*</span>
                  </label>
                  <div className="flex items-center gap-3">
                    <input
                      type="number"
                      min={1}
                      max={100}
                      {...register('credits_per_run')}
                      className="w-32 text-xs h-10 px-3 rounded-lg bg-[#090909] text-[#FAFAFA] border border-[#27272A] hover:border-zinc-700 outline-none font-mono"
                    />
                    <span className="text-xs font-mono text-zinc-400">Credits deducted per run</span>
                  </div>
                  {errors.credits_per_run && (
                    <p className="text-[11px] text-rose-400 mt-1">
                      {errors.credits_per_run.message}
                    </p>
                  )}
                </div>
              )}

              {/* Platform Accounting Disclaimer */}
              <div className="p-4 rounded-xl bg-[#111111] border border-[#27272A] text-xs text-zinc-400 space-y-1.5 leading-relaxed">
                <p className="font-semibold text-zinc-300">ToolForge Accounting Invariants:</p>
                <p className="text-[11px] text-zinc-500">
                  ToolForge credits represent internal platform compute allocation units used to meter Gemini inference. They are non-withdrawable and have no cash redemption value. Creators receive platform allocation units to build and run tools.
                </p>
              </div>
            </div>
          )}

          {/* ═════════════════════════════════════════════════════════════════
              STEP 5: REVIEW & SUBMIT
          ══════════════════════════════════════════════════════════════════ */}
          {currentStep === 5 && (
            <div className="p-6 sm:p-7 rounded-xl bg-[#090909] border border-[#27272A] space-y-6">
              <div className="pb-3 border-b border-[#1C1C1F]">
                <h2 className="text-sm font-semibold text-[#FAFAFA] tracking-tight">
                  Step 5: Review Tool Specification
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Confirm tool configuration and parameters before creating draft.
                </p>
              </div>

              {/* Review Summary Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-[#111111] border border-[#27272A] space-y-2">
                  <p className="text-[11px] text-zinc-500 uppercase tracking-wider font-semibold">
                    Tool Identity
                  </p>
                  <p className="text-base font-bold text-white tracking-tight">{formValues.name || 'Untitled'}</p>
                  <p className="text-xs text-zinc-400 line-clamp-2">{formValues.description}</p>
                  <div className="flex items-center gap-2 pt-2 text-[11px] font-mono text-zinc-400">
                    <span>Type: {formValues.tool_type}</span>
                    <span>•</span>
                    <span>Model: {formValues.model}</span>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-[#111111] border border-[#27272A] space-y-2">
                  <p className="text-[11px] text-zinc-500 uppercase tracking-wider font-semibold">
                    Runtime & Pricing
                  </p>
                  <p className="text-base font-bold text-white font-mono">
                    {formValues.pricing_type === 'free' ? 'Free (0 Credits)' : `${formValues.credits_per_run} cr / run`}
                  </p>
                  <p className="text-xs text-zinc-400">
                    Input Parameters: {watchedFields.length} defined
                  </p>
                  <p className="text-[11px] font-mono text-emerald-400 pt-2">
                    Initial State: Saved as Draft (Unpublished)
                  </p>
                </div>
              </div>

              {/* Parameter Review Table */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">
                  Defined Parameters ({watchedFields.length})
                </p>
                {watchedFields.length === 0 ? (
                  <p className="text-xs text-zinc-500 italic">No dynamic parameters defined.</p>
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-[#27272A]">
                    <table className="w-full text-left text-xs font-mono">
                      <thead className="bg-[#111111] text-zinc-400 text-[11px] border-b border-[#27272A]">
                        <tr>
                          <th className="py-2 px-3">Identifier</th>
                          <th className="py-2 px-3">Label</th>
                          <th className="py-2 px-3">Type</th>
                          <th className="py-2 px-3">Requirement</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1C1C1F]">
                        {watchedFields.map((f, i) => (
                          <tr key={i} className="text-zinc-300">
                            <td className="py-2 px-3 text-white font-medium">{f.name}</td>
                            <td className="py-2 px-3">{f.label}</td>
                            <td className="py-2 px-3 text-zinc-400">{f.type}</td>
                            <td className="py-2 px-3">
                              {f.required ? (
                                <span className="text-white">Required</span>
                              ) : (
                                <span className="text-zinc-500">Optional</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Moderation & Publication Lifecycle Notice */}
              <div className="p-4 rounded-xl bg-[#111111] border border-[#27272A] text-xs text-zinc-400 space-y-1">
                <p className="font-semibold text-zinc-200">Publication & Safety Policy:</p>
                <p className="text-[11px] text-zinc-500 leading-relaxed">
                  Upon creation, your tool will be saved safely as a <strong>Draft</strong>. You can run test executions in the developer sandbox. When ready, publishing the tool will submit it for administrative review before appearing in the public catalog.
                </p>
              </div>
            </div>
          )}

          {/* Stepper Controls Bar */}
          <div className="flex items-center justify-between pt-4 border-t border-[#1C1C1F]">
            {currentStep > 1 ? (
              <button
                type="button"
                onClick={handlePrevStep}
                className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg bg-[#111111] text-zinc-300 hover:text-white border border-[#27272A] hover:border-zinc-700 text-xs font-medium transition-colors cursor-pointer"
              >
                <ArrowLeft size={13} />
                <span>Previous Step</span>
              </button>
            ) : (
              <Link
                to="/creator/dashboard"
                className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg text-zinc-500 hover:text-white text-xs font-medium transition-colors"
              >
                <span>Cancel</span>
              </Link>
            )}

            {currentStep < 5 ? (
              <button
                type="button"
                onClick={handleNextStep}
                className="inline-flex items-center gap-1.5 h-10 px-5 rounded-lg bg-[#FAFAFA] text-[#090909] hover:bg-[#E4E4E7] text-xs font-semibold tracking-tight transition-colors shadow-sm cursor-pointer"
              >
                <span>Next: {STEPS[currentStep].name}</span>
                <ArrowRight size={13} />
              </button>
            ) : (
              <button
                type="submit"
                disabled={createMutation.isPending}
                className="inline-flex items-center gap-2 h-10 px-6 rounded-lg bg-[#FAFAFA] text-[#090909] hover:bg-[#E4E4E7] text-xs font-semibold tracking-tight transition-colors shadow-sm cursor-pointer disabled:opacity-50"
              >
                {createMutation.isPending ? (
                  <>
                    <Loader2 size={14} className="animate-spin text-zinc-800" />
                    <span>Creating Tool…</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={14} />
                    <span>Create Tool & Save Draft</span>
                  </>
                )}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  )
}
