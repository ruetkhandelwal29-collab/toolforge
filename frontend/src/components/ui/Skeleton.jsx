import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

function cn(...inputs) {
  return twMerge(clsx(inputs))
}

export function Skeleton({ className, ...props }) {
  return (
    <div
      className={cn(
        'animate-pulse rounded-md bg-white/[0.06] border border-white/[0.03]',
        className
      )}
      {...props}
    />
  )
}

export default Skeleton
