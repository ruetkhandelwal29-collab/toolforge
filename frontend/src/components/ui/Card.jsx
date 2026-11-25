import { forwardRef } from 'react'
import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

function cn(...inputs) {
  return twMerge(clsx(inputs))
}

export const Card = forwardRef(function Card(
  {
    children,
    className,
    variant = 'default',
    interactive = false,
    ...props
  },
  ref
) {
  const isInteractive = interactive || variant === 'interactive'

  return (
    <div
      ref={ref}
      className={cn(
        'relative rounded-xl border transition-all duration-200 overflow-hidden',
        // Default layered obsidian surface
        'bg-[#101012]/90 border-white/[0.08] backdrop-blur-xl shadow-[0_4px_20px_-4px_rgba(0,0,0,0.5)]',
        // Subtle top hairline edge reflection
        'before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-white/[0.12] before:to-transparent before:pointer-events-none',
        // Interactive variant
        isInteractive && [
          'cursor-pointer',
          'hover:border-white/[0.18]',
          'hover:bg-[#141418]/90',
          'hover:shadow-[0_12px_36px_-10px_rgba(0,0,0,0.8),0_0_0_1px_rgba(255,255,255,0.06)]',
          'hover:-translate-y-0.5',
          'active:translate-y-0 active:shadow-[0_4px_16px_-4px_rgba(0,0,0,0.5)]',
        ],
        // Glass variant
        variant === 'glass' && 'bg-black/40 border-white/[0.06] backdrop-blur-2xl',
        // Flat outline variant
        variant === 'outline' && 'bg-transparent border-white/10 shadow-none',
        className
      )}
      {...props}
    >
      {children}
    </div>
  )
})

export const CardHeader = forwardRef(function CardHeader({ className, ...props }, ref) {
  return <div ref={ref} className={cn('p-5 pb-3 flex flex-col gap-1.5', className)} {...props} />
})

export const CardTitle = forwardRef(function CardTitle({ className, children, ...props }, ref) {
  return (
    <h3
      ref={ref}
      className={cn('text-base font-semibold text-white tracking-tight leading-snug', className)}
      {...props}
    >
      {children}
    </h3>
  )
})

export const CardDescription = forwardRef(function CardDescription({ className, ...props }, ref) {
  return <p ref={ref} className={cn('text-xs text-zinc-400 tracking-tight leading-relaxed', className)} {...props} />
})

export const CardContent = forwardRef(function CardContent({ className, ...props }, ref) {
  return <div ref={ref} className={cn('p-5 pt-0', className)} {...props} />
})

export const CardFooter = forwardRef(function CardFooter({ className, ...props }, ref) {
  return (
    <div
      ref={ref}
      className={cn('p-5 pt-3 border-t border-white/[0.06] flex items-center justify-between gap-3 text-xs text-zinc-400', className)}
      {...props}
    />
  )
})

export default Card
