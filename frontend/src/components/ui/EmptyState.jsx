import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

function cn(...inputs) {
  return twMerge(clsx(inputs))
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  secondaryAction,
  className,
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center text-center p-8 sm:p-12 rounded-2xl border border-dashed border-white/[0.12] bg-[#101012]',
        className
      )}
    >
      {icon && (
        <div className="relative mb-4 flex items-center justify-center w-12 h-12 rounded-xl bg-[#161618] border border-white/[0.10] text-zinc-300">
          {icon}
        </div>
      )}
      <h3 className="text-sm sm:text-base font-medium text-[#FAFAFA] tracking-tight">
        {title}
      </h3>
      {description && (
        <p className="text-xs sm:text-sm text-zinc-400 max-w-sm mt-1.5 leading-relaxed tracking-tight">
          {description}
        </p>
      )}
      {(action || secondaryAction) && (
        <div className="flex items-center gap-2.5 mt-5">
          {action}
          {secondaryAction}
        </div>
      )}
    </div>
  )
}

export default EmptyState
