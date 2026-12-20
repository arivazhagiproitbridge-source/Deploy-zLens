import { useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Check, Code2, Copy, ExternalLink, Pencil, Plus, Trash2 } from 'lucide-react'
import { API_URL } from '@/lib/supabase'
import { api } from '@/lib/http'
import { useSite } from '@/context/SiteContext'
import { PageHeader } from '@/components/layout/AppLayout'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge, Dialog, Skeleton } from '@/components/ui/misc'
import { Field, Input, Select, Switch, Textarea } from '@/components/ui/form'
import { EmptyState, ErrorState } from '@/components/states'
import { ago } from '@/lib/utils'
import type { Website } from '@/lib/types'

export function snippetFor(w: Pick<Website, 'public_key'>) {
  // tracker.js is served by the FastAPI backend and sends its events back to the same server
  return `<script\n  src="${API_URL}/tracker.js"\n  data-site-key="${w.public_key}"\n  async>\n</script>`
}
export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false)
  async function copy() {
    try { await navigator.clipboard.writeText(text) } catch {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove()
    }
    setDone(true); toast.success('Copied to clipboard'); setTimeout(() => setDone(false), 1800)
  }
  return <Button size="sm" variant="outline" onClick={copy}>{done ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}{label}</Button>
}

const timezones: string[] = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? ['UTC']
const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

function hostFromUrl(url: string) {
  try { const u = new URL(url); return u.host.toLowerCase().replace(/^www\./, '') } catch { return '' }
}

function WebsiteForm({ initial, onDone }: { initial?: Website; onDone: (w?: Website) => void }) {
  const qc = useQueryClient()
  const [f, setF] = useState({
    name: initial?.name ?? '', url: initial?.url ?? 'https://', description: initial?.description ?? '', timezone: initial?.timezone ?? browserTz,
    allowed_domain: initial?.allowed_domain ?? '',
  })
  const [domainTouched, setDomainTouched] = useState(Boolean(initial))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const save = useMutation({
    mutationFn: () => {
      const row = { ...f, description: f.description.trim() || null, name: f.name.trim(), url: f.url.trim(), allowed_domain: f.allowed_domain.trim().toLowerCase() }
      return initial ? api<Website>(`/api/websites/${initial.id}`, { method: 'PUT', body: row }) : api<Website>('/api/websites', { method: 'POST', body: row })
    },
    onSuccess: (w) => { void qc.invalidateQueries({ queryKey: ['websites'] }); toast.success(initial ? 'Website updated' : 'Website added'); onDone(w) },
    onError: (e: Error) => toast.error(e.message),
  })
  function submit(e: FormEvent) {
    e.preventDefault()
    const er: Record<string, string> = {}
    if (!f.name.trim()) er.name = 'Give the website a name'
    if (!/^https?:\/\/[^\s/]+/i.test(f.url)) er.url = 'Enter a full URL, e.g. https://example.com'
    if (!/^[a-z0-9.-]+(:[0-9]{1,5})?$/i.test(f.allowed_domain.trim())) er.allowed_domain = 'Use a hostname like example.com (or localhost:5500)'
    setErrors(er); if (Object.keys(er).length) return
    save.mutate()
  }
  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      <Field label="Website name" error={errors.name}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="My blog" maxLength={100} /></Field>
      <Field label="Website URL" error={errors.url}>
        <Input value={f.url} onChange={(e) => { const url = e.target.value; setF({ ...f, url, allowed_domain: domainTouched ? f.allowed_domain : hostFromUrl(url) }) }} placeholder="https://example.com" />
      </Field>
      <Field label="Allowed domain" error={errors.allowed_domain} hint="Events are accepted only from this domain (and its subdomains). Use host:port for local testing, e.g. localhost:5500.">
        <Input value={f.allowed_domain} onChange={(e) => { setDomainTouched(true); setF({ ...f, allowed_domain: e.target.value }) }} placeholder="example.com" />
      </Field>
      <Field label="Timezone" hint="Used for 'Today', daily charts and reports.">
        <Select value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })}>{timezones.map((t) => <option key={t}>{t}</option>)}</Select>
      </Field>
      <Field label="Description (optional)"><Textarea rows={2} value={f.description} maxLength={500} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      <div className="flex justify-end gap-2 pt-1"><Button type="button" variant="outline" onClick={() => onDone()}>Cancel</Button><Button disabled={save.isPending}>{initial ? 'Save changes' : 'Add website'}</Button></div>
    </form>
  )
}

