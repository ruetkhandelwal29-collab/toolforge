import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Star, Play, Zap, Heart, Loader2 } from 'lucide-react'
import Badge from '../ui/Badge'
import { clsx } from 'clsx'
import { useAuth } from '../../contexts/AuthContext'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import apiClient from '../../services/apiClient'
import toast from 'react-hot-toast'

function formatCount(n) {
  if (!n) return '0'
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M'
  if (n >= 1000) return (n / 1000).toFixed(1) + 'K'
  return String(n)
}

function getCategoryVariant(name = '') {
  return 'default'
}

export default function ToolCard({ tool }) {
  const { isAuthenticated } = useAuth()
  const queryClient = useQueryClient()
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, x: 50, y: 50, opacity: 0 })
  const [isHeartPopping, setIsHeartPopping] = useState(false)

  const {
    id,
    slug,
    name,
    description,
    creator,
    category,
    pricing_type,
    price_per_run,
    credits_per_run,
    avg_rating,
    review_count,
    run_count,
    thumbnail_url,
    is_featured,
    is_favorited,
  } = tool

  const pricingLabel =
    pricing_type === 'free'
      ? 'Free'
      : pricing_type === 'credits'
      ? `${credits_per_run} cr`
      : `$${Number(price_per_run).toFixed(2)}`

  const favMutation = useMutation({
    mutationFn: () => {
      if (is_favorited) {
        return apiClient.delete(`/api/favorites/${id}`).then((r) => r.data)
      } else {
        return apiClient.post(`/api/favorites/${id}`).then((r) => r.data)
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tools'] })
      queryClient.invalidateQueries({ queryKey: ['favorites'] })
      queryClient.invalidateQueries({ queryKey: ['tool', slug] })
      toast.success(is_favorited ? 'Removed from favorites' : 'Saved to favorites')
    },
    onError: (err) => toast.error(err.message || 'Failed to update favorite'),
  })

  function handleFavoriteClick(e) {
    e.preventDefault()
    e.stopPropagation()
    if (!isAuthenticated) {
      toast.error('Sign in to favorite tools')
      return
    }
    setIsHeartPopping(true)
    setTimeout(() => setIsHeartPopping(false), 380)
    favMutation.mutate()
  }

  function handleMouseMove(e) {
    // Only apply 3D tilt on devices that support fine hover (desktop)
    const isFinePointer = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top

    if (isFinePointer) {
      // Clamped subtle tilt: max ~3.5 degrees
      const rx = -((y / rect.height) - 0.5) * 5
      const ry = ((x / rect.width) - 0.5) * 5
      setTilt({ rx, ry, x, y, opacity: 1 })
    } else {
      setTilt({ rx: 0, ry: 0, x, y, opacity: 1 })
    }
  }

  function handleMouseLeave() {
    setTilt({ rx: 0, ry: 0, x: 50, y: 50, opacity: 0 })
  }

  return (
    <Link to={`/tools/${slug}`} className="group block h-full select-none">
      <div
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        style={{
          transform: `perspective(900px) rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
          transition: tilt.opacity === 0
            ? 'transform 0.45s cubic-bezier(0.16, 1, 0.3, 1), border-color 0.2s ease, box-shadow 0.2s ease, background-color 0.2s ease'
            : 'border-color 0.2s ease, box-shadow 0.2s ease, background-color 0.2s ease',
        }}
        className={clsx(
          'p-4 h-full flex flex-col gap-3 relative rounded-xl transition-colors duration-200 overflow-hidden active:scale-[0.98]',
          is_featured
            ? 'bg-[#101016] border border-white/15 hover:border-white/30 shadow-[0_4px_20px_-2px_rgba(0,0,0,0.6)] hover:shadow-[0_12px_32px_-6px_rgba(0,0,0,0.8)]'
            : 'bg-[#0D0D11] border border-white/[0.08] hover:border-white/20 hover:bg-[#121217] shadow-[0_2px_12px_rgba(0,0,0,0.4)] hover:shadow-[0_10px_28px_-6px_rgba(0,0,0,0.7)]'
        )}
      >
        {/* Interior-only cursor spotlight reflection (quiet neutral light) */}
        <div
          className="pointer-events-none absolute inset-0 transition-opacity duration-300 z-0"
          style={{
            opacity: tilt.opacity,
            background: `radial-gradient(320px circle at ${tilt.x}px ${tilt.y}px, rgba(255, 255, 255, 0.05), transparent 70%)`,
          }}
        />

        {/* Top hairline glass reflection */}
        <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/10 to-transparent pointer-events-none" />

        {/* Thumbnail with overlay badges & favorite button */}
        <div className="relative w-full aspect-video rounded-lg bg-[#07070A] border border-white/[0.06] flex items-center justify-center overflow-hidden z-10">
          {thumbnail_url ? (
            <img
              src={thumbnail_url}
              alt={name}
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
            />
          ) : (
            <div className="flex flex-col items-center justify-center gap-1.5 text-zinc-600 group-hover:text-zinc-300 transition-colors">
              <Zap size={22} className="transition-transform duration-200 group-hover:scale-110" />
            </div>
          )}

          {/* Featured badge */}
          {is_featured && (
            <span className="absolute top-2 left-2 z-10 px-2 py-0.5 rounded-full text-[10px] font-semibold tracking-wide uppercase bg-zinc-800 text-zinc-100 border border-white/20 flex items-center gap-1 shadow-sm">
              <Star size={10} className="fill-amber-400 text-amber-400" /> Featured
            </span>
          )}

          {/* Favorite button with heart-pop micro-animation */}
          <button
            type="button"
            onClick={handleFavoriteClick}
            disabled={favMutation.isPending}
            className={clsx(
              'absolute top-2 right-2 z-10 p-1.5 rounded-full backdrop-blur-md transition-all duration-150 cursor-pointer active:scale-90',
              is_favorited
                ? 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                : 'bg-black/70 text-zinc-400 hover:text-white border border-white/10 hover:border-white/30',
              isHeartPopping && 'animate-heart-pop'
            )}
            title={is_favorited ? 'Remove from favorites' : 'Add to favorites'}
            aria-label={is_favorited ? 'Remove from favorites' : 'Add to favorites'}
          >
            {favMutation.isPending ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <Heart
                size={13}
                className={clsx(
                  is_favorited ? 'fill-rose-400 text-rose-400' : '',
                  isHeartPopping && 'animate-heart-pop'
                )}
              />
            )}
          </button>
        </div>

        {/* Category & Pricing */}
        <div className="flex items-center justify-between gap-2 z-10">
          <Badge variant={getCategoryVariant(category?.name)} size="sm">
            {category?.name ?? 'General'}
          </Badge>
          <Badge
            variant={pricing_type === 'free' ? 'free' : pricing_type === 'credits' ? 'credits' : 'paid'}
            size="sm"
          >
            {pricingLabel}
          </Badge>
        </div>

        {/* Name and Description */}
        <div className="flex-1 z-10">
          <h3 className="font-semibold text-[#FAFAFA] text-sm leading-snug group-hover:text-white transition-colors line-clamp-1 tracking-tight">
            {name}
          </h3>
          <p className="text-xs text-[#A1A1AA] mt-1 line-clamp-2 leading-relaxed tracking-tight">
            {description}
          </p>
        </div>

        {/* Creator and Stats */}
        <div className="flex items-center justify-between text-xs text-zinc-500 pt-2 border-t border-white/[0.06] tracking-tight z-10">
          <span className="truncate max-w-[110px] text-zinc-400 font-mono text-[11px]">@{creator?.username ?? 'creator'}</span>
          <div className="flex items-center gap-2.5 shrink-0 text-zinc-400">
            <span className="flex items-center gap-1">
              <Star size={11} className="text-amber-400 fill-amber-400" />
              <span className="font-mono text-zinc-300">{Number(avg_rating || 0).toFixed(1)}</span>
            </span>
            <span className="flex items-center gap-1 font-mono text-zinc-400">
              <Play size={10} className="text-zinc-400" />
              {formatCount(run_count ?? 0)}
            </span>
          </div>
        </div>
      </div>
    </Link>
  )
}
