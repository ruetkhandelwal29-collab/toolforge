import { Link } from 'react-router-dom'
import { Bot, Play, Coins, Layers, ArrowUpRight } from 'lucide-react'
import Badge from '../ui/Badge'
import Button from '../ui/Button'

export default function AgentCard({ agent }) {
  const isFree = agent.pricing_type === 'free' || Number(agent.credits_per_run) === 0
  const capabilitiesCount = agent.capabilities_count ?? agent.capabilities?.length ?? 0

  return (
    <div className="card-hover flex flex-col justify-between p-5 group rounded-xl bg-[#101014]/80 border border-white/[0.08] hover:border-white/20 transition-all duration-200">
      <div>
        {/* Top metadata row */}
        <div className="flex items-start justify-between gap-3 mb-3">
          <div className="flex items-center gap-3 min-w-0">
            {agent.avatar_url ? (
              <img
                src={agent.avatar_url}
                alt={agent.name}
                className="w-10 h-10 rounded-xl object-cover border border-white/10 shrink-0 bg-zinc-950"
                onError={(e) => {
                  e.currentTarget.style.display = 'none'
                }}
              />
            ) : (
              <div className="w-10 h-10 rounded-xl bg-white/[0.05] border border-white/10 flex items-center justify-center text-zinc-300 shrink-0">
                <Bot size={20} />
              </div>
            )}
            <div className="min-w-0">
              <h3 className="font-semibold text-white group-hover:text-zinc-200 transition-colors truncate tracking-tight text-sm">
                {agent.name}
              </h3>
              <p className="text-xs text-zinc-500 truncate tracking-tight">
                by @{agent.creator_username || 'creator'}
              </p>
            </div>
          </div>

          {/* Pricing badge */}
          {isFree ? (
            <Badge variant="free" size="sm" className="shrink-0">
              Free
            </Badge>
          ) : (
            <Badge variant="credits" size="sm" className="shrink-0">
              <Coins size={11} />
              {agent.credits_per_run} cr
            </Badge>
          )}
        </div>

        {/* Description */}
        <p className="text-xs text-zinc-400 line-clamp-2 mb-4 leading-relaxed tracking-tight">
          {agent.description}
        </p>

        {/* Capabilities & limits pills */}
        <div className="flex flex-wrap items-center gap-1.5 mb-4">
          <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-white/[0.04] text-zinc-300 border border-white/[0.06]">
            <Layers size={11} className="text-zinc-400" />
            {capabilitiesCount} {capabilitiesCount === 1 ? 'capability' : 'capabilities'}
          </span>
          <span className="text-[11px] px-2 py-0.5 rounded-md bg-white/[0.04] text-zinc-400 border border-white/[0.06]">
            max {agent.max_steps || 10} steps
          </span>
          {agent.run_count > 0 && (
            <span className="text-[11px] px-2 py-0.5 rounded-md bg-white/[0.04] text-zinc-400 border border-white/[0.06]">
              {Number(agent.run_count).toLocaleString()} runs
            </span>
          )}
        </div>
      </div>

      {/* Card action footer */}
      <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between gap-2 mt-auto">
        <Link
          to={`/agents/${agent.id}`}
          className="text-xs font-medium text-zinc-400 hover:text-white transition-colors flex items-center gap-1 tracking-tight"
        >
          <span>Details</span>
          <ArrowUpRight size={13} />
        </Link>
        <Link to={`/agents/${agent.id}/run`}>
          <Button variant="primary" size="xs">
            <Play size={10} className="fill-white" />
            <span>Run Agent</span>
          </Button>
        </Link>
      </div>
    </div>
  )
}
