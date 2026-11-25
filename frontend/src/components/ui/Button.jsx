import { forwardRef, useState } from 'react'
import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { Loader2, Check } from 'lucide-react'

function cn(...inputs) {
  return twMerge(clsx(inputs))
}

const variants = {
  primary: [
    'bg-[#F4F4F5] text-[#09090B] font-medium tracking-tight btn-sheen',
    'hover:bg-[#FFFFFF] hover:shadow-[0_4px_16px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.9)] hover:-translate-y-[1px]',
    'active:bg-[#E4E4E7] active:scale-[0.985] active:translate-y-[1px]',
    'border border-white/40',
    'shadow-[inset_0_1px_0_rgba(255,255,255,0.8),0_1px_2px_rgba(0,0,0,0.5)]',
    'focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:outline-none',
  ].join(' '),

  secondary: [
    'bg-[#161618] text-[#F4F4F5] font-medium tracking-tight',
    'border border-white/[0.12] hover:border-white/[0.22]',
    'hover:bg-[#1C1C20] hover:text-white hover:-translate-y-[1px] hover:shadow-[0_4px_16px_rgba(0,0,0,0.7)]',
    'active:bg-[#121214] active:scale-[0.985] active:translate-y-[1px]',
    'shadow-[0_1px_2px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.06)]',
    'focus-visible:ring-2 focus-visible:ring-white/30 focus-visible:outline-none',
  ].join(' '),

  accent: [
    'bg-gradient-to-b from-[#202026] to-[#16161A] text-[#F4F4F5] font-medium tracking-tight btn-sheen',
    'border border-white/[0.14] hover:border-white/[0.24]',
    'shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_2px_8px_rgba(0,0,0,0.6)]',
    'hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_4px_16px_rgba(0,0,0,0.75)] hover:-translate-y-[1px]',
    'active:scale-[0.985] active:translate-y-[1px]',
    'focus-visible:ring-2 focus-visible:ring-white/30 focus-visible:outline-none',
  ].join(' '),

  glow: [
    'bg-gradient-to-b from-[#202026] to-[#16161A] text-[#F4F4F5] font-medium tracking-tight btn-sheen',
    'border border-white/[0.14] hover:border-white/[0.24]',
    'shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_2px_8px_rgba(0,0,0,0.6)]',
    'hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_4px_16px_rgba(0,0,0,0.75)] hover:-translate-y-[1px]',
    'active:scale-[0.985] active:translate-y-[1px]',
    'focus-visible:ring-2 focus-visible:ring-white/30 focus-visible:outline-none',
  ].join(' '),

  gradient: [
    'bg-gradient-to-b from-[#202026] to-[#16161A] text-[#F4F4F5] font-medium tracking-tight btn-sheen',
    'border border-white/[0.14] hover:border-white/[0.24]',
    'shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_2px_8px_rgba(0,0,0,0.6)]',
    'hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_4px_16px_rgba(0,0,0,0.75)] hover:-translate-y-[1px]',
    'active:scale-[0.985] active:translate-y-[1px]',
    'focus-visible:ring-2 focus-visible:ring-white/30 focus-visible:outline-none',
  ].join(' '),

  glass: [
    'bg-white/[0.05] text-[#F4F4F5] font-medium tracking-tight backdrop-blur-xl',
    'border border-white/10 hover:border-white/20',
    'hover:bg-white/[0.09] hover:text-white hover:-translate-y-[1px]',
    'active:scale-[0.985] active:translate-y-[1px]',
    'shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]',
    'focus-visible:ring-2 focus-visible:ring-white/30 focus-visible:outline-none',
  ].join(' '),

  outline: [
    'bg-transparent hover:bg-white/[0.06]',
    'text-[#F4F4F5] hover:text-white font-medium tracking-tight',
    'border border-white/[0.14] hover:border-white/[0.26]',
    'active:scale-[0.985] active:bg-white/[0.08]',
    'focus-visible:ring-2 focus-visible:ring-white/30 focus-visible:outline-none',
  ].join(' '),

  ghost: [
    'bg-transparent hover:bg-white/[0.06]',
    'text-[#A1A1AA] hover:text-[#F4F4F5] font-medium tracking-tight',
    'border-transparent',
    'active:scale-[0.985] active:bg-white/[0.08]',
    'focus-visible:ring-2 focus-visible:ring-white/30 focus-visible:outline-none',
  ].join(' '),

  brand: [
    'bg-gradient-to-b from-[#202026] to-[#16161A] text-[#F4F4F5] font-medium tracking-tight btn-sheen',
    'border border-white/[0.14] hover:border-white/[0.24]',
    'shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_2px_8px_rgba(0,0,0,0.6)]',
    'hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_4px_16px_rgba(0,0,0,0.75)] hover:-translate-y-[1px]',
    'active:scale-[0.985] active:translate-y-[1px]',
    'focus-visible:ring-2 focus-visible:ring-white/30 focus-visible:outline-none',
  ].join(' '),

  danger: [
    'bg-transparent hover:bg-white/[0.06] text-zinc-300 hover:text-white font-medium tracking-tight',
    'border border-white/[0.12] hover:border-white/[0.24]',
    'active:scale-[0.985] active:bg-white/[0.08]',
    'hover:-translate-y-[1px]',
    'focus-visible:ring-2 focus-visible:ring-white/30 focus-visible:outline-none',
  ].join(' '),

  success: [
    'bg-transparent hover:bg-white/[0.06] text-zinc-300 hover:text-white font-medium tracking-tight',
    'border border-white/[0.12] hover:border-white/[0.24]',
    'active:scale-[0.985] active:bg-white/[0.08]',
    'hover:-translate-y-[1px]',
    'focus-visible:ring-2 focus-visible:ring-white/30 focus-visible:outline-none',
  ].join(' '),

  white: [
    'bg-[#F4F4F5] hover:bg-white text-[#09090B] font-medium tracking-tight btn-sheen',
    'shadow-[inset_0_1px_0_rgba(255,255,255,0.8),0_1px_3px_rgba(0,0,0,0.5)] hover:shadow-[0_4px_14px_rgba(0,0,0,0.6)]',
    'active:scale-[0.985] active:bg-zinc-200',
    'border border-white/40',
    'focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:outline-none',
  ].join(' '),
}

