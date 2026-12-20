import { useSite } from '@/context/SiteContext'
import { PageHeader } from '@/components/layout/AppLayout'
import { useTopPages } from '@/lib/api'
import { Card, CardContent } from '@/components/ui/card'
import { Async, NoWebsite } from '@/components/states'
import { fmtDuration, fmtNumber } from '@/lib/utils'

export default function PagesScreens() {
  const { scope, websites } = useSite()
  const q = useTopPages(scope, 100)
  if (!websites.length) return <><PageHeader title="Pages & Screens" /><NoWebsite /></>
  return (
    <>
      <PageHeader title="Pages & Screens" subtitle="Page views, time on page, entries and exits" />
      <Card><CardContent className="overflow-x-auto p-0">
        <Async q={q}>{(rows) => (
          <table className="w-full text-sm"><thead className="bg-muted/50 text-left text-xs text-muted-foreground"><tr><th className="px-4 py-2 font-medium">Page</th><th className="px-2 text-right font-medium">Views</th><th className="px-2 text-right font-medium">Unique visitors</th><th className="px-2 text-right font-medium">Avg. time on page</th><th className="px-2 text-right font-medium">Entries</th><th className="px-4 text-right font-medium">Exits</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.page_path} className="border-t border-border"><td className="max-w-sm px-4 py-2"><div className="truncate font-medium" title={r.page_path}>{r.page_path}</div><div className="truncate text-xs text-muted-foreground">{r.page_title}</div></td>
                <td className="px-2 text-right tabular-nums">{fmtNumber(r.page_views)}</td><td className="px-2 text-right tabular-nums">{fmtNumber(r.unique_visitors)}</td><td className="px-2 text-right tabular-nums">{fmtDuration(r.avg_time_seconds)}</td>
                <td className="px-2 text-right tabular-nums">{fmtNumber(r.entries)}</td><td className="px-4 text-right tabular-nums">{fmtNumber(r.exits)}</td></tr>))}</tbody></table>
        )}</Async>
      </CardContent></Card>
      <p className="text-xs text-muted-foreground">Time on page counts only the time the tab was visible. Entries/exits are the first/last page of each session.</p>
    </>
  )
}
