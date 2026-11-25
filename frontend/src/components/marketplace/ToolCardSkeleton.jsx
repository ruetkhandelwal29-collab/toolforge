export default function ToolCardSkeleton() {
  return (
    <div className="p-4 h-full flex flex-col gap-3 rounded-xl bg-[#090909] border border-[#27272A]">
      {/* Thumbnail Skeleton */}
      <div className="w-full aspect-video rounded-lg bg-[#111111] border border-[#1C1C1F] animate-pulse" />

      {/* Badges Skeleton */}
      <div className="flex items-center justify-between gap-2">
        <div className="h-4 w-16 rounded-full bg-[#181818] animate-pulse" />
        <div className="h-4 w-12 rounded-full bg-[#181818] animate-pulse" />
      </div>

      {/* Title & Description Skeleton */}
      <div className="flex-1 space-y-2 mt-1">
        <div className="h-4 w-3/4 rounded bg-[#181818] animate-pulse" />
        <div className="h-3 w-full rounded bg-[#111111] animate-pulse" />
        <div className="h-3 w-1/2 rounded bg-[#111111] animate-pulse" />
      </div>

      {/* Footer Skeleton */}
      <div className="flex items-center justify-between pt-2.5 border-t border-[#1C1C1F]">
        <div className="h-3 w-20 rounded bg-[#111111] animate-pulse" />
        <div className="flex items-center gap-2">
          <div className="h-3 w-8 rounded bg-[#111111] animate-pulse" />
          <div className="h-3 w-8 rounded bg-[#111111] animate-pulse" />
        </div>
      </div>
    </div>
  )
}
