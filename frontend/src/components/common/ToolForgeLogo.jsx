export function ToolForgeLogo({ size = 26, className = '' }) {
  return (
    <div className={`relative flex items-center justify-center shrink-0 ${className}`}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="transition-transform duration-200 group-hover:scale-105"
      >
        <rect width="32" height="32" rx="8" fill="#090909" />
        <rect x="0.5" y="0.5" width="31" height="31" rx="7.5" stroke="#27272A" />
        {/* Upper Facet — Crisp White to Silver */}
        <path d="M16 7L24 12L16 17L8 12L16 7Z" fill="url(#tf-facet-top)" />
        {/* Left Facet — Silver to Graphite */}
        <path d="M8 12.5L15.5 17.2V25L8 20.5V12.5Z" fill="url(#tf-facet-left)" />
        {/* Right Facet — Charcoal to Dark Slate */}
        <path d="M16.5 17.2L24 12.5V20.5L16.5 25V17.2Z" fill="url(#tf-facet-right)" />
        {/* Core spark highlight */}
        <circle cx="16" cy="17" r="1.2" fill="#ffffff" />
        <defs>
          <linearGradient id="tf-facet-top" x1="8" y1="7" x2="24" y2="17" gradientUnits="userSpaceOnUse">
            <stop stopColor="#ffffff" />
            <stop offset="1" stopColor="#d4d4d8" />
          </linearGradient>
          <linearGradient id="tf-facet-left" x1="8" y1="12" x2="16" y2="25" gradientUnits="userSpaceOnUse">
            <stop stopColor="#a1a1aa" />
            <stop offset="1" stopColor="#52525b" />
          </linearGradient>
          <linearGradient id="tf-facet-right" x1="16" y1="12" x2="24" y2="25" gradientUnits="userSpaceOnUse">
            <stop stopColor="#71717a" />
            <stop offset="1" stopColor="#27272a" />
          </linearGradient>
        </defs>
      </svg>
    </div>
  )
}

export default ToolForgeLogo
