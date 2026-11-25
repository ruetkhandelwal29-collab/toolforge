import { Link } from 'react-router-dom'
import { FileText, ArrowLeft, AlertTriangle, Coins, Sparkles } from 'lucide-react'

export default function TermsOfService() {
  const lastUpdated = 'October 25, 2026'

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-10">
      {/* Header */}
      <div className="space-y-4 border-b border-white/8 pb-8">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-400 hover:text-white transition-colors"
        >
          <ArrowLeft size={14} /> Back to Platform
        </Link>
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-brand-600/20 border border-brand-500/30 flex items-center justify-center text-brand-400">
            <FileText size={20} />
          </div>
          <div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">Terms of Service</h1>
            <p className="text-xs text-gray-400 mt-0.5">Last updated: {lastUpdated} &bull; Beta Version 1.0</p>
          </div>
        </div>
      </div>

      {/* Beta Notice Alert */}
      <div className="card p-5 border-amber-500/30 bg-amber-950/20 flex items-start gap-3.5">
        <AlertTriangle size={20} className="text-amber-400 shrink-0 mt-0.5" />
        <div className="space-y-1 text-xs sm:text-sm text-gray-300">
          <p className="font-semibold text-amber-200">Public Beta &amp; Platform Availability</p>
          <p>
            ToolForge is currently operating in an active beta release. Platform features, AI tool outputs, and autonomous agent executions are subject to continuous refinement. By participating in the beta, you acknowledge and agree to the operational constraints detailed below.
          </p>
        </div>
      </div>

      {/* Terms Content */}
      <div className="space-y-8 text-sm text-gray-300 leading-relaxed">
        {/* 1. Acceptance */}
        <section className="space-y-3">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <span className="text-brand-400">1.</span> Acceptance of Terms
          </h2>
          <p>
            By creating an account, accessing, or using ToolForge (&ldquo;Platform&rdquo;, &ldquo;we&rdquo;, &ldquo;us&rdquo;, or &ldquo;our&rdquo;), you agree to be bound by these Terms of Service (&ldquo;Terms&rdquo;) and our Privacy Policy. If you do not agree to these Terms, you may not access or use the Platform.
          </p>
        </section>

        {/* 2. Platform Description */}
        <section className="space-y-3">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <span className="text-brand-400">2.</span> Description of the Platform
          </h2>
          <p>
            ToolForge provides a marketplace and execution environment for AI-powered tools, multi-step workflows, and autonomous agents. The Platform enables creators to design and publish AI applications and enables users to discover, configure, and execute those applications against input goals.
          </p>
        </section>

        {/* 3. Internal Credits Ledger Disclosures */}
        <section className="space-y-3 card p-6 border-brand-500/20 bg-brand-950/10">
          <h2 className="text-lg font-bold text-white flex items-center gap-2 text-brand-300">
            <Coins size={18} className="text-brand-400" />
            <span>3. Virtual Credits System &amp; Financial Disclosures</span>
          </h2>
          <div className="space-y-2.5 text-xs sm:text-sm">
            <p>
              ToolForge operates an <strong>internal virtual credits ledger</strong> for allocating and tracking platform resource consumption (e.g. tool and agent execution budgets). You expressly acknowledge and understand:
            </p>
            <ul className="list-disc pl-5 space-y-1.5 text-gray-300">
              <li>
                <strong>No Cash Value:</strong> ToolForge Credits are non-transferable, virtual platform units. They have no legal tender status, possess no monetary value, and cannot be redeemed, sold, or converted into fiat currency or cryptocurrency.
              </li>
              <li>
                <strong>Non-Refundable:</strong> Credits granted, allocated during beta trials, or acquired on the Platform are non-refundable and are strictly intended for executing tools and agents on the Platform.
              </li>
              <li>
                <strong>No Creator Cash Payouts:</strong> In the current beta release, creator monetization, fiat earnings withdrawals, and creator cash payouts are disabled and not implemented. Revenue share models and payout capabilities are subject to future commercial release phases.
              </li>
              <li>
                <strong>Deductions &amp; Refunds:</strong> Credits are deducted upon execution dispatch. If a tool or workflow step encounters an unhandled runtime failure, the platform&rsquo;s internal ledger attempts an automated credit refund to the user&rsquo;s internal balance.
              </li>
            </ul>
          </div>
        </section>

        {/* 4. AI Output Disclaimer */}
        <section className="space-y-3 card p-6 border-white/8 bg-surface-800/40">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <Sparkles size={18} className="text-amber-400" />
            <span>4. Generative AI Disclaimers &amp; User Liability</span>
          </h2>
          <div className="space-y-2.5 text-xs sm:text-sm">
            <p>
              All tool outputs, workflow step results, and autonomous agent planning decisions are generated utilizing large language models and generative AI systems (including Google Gemini):
            </p>
            <ul className="list-disc pl-5 space-y-1.5 text-gray-300">
              <li>
                <strong>No Warranty of Accuracy:</strong> Generative AI models may produce inaccurate, biased, offensive, or hallucinated outputs. We make no representations or warranties regarding the reliability, correctness, or completeness of any AI-generated response.
              </li>
              <li>
                <strong>Independent Verification Required:</strong> You are solely responsible for reviewing, evaluating, and verifying all generated code, text, analysis, and recommendations before applying them in any personal, commercial, legal, or production environment.
              </li>
              <li>
                <strong>Autonomous Actions:</strong> Autonomous agents make step-by-step decisions according to creator prompts and user input goals. You acknowledge that autonomous executions may exhaust allotted credit budgets or hit configured maximum step limits without guaranteeing a specific goal outcome.
              </li>
            </ul>
          </div>
        </section>

        {/* 5. Creator Guidelines & Moderation */}
        <section className="space-y-3">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <span className="text-brand-400">5.</span> Creator Applications &amp; Moderation
          </h2>
          <p>
            Users wishing to publish tools or agents must apply for creator privileges through the Creator Application process and receive formal administrative approval.
          </p>
          <ul className="list-disc pl-5 space-y-1 text-xs sm:text-sm">
            <li>All tools and agents submitted for public marketplace listing are subject to administrative moderation and security review.</li>
            <li>We reserve the unilateral right to approve, reject, unpublish, or delete any tool or agent that violates security standards, attempts prompt injection, performs malicious activities, or infringes intellectual property.</li>
            <li>Creators may not approve their own submissions; moderation is strictly enforced by independent platform administrators.</li>
          </ul>
        </section>

        {/* 6. Prohibited Activities */}
        <section className="space-y-3">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <span className="text-brand-400">6.</span> Prohibited Activities
          </h2>
          <p>You agree not to engage in any of the following activities on the Platform:</p>
          <ul className="list-disc pl-5 space-y-1 text-xs sm:text-sm">
            <li>Attempting to bypass role-based access controls, security middlewares, or execution rate limiters.</li>
            <li>Crafting malicious agent capabilities or tool prompts intended to extract backend environment variables, API keys, or database credentials.</li>
            <li>Reverse-engineering the platform architecture, scraping proprietary system prompts, or exploiting in-process execution workers.</li>
            <li>Using the Platform to generate illegal material, malware, harassment, deceptive content, or unauthorized financial/medical advice.</li>
          </ul>
        </section>

        {/* 7. Limitation of Liability */}
        <section className="space-y-3">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <span className="text-brand-400">7.</span> Limitation of Liability
          </h2>
          <p className="text-xs sm:text-sm text-gray-400">
            TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, TOOLFORGE AND ITS AFFILIATES, OFFICERS, AND EMPLOYEES SHALL NOT BE LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, OR PUNITIVE DAMAGES, INCLUDING BUT NOT LIMITED TO LOSS OF PROFITS, DATA, USE, OR GOODWILL, RESULTING FROM (A) YOUR USE OF OR INABILITY TO USE THE PLATFORM; (B) ANY AI-GENERATED CONTENT OR DECISIONS; OR (C) UNAUTHORIZED ACCESS OR ALTERATION OF YOUR TRANSMISSIONS OR DATA.
          </p>
        </section>

        {/* 8. Modifications & Contact */}
        <section className="space-y-3 border-t border-white/8 pt-6">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <span className="text-brand-400">8.</span> Modifications &amp; Inquiries
          </h2>
          <p>
            We reserve the right to modify these Terms at any time. Continued use of the Platform after revisions become effective constitutes your acceptance of the updated Terms.
          </p>
          <p className="text-xs text-gray-400">
            For legal inquiries or questions regarding these Terms, contact our legal and support team at{' '}
            <span className="text-brand-400 font-mono">support@toolforge.dev</span>.
          </p>
        </section>
      </div>
    </div>
  )
}
