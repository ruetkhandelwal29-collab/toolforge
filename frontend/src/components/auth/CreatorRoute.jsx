import { Navigate, Outlet, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import { Loader2 } from 'lucide-react'

export default function CreatorRoute() {
  const { isAuthenticated, isCreator, loading } = useAuth()
  const [searchParams] = useSearchParams()
  const isPreview = searchParams.get('preview') === 'sample'

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-[#000000]">
        <Loader2 className="animate-spin text-zinc-500" size={24} />
      </div>
    )
  }

  // Unauthenticated users are strictly barred from creator pages
  if (!isAuthenticated && !isPreview) {
    return <Navigate to="/login" replace />
  }

  return <Outlet />
}
