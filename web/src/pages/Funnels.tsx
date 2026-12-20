import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ArrowDown, Pencil, Plus, Trash2, X } from 'lucide-react'
import { useSite } from '@/context/SiteContext'
import { PageHeader } from '@/components/layout/AppLayout'
import { useFunnelResult, useEventsSummary } from '@/lib/api'
import { previousRange } from '@/lib/dates'
import { api } from '@/lib/http'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Async, EmptyState, NoWebsite, SelectSiteHint } from '@/components/states'
import { Button } from '@/components/ui/button'
import { Dialog, Skeleton } from '@/components/ui/misc'
import { Field, Input, Select } from '@/components/ui/form'
import { fmtNumber } from '@/lib/utils'
import type { Funnel, FunnelResultRow, FunnelStep } from '@/lib/types'

const pct = (a: number, b: number) => (b ? (a / b) * 100 : 0)

function FunnelBars({ rows, compare }: { rows: FunnelResultRow[]; compare?: FunnelResultRow[] }) {
  const first = rows[0]?.visitors ?? 0
  return (
    <div className="space-y-1">
      {rows.map((r, i) => {
        const prev = i === 0 ? r.visitors : rows[i - 1].visitors
        const drop = i === 0 ? 0 : pct(prev - r.visitors, prev)
        const cmp = compare?.[i]
        return (
          <div key={r.step_position}>
            {i > 0 && <div className="flex items-center gap-1 py-0.5 pl-3 text-xs text-muted-foreground"><ArrowDown className="h-3 w-3" />{pct(r.visitors, prev).toFixed(1)}% continue · <span className={drop > 50 ? 'font-medium text-destructive' : ''}>{drop.toFixed(1)}% drop-off</span></div>}
            <div className="rounded-md bg-muted p-1">
              <div className="flex items-center justify-between rounded px-3 py-2 text-sm text-primary-foreground" style={{ width: `${Math.max(6, pct(r.visitors, first))}%`, background: 'hsl(var(--primary))', minWidth: '9rem' }}>
                <span className="truncate font-medium">{r.step_position}. {r.label}</span><span className="ml-2 tabular-nums">{fmtNumber(r.visitors)}</span>
              </div>
              <div className="px-2 pb-0.5 pt-1 text-xs text-muted-foreground">{pct(r.visitors, first).toFixed(1)}% of step 1 · {r.step_type === 'event' ? `event “${r.match_value}”` : `page ${r.match_value}`}
                {cmp && <> · previous period: {fmtNumber(cmp.visitors)} ({pct(cmp.visitors, compare![0].visitors).toFixed(1)}%)</>}</div>
            </div>
          </div>
        )
      })}
    </div>
  )
}

function FunnelEditor({ siteId, initial, onClose }: { siteId: string; initial?: Funnel; onClose: () => void }) {
  const qc = useQueryClient()
  const { scope } = useSite()
  const known = useEventsSummary({ ...scope, site: siteId })
  const [name, setName] = useState(initial?.name ?? '')
  const [steps, setSteps] = useState<FunnelStep[]>(initial?.funnel_steps.slice().sort((a, b) => a.position - b.position) ?? [
    { position: 1, label: 'Landing page', step_type: 'pageview', match_value: '/' }, { position: 2, label: '', step_type: 'event', match_value: '' },
  ])
  const [err, setErr] = useState<string>()
  const set = (i: number, patch: Partial<FunnelStep>) => setSteps(steps.map((s, j) => (j === i ? { ...s, ...patch } : s)))
  const save = useMutation({
    mutationFn: () => {
      // The API saves the steps with positions 1..N (the SQL funnel function relies on that).
      const body = { website_id: siteId, name: name.trim(), steps: steps.map((s) => ({ label: s.label.trim() || s.match_value.trim(), step_type: s.step_type, match_value: s.match_value.trim() })) }
      return initial ? api<Funnel>(`/api/funnels/${initial.id}`, { method: 'PUT', body }) : api<Funnel>('/api/funnels', { method: 'POST', body })
    },
    onSuccess: () => { toast.success('Funnel saved'); void qc.invalidateQueries({ queryKey: ['funnels'] }); void qc.invalidateQueries({ queryKey: ['funnelresult'] }); onClose() }, onError: (e: Error) => toast.error(e.message),
  })
  function submit() {
    if (!name.trim()) return setErr('Give the funnel a name')
    if (steps.length < 2) return setErr('A funnel needs at least 2 steps')
    if (steps.some((s) => !s.match_value.trim())) return setErr('Every step needs a page path or event name')
    if (steps.some((s) => s.step_type === 'event' && !/^[a-zA-Z0-9_.:-]{1,64}$/.test(s.match_value.trim()))) return setErr('Event names may only use letters, numbers and _ . : -')
    setErr(undefined); save.mutate()
  }
  return (
    <div className="space-y-3">
      <Field label="Funnel name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Signup funnel" maxLength={100} /></Field>
      <div className="space-y-2">
        {steps.map((s, i) => (
          <div key={i} className="grid grid-cols-[1.5rem_7rem_1fr_1fr_2rem] items-center gap-2">
            <span className="text-xs text-muted-foreground">{i + 1}</span>
            <Select aria-label={`Step ${i + 1} type`} value={s.step_type} onChange={(e) => set(i, { step_type: e.target.value as FunnelStep['step_type'], match_value: '' })}><option value="pageview">Page view</option><option value="event">Custom event</option></Select>
            <Input aria-label={`Step ${i + 1} match`} list={s.step_type === 'event' ? 'known-events' : undefined} value={s.match_value} onChange={(e) => set(i, { match_value: e.target.value })} placeholder={s.step_type === 'event' ? 'signup_click' : '/courses  (use * as wildcard)'} />
            <Input aria-label={`Step ${i + 1} label`} value={s.label} onChange={(e) => set(i, { label: e.target.value })} placeholder="Label (optional)" />
            <Button size="icon" variant="ghost" aria-label="Remove step" disabled={steps.length <= 2} onClick={() => setSteps(steps.filter((_, j) => j !== i))}><X className="h-4 w-4" /></Button>
          </div>))}
      </div>
      <datalist id="known-events">{known.data?.map((e) => <option key={e.event_name} value={e.event_name} />)}</datalist>
      <Button type="button" size="sm" variant="outline" disabled={steps.length >= 8} onClick={() => setSteps([...steps, { position: steps.length + 1, label: '', step_type: 'event', match_value: '' }])}><Plus className="h-3.5 w-3.5" />Add step</Button>
      {err && <p className="text-xs text-destructive">{err}</p>}
      <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={save.isPending} onClick={submit}>Save funnel</Button></div>
    </div>
  )
}

