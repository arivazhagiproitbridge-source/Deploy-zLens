import { useEffect, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useAuth } from '@/context/AuthContext'
import { useTheme } from '@/context/ThemeContext'
import { api } from '@/lib/http'
import { PageHeader } from '@/components/layout/AppLayout'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Field, Input, Switch } from '@/components/ui/form'

export default function SettingsPage() {
  const { user, updatePassword } = useAuth()
  const { dark, toggle } = useTheme()
  const qc = useQueryClient()
  const profile = useQuery({
    queryKey: ['profile', user?.id], enabled: !!user,
    queryFn: () => api<{ full_name: string | null; email: string | null; created_at: string | null }>('/api/auth/me'),
  })
  const [name, setName] = useState('')
  useEffect(() => { if (profile.data) setName(profile.data.full_name ?? '') }, [profile.data])
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)

  async function saveProfile(e: FormEvent) {
    e.preventDefault(); setBusy(true)
    try { await api('/api/auth/me', { method: 'PUT', body: { full_name: name.trim() } }); toast.success('Profile saved'); void qc.invalidateQueries({ queryKey: ['profile'] }) }
    catch (err) { toast.error(err instanceof Error ? err.message : 'Could not save') }
    setBusy(false)
  }
  async function changePw(e: FormEvent) {
    e.preventDefault()
    if (pw.length < 8) return toast.error('Use at least 8 characters')
    try { await updatePassword(pw); setPw(''); toast.success('Password changed') } catch (err) { toast.error(err instanceof Error ? err.message : 'Failed') }
  }
  return (
    <>
      <PageHeader title="Settings" subtitle="Your profile and preferences" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card><CardHeader><CardTitle>Profile</CardTitle></CardHeader><CardContent>
          <form onSubmit={saveProfile} className="space-y-3">
            <Field label="Email"><Input value={user?.email ?? ''} disabled /></Field>
            <Field label="Full name"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} /></Field>
            <p className="text-xs text-muted-foreground">Member since {profile.data?.created_at ? new Date(profile.data.created_at).toLocaleDateString() : '…'}</p>
            <Button disabled={busy}>Save profile</Button>
          </form></CardContent></Card>
        <Card><CardHeader><CardTitle>Change password</CardTitle></CardHeader><CardContent>
          <form onSubmit={changePw} className="space-y-3"><Field label="New password" hint="At least 8 characters"><Input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field><Button variant="outline">Update password</Button></form></CardContent></Card>
        <Card><CardHeader><CardTitle>Appearance</CardTitle></CardHeader><CardContent>
          <div className="flex items-center justify-between"><span className="text-sm">Dark mode</span><Switch label="Dark mode" checked={dark} onChange={toggle} /></div></CardContent></Card>
        <Card><CardHeader><CardTitle>Privacy &amp; data</CardTitle></CardHeader><CardContent className="space-y-2 text-xs text-muted-foreground">
          <p>zLens stores a random visitor ID (no fingerprinting), page/device info and the visitor’s country. IP addresses are used to look up the country and are <b>not stored</b>.</p>
          <p>The tracker never reads what visitors type into forms, and every dashboard request is checked against your login, so you can only ever see your own websites.</p></CardContent></Card>
      </div>
    </>
  )
}
