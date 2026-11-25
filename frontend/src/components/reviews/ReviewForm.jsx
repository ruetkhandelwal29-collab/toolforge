import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Star, Loader2 } from 'lucide-react'
import apiClient from '../../services/apiClient'
import { useAuth } from '../../contexts/AuthContext'
import toast from 'react-hot-toast'

// ── Interactive star picker ───────────────────────────────────────
function StarPicker({ value, onChange }) {
  const [hovered, setHovered] = useState(0)
  const display = hovered || value
  return (
    <div className="flex items-center gap-1.5" role="group" aria-label="Rating">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          onClick={() => onChange(n)}
          onMouseEnter={() => setHovered(n)}
          onMouseLeave={() => setHovered(0)}
          aria-label={`${n} star${n > 1 ? 's' : ''}`}
          className="focus:outline-none p-1 cursor-pointer"
        >
          <Star
            size={18}
            className={
              n <= display
                ? 'text-[#FAFAFA] fill-[#FAFAFA] transition-colors'
                : 'text-zinc-700 transition-colors hover:text-zinc-400'
            }
          />
        </button>
      ))}
      {value > 0 && (
        <span className="ml-2 text-xs text-zinc-300 font-medium tracking-tight">
          {['', 'Poor', 'Fair', 'Good', 'Very Good', 'Excellent'][value]}
        </span>
      )}
    </div>
  )
}

// ── Review form (create + edit) ───────────────────────────────────
export default function ReviewForm({ toolId, toolSlug, existingReview, onCancel }) {
  const { isAuthenticated } = useAuth()
  const queryClient = useQueryClient()
  const [rating, setRating] = useState(existingReview?.rating ?? 0)
  const [body, setBody] = useState(existingReview?.body ?? '')

  const isEdit = !!existingReview

  const mutation = useMutation({
    mutationFn: () => {
      if (rating < 1 || rating > 5) throw new Error('Please select a rating between 1 and 5')
      if (isEdit) {
        return apiClient
          .patch(`/api/reviews/${toolId}/${existingReview.id}`, { rating, body: body || undefined })
          .then((r) => r.data)
      }
      return apiClient
        .post(`/api/reviews/${toolId}`, { rating, body: body || undefined })
        .then((r) => r.data)
    },
    onSuccess: () => {
      toast.success(isEdit ? 'Review updated!' : 'Review submitted!')
      queryClient.invalidateQueries({ queryKey: ['reviews', toolId] })
      queryClient.invalidateQueries({ queryKey: ['tool', toolSlug] })
      if (onCancel) onCancel()
    },
    onError: (err) => toast.error(err.message || 'Failed to submit review'),
  })

  if (!isAuthenticated) {
    return (
      <div className="p-4 rounded-xl bg-[#090909] border border-[#27272A] text-center text-xs text-zinc-400">
        <Link to="/login" className="text-white underline hover:text-zinc-300">Sign in</Link> to submit a community review.
      </div>
    )
  }

  return (
    <div className="p-4 sm:p-5 rounded-xl bg-[#090909] border border-[#27272A] space-y-3.5">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold text-[#FAFAFA] tracking-tight">
          {isEdit ? 'Edit Your Review' : 'Write a Review'}
        </h3>
        {isEdit && onCancel && (
          <button onClick={onCancel} className="text-xs text-zinc-500 hover:text-white">
            Cancel
          </button>
        )}
      </div>

      <div>
        <p className="text-[11px] text-zinc-500 mb-1.5 tracking-tight">Select rating *</p>
        <StarPicker value={rating} onChange={setRating} />
      </div>

      <div>
        <label className="block text-[11px] text-zinc-500 mb-1.5 tracking-tight">
          Feedback comments (optional)
        </label>
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Share your experience running this tool, schema accuracy, and output quality..."
          rows={3}
          className="w-full text-xs p-3 rounded-lg bg-[#111111] text-[#FAFAFA] placeholder:text-zinc-600 border border-[#27272A] hover:border-zinc-700 focus:border-[#FAFAFA] focus:ring-1 focus:ring-[#FAFAFA]/20 outline-none transition-colors resize-none"
        />
      </div>

      <div className="flex items-center justify-end gap-2 pt-1">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-1.5 rounded-lg text-xs text-zinc-400 hover:text-white bg-[#111111] border border-[#27272A]"
          >
            Cancel
          </button>
        )}
        <button
          type="button"
          onClick={() => mutation.mutate()}
          disabled={mutation.isPending || rating === 0}
          className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#FAFAFA] text-[#090909] hover:bg-[#E4E4E7] disabled:opacity-50 transition-colors"
        >
          {mutation.isPending ? <Loader2 size={13} className="animate-spin" /> : null}
          <span>{isEdit ? 'Update Review' : 'Submit Review'}</span>
        </button>
      </div>
    </div>
  )
}
