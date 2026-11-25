import { Link } from 'react-router-dom'
import ToolForgeLogo from '../common/ToolForgeLogo'

export default function Footer() {
  return (
    <footer className="border-t border-[#27272A] bg-black mt-auto text-zinc-400">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 lg:py-16">
        <div className="grid grid-cols-1 md:grid-cols-5 gap-8 lg:gap-12">
          {/* Brand Info */}
          <div className="md:col-span-2 space-y-4">
            <Link to="/" className="group inline-flex items-center gap-2.5">
              <ToolForgeLogo size={26} />
              <span className="font-semibold text-base tracking-tight text-white group-hover:text-zinc-200 transition-colors">
                ToolForge
              </span>
            </Link>
            <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed max-w-sm tracking-tight">
              The premier marketplace and execution engine for autonomous AI agents, multi-step workflows, and enterprise-grade generative AI tools.
            </p>

            {/* Live Operational Status Indicator */}
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-[#090909] border border-[#27272A] text-[11px] text-zinc-400">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
              </span>
              <span>All Systems Operational</span>
            </div>
          </div>

          {/* Platform Links */}
          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
              Platform
            </p>
            <ul className="space-y-2 text-xs sm:text-sm">
              <li>
                <Link to="/marketplace" className="text-zinc-400 hover:text-white transition-colors">
                  Marketplace
                </Link>
              </li>
              <li>
                <Link to="/workflows" className="text-zinc-400 hover:text-white transition-colors">
                  Workflows
                </Link>
              </li>
              <li>
                <Link to="/agents" className="text-zinc-400 hover:text-white transition-colors">
                  AI Agents
                </Link>
              </li>
              <li>
                <Link to="/creator/dashboard" className="text-zinc-400 hover:text-white transition-colors">
                  Creator Studio
                </Link>
              </li>
            </ul>
          </div>

          {/* Account */}
          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
              Account
            </p>
            <ul className="space-y-2 text-xs sm:text-sm">
              <li>
                <Link to="/dashboard" className="text-zinc-400 hover:text-white transition-colors">
                  Dashboard
                </Link>
              </li>
              <li>
                <Link to="/login" className="text-zinc-400 hover:text-white transition-colors">
                  Sign In
                </Link>
              </li>
              <li>
                <Link to="/register" className="text-zinc-400 hover:text-white transition-colors">
                  Create Account
                </Link>
              </li>
            </ul>
          </div>

          {/* Legal */}
          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
              Legal
            </p>
            <ul className="space-y-2 text-xs sm:text-sm">
              <li>
                <Link to="/privacy" className="text-zinc-400 hover:text-white transition-colors">
                  Privacy Policy
                </Link>
              </li>
              <li>
                <Link to="/terms" className="text-zinc-400 hover:text-white transition-colors">
                  Terms of Service
                </Link>
              </li>
            </ul>
          </div>
        </div>

        {/* Bottom Hairline & Metadata */}
        <div className="border-t border-[#27272A] mt-12 pt-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-zinc-500">
          <p>© {new Date().getFullYear()} ToolForge Inc. All rights reserved.</p>
          <p className="flex items-center gap-1.5 text-zinc-500">
            <span>Powered by</span>
            <span className="text-zinc-400 font-medium">Google Gemini</span>
            <span>&amp;</span>
            <span className="text-zinc-400 font-medium">PostgreSQL</span>
          </p>
        </div>
      </div>
    </footer>
  )
}