export default function Funnels() {
  const { websites, site, range } = useSite()
  const qc = useQueryClient()
  const list = useQuery({
    queryKey: ['funnels', site?.id], enabled: !!site,
    queryFn: () => api<Funnel[]>('/api/funnels', { params: { website_id: site!.id } }),
  })
  const [selId, setSelId] = useState<string | null>(null)
  const [editing, setEditing] = useState<Funnel | 'new' | null>(null)
  const [compare, setCompare] = useState(false)
  const active = list.data?.find((f) => f.id === selId) ?? list.data?.[0] ?? null
  const cur = useFunnelResult(active?.id ?? null, range)
  const prev = useFunnelResult(compare ? active?.id ?? null : null, previousRange(range))
  const del = useMutation({
    mutationFn: (id: string) => api<void>(`/api/funnels/${id}`, { method: 'DELETE' }),
    onSuccess: () => { toast.success('Funnel deleted'); setSelId(null); void qc.invalidateQueries({ queryKey: ['funnels'] }) },
  })
  if (!websites.length) return <><PageHeader title="Funnels" /><NoWebsite /></>
  if (!site) return <><PageHeader title="Funnels" /><SelectSiteHint what="Funnels" /></>
  return (
    <>
      <PageHeader title="Conversion Funnels" subtitle="How many visitors complete each step in order" actions={<Button onClick={() => setEditing('new')}><Plus className="h-4 w-4" />New funnel</Button>} />
      <Async q={list} skeleton={<Skeleton className="h-48" />} empty={<Card><CardContent><EmptyState title="No funnels yet" hint="Example: Landing page → Signup click → Registration completed." action={<Button size="sm" onClick={() => setEditing('new')}>Create funnel</Button>} /></CardContent></Card>}>
        {(funnels) => (
          <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
            <Card><CardContent className="space-y-1 p-2">{funnels.map((f) => (
              <button key={f.id} onClick={() => setSelId(f.id)} className={`w-full rounded-md px-3 py-2 text-left text-sm hover:bg-muted ${active?.id === f.id ? 'bg-primary/10 text-primary' : ''}`}>
                <div className="font-medium">{f.name}</div><div className="text-xs text-muted-foreground">{f.funnel_steps.length} steps</div></button>))}</CardContent></Card>
            {active && (
              <Card className="min-w-0"><CardHeader><CardTitle>{active.name}</CardTitle>
                <div className="flex items-center gap-2"><label className="flex items-center gap-1.5 text-xs text-muted-foreground"><input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} />Compare with previous period</label>
                  <Button size="icon" variant="ghost" aria-label="Edit funnel" onClick={() => setEditing(active)}><Pencil className="h-4 w-4" /></Button>
                  <Button size="icon" variant="ghost" aria-label="Delete funnel" onClick={() => confirm(`Delete funnel “${active.name}”?`) && del.mutate(active.id)}><Trash2 className="h-4 w-4 text-destructive" /></Button></div></CardHeader>
                <CardContent>
                  <Async q={cur} skeleton={<Skeleton className="h-48" />}>{(rows) => (rows[0]?.visitors ?? 0) === 0
                    ? <EmptyState title="No visitors entered this funnel in the selected period" hint="Step 1 must happen first. Check the page path / event name, or widen the date range." />
                    : <FunnelBars rows={rows} compare={compare ? prev.data : undefined} />}</Async>
                  <details className="mt-4 text-xs text-muted-foreground"><summary className="cursor-pointer font-medium">How is this calculated?</summary>
                    <p className="mt-1">A visitor counts for step N if, within the selected dates, they did step 1, and then later did step 2, …, up to step N (in that order, not necessarily in one session). Each step uses the visitor’s first matching event after the previous step. Visitors are identified by the anonymous visitor ID. Page steps match the page path (<code>/courses*</code> matches everything under /courses); event steps match the custom event name. Drop-off = share lost since the previous step.</p></details>
                </CardContent></Card>
            )}
          </div>)}
      </Async>
      <Dialog wide open={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? 'New funnel' : 'Edit funnel'}>
        {editing !== null && <FunnelEditor siteId={site.id} initial={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      </Dialog>
    </>
  )
}
