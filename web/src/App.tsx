import { Navigate, Route, Routes } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { useAuth } from '@/context/AuthContext'
import { SiteProvider } from '@/context/SiteContext'
import { AppLayout } from '@/components/layout/AppLayout'
import { ForgotPasswordPage, LoginPage, RegisterPage, ResetPasswordPage } from '@/pages/Auth'
import Overview from '@/pages/Overview'
import Websites from '@/pages/Websites'
import Traffic from '@/pages/Traffic'
import PagesScreens from '@/pages/PagesScreens'
import Visitors from '@/pages/Visitors'
import Sessions from '@/pages/Sessions'
import Heatmaps from '@/pages/Heatmaps'
import ScrollAnalytics from '@/pages/ScrollAnalytics'
import Events from '@/pages/Events'
import Funnels from '@/pages/Funnels'
import Insights from '@/pages/Insights'
import SettingsPage from '@/pages/Settings'

/** Redirects to /login unless signed in. Wraps every dashboard route. */
function Protected() {
  const { user, loading } = useAuth()
  if (loading) return <div className="grid min-h-screen place-items-center"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
  if (!user) return <Navigate to="/login" replace />
  return <SiteProvider><AppLayout /></SiteProvider>
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route element={<Protected />}>
        <Route index element={<Overview />} />
        <Route path="websites" element={<Websites />} />
        <Route path="traffic" element={<Traffic />} />
        <Route path="pages" element={<PagesScreens />} />
        <Route path="visitors" element={<Visitors />} />
        <Route path="sessions" element={<Sessions />} />
        <Route path="heatmaps" element={<Heatmaps />} />
        <Route path="scroll" element={<ScrollAnalytics />} />
        <Route path="events" element={<Events />} />
        <Route path="funnels" element={<Funnels />} />
        <Route path="insights" element={<Insights />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