const sizes = {
  xs:   'h-7 px-2.5 text-xs gap-1.5 rounded-md font-medium tracking-tight',
  sm:   'h-8 px-3 text-xs gap-1.5 rounded-md font-medium tracking-tight',
  md:   'h-9 px-3.5 text-sm gap-2 rounded-lg font-medium tracking-tight',
  lg:   'h-10 px-4.5 text-sm gap-2 rounded-lg font-medium tracking-tight',
  icon: 'w-9 h-9 p-0 justify-center rounded-lg',
  iconSm: 'w-8 h-8 p-0 justify-center rounded-md',
}

export const Button = forwardRef(function Button(
  {
    children,
    className,
    variant = 'primary',
    size = 'md',
    isLoading = false,
    isSuccess = false,
    disabled = false,
    leftIcon = null,
    rightIcon = null,
    type = 'button',
    onClick,
    ...props
  },
  ref
) {
  const [ripple, setRipple] = useState(null)
  const isDisabled = disabled || isLoading

  function handleClick(e) {
    if (isDisabled) return
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    setRipple({ x, y, id: Date.now() })
    setTimeout(() => setRipple(null), 400)

    if (onClick) onClick(e)
  }

  return (
    <button
      ref={ref}
      type={type}
      disabled={isDisabled}
      onClick={handleClick}
      className={cn(
        'relative inline-flex items-center justify-center font-medium select-none overflow-hidden group',
        'transition-all duration-150 ease-out',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:ring-offset-2 focus-visible:ring-offset-[#08080A]',
        'disabled:pointer-events-none disabled:opacity-40 disabled:scale-100 disabled:shadow-none',
        variants[variant] || variants.primary,
        sizes[size] || sizes.md,
        className
      )}
      {...props}
    >
      {/* Click-origin subtle pulse ripple */}
      {ripple && (
        <span
          className="pointer-events-none absolute rounded-full bg-white/20 animate-ping"
          style={{
            left: ripple.x - 12,
            top: ripple.y - 12,
            width: 24,
            height: 24,
          }}
        />
      )}

      {isLoading ? (
        <Loader2
          size={size === 'xs' || size === 'sm' ? 13 : 15}
          className="animate-spin text-current shrink-0"
        />
      ) : isSuccess ? (
        <Check
          size={size === 'xs' || size === 'sm' ? 13 : 15}
          className="text-current shrink-0 animate-check-pop"
        />
      ) : (
        leftIcon && <span className="inline-flex items-center justify-center shrink-0 transition-transform duration-150 group-hover:scale-105">{leftIcon}</span>
      )}

      <span className="inline-flex items-center justify-center gap-1.5 sm:gap-2 truncate leading-none">{children}</span>

      {!isLoading && !isSuccess && rightIcon && (
        <span className="inline-flex items-center justify-center shrink-0 transition-transform duration-150 group-hover:translate-x-0.5">{rightIcon}</span>
      )}
    </button>
  )
})

export default Button
