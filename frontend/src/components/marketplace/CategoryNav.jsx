import { clsx } from 'clsx'
import { useQuery } from '@tanstack/react-query'
import apiClient from '../../services/apiClient'
import LoadingSpinner from '../ui/LoadingSpinner'

export default function CategoryNav({ selected, onSelect }) {
  const { data, isLoading } = useQuery({
    queryKey: ['categories'],
    queryFn: () => apiClient.get('/api/categories').then((r) => r.data.categories),
  })

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 py-1">
        <LoadingSpinner size="sm" />
        <span className="text-xs text-zinc-500 font-medium tracking-tight">Loading categories...</span>
      </div>
    )
  }

  const categories = [{ id: null, name: 'All Categories' }, ...(data ?? [])]

  return (
    <div className="flex items-center gap-1.5 overflow-x-auto pb-2 scrollbar-none no-scrollbar">
      {categories.map((cat) => {
        const isSelected = selected === (cat.id ?? null)
        return (
          <button
            key={cat.id ?? 'all'}
            onClick={() => onSelect(cat.id ?? null)}
            className={clsx(
              'whitespace-nowrap px-3.5 py-1.5 rounded-full text-xs font-medium transition-all duration-150 shrink-0 cursor-pointer select-none tracking-tight active:scale-[0.985]',
              isSelected
                ? 'bg-[#F4F4F5] text-[#09090B] font-medium border border-white shadow-[0_1px_3px_rgba(0,0,0,0.5)]'
                : 'bg-[#101012] text-zinc-400 hover:text-white hover:bg-[#161618] border border-white/[0.08] hover:border-white/20'
            )}
          >
            {cat.name}
          </button>
        )
      })}
    </div>
  )
}