export function InstallDialog({ site, onClose }: { site: Website | null; onClose: () => void }) {
  if (!site) return null
  const snippet = snippetFor(site)
  return (
    <Dialog open onClose={onClose} title={`Install tracking on ${site.name}`} wide>
      <div className="space-y-3 text-sm">
        <p>Paste this snippet just before the closing <code>&lt;/head&gt;</code> tag of every page you want to track (or in your site template).</p>
        <pre className="overflow-x-auto rounded-md bg-muted p-3 text-xs leading-relaxed"><code>{snippet}</code></pre>
        <div className="flex items-center justify-between"><CopyButton text={snippet} label="Copy snippet" />
          <span className="text-xs text-muted-foreground">{site.last_event_at ? <>Last event received {ago(site.last_event_at)}</> : 'No events received yet – open your site after installing.'}</span></div>
        <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
          <li>The <b>site key</b> is public and only identifies this website. It is safe in HTML. No secret keys are ever included.</li>
          <li>Events are only accepted from <b>{site.allowed_domain}</b> (change it in Edit if your domain differs).</li>
          <li>Track custom events with <code>window.zLens.track("button_clicked", {'{'} button_name: "Register Now" {'}'})</code>.</li>
        </ul>
      </div>
    </Dialog>
  )
}

export default function Websites() {
  const { websites, websitesLoading, websitesError, refetchWebsites, setSelectedId } = useSite()
  const qc = useQueryClient()
  const [editing, setEditing] = useState<Website | 'new' | null>(null)
  const [installing, setInstalling] = useState<Website | null>(null)
  const [deleting, setDeleting] = useState<Website | null>(null)
  const toggle = useMutation({
    mutationFn: (w: Website) => api<Website>(`/api/websites/${w.id}`, { method: 'PUT', body: { tracking_enabled: !w.tracking_enabled } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['websites'] }) }, onError: (e: Error) => toast.error(e.message),
  })
  const del = useMutation({
    mutationFn: (w: Website) => api<void>(`/api/websites/${w.id}`, { method: 'DELETE' }),
    onSuccess: () => { void qc.invalidateQueries(); toast.success('Website and its data deleted'); setDeleting(null) }, onError: (e: Error) => toast.error(e.message),
  })

  return (
    <>
      <PageHeader title="Websites" subtitle="Register sites and install the tracker" actions={<Button onClick={() => setEditing('new')}><Plus className="h-4 w-4" />Add website</Button>} />
      {websitesLoading ? <Skeleton className="h-40" /> : websitesError ? <Card><ErrorState error={websitesError} retry={refetchWebsites} /></Card> : websites.length === 0 ? (
        <Card><CardContent><EmptyState title="No websites yet" hint="Add a website to get your unique tracking snippet." action={<Button size="sm" onClick={() => setEditing('new')}><Plus className="h-4 w-4" />Add website</Button>} /></CardContent></Card>
      ) : (
        <div className="grid gap-3">
          {websites.map((w) => {
            const receiving = w.last_event_at && Date.now() - new Date(w.last_event_at).getTime() < 7 * 86400000
            return (
              <Card key={w.id}><CardContent className="flex flex-wrap items-center gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button className="truncate text-base font-semibold hover:text-primary" onClick={() => setSelectedId(w.id)} title="Select this website">{w.name}</button>
                    {!w.tracking_enabled ? <Badge tone="warning">Tracking paused</Badge> : w.last_event_at ? <Badge tone="success">Installed · {receiving ? 'receiving data' : 'no recent data'}</Badge> : <Badge>Waiting for first event</Badge>}
                  </div>
                  <a href={w.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">{w.url}<ExternalLink className="h-3 w-3" /></a>
                  <p className="mt-1 text-xs text-muted-foreground">Created {new Date(w.created_at).toLocaleDateString()} · Last event {w.last_event_at ? ago(w.last_event_at) : 'never'} · {w.timezone} · domain {w.allowed_domain}</p>
                </div>
                <div className="flex items-center gap-1">
                  <label className="mr-2 flex items-center gap-2 text-xs text-muted-foreground">Tracking<Switch label={`Tracking for ${w.name}`} checked={w.tracking_enabled} onChange={() => toggle.mutate(w)} /></label>
                  <Button size="sm" variant="outline" onClick={() => setInstalling(w)}><Code2 className="h-3.5 w-3.5" />Snippet</Button>
                  <Button size="icon" variant="ghost" aria-label={`Edit ${w.name}`} onClick={() => setEditing(w)}><Pencil className="h-4 w-4" /></Button>
                  <Button size="icon" variant="ghost" aria-label={`Delete ${w.name}`} onClick={() => setDeleting(w)}><Trash2 className="h-4 w-4 text-destructive" /></Button>
                </div>
              </CardContent></Card>
            )
          })}
        </div>
      )}
      <Dialog open={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? 'Add a website' : 'Edit website'}>
        {editing !== null && <WebsiteForm initial={editing === 'new' ? undefined : editing} onDone={(w) => { setEditing(null); if (w && editing === 'new') { setSelectedId(w.id); setInstalling(w) } }} />}
      </Dialog>
      <InstallDialog site={installing} onClose={() => setInstalling(null)} />
      <Dialog open={!!deleting} onClose={() => setDeleting(null)} title="Delete website?">
        <p className="text-sm">This permanently deletes <b>{deleting?.name}</b> and ALL of its collected visitors, sessions, events and funnels. This cannot be undone.</p>
        <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={() => setDeleting(null)}>Cancel</Button><Button variant="destructive" disabled={del.isPending} onClick={() => deleting && del.mutate(deleting)}>Delete permanently</Button></div>
      </Dialog>
    </>
  )
}
