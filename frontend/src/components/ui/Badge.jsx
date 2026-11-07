import { forwardRef } from 'react'
import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

function cn(...inputs) {
  return twMerge(clsx(inputs))
}

const badgeVariants = {
  default: 'bg-[#12121C]/90 text-zinc-300 border border-white/10 shadow-[0_1px_3px_rgba(0,0,0,0.4)]',
  brand:   'bg-white/[0.06] text-zinc-200 border border-white/15 shadow-sm',
  success: 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 shadow-[0_0_10px_rgba(16,185,129,0.12)]',
  warning: 'bg-amber-500/10 text-amber-400 border border-amber-500/30 shadow-[0_0_10px_rgba(245,158,11,0.12)]',
  danger:  'bg-rose-500/10 text-rose-400 border border-rose-500/30 shadow-[0_0_10px_rgba(244,63,94,0.12)]',
  cyan:    'bg-zinc-500/10 text-zinc-300 border border-zinc-500/20 shadow-sm',
  violet:  'bg-violet-500/10 text-violet-300 border border-violet-500/30 shadow-sm',
  indigo:  'bg-indigo-500/10 text-indigo-300 border border-indigo-500/30 shadow-sm',
  teal:    'bg-teal-500/10 text-teal-300 border border-teal-500/30 shadow-sm',
  outline: 'bg-transparent text-zinc-400 border border-white/10 hover:border-white/20',

  // Semantic marketplace aliases for backward compatibility
  free:    'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 shadow-[0_0_10px_rgba(16,185,129,0.12)]',
  paid:    'bg-zinc-500/10 text-zinc-300 border border-zinc-500/30 shadow-sm',
  credits: 'bg-violet-500/10 text-violet-300 border border-violet-500/30 shadow-sm',
}

const dotColors = {
  default: 'bg-zinc-400',
  brand:   'bg-zinc-300',
  success: 'bg-emerald-400 shadow-[0_0_6px_#10B981]',
  warning: 'bg-amber-400 shadow-[0_0_6px_#F59E0B]',
  danger:  'bg-rose-400 shadow-[0_0_6px_#F43F5E]',
  cyan:    'bg-zinc-400',
  violet:  'bg-violet-400',
  indigo:  'bg-indigo-400',
  teal:    'bg-teal-400',
  outline: 'bg-zinc-500',
  free:    'bg-emerald-400 shadow-[0_0_6px_#10B981]',
  paid:    'bg-zinc-400',
  credits: 'bg-violet-400',
}

export const Badge = forwardRef(function Badge(
  {
    children,
    className,
    variant = 'default',
    size = 'md',
    dot = false,
    pulse = false,
    ...props
  },
  ref
) {
  return (
    <span
      ref={ref}
      className={cn(
        'inline-flex items-center gap-1.5 font-medium tracking-tight rounded-full border transition-colors select-none',
        size === 'sm' ? 'text-[10px] px-2 py-0.5 leading-none' : 'text-xs px-2.5 py-0.5 leading-normal',
        badgeVariants[variant] || badgeVariants.default,
        className
      )}
      {...props}
    >
      {dot && (
        <span className="relative flex h-1.5 w-1.5 shrink-0">
          {pulse && (
            <span
              className={cn(
                'animate-ping absolute inline-flex h-full w-full rounded-full opacity-75',
                dotColors[variant] || dotColors.default
              )}
            />
          )}
          <span
            className={cn(
              'relative inline-flex rounded-full h-1.5 w-1.5',
              dotColors[variant] || dotColors.default
            )}
          />
        </span>
      )}
      {children}
    </span>
  )
})

export default Badge
