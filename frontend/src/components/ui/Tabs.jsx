import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

function cn(...inputs) {
  return twMerge(clsx(inputs))
}

export function Tabs({
  tabs = [],
  activeTab,
  onChange,
  className,
  size = 'md',
  fullWidth = false,
}) {
  return (
    <div
      role="tablist"
      className={cn(
        'inline-flex items-center p-1 bg-zinc-950/80 border border-white/10 rounded-lg',
        'backdrop-blur-md shadow-[inset_0_1px_2px_rgba(0,0,0,0.5)]',
        'overflow-x-auto max-w-full scrollbar-none gap-1',
        fullWidth && 'w-full justify-between',
        className
      )}
    >
      {tabs.map((tab) => {
        const isActive = activeTab === tab.id
        return (
          <button
            key={tab.id}
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(tab.id)}
            className={cn(
              'inline-flex items-center justify-center gap-2 font-medium tracking-tight whitespace-nowrap rounded-md transition-all duration-150 select-none cursor-pointer',
              size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-1.5 text-xs sm:text-sm',
              fullWidth && 'flex-1',
              isActive
                ? 'bg-zinc-800/90 text-white border border-white/[0.08] shadow-[0_1px_3px_rgba(0,0,0,0.4),inset_0_1px_0_rgba(255,255,255,0.1)]'
                : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04] border border-transparent'
            )}
          >
            {tab.icon && <span className="shrink-0">{tab.icon}</span>}
            <span>{tab.label}</span>
            {tab.count !== undefined && (
              <span
                className={cn(
                  'px-1.5 py-0.2 text-[10px] rounded-full font-mono font-normal',
                  isActive ? 'bg-white/15 text-white' : 'bg-white/5 text-zinc-500'
                )}
              >
                {tab.count}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}

export default Tabs
