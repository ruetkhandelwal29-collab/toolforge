import { Link } from 'react-router-dom'
import { Shield, ArrowLeft, Lock, Database, Eye, Server } from 'lucide-react'

export default function PrivacyPolicy() {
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
            <Shield size={20} />
          </div>
          <div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">Privacy Policy</h1>
            <p className="text-xs text-gray-400 mt-0.5">Last updated: {lastUpdated} &bull; Version 1.0</p>
          </div>
        </div>
      </div>

      {/* Overview Card */}
      <div className="card p-6 border-white/8 bg-surface-800/40 space-y-2">
        <h2 className="text-base font-semibold text-white flex items-center gap-2">
          <Lock size={16} className="text-brand-400" />
          <span>Our Commitment to Privacy</span>
        </h2>
        <p className="text-xs sm:text-sm text-gray-300 leading-relaxed">
          At ToolForge, we believe in privacy by design. This Privacy Policy outlines what information we collect when you use our platform, how it is processed by our backend and integrated artificial intelligence providers, and how we protect your personal and operational data.
        </p>
      </div>

      {/* Main Content */}
      <div className="space-y-8 text-sm text-gray-300 leading-relaxed">
        {/* 1. Information Collected */}
        <section className="space-y-3">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <Database size={18} className="text-brand-400" />
            <span>1. Information We Collect</span>
          </h2>
          <div className="space-y-2.5 text-xs sm:text-sm">
            <p>We collect and store information strictly necessary to provide the marketplace and execution services:</p>
            <ul className="list-disc pl-5 space-y-1.5 text-gray-300">
              <li>
                <strong>Account Credentials:</strong> Email address, chosen username, display name, and authentication tokens managed securely via Supabase Auth. We do not store plaintext passwords.
              </li>
              <li>
                <strong>Creator Content:</strong> Tool configurations, input parameter schemas, workflow steps, agent definitions, and system prompts submitted by creators.
              </li>
              <li>
                <strong>Execution Data &amp; History:</strong> User inputs submitted to tools, workflow variables, autonomous agent goals, generated execution steps, and resulting text or data outputs.
              </li>
              <li>
                <strong>Billing &amp; Ledger Records:</strong> Transaction logs of internal credit grants, debits, holds, and refunds associated with user profiles.
              </li>
              <li>
                <strong>Technical Telemetry:</strong> Anonymized HTTP request logs, client IP addresses for rate-limiting, and error diagnostics correlated via unique request IDs.
              </li>
            </ul>
          </div>
        </section>

        {/* 2. Third-Party AI Model Processing */}
        <section className="space-y-3 card p-6 border-brand-500/20 bg-brand-950/10">
          <h2 className="text-lg font-bold text-white flex items-center gap-2 text-brand-300">
            <Server size={18} className="text-brand-400" />
            <span>2. AI Inference &amp; Third-Party Processing (Google Gemini)</span>
          </h2>
          <div className="space-y-2.5 text-xs sm:text-sm text-gray-300">
            <p>
              ToolForge executes generative AI workloads via authorized external AI model APIs, predominantly <strong>Google Gemini</strong>:
            </p>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Data Transmission:</strong> When you execute a tool, workflow, or agent, your input parameters, relevant step history, and system instructions are transmitted via encrypted HTTPS to Google&rsquo;s Gemini API endpoints.
              </li>
              <li>
                <strong>No Model Training on API Data:</strong> According to standard enterprise API data processing terms with AI providers, user prompts and completions sent via paid commercial APIs are not utilized to train foundational public models.
              </li>
              <li>
                <strong>Confidentiality:</strong> We enforce strict backend-only API key isolation. Your browser never contacts AI model providers directly and never receives proprietary API keys or secrets.
              </li>
            </ul>
          </div>
        </section>

        {/* 3. How We Use Information */}
        <section className="space-y-3">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <Eye size={18} className="text-brand-400" />
            <span>3. How We Use Your Information</span>
          </h2>
          <ul className="list-disc pl-5 space-y-1 text-xs sm:text-sm">
            <li>To dispatch and execute tools, workflows, and autonomous agents in real time.</li>
            <li>To accurately compute credit balances and maintain transactional integrity on the credit ledger.</li>
            <li>To enforce platform safety, prevent abuse, detect automated scraping, and conduct moderation reviews.</li>
            <li>To provide execution history, allowing you to review past results, tokens consumed, and performance metrics.</li>
          </ul>
        </section>

        {/* 4. Security & Data Protection */}
        <section className="space-y-3">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <Lock size={18} className="text-brand-400" />
            <span>4. Security &amp; Data Safeguards</span>
          </h2>
          <p className="text-xs sm:text-sm">
            We implement defense-in-depth security measures to protect your data:
          </p>
          <ul className="list-disc pl-5 space-y-1 text-xs sm:text-sm">
            <li><strong>Transport Security:</strong> All client-to-server and server-to-provider communications are encrypted using TLS/HTTPS.</li>
            <li><strong>Access Boundaries:</strong> PostgreSQL role-based permissions and Row Level Security conventions prevent cross-user data exposure.</li>
            <li><strong>Log Redaction:</strong> Our server-side error handlers and loggers automatically scrub authorization tokens, passwords, and connection strings from operational logs.</li>
            <li><strong>Isolated Keys:</strong> AI provider secrets, database connection strings, and service role keys reside strictly in secured server environments and are never bundled into client-side code.</li>
          </ul>
        </section>

        {/* 5. User Rights & Data Subject Requests */}
        <section className="space-y-3">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <span className="text-brand-400">5.</span> Your Rights &amp; Choices
          </h2>
          <p className="text-xs sm:text-sm">
            Depending on your jurisdiction, you possess specific rights regarding your personal information:
          </p>
          <ul className="list-disc pl-5 space-y-1 text-xs sm:text-sm">
            <li><strong>Access &amp; Export:</strong> You can inspect your profile information, created tools, and execution history directly in your user dashboard.</li>
            <li><strong>Deletion:</strong> You may request the permanent deletion of your account, created tools, and historical run logs.</li>
            <li><strong>Opt-Out:</strong> You may cease using the platform at any time, which terminates all further processing of your inputs.</li>
          </ul>
        </section>

        {/* 6. Contact Information */}
        <section className="space-y-3 border-t border-white/8 pt-6">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <span className="text-brand-400">6.</span> Contact Our Privacy Officer
          </h2>
          <p className="text-xs text-gray-400">
            For questions, data access requests, or privacy concerns, please contact our team at{' '}
            <span className="text-brand-400 font-mono">privacy@toolforge.dev</span>.
          </p>
        </section>
      </div>
    </div>
  )
}
