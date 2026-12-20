import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Plus, Trash2 } from 'lucide-react'
import { useSite } from '@/context/SiteContext'
import { PageHeader } from '@/components/layout/AppLayout'
import { useEventsSummary, useEventTrend } from '@/lib/api'
import { api } from '@/lib/http'
import { scopeParams } from '@/lib/api'
import { ChartCard, SeriesChart } from '@/components/charts'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Async, EmptyState, NoWebsite } from '@/components/states'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/form'
import { ago, fmtNumber } from '@/lib/utils'
import type { EventDefinition, EventRow } from '@/lib/types'

function Rules() {
  const { site } = useSite()
  const qc = useQueryClient()
  const defs = useQuery({
    queryKey: ['event-defs', site?.id], enabled: !!site,
    queryFn: () => api<EventDefinition[]>('/api/events/definitions', { params: { website_id: site!.id } }),
  })
  const [f, setF] = useState({ name: '', click_selector: '', description: '' })
  const [err, setErr] = useState<Record<string, string>>({})
  const add = useMutation({
    mutationFn: () => api('/api/events/definitions', { method: 'POST', body: { website_id: site!.id, name: f.name.trim(), click_selector: f.click_selector.trim() || null, description: f.description.trim() || null } }),
    onSuccess: () => { toast.success('Event definition saved'); setF({ name: '', click_selector: '', description: '' }); void qc.invalidateQueries({ queryKey: ['event-defs'] }) }, onError: (e: Error) => toast.error(e.message),
  })
  const del = useMutation({
    mutationFn: (id: string) => api<void>(`/api/events/definitions/${id}`, { method: 'DELETE' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['event-defs'] }),
  })
  if (!site) return null
  function submit(e: FormEvent) {
    e.preventDefault(); const er: Record<string, string> = {}
    if (!/^[a-zA-Z0-9_.:-]{1,64}$/.test(f.name.trim())) er.name = 'Letters, numbers, _ . : - (max 64)'
    if (f.click_selector) { try { document.querySelector(f.click_selector) } catch { er.click_selector = 'Not a valid CSS selector' } }
    setErr(er); if (!Object.keys(er).length) add.mutate()
  }
  return (
    <Card><CardHeader><CardTitle>Event tracking rules</CardTitle></CardHeader><CardContent className="space-y-3">
      <p className="text-xs text-muted-foreground">Define an event name and (optionally) a CSS selector – the tracker then records that event whenever a visitor clicks a matching element, with no code changes on your site. You can also send events from code with <code>window.zLens.track("name", {'{'}…{'}'})</code>. Form field contents are never captured.</p>
      <form onSubmit={submit} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]" noValidate>
        <Field label="Event name" error={err.name}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="signup_click" /></Field>
        <Field label="Click selector (optional)" error={err.click_selector}><Input value={f.click_selector} onChange={(e) => setF({ ...f, click_selector: e.target.value })} placeholder="#signup-cta, .buy-button" /></Field>
        <div className="flex items-end"><Button disabled={add.isPending}><Plus className="h-4 w-4" />Add</Button></div>
      </form>
      <Async q={defs} skeleton={<div className="h-10" />} empty={<p className="text-xs text-muted-foreground">No rules yet.</p>}>
        {(rows) => <ul className="divide-y divide-border text-sm">{rows.map((d) => <li key={d.id} className="flex items-center justify-between py-1.5"><span><b>{d.name}</b> <span className="text-xs text-muted-foreground">{d.click_selector ? `on click of ${d.click_selector}` : 'sent from code'}</span></span>
          <Button size="icon" variant="ghost" aria-label={`Delete ${d.name}`} onClick={() => del.mutate(d.id)}><Trash2 className="h-4 w-4 text-destructive" /></Button></li>)}</ul>}
      </Async>
    </CardContent></Card>
  )
}

function Details({ name }: { name: string }) {
  const { scope, range } = useSite()
  const q = useQuery({
    queryKey: ['event-details', name, scope.site, range.from.getTime(), range.to.getTime()],
    queryFn: () => api<EventRow[]>('/api/events/occurrences', { params: { ...scopeParams(scope), name } }),
  })
  return (
    <Async q={q}>{(rows) => <table className="w-full text-sm"><thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1 font-medium">When</th><th className="font-medium">Page</th><th className="font-medium">Properties</th></tr></thead>
      <tbody>{rows.map((e) => <tr key={e.id} className="border-t border-border"><td className="whitespace-nowrap py-1.5 text-xs text-muted-foreground">{ago(e.created_at)}</td><td className="max-w-[12rem] truncate">{e.page_path}</td><td className="font-mono text-xs">{e.props ? JSON.stringify(e.props) : '–'}</td></tr>)}</tbody></table>}</Async>
  )
}

export default function Events() {
  const { scope, websites, range, site } = useSite()
  const sum = useEventsSummary(scope)
  const [sel, setSel] = useState<string | null>(null)
  const active = sel && sum.data?.some((e) => e.event_name === sel) ? sel : sum.data?.[0]?.event_name ?? null
  const trend = useEventTrend(scope, active)
  if (!websites.length) return <><PageHeader title="Events" /><NoWebsite /></>
  return (
    <>
      <PageHeader title="Custom Events" subtitle="Button clicks, form submissions and anything else you track" />
      <Card><CardContent className="overflow-x-auto p-0">
        <Async q={sum} empty={<EmptyState title="No custom events in this period" hint='Call window.zLens.track("button_clicked") on your site, or add a click rule below.' />}>
          {(rows) => <table className="w-full text-sm"><thead className="bg-muted/50 text-left text-xs text-muted-foreground"><tr><th className="px-4 py-2 font-medium">Event</th><th className="text-right font-medium">Count</th><th className="text-right font-medium">Unique visitors</th><th className="px-4 text-right font-medium">Last seen</th></tr></thead>
            <tbody>{rows.map((e) => <tr key={e.event_name} onClick={() => setSel(e.event_name)} className={`cursor-pointer border-t border-border hover:bg-muted/40 ${e.event_name === active ? 'bg-primary/5' : ''}`}>
              <td className="px-4 py-2 font-medium">{e.event_name}</td><td className="text-right tabular-nums">{fmtNumber(e.event_count)}</td><td className="text-right tabular-nums">{fmtNumber(e.unique_visitors)}</td><td className="px-4 text-right text-xs text-muted-foreground">{ago(e.last_seen)}</td></tr>)}</tbody></table>}
        </Async>
      </CardContent></Card>
      {active && (
        <div className="grid gap-4 lg:grid-cols-2">
          <ChartCard title={`Trend: ${active}`}><SeriesChart q={{ ...trend, data: trend.data?.map((t) => ({ bucket: t.bucket, event_count: t.event_count, visitors: 0, page_views: 0, sessions: 0, new_visitors: 0, returning_visitors: 0 })) }} dataKey="event_count" bucket={range.bucket} /></ChartCard>
          <ChartCard title="Latest occurrences"><Details name={active} /></ChartCard>
        </div>
      )}
      {site ? <Rules /> : <p className="text-xs text-muted-foreground">Select a single website to manage event tracking rules.</p>}
    </>
  )
}
