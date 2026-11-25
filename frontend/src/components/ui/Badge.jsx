import { forwardRef } from 'react'
import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

function cn(...inputs) {
  return twMerge(clsx(inputs))
}

const badgeVariants = {
  default: 'bg-[#161618] text-[#F4F4F5] border border-white/10 shadow-sm',
  brand:   'bg-white/[0.08] text-[#F4F4F5] border border-white/15 shadow-sm',
  neutral: 'bg-white/[0.04] text-zinc-300 border border-white/10',
  success: 'bg-white/[0.05] text-zinc-200 border border-white/15',
  warning: 'bg-white/[0.05] text-zinc-200 border border-white/15',
  danger:  'bg-white/[0.05] text-zinc-200 border border-white/15',
  cyan:    'bg-white/[0.05] text-[#F4F4F5] border border-white/10',
  violet:  'bg-white/[0.05] text-[#F4F4F5] border border-white/10',
  indigo:  'bg-white/[0.05] text-[#F4F4F5] border border-white/10',
  teal:    'bg-white/[0.05] text-[#F4F4F5] border border-white/10',
  outline: 'bg-transparent text-zinc-400 border border-white/10 hover:border-white/20',

  // Semantic marketplace aliases for backward compatibility
  free:    'bg-white/[0.06] text-zinc-200 border border-white/15 shadow-sm',
  paid:    'bg-white/[0.05] text-zinc-300 border border-white/10 shadow-sm',
  credits: 'bg-white/[0.07] text-[#F4F4F5] border border-white/15 shadow-sm',
}

const dotColors = {
  default: 'bg-zinc-400',
  brand:   'bg-white',
  neutral: 'bg-zinc-400',
  success: 'bg-zinc-300',
  warning: 'bg-zinc-400',
  danger:  'bg-zinc-400',
  cyan:    'bg-zinc-300',
  violet:  'bg-zinc-300',
  indigo:  'bg-zinc-300',
  teal:    'bg-zinc-300',
  outline: 'bg-zinc-500',
  free:    'bg-zinc-300',
  paid:    'bg-zinc-400',
  credits: 'bg-zinc-300',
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
