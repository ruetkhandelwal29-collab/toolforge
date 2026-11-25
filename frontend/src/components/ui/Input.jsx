import { forwardRef } from 'react'
import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { AlertCircle } from 'lucide-react'

function cn(...inputs) {
  return twMerge(clsx(inputs))
}

export const Input = forwardRef(function Input(
  {
    label,
    error,
    helperText,
    leftIcon,
    rightIcon,
    shortcut,
    className,
    containerClassName,
    id,
    disabled,
    ...props
  },
  ref
) {
  const inputId = id || (label ? `input-${label.toLowerCase().replace(/\s+/g, '-')}` : undefined)

  return (
    <div className={cn('w-full space-y-1.5', containerClassName)}>
      {label && (
        <div className="flex items-center justify-between">
          <label htmlFor={inputId} className="block text-xs font-medium text-zinc-300 tracking-tight">
            {label}
          </label>
          {shortcut && (
            <kbd className="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-mono font-medium text-zinc-500 bg-white/[0.04] border border-white/10 rounded">
              {shortcut}
            </kbd>
          )}
        </div>
      )}

      <div className="relative flex items-center">
        {leftIcon && (
          <div className="absolute left-3 flex items-center pointer-events-none text-zinc-500">
            {leftIcon}
          </div>
        )}

        <input
          id={inputId}
          ref={ref}
          disabled={disabled}
          className={cn(
            'w-full h-9 px-3 text-sm bg-[#0A0A0C] text-[#F4F4F5] placeholder:text-zinc-500',
            'border border-white/10 rounded-md shadow-[inset_0_1px_2px_rgba(0,0,0,0.4)]',
            'transition-all duration-150 ease-out outline-none',
            'hover:border-white/20',
            'focus:border-white/40 focus:ring-1 focus:ring-white/20',
            'disabled:opacity-45 disabled:pointer-events-none',
            leftIcon && 'pl-9',
            (rightIcon || error) && 'pr-9',
            error && 'border-red-500/60 focus:border-red-500 focus:ring-red-500/20 text-red-100',
            className
          )}
          {...props}
        />

        {error ? (
          <div className="absolute right-3 flex items-center pointer-events-none text-red-400">
            <AlertCircle size={15} />
          </div>
        ) : (
          rightIcon && (
            <div className="absolute right-3 flex items-center text-zinc-500">
              {rightIcon}
            </div>
          )
        )}
      </div>

      {error ? (
        <p className="text-xs text-red-400 flex items-center gap-1 mt-1 font-normal tracking-tight">
          {error}
        </p>
      ) : helperText ? (
        <p className="text-xs text-zinc-500 tracking-tight mt-1">
          {helperText}
        </p>
      ) : null}
    </div>
  )
})

export const Textarea = forwardRef(function Textarea(
  {
    label,
    error,
    helperText,
    className,
    containerClassName,
    id,
    disabled,
    rows = 4,
    ...props
  },
  ref
) {
  const textareaId = id || (label ? `textarea-${label.toLowerCase().replace(/\s+/g, '-')}` : undefined)

  return (
    <div className={cn('w-full space-y-1.5', containerClassName)}>
      {label && (
        <label htmlFor={textareaId} className="block text-xs font-medium text-zinc-300 tracking-tight">
          {label}
        </label>
      )}

      <textarea
        id={textareaId}
        ref={ref}
        rows={rows}
        disabled={disabled}
        className={cn(
          'w-full p-3 text-sm bg-[#0A0A0C] text-[#F4F4F5] placeholder:text-zinc-500',
          'border border-white/10 rounded-md shadow-[inset_0_1px_2px_rgba(0,0,0,0.4)]',
          'transition-all duration-150 ease-out outline-none resize-y',
          'hover:border-white/20',
          'focus:border-white/40 focus:ring-1 focus:ring-white/20',
          'disabled:opacity-45 disabled:pointer-events-none',
          error && 'border-red-500/60 focus:border-red-500 focus:ring-red-500/20',
          className
        )}
        {...props}
      />

      {error ? (
        <p className="text-xs text-red-400 flex items-center gap-1 mt-1 font-normal tracking-tight">
          {error}
        </p>
      ) : helperText ? (
        <p className="text-xs text-zinc-500 tracking-tight mt-1">
          {helperText}
        </p>
      ) : null}
    </div>
  )
})

export default Input
