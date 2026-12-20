import { useMemo, useState } from 'react'
import { useSite } from '@/context/SiteContext'
import { PageHeader } from '@/components/layout/AppLayout'
import { useScroll } from '@/lib/api'
import { ChartCard, SimpleBars } from '@/components/charts'
import { Card, CardContent } from '@/components/ui/card'
import { Async, NoWebsite } from '@/components/states'
import { Badge, Segmented, Skeleton } from '@/components/ui/misc'
import { fmtNumber } from '@/lib/utils'
import type { ScrollRow } from '@/lib/types'

const pct = (a: number, b: number) => (b ? (a / b) * 100 : 0)
const EARLY_MIN_VIEWS = 3

export default function ScrollAnalytics() {
  const { scope, websites } = useSite()
  const [device, setDevice] = useState<'all' | 'desktop' | 'mobile' | 'tablet'>('all')
  const q = useScroll(scope, device === 'all' ? null : device)
  const overall = useMemo(() => {
    const rows: ScrollRow[] = q.data ?? []
    const v = rows.reduce((a, r) => a + r.page_views, 0)
    const sum = (k: keyof ScrollRow) => rows.reduce((a, r) => a + (r[k] as number), 0)
    return [25, 50, 75, 100].map((m) => ({ milestone: `${m}%`, visitors: Math.round(pct(sum(`reached_${m}` as keyof ScrollRow), v) * 10) / 10 }))
  }, [q.data])
  if (!websites.length) return <><PageHeader title="Scroll Analytics" /><NoWebsite /></>
  return (
    <>
      <PageHeader title="Scroll Analytics" subtitle="How far visitors scroll (share of page views reaching each milestone)"
        actions={<Segmented value={device} onChange={setDevice} options={[{ value: 'all', label: 'All' }, { value: 'desktop', label: 'Desktop' }, { value: 'mobile', label: 'Mobile' }, { value: 'tablet', label: 'Tablet' }]} />} />
      <ChartCard title="Scroll depth – all pages">
        <Async q={q} skeleton={<Skeleton className="h-[220px]" />}>{() => <SimpleBars data={overall} xKey="milestone" yKey="visitors" unit="%" />}</Async>
      </ChartCard>
      <Card><CardContent className="overflow-x-auto p-0">
        <Async q={q}>{(rows) => (
          <table className="w-full text-sm"><thead className="bg-muted/50 text-left text-xs text-muted-foreground"><tr><th className="px-4 py-2 font-medium">Page</th><th className="text-right font-medium">Views</th><th className="text-right font-medium">25%</th><th className="text-right font-medium">50%</th><th className="text-right font-medium">75%</th><th className="text-right font-medium">100%</th><th className="px-4 font-medium" /></tr></thead>
            <tbody>{rows.map((r) => {
              const early = r.page_views >= EARLY_MIN_VIEWS && pct(r.reached_50, r.page_views) < 40
              return <tr key={r.page_path} className="border-t border-border"><td className="max-w-xs truncate px-4 py-2">{r.page_path}</td><td className="text-right tabular-nums">{fmtNumber(r.page_views)}</td>
                {[r.reached_25, r.reached_50, r.reached_75, r.reached_100].map((x, i) => <td key={i} className="text-right tabular-nums">{pct(x, r.page_views).toFixed(0)}%</td>)}
                <td className="px-4 text-right">{early && <Badge tone="warning">Visitors leave early</Badge>}</td></tr>
            })}</tbody></table>
        )}</Async>
      </CardContent></Card>
      <p className="text-xs text-muted-foreground">Each milestone fires once per page view. Pages that fit on one screen count as 100% scrolled. “Leave early” = fewer than 40% of page views (min. {EARLY_MIN_VIEWS}) reach 50%.</p>
    </>
  )
}
