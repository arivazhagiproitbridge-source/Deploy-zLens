import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import { useAuth } from '@/context/AuthContext'
import { isConfigured } from '@/lib/supabase'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Field, Input } from '@/components/ui/form'
import { Logo } from '@/components/layout/AppLayout'

function Shell({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="grid min-h-screen place-items-center bg-gradient-to-br from-primary/10 via-background to-background p-4">
      <div className="w-full max-w-sm space-y-4">
        <div className="flex justify-center"><Logo /></div>
        <Card><CardContent className="space-y-4 p-6">
          <div><h1 className="text-lg font-semibold">{title}</h1><p className="text-sm text-muted-foreground">{subtitle}</p></div>
          {!isConfigured && <p className="rounded-md bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-400">Supabase is not configured. Copy <code>web/.env.example</code> to <code>web/.env.local</code> and fill in your project URL and anon key (see README).</p>}
          {children}
        </CardContent></Card>
      </div>
    </div>
  )
}
const emailOk = (v: string) => /^\S+@\S+\.\S+$/.test(v)

export function LoginPage() {
  const { signIn, user } = useAuth()
  const navigate = useNavigate()
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({})
  if (user) return <Navigate to="/" replace />
  async function submit(e: FormEvent) {
    e.preventDefault()
    const er = { email: emailOk(email) ? undefined : 'Enter a valid email', password: password ? undefined : 'Enter your password' }
    setErrors(er); if (er.email || er.password) return
    setBusy(true)
    try { await signIn(email, password); toast.success('Welcome back'); navigate('/') }
    catch (err) { toast.error(err instanceof Error ? err.message : 'Login failed') } finally { setBusy(false) }
  }
  return (
    <Shell title="Sign in to zLens" subtitle="One dashboard for all your websites">
      <form onSubmit={submit} className="space-y-3" noValidate>
        <Field label="Email" error={errors.email}><Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Password" error={errors.password}><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <Button className="w-full" disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Sign in</Button>
      </form>
      <div className="flex justify-between text-xs"><Link className="text-primary hover:underline" to="/forgot-password">Forgot password?</Link><Link className="text-primary hover:underline" to="/register">Create account</Link></div>
    </Shell>
  )
}

export function RegisterPage() {
  const { signUp, user } = useAuth()
  const navigate = useNavigate()
  const [f, setF] = useState({ name: '', email: '', password: '' }); const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<Record<string, string | undefined>>({})
  if (user) return <Navigate to="/" replace />
  async function submit(e: FormEvent) {
    e.preventDefault()
    const er = {
      name: f.name.trim() ? undefined : 'Enter your name', email: emailOk(f.email) ? undefined : 'Enter a valid email',
      password: f.password.length >= 8 ? undefined : 'Use at least 8 characters',
    }
    setErrors(er); if (Object.values(er).some(Boolean)) return
    setBusy(true)
    try {
      const { needsConfirmation } = await signUp(f.email, f.password, f.name.trim())
      if (needsConfirmation) { toast.success('Account created. Check your email to confirm, then sign in.'); navigate('/login') }
      else { toast.success('Account created'); navigate('/') }
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Registration failed') } finally { setBusy(false) }
  }
  return (
    <Shell title="Create your account" subtitle="Free to start. Add as many websites as you like.">
      <form onSubmit={submit} className="space-y-3" noValidate>
        <Field label="Full name" error={errors.name}><Input autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Email" error={errors.email}><Input type="email" autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Password" error={errors.password} hint="At least 8 characters"><Input type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
        <Button className="w-full" disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Create account</Button>
      </form>
      <p className="text-xs">Already registered? <Link className="text-primary hover:underline" to="/login">Sign in</Link></p>
    </Shell>
  )
}

export function ForgotPasswordPage() {
  const { requestReset } = useAuth()
  const [email, setEmail] = useState(''); const [busy, setBusy] = useState(false); const [sent, setSent] = useState(false); const [error, setError] = useState<string>()
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!emailOk(email)) return setError('Enter a valid email')
    setError(undefined); setBusy(true)
    try { await requestReset(email); setSent(true); toast.success('Reset link sent') }
    catch (err) { toast.error(err instanceof Error ? err.message : 'Could not send reset email') } finally { setBusy(false) }
  }
  return (
    <Shell title="Forgot your password?" subtitle="We will email you a reset link.">
      {sent ? <p className="text-sm">If an account exists for <b>{email}</b>, a reset link is on its way.</p> : (
        <form onSubmit={submit} className="space-y-3" noValidate>
          <Field label="Email" error={error}><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Button className="w-full" disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Send reset link</Button>
        </form>
      )}
      <Link className="text-xs text-primary hover:underline" to="/login">Back to sign in</Link>
    </Shell>
  )
}

export function ResetPasswordPage() {
  // The email link signs the user in temporarily (Supabase detects the token in the URL); then they choose a new password.
  const { updatePassword, user, loading } = useAuth()
  const navigate = useNavigate()
  const [pw, setPw] = useState(''); const [pw2, setPw2] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState<string>()
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (pw.length < 8) return setError('Use at least 8 characters')
    if (pw !== pw2) return setError('Passwords do not match')
    setError(undefined); setBusy(true)
    try { await updatePassword(pw); toast.success('Password updated'); navigate('/') }
    catch (err) { toast.error(err instanceof Error ? err.message : 'Could not update password') } finally { setBusy(false) }
  }
  return (
    <Shell title="Choose a new password" subtitle="Enter a new password for your account.">
      {!loading && !user ? <p className="text-sm">This reset link is invalid or expired. <Link className="text-primary hover:underline" to="/forgot-password">Request a new one</Link>.</p> : (
        <form onSubmit={submit} className="space-y-3" noValidate>
          <Field label="New password" error={error}><Input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
          <Field label="Confirm password"><Input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
          <Button className="w-full" disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Update password</Button>
        </form>
      )}
    </Shell>
  )
}
