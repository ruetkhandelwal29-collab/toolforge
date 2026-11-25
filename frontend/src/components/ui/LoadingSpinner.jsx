import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

function cn(...inputs) {
  return twMerge(clsx(inputs))
}

const sizes = {
  xs: 'w-3.5 h-3.5 border-[1.5px]',
  sm: 'w-4 h-4 border-2',
  md: 'w-6 h-6 border-2',
  lg: 'w-9 h-9 border-[2.5px]',
  xl: 'w-12 h-12 border-3',
}

const variants = {
  brand: 'border-white/15 border-t-white',
  white: 'border-white/15 border-t-white',
  muted: 'border-zinc-800 border-t-zinc-400',
}

export function LoadingSpinner({
  size = 'md',
  variant = 'brand',
  className,
  ...props
}) {
  return (
    <div
      role="status"
      aria-label="Loading"
      className={cn(
        'animate-spin rounded-full shrink-0',
        sizes[size] || sizes.md,
        variants[variant] || variants.brand,
        className
      )}
      {...props}
    />
  )
}

export default LoadingSpinner
