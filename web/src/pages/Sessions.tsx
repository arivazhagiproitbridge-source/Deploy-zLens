import { Fragment, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useSite } from '@/context/SiteContext'
import { PageHeader } from '@/components/layout/AppLayout'
import { usePaged } from '@/hooks/usePaged'
import { api } from '@/lib/http'
import { scopeParams } from '@/lib/api'
import { Card, CardContent } from '@/components/ui/card'
import { Async, NoWebsite } from '@/components/states'
import { Pager } from '@/components/Pager'
import { Badge } from '@/components/ui/misc'
import { ago, countryName, fmtDuration, label } from '@/lib/utils'
import type { EventRow, Paged, SessionRow } from '@/lib/types'

function Timeline({ sessionId }: { sessionId: string }) {
  const q = useQuery({
    queryKey: ['session-events', sessionId],
    queryFn: () => api<EventRow[]>(`/api/analytics/sessions/${sessionId}/events`),
  })
  return (
    <Async q={q}>{(rows) => (
      <ol className="space-y-1 text-xs">
        {rows.map((e) => (
          <li key={e.id} className="flex gap-3"><span className="w-20 shrink-0 tabular-nums text-muted-foreground">{new Date(e.created_at).toLocaleTimeString()}</span>
            <Badge tone={e.event_type === 'custom' ? 'primary' : 'default'}>{e.event_type === 'custom' ? e.event_name : e.event_type}</Badge>
            <span className="truncate">{e.page_path}{e.scroll_depth ? ` · ${e.scroll_depth}%` : ''}{e.element_selector ? ` · ${e.element_selector}` : ''}{e.props ? ` · ${JSON.stringify(e.props)}` : ''}</span></li>
        ))}
      </ol>
    )}</Async>
  )
}

export default function Sessions() {
  const { scope, websites, range } = useSite()
  const [page, setPage] = useState(0)
  const [open, setOpen] = useState<string | null>(null)
  const q = usePaged<SessionRow>(['sessions', scope.site, range.from.getTime(), range.to.getTime()], 25, page, async () => api<Paged<SessionRow>>('/api/analytics/sessions', { params: { ...scopeParams(scope), page, page_size: 25 } }))
  if (!websites.length) return <><PageHeader title="Sessions" /><NoWebsite /></>
  return (
    <>
      <PageHeader title="Sessions" subtitle="Each visit; a session ends after 30 minutes of inactivity" />
      <Card><CardContent className="overflow-x-auto p-0">
        <Async q={q} isEmpty={(d) => d.rows.length === 0}>{(d) => (<>
          <table className="w-full text-sm"><thead className="bg-muted/50 text-left text-xs text-muted-foreground"><tr><th className="w-8" /><th className="py-2 font-medium">Started</th><th className="font-medium">Duration</th><th className="text-right font-medium">Pages</th><th className="pl-4 font-medium">Entry → exit</th><th className="font-medium">Source</th><th className="font-medium">Device</th><th className="pr-4 font-medium">Country</th></tr></thead>
            <tbody>{d.rows.map((s) => (
              <Fragment key={s.id}>
                <tr className="cursor-pointer border-t border-border hover:bg-muted/40" onClick={() => setOpen(open === s.id ? null : s.id)}>
                  <td className="pl-3">{open === s.id ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</td>
                  <td className="whitespace-nowrap py-2 text-xs">{ago(s.started_at)}</td>
                  <td>{fmtDuration((new Date(s.last_activity_at).getTime() - new Date(s.started_at).getTime()) / 1000)}</td>
                  <td className="text-right tabular-nums">{s.page_count}{s.page_count <= 1 && <span className="ml-1 text-xs text-muted-foreground">(bounce)</span>}</td>
                  <td className="max-w-[16rem] truncate pl-4" title={`${s.entry_path} → ${s.exit_path}`}>{s.entry_path} → {s.exit_path}</td>
                  <td>{label(s.traffic_source)}{s.referrer_domain ? ` · ${s.referrer_domain}` : ''}</td><td>{label(s.device_category ?? '–')} · {s.browser}</td><td className="pr-4">{countryName(s.country ?? 'Unknown')}</td></tr>
                {open === s.id && <tr className="bg-muted/30"><td /><td colSpan={7} className="py-3 pr-4"><Timeline sessionId={s.id} /></td></tr>}
              </Fragment>))}</tbody></table>
          <Pager page={page} setPage={setPage} count={d.count} pageSize={25} />
        </>)}</Async>
      </CardContent></Card>
    </>
  )
}
