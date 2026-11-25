import { useState, useRef, useEffect } from 'react'
import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

function cn(...inputs) {
  return twMerge(clsx(inputs))
}

export function Dropdown({
  trigger,
  children,
  align = 'right',
  width = 'w-56',
  className,
}) {
  const [isOpen, setIsOpen] = useState(false)
  const containerRef = useRef(null)

  useEffect(() => {
    function handleClickOutside(event) {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setIsOpen(false)
      }
    }
    function handleKeyDown(event) {
      if (event.key === 'Escape' && isOpen) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen])

  return (
    <div ref={containerRef} className="relative inline-block text-left">
      <div onClick={() => setIsOpen((prev) => !prev)}>
        {trigger}
      </div>

      {isOpen && (
        <div
          className={cn(
            'absolute z-50 mt-2 rounded-xl bg-[#161618] border border-white/10 p-1.5 shadow-[0_16px_36px_-8px_rgba(0,0,0,0.85),0_0_0_1px_rgba(255,255,255,0.06)] backdrop-blur-xl',
            'animate-dropdown-enter',
            align === 'right' ? 'right-0' : 'left-0',
            width,
            className
          )}
          onClick={() => setIsOpen(false)}
        >
          {children}
        </div>
      )}
    </div>
  )
}

export function DropdownItem({
  children,
  onClick,
  icon,
  danger = false,
  className,
  as: Component = 'button',
  ...props
}) {
  return (
    <Component
      onClick={onClick}
      className={cn(
        'w-full flex items-center gap-2.5 px-3 py-2 text-xs sm:text-sm rounded-lg transition-colors cursor-pointer select-none tracking-tight text-left',
        danger
          ? 'text-red-400 hover:text-red-300 hover:bg-red-500/10'
          : 'text-zinc-300 hover:text-white hover:bg-white/[0.06]',
        className
      )}
      {...props}
    >
      {icon && <span className="shrink-0 text-current opacity-80">{icon}</span>}
      <span className="flex-1 truncate">{children}</span>
    </Component>
  )
}

export function DropdownSeparator() {
  return <div className="h-px my-1 bg-white/[0.08]" />
}

export function DropdownHeader({ children, className }) {
  return (
    <div className={cn('px-3 py-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-500', className)}>
      {children}
    </div>
  )
}

export default Dropdown
