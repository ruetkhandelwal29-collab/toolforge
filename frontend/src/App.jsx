import { Suspense, lazy } from 'react'
import { Routes, Route } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { AuthProvider } from './contexts/AuthContext'
import Navbar from './components/layout/Navbar'
import Footer from './components/layout/Footer'
import ProtectedRoute from './components/auth/ProtectedRoute'
import CreatorRoute from './components/auth/CreatorRoute'
import AdminRoute from './components/auth/AdminRoute'

// Route-based code splitting via React.lazy
const Landing = lazy(() => import('./pages/Landing'))
const Marketplace = lazy(() => import('./pages/Marketplace'))
const ToolDetail = lazy(() => import('./pages/ToolDetail'))
const Login = lazy(() => import('./pages/Login'))
const Register = lazy(() => import('./pages/Register'))
const CreatorDashboard = lazy(() => import('./pages/CreatorDashboard'))
const CreateTool = lazy(() => import('./pages/CreateTool'))
const EditTool = lazy(() => import('./pages/EditTool'))
const UserDashboard = lazy(() => import('./pages/UserDashboard'))
const NotFound = lazy(() => import('./pages/NotFound'))
const TermsOfService = lazy(() => import('./pages/TermsOfService'))
const PrivacyPolicy = lazy(() => import('./pages/PrivacyPolicy'))
const AdminDashboard = lazy(() => import('./pages/AdminDashboard'))
const WorkflowLibrary = lazy(() => import('./pages/WorkflowLibrary'))
const WorkflowEditor = lazy(() => import('./pages/WorkflowEditor'))
const WorkflowRunner = lazy(() => import('./pages/WorkflowRunner'))
const WorkflowHistory = lazy(() => import('./pages/WorkflowHistory'))
const WorkflowRunDetail = lazy(() => import('./pages/WorkflowRunDetail'))
const AgentMarketplace = lazy(() => import('./pages/AgentMarketplace'))
const AgentDetail = lazy(() => import('./pages/AgentDetail'))
const AgentStudio = lazy(() => import('./pages/AgentStudio'))
const AgentEditor = lazy(() => import('./pages/AgentEditor'))
const AgentRunner = lazy(() => import('./pages/AgentRunner'))
const AgentHistory = lazy(() => import('./pages/AgentHistory'))

function PageFallback() {
  return (
    <div className="min-h-screen bg-[#000000] flex items-center justify-center">
      <Loader2 className="animate-spin text-zinc-500" size={24} />
    </div>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <div className="flex flex-col min-h-screen w-full overflow-x-hidden bg-[#08080A] text-[#FAFAFA] relative">
        <Navbar />
        <main className="flex-1 w-full overflow-x-hidden relative z-10">
          <Suspense fallback={<PageFallback />}>
            <Routes>
              <Route path="/" element={<Landing />} />
              <Route path="/marketplace" element={<Marketplace />} />
              <Route path="/tools/:slug" element={<ToolDetail />} />
              <Route path="/tools/:slug/run" element={<ToolDetail initialRunnerOpen={true} />} />
              <Route path="/terms" element={<TermsOfService />} />
              <Route path="/privacy" element={<PrivacyPolicy />} />
              <Route path="/login" element={<Login />} />
              <Route path="/register" element={<Register />} />
              {/* Workflow routes */}
              <Route path="/workflows" element={<WorkflowLibrary />} />
              <Route path="/workflows/history" element={<WorkflowHistory />} />
              <Route path="/workflows/runs/:runId" element={<WorkflowRunDetail />} />
              <Route path="/workflows/:id/run" element={<WorkflowRunner />} />
              {/* Agent routes */}
              <Route path="/agents" element={<AgentMarketplace />} />
              <Route path="/agents/:id" element={<AgentDetail />} />
              <Route path="/agents/:id/run" element={<AgentRunner />} />
              <Route path="/agents/runs/:runId" element={<AgentRunner />} />
              <Route element={<ProtectedRoute />}>
                <Route path="/dashboard" element={<UserDashboard />} />
                <Route path="/workflows/new" element={<WorkflowEditor />} />
                <Route path="/workflows/:id/edit" element={<WorkflowEditor />} />
                <Route path="/agents/history" element={<AgentHistory />} />
              </Route>
              <Route element={<CreatorRoute />}>
                <Route path="/creator/dashboard" element={<CreatorDashboard />} />
                <Route path="/creator/tools/new" element={<CreateTool />} />
                <Route path="/creator/tools/:id/edit" element={<EditTool />} />
                <Route path="/creator/agents" element={<AgentStudio />} />
                <Route path="/creator/agents/new" element={<AgentEditor />} />
                <Route path="/creator/agents/:id/edit" element={<AgentEditor />} />
              </Route>
              <Route element={<AdminRoute />}>
                <Route path="/admin" element={<AdminDashboard />} />
              </Route>
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </main>
        <Footer />
      </div>
    </AuthProvider>
  )
}
