import { Link, NavLink, useNavigate } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import {
  Menu,
  X,
  LayoutDashboard,
  LogOut,
  User,
  ChevronDown,
  ShieldAlert,
  GitBranch,
  Bot,
  Sparkles,
} from 'lucide-react'
import { useState, useRef, useEffect } from 'react'
import { clsx } from 'clsx'
import ToolForgeLogo from '../common/ToolForgeLogo'
import Badge from '../ui/Badge'
import Button from '../ui/Button'

export default function Navbar() {
  const { isAuthenticated, isCreator, isAdmin, profile, signOut, loading } = useAuth()
  const navigate = useNavigate()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [dropdownOpen, setDropdownOpen] = useState(false)
  const dropRef = useRef(null)

  useEffect(() => {
    function handleClick(e) {
      if (dropRef.current && !dropRef.current.contains(e.target)) setDropdownOpen(false)
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [])

  async function handleSignOut() {
    await signOut()
    navigate('/')
  }

  const navLinkClass = ({ isActive }) =>
    clsx(
      'px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-all duration-150 select-none tracking-tight flex items-center gap-1.5 active:scale-95',
      isActive
        ? 'text-white bg-white/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_1px_3px_rgba(0,0,0,0.5)] border border-white/15 font-semibold'
        : 'text-zinc-400 hover:text-white hover:bg-white/[0.04] border border-transparent'
    )

  return (
    <header className="sticky top-0 z-50 border-b border-white/[0.08] bg-[#08080A]/85 backdrop-blur-2xl shadow-[0_4px_30px_rgba(0,0,0,0.6)]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-15 sm:h-16">
          {/* Logo Brand */}
          <Link to="/" className="group flex items-center gap-2.5 shrink-0 focus-visible:outline-none">
            <div className="relative">
              <ToolForgeLogo size={28} />
            </div>
            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-base sm:text-lg tracking-tight text-[#FAFAFA] group-hover:text-white transition-colors">
                ToolForge
              </span>
              <span className="hidden sm:inline-flex px-1.5 py-0.2 text-[10px] font-mono uppercase tracking-wider text-zinc-400 bg-white/[0.04] border border-white/10 rounded">
                Beta
              </span>
            </div>
          </Link>

          {/* Desktop Navigation Links */}
          <nav className="hidden md:flex items-center gap-1 bg-[#0D0D11]/90 p-1 border border-white/[0.08] rounded-xl backdrop-blur-xl shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
            <NavLink to="/marketplace" className={navLinkClass}>
              <Sparkles size={13} className="text-zinc-300" />
              Marketplace
            </NavLink>
            <NavLink to="/workflows" className={navLinkClass}>
              <GitBranch size={13} className="text-zinc-300" />
              Workflows
            </NavLink>
            <NavLink to="/agents" className={navLinkClass}>
              <Bot size={13} className="text-zinc-300" />
              AI Agents
            </NavLink>
            <a
              href="#creators"
              className="px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium text-zinc-400 hover:text-white hover:bg-white/[0.04] transition-all tracking-tight select-none border border-transparent active:scale-95"
            >
              For Creators
            </a>
          </nav>

          {/* Right Actions & Auth Status */}
          <div className="flex items-center gap-2 sm:gap-3">
            {loading ? null : isAuthenticated ? (
              <div className="relative" ref={dropRef}>
                <button
                  onClick={() => setDropdownOpen((v) => !v)}
                  className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-white/10 bg-[#0D0D12] hover:bg-[#14141A] hover:border-white/20 active:scale-[0.97] transition-all cursor-pointer focus-visible:outline-none shadow-[0_1px_3px_rgba(0,0,0,0.4)]"
                  aria-expanded={dropdownOpen}
                >
                  <div className="w-6 h-6 rounded-full bg-zinc-800 border border-white/15 flex items-center justify-center text-xs font-semibold text-white">
                    {profile?.username?.[0]?.toUpperCase() ?? '?'}
                  </div>
                  <span className="text-xs font-medium text-zinc-200 hidden sm:block max-w-[120px] truncate tracking-tight">
                    {profile?.username}
                  </span>
                  {profile?.role === 'creator' && (
                    <Badge variant="brand" size="sm" className="hidden lg:inline-flex">Creator</Badge>
                  )}
                  {profile?.role === 'admin' && (
                    <Badge variant="default" size="sm" className="hidden lg:inline-flex">Admin</Badge>
                  )}
                  <ChevronDown
                    size={13}
                    className={clsx('text-zinc-400 transition-transform duration-150', dropdownOpen && 'rotate-180')}
                  />
                </button>

                {/* Dropdown Menu */}
                {dropdownOpen && (
                  <div className="absolute right-0 top-full mt-2 w-56 rounded-xl bg-[#0F0F14] border border-white/10 p-1.5 shadow-[0_20px_50px_-10px_rgba(0,0,0,0.9),0_0_0_1px_rgba(255,255,255,0.06)] backdrop-blur-2xl animate-dropdown-enter z-50">
                    <div className="px-3 py-2 border-b border-[#27272A] mb-1">
                      <p className="text-xs font-semibold text-white truncate tracking-tight">
                        {profile?.full_name || profile?.username}
                      </p>
                      <p className="text-[11px] text-zinc-500 truncate">
                        @{profile?.username} · <span className="capitalize text-zinc-400">{profile?.role}</span>
                      </p>
                    </div>

                    <Link
                      to="/dashboard"
                      className="flex items-center gap-2.5 px-3 py-2 text-xs sm:text-sm text-zinc-300 hover:text-white hover:bg-white/[0.06] rounded-lg transition-colors"
                      onClick={() => setDropdownOpen(false)}
                    >
                      <User size={14} className="text-zinc-400" />
                      <span>My Dashboard</span>
                    </Link>

                    {isCreator && (
                      <>
                        <Link
                          to="/creator/dashboard"
                          className="flex items-center gap-2.5 px-3 py-2 text-xs sm:text-sm text-zinc-300 hover:text-white hover:bg-white/[0.06] rounded-lg transition-colors"
                          onClick={() => setDropdownOpen(false)}
                        >
                          <LayoutDashboard size={14} className="text-zinc-400" />
                          <span>Creator Studio</span>
                        </Link>
                        <Link
                          to="/creator/agents"
                          className="flex items-center gap-2.5 px-3 py-2 text-xs sm:text-sm text-zinc-300 hover:text-white hover:bg-white/[0.06] rounded-lg transition-colors"
                          onClick={() => setDropdownOpen(false)}
                        >
                          <Bot size={14} className="text-zinc-400" />
                          <span>Agent Studio</span>
                        </Link>
                      </>
                    )}

                    {isAdmin && (
                      <Link
                        to="/admin"
                        className="flex items-center gap-2.5 px-3 py-2 text-xs sm:text-sm text-zinc-300 hover:text-white hover:bg-white/[0.06] rounded-lg transition-colors"
                        onClick={() => setDropdownOpen(false)}
                      >
                        <ShieldAlert size={14} className="text-zinc-400" />
                        <span>Admin Studio</span>
                      </Link>
                    )}

                    <Link
                      to="/workflows/history"
                      className="flex items-center gap-2.5 px-3 py-2 text-xs sm:text-sm text-zinc-300 hover:text-white hover:bg-white/[0.06] rounded-lg transition-colors"
                      onClick={() => setDropdownOpen(false)}
                    >
                      <GitBranch size={14} className="text-zinc-400" />
                      <span>Workflow History</span>
                    </Link>

                    <Link
                      to="/agents/history"
                      className="flex items-center gap-2.5 px-3 py-2 text-xs sm:text-sm text-zinc-300 hover:text-white hover:bg-white/[0.06] rounded-lg transition-colors"
                      onClick={() => setDropdownOpen(false)}
                    >
                      <Bot size={14} className="text-zinc-400" />
                      <span>Agent Runs</span>
                    </Link>

                    <div className="h-px my-1 bg-[#27272A]" />

                    <button
                      onClick={handleSignOut}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-xs sm:text-sm text-red-400 hover:text-red-300 hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer text-left"
                    >
                      <LogOut size={14} />
                      <span>Sign Out</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Link to="/login">
                  <Button variant="ghost" size="sm" className="hidden sm:inline-flex text-zinc-300">
                    Sign In
                  </Button>
                </Link>
                <Link to="/register">
                  <Button variant="primary" size="sm">
                    Get Started
                  </Button>
                </Link>
              </div>
            )}

            {/* Mobile Menu Hamburger */}
            <button
              className="md:hidden p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.06] border border-transparent hover:border-[#27272A] transition-colors cursor-pointer"
              onClick={() => setMobileOpen((v) => !v)}
              aria-label="Toggle navigation menu"
            >
              {mobileOpen ? <X size={19} /> : <Menu size={19} />}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="md:hidden border-t border-[#27272A] bg-black/95 backdrop-blur-2xl px-4 py-4 space-y-1.5 animate-in slide-in-from-top-2 duration-150">
          <NavLink
            to="/marketplace"
            className="flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm font-medium text-zinc-300 hover:text-white hover:bg-white/[0.06]"
            onClick={() => setMobileOpen(false)}
          >
            <Sparkles size={15} className="text-zinc-400" />
            Marketplace
          </NavLink>
          <NavLink
            to="/workflows"
            className="flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm font-medium text-zinc-300 hover:text-white hover:bg-white/[0.06]"
            onClick={() => setMobileOpen(false)}
          >
            <GitBranch size={15} className="text-zinc-400" />
            Workflows
          </NavLink>
          <NavLink
            to="/agents"
            className="flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm font-medium text-zinc-300 hover:text-white hover:bg-white/[0.06]"
            onClick={() => setMobileOpen(false)}
          >
            <Bot size={15} className="text-zinc-400" />
            AI Agents
          </NavLink>
          <a
            href="#creators"
            className="flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm font-medium text-zinc-300 hover:text-white hover:bg-white/[0.06]"
            onClick={() => setMobileOpen(false)}
          >
            <Sparkles size={15} className="text-zinc-400" />
            For Creators
          </a>

          <div className="h-px my-2 bg-[#27272A]" />

          {isAuthenticated ? (
            <>
              <NavLink
                to="/dashboard"
                className="flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm font-medium text-zinc-300 hover:text-white hover:bg-white/[0.06]"
                onClick={() => setMobileOpen(false)}
              >
                <User size={15} className="text-zinc-400" />
                Dashboard
              </NavLink>
              {isCreator && (
                <>
                  <NavLink
                    to="/creator/dashboard"
                    className="flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm font-medium text-zinc-300 hover:text-white hover:bg-white/[0.06]"
                    onClick={() => setMobileOpen(false)}
                  >
                    <LayoutDashboard size={15} className="text-zinc-400" />
                    Creator Studio
                  </NavLink>
                  <NavLink
                    to="/creator/agents"
                    className="flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm font-medium text-zinc-300 hover:text-white hover:bg-white/[0.06]"
                    onClick={() => setMobileOpen(false)}
                  >
                    <Bot size={15} className="text-zinc-400" />
                    Agent Studio
                  </NavLink>
                </>
              )}
              {isAdmin && (
                <NavLink
                  to="/admin"
                  className="flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm font-medium text-zinc-300 hover:text-white hover:bg-white/[0.06]"
                  onClick={() => setMobileOpen(false)}
                >
                  <ShieldAlert size={15} className="text-zinc-400" />
                  Admin Studio
                </NavLink>
              )}
              <NavLink
                to="/agents/history"
                className="flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm font-medium text-zinc-300 hover:text-white hover:bg-white/[0.06]"
                onClick={() => setMobileOpen(false)}
              >
                <Bot size={15} className="text-zinc-400" />
                Agent Runs
              </NavLink>
              <button
                onClick={() => {
                  setMobileOpen(false)
                  handleSignOut()
                }}
                className="w-full flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm font-medium text-red-400 hover:text-red-300 hover:bg-red-500/10 text-left cursor-pointer"
              >
                <LogOut size={15} />
                Sign Out
              </button>
            </>
          ) : (
            <div className="pt-2 flex flex-col gap-2">
              <Link to="/login" onClick={() => setMobileOpen(false)}>
                <Button variant="secondary" size="md" className="w-full">
                  Sign In
                </Button>
              </Link>
              <Link to="/register" onClick={() => setMobileOpen(false)}>
                <Button variant="primary" size="md" className="w-full">
                  Get Started
                </Button>
              </Link>
            </div>
          )}
        </div>
      )}
    </header>
  )
}
