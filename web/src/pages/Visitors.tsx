import { useState } from 'react'
import { useSite } from '@/context/SiteContext'
import { PageHeader } from '@/components/layout/AppLayout'
import { usePaged } from '@/hooks/usePaged'
import { api } from '@/lib/http'
import { scopeParams } from '@/lib/api'
import { Card, CardContent } from '@/components/ui/card'
import { Async, NoWebsite } from '@/components/states'
import { Pager } from '@/components/Pager'
import { Badge } from '@/components/ui/misc'
import { ago, countryName, label } from '@/lib/utils'
import type { Paged, VisitorRow } from '@/lib/types'

export default function Visitors() {
  const { scope, websites, range } = useSite()
  const [page, setPage] = useState(0)
  const q = usePaged<VisitorRow>(['visitors', scope.site, range.from.getTime(), range.to.getTime()], 25, page, async () => api<Paged<VisitorRow>>('/api/analytics/visitors', { params: { ...scopeParams(scope), page, page_size: 25 } }))
  if (!websites.length) return <><PageHeader title="Visitors" /><NoWebsite /></>
  return (
    <>
      <PageHeader title="Visitors" subtitle="Anonymous visitors active in this period" />
      <Card><CardContent className="overflow-x-auto p-0">
        <Async q={q} isEmpty={(d) => d.rows.length === 0}>{(d) => (<>
          <table className="w-full text-sm"><thead className="bg-muted/50 text-left text-xs text-muted-foreground"><tr><th className="px-4 py-2 font-medium">Visitor</th><th className="font-medium">Type</th><th className="font-medium">Device</th><th className="font-medium">Country</th><th className="text-right font-medium">Sessions</th><th className="font-medium">First seen</th><th className="px-4 font-medium">Last seen</th></tr></thead>
            <tbody>{d.rows.map((v) => (
              <tr key={v.id} className="border-t border-border"><td className="px-4 py-2 font-mono text-xs">{v.visitor_key.slice(0, 10)}…</td>
                <td>{v.session_count > 1 || new Date(v.first_seen_at) < range.from ? <Badge tone="primary">Returning</Badge> : <Badge>New</Badge>}</td>
                <td>{label(v.device_category ?? '–')} · {v.browser} · {v.os}</td><td>{countryName(v.country ?? 'Unknown')}</td><td className="text-right tabular-nums">{v.session_count}</td>
                <td className="whitespace-nowrap text-xs text-muted-foreground">{ago(v.first_seen_at)}</td><td className="whitespace-nowrap px-4 text-xs text-muted-foreground">{ago(v.last_seen_at)}</td></tr>))}</tbody></table>
          <Pager page={page} setPage={setPage} count={d.count} pageSize={25} />
        </>)}</Async>
      </CardContent></Card>
      <p className="text-xs text-muted-foreground">Visitor IDs are random values stored in the browser (no fingerprinting, no names or emails). Clearing browser storage creates a new visitor.</p>
    </>
  )
}
