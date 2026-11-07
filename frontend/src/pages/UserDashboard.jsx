import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Heart,
  History,
  Coins,
  ArrowUpRight,
  ArrowDownLeft,
  RotateCcw,
  Clock,
  AlertCircle,
  Sparkles,
} from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import apiClient from '../services/apiClient'
import ToolCard from '../components/marketplace/ToolCard'
import LoadingSpinner from '../components/ui/LoadingSpinner'
import Button from '../components/ui/Button'
import Modal from '../components/ui/Modal'
import EmptyState from '../components/ui/EmptyState'
import Badge from '../components/ui/Badge'
import { Link, useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'

export default function UserDashboard() {
  const { profile, refreshProfile } = useAuth()
  const navigate = useNavigate()
  const [showApplyModal, setShowApplyModal] = useState(false)
  const [submittingApp, setSubmittingApp] = useState(false)
  const [applyForm, setApplyForm] = useState({ bio: '', portfolio_url: '', reason: '' })

  const { data: creatorAppData, isLoading: appLoading, refetch: refetchApp } = useQuery({
    queryKey: ['creator-application'],
    queryFn: () => apiClient.get('/api/auth/creator-application').then((r) => r.data),
    enabled: profile?.role === 'user',
  })

  const { data: favData, isLoading: favLoading, isError: favError } = useQuery({
    queryKey: ['favorites'],
    queryFn: () => apiClient.get('/api/favorites').then((r) => r.data),
  })

  const { data: historyData, isLoading: histLoading } = useQuery({
    queryKey: ['run-history'],
    queryFn: () => apiClient.get('/api/users/history').then((r) => r.data),
  })

  const { data: creditData, isLoading: creditLoading } = useQuery({
    queryKey: ['credits'],
    queryFn: () => apiClient.get('/api/credits').then((r) => r.data),
  })

  const { data: txData, isLoading: txLoading } = useQuery({
    queryKey: ['credit-transactions'],
    queryFn: () => apiClient.get('/api/credits/transactions').then((r) => r.data),
  })

  const favorites = favData?.favorites ?? []
  const transactions = txData?.transactions ?? []

  return (
    <div className="min-h-screen bg-transparent text-[#FAFAFA] relative">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
        {/* Profile Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-10 pb-8 border-b border-white/[0.08]">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-[#14141A] flex items-center justify-center text-xl sm:text-2xl font-bold text-white shadow-md border border-white/15 shrink-0">
              {profile?.username?.[0]?.toUpperCase() ?? '?'}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl sm:text-2xl font-bold text-[#FAFAFA] tracking-tight">
                  {profile?.full_name ?? profile?.username}
                </h1>
                <Badge variant="violet" size="sm" dot>
                  {profile?.role ?? 'user'}
                </Badge>
              </div>
              <p className="text-xs sm:text-sm text-zinc-400 mt-1 tracking-tight">
                @{profile?.username} · Member since{' '}
                {profile?.created_at ? new Date(profile.created_at).toLocaleDateString() : '—'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 sm:self-center">
            <Link to="/marketplace">
              <Button variant="secondary" size="sm">
                Explore Marketplace
              </Button>
            </Link>
            <Link to="/workflows">
              <Button variant="outline" size="sm">
                Workflows
              </Button>
            </Link>
          </div>
        </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Main Content Area */}
        <div className="lg:col-span-2 space-y-10">
          {/* Favorite Tools */}
          <section>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-white tracking-tight flex items-center gap-2">
                <Heart size={16} className="text-red-400 fill-red-400/20" />
                <span>Favorite Tools</span>
              </h2>
              {favorites.length > 0 && (
                <span className="text-xs text-zinc-500 font-mono">{favorites.length} saved</span>
              )}
            </div>

            {favLoading ? (
              <div className="flex justify-center py-10">
                <LoadingSpinner size="md" />
              </div>
            ) : favError ? (
              <div className="rounded-xl bg-[#111115] border border-white/10 p-6 text-center text-xs text-zinc-400">
                Could not load favorites. Please refresh to try again.
              </div>
            ) : favorites.length === 0 ? (
              <EmptyState
                icon={<Heart size={20} className="text-zinc-500" />}
                title="No favorite tools saved yet"
                description="Click the bookmark heart on any tool in the marketplace to save it here for fast access."
                action={
                  <Link to="/marketplace">
                    <Button variant="secondary" size="xs">
                      Browse Tools →
                    </Button>
                  </Link>
                }
              />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {favorites.map((t) => (
                  <ToolCard key={t.id} tool={t} />
                ))}
              </div>
            )}
          </section>

          {/* Credit Transactions Ledger */}
          <section>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-white tracking-tight flex items-center gap-2">
                <Coins size={16} className="text-amber-400" />
                <span>Credit Ledger</span>
              </h2>
              <span className="text-xs text-zinc-500">Live balance audit</span>
            </div>

            {txLoading ? (
              <div className="flex justify-center py-6">
                <LoadingSpinner size="sm" />
              </div>
            ) : transactions.length === 0 ? (
              <div className="rounded-xl bg-[#111115] border border-white/10 p-6 text-center text-xs text-zinc-500">
                No credit transactions yet.
              </div>
            ) : (
              <div className="space-y-2">
                {transactions.slice(0, 10).map((tx) => {
                  const isRefund =
                    tx.type === 'refund' ||
                    tx.status === 'refunded' ||
                    tx.provider_tx_id?.startsWith('refund')
                  const isDebit =
                    tx.direction === 'debit' || tx.provider_tx_id === 'tool_execution'
                  const isWelcome =
                    tx.type === 'welcome_bonus' || tx.provider_tx_id === 'welcome_bonus'
                  const numAmount = Number(tx.amount)

                  return (
                    <div
                      key={tx.id}
                      className="rounded-xl bg-[#101014]/90 border border-white/[0.08] p-3.5 flex items-center justify-between gap-3 hover:border-white/15 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                            isRefund
                              ? 'bg-purple-500/10 text-purple-300 border-purple-500/25'
                              : isDebit
                              ? 'bg-amber-500/10 text-amber-400 border-amber-500/20'
                              : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                          }`}
                        >
                          {isRefund ? (
                            <RotateCcw size={14} />
                          ) : isDebit ? (
                            <ArrowUpRight size={14} />
                          ) : (
                            <ArrowDownLeft size={14} />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs sm:text-sm font-medium text-white truncate tracking-tight">
                            {tx.tool_name
                              ? `Execution: ${tx.tool_name}`
                              : isWelcome
                              ? 'Welcome Credit Bonus'
                              : isRefund
                              ? 'Execution Refund'
                              : tx.provider_tx_id || 'Credit Adjustment'}
                          </p>
                          <p className="text-[11px] text-zinc-500">
                            {new Date(tx.created_at).toLocaleString()}
                          </p>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <p
                          className={`text-xs sm:text-sm font-semibold tracking-tight ${
                            isRefund
                              ? 'text-purple-300'
                              : isDebit
                              ? 'text-amber-400'
                              : 'text-emerald-400'
                          }`}
                        >
                          {isRefund
                            ? `+${numAmount} refunded`
                            : isDebit
                            ? `-${numAmount} cr`
                            : `+${numAmount} cr`}
                        </p>
                        <Badge
                          variant={
                            tx.status === 'completed'
                              ? 'success'
                              : tx.status === 'refunded'
                              ? 'brand'
                              : 'default'
                          }
                          size="sm"
                          className="mt-0.5"
                        >
                          {tx.status}
                        </Badge>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>

          {/* Recent Runs */}
          <section>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-white tracking-tight flex items-center gap-2">
                <History size={16} className="text-indigo-400" />
                <span>Recent Runs</span>
              </h2>
              {historyData?.runs?.length > 0 && (
                <span className="text-xs text-zinc-500 font-mono">
                  {historyData.runs.length} runs logged
                </span>
              )}
            </div>

            {histLoading ? (
              <div className="flex justify-center py-6">
                <LoadingSpinner size="sm" />
              </div>
            ) : historyData?.runs?.length === 0 ? (
              <EmptyState
                icon={<History size={20} className="text-zinc-500" />}
                title="No runs yet"
                description="Run an AI tool or agent from the marketplace to track executions and logs here."
                action={
                  <Link to="/marketplace">
                    <Button variant="secondary" size="xs">
                      Try a Tool →
                    </Button>
                  </Link>
                }
              />
            ) : (
              <div className="space-y-2">
                {historyData?.runs?.slice(0, 15).map((run) => (
                  <div
                    key={run.id}
                    className="rounded-xl bg-[#101014]/90 border border-white/[0.08] p-3.5 flex items-center justify-between gap-3 hover:border-white/15 transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <Link
                        to={`/tools/${run.tool_slug}`}
                        className="text-xs sm:text-sm font-medium text-white hover:text-indigo-300 transition-colors truncate block tracking-tight"
                      >
                        {run.tool_name}
                      </Link>
                      <p className="text-[11px] text-zinc-500 mt-0.5">
                        {new Date(run.created_at).toLocaleString()}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {run.model && (
                        <span className="text-[10px] text-zinc-400 font-mono bg-white/[0.04] border border-white/[0.08] px-1.5 py-0.5 rounded hidden sm:inline">
                          {run.model}
                        </span>
                      )}
                      {run.tokens_used && (
                        <span className="text-[11px] text-zinc-500 font-mono">
                          {run.tokens_used} tok
                        </span>
                      )}
                      <Badge
                        variant={run.status === 'completed' ? 'success' : 'danger'}
                        size="sm"
                      >
                        {run.status}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Sidebar */}
        <div className="space-y-5">
          {/* Credit Balance Card */}
          <div className="card-spotlight rounded-2xl border border-white/10 bg-[#0D0D12] p-6 shadow-xl relative overflow-hidden">
            <div className="flex items-center justify-between mb-3 relative z-10">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-white/[0.05] border border-white/10 flex items-center justify-center">
                  <Coins size={16} className="text-zinc-300" />
                </div>
                <span className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                  Credit Balance
                </span>
              </div>
              <Badge variant="success" size="sm" dot pulse>
                Active
              </Badge>
            </div>

            <p className="text-3xl font-extrabold text-[#FAFAFA] tracking-tight mb-1 relative z-10 font-mono">
              {creditLoading ? '…' : Number(creditData?.balance ?? 0).toFixed(0)}
              <span className="text-xs font-sans font-normal text-zinc-400 ml-1.5">credits</span>
            </p>
            <p className="text-xs text-zinc-400 leading-relaxed relative z-10 tracking-tight">
              Credits are deducted when running AI tools and refunded automatically if an AI execution fails.
            </p>
          </div>

          {/* Account Details Card */}
          <div className="card-spotlight rounded-2xl bg-[#0A0A12]/80 backdrop-blur-xl border border-white/[0.08] p-5 space-y-4 shadow-[0_0_30px_rgba(0,0,0,0.4)]">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
              Account Overview
            </h3>
            <div className="space-y-2.5 text-xs">
              <div className="flex justify-between py-1 border-b border-white/[0.04]">
                <span className="text-zinc-500">Role</span>
                <span className="text-zinc-200 capitalize font-medium">{profile?.role}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-white/[0.04]">
                <span className="text-zinc-500">Member since</span>
                <span className="text-zinc-200 font-mono">
                  {profile?.created_at ? new Date(profile.created_at).toLocaleDateString() : '—'}
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-white/[0.04]">
                <span className="text-zinc-500">Total runs</span>
                <span className="text-violet-300 font-mono font-medium">{historyData?.runs?.length ?? 0}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-zinc-500">Saved favorites</span>
                <span className="text-rose-300 font-mono font-medium">{favorites.length}</span>
              </div>
            </div>

            {profile?.role === 'user' && (
              <div className="border-t border-white/[0.08] pt-4">
                <p className="text-xs text-zinc-200 font-medium mb-1.5">Creator Program</p>
                {appLoading ? (
                  <p className="text-xs text-zinc-500">Checking application status…</p>
                ) : creatorAppData?.status === 'pending' ? (
                  <div className="rounded-xl p-3 bg-amber-500/10 border border-amber-500/20 text-left">
                    <div className="flex items-center gap-1.5 text-amber-300 text-xs font-semibold mb-1">
                      <Clock size={14} /> Application Under Review
                    </div>
                    <p className="text-[11px] text-zinc-400 leading-relaxed">
                      Submitted on{' '}
                      {new Date(creatorAppData.application?.created_at).toLocaleDateString()} — our team will notify you once verified.
                    </p>
                  </div>
                ) : creatorAppData?.status === 'rejected' ? (
                  <div className="rounded-xl p-3 bg-rose-500/10 border border-rose-500/20 text-left space-y-2">
                    <div className="flex items-center gap-1.5 text-rose-300 text-xs font-semibold">
                      <AlertCircle size={14} /> Application Not Approved
                    </div>
                    {creatorAppData.application?.admin_notes && (
                      <p className="text-[11px] text-zinc-300">
                        <strong>Feedback:</strong> {creatorAppData.application.admin_notes}
                      </p>
                    )}
                    <Button
                      variant="secondary"
                      size="xs"
                      className="w-full"
                      onClick={() => setShowApplyModal(true)}
                    >
                      Re-apply with Updates
                    </Button>
                  </div>
                ) : (
                  <div>
                    <p className="text-xs text-zinc-400 mb-3 leading-relaxed tracking-tight">
                      Monetize custom AI tools and autonomous agents on the ToolForge marketplace.
                    </p>
                    <Button
                      variant="primary"
                      className="w-full"
                      onClick={() => setShowApplyModal(true)}
                    >
                      <Sparkles size={13} />
                      <span>Apply to Become a Creator</span>
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Creator Application Modal */}
      <Modal
        isOpen={showApplyModal}
        onClose={() => setShowApplyModal(false)}
        title="Apply for Creator Access"
        description="ToolForge maintains high quality standards for tools and autonomous agents. Tell us what you intend to build."
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            setSubmittingApp(true)
            try {
              await apiClient.post('/api/auth/become-creator', applyForm)
              toast.success('Creator application submitted for review!')
              setShowApplyModal(false)
              await refetchApp()
              await refreshProfile()
            } catch (err) {
              toast.error(
                err.response?.data?.error || 'Failed to submit application. Please try again.'
              )
            } finally {
              setSubmittingApp(false)
            }
          }}
          className="space-y-4"
        >
          <div>
            <label className="label">Professional Background / Bio</label>
            <textarea
              value={applyForm.bio}
              onChange={(e) => setApplyForm({ ...applyForm, bio: e.target.value })}
              placeholder="e.g. AI researcher, full-stack engineer, prompt specialist..."
              rows={2}
              maxLength={1000}
              className="input resize-none"
            />
          </div>

          <div>
            <label className="label">Portfolio or GitHub URL (Optional)</label>
            <input
              type="url"
              value={applyForm.portfolio_url}
              onChange={(e) => setApplyForm({ ...applyForm, portfolio_url: e.target.value })}
              placeholder="https://github.com/username or https://portfolio.dev"
              className="input"
            />
          </div>

          <div>
            <label className="label">What AI tools or agents will you build?</label>
            <textarea
              value={applyForm.reason}
              onChange={(e) => setApplyForm({ ...applyForm, reason: e.target.value })}
              placeholder="Describe your planned tools, intended users, or specialized domains..."
              rows={3}
              maxLength={2000}
              className="input resize-none"
            />
          </div>

          <div className="flex gap-2 justify-end pt-3 border-t border-white/[0.08]">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setShowApplyModal(false)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" isLoading={submittingApp}>
              Submit Application
            </Button>
          </div>
        </form>
      </Modal>
      </div>
    </div>
  )
}
