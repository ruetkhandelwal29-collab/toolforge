import { forwardRef } from 'react'
import { Search, X } from 'lucide-react'
import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

function cn(...inputs) {
  return twMerge(clsx(inputs))
}

export const SearchInput = forwardRef(function SearchInput(
  {
    value,
    onChange,
    onClear,
    placeholder = 'Search...',
    className,
    containerClassName,
    shortcut = '⌘K',
    autoFocus = false,
    ...props
  },
  ref
) {
  return (
    <div className={cn('relative w-full', containerClassName)}>
      <Search
        size={15}
        className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none"
      />
      <input
        ref={ref}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoFocus={autoFocus}
        className={cn(
          'w-full h-10 pl-9 pr-9 text-sm bg-[#101012] text-[#F4F4F5] placeholder:text-zinc-500',
          'border border-white/10 rounded-xl shadow-inner',
          'transition-all duration-200 ease-out outline-none',
          'hover:border-white/20',
          'focus:border-white/40 focus:ring-1 focus:ring-white/20 focus:shadow-[0_2px_12px_rgba(0,0,0,0.5)]',
          className
        )}
        {...props}
      />
      {value ? (
        <button
          type="button"
          onClick={() => {
            onChange('')
            onClear?.()
          }}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-white rounded hover:bg-white/10 transition-colors cursor-pointer"
          aria-label="Clear search"
        >
          <X size={14} />
        </button>
      ) : shortcut ? (
        <kbd className="hidden sm:inline-flex absolute right-3 top-1/2 -translate-y-1/2 px-1.5 py-0.5 text-[10px] font-mono font-medium text-zinc-400 bg-white/[0.04] border border-white/10 rounded pointer-events-none">
          {shortcut}
        </kbd>
      ) : null}
    </div>
  )
})

export default SearchInput
