import { Activity, Globe2, Smartphone } from 'lucide-react'
import { useSite } from '@/context/SiteContext'
import { PageHeader } from '@/components/layout/AppLayout'
import { useRealtime } from '@/lib/api'
import { StatCard, ChartCard, TimeChart, COLORS } from '@/components/charts'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Async, EmptyState, NoWebsite } from '@/components/states'
import { Skeleton, Badge } from '@/components/ui/misc'
import { ago, countryName, label } from '@/lib/utils'

export default function Realtime() {
  const { scope, websites } = useSite()
  const q = useRealtime(scope.site)
  if (!websites.length) return <><PageHeader title="Real-time" /><NoWebsite /></>
  const d = q.data
  const series = (d?.per_minute ?? []).map((p) => ({ bucket: p.minute.replace(' ', 'T').slice(0, 19), count: p.count }))
  return (
    <>
      <PageHeader title="Real-time" subtitle="Updates every 5 seconds while this tab is open" actions={<Badge tone="success"><span className="mr-1.5 h-1.5 w-1.5 animate-pulse rounded-full bg-success" />Live</Badge>} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard title="Active visitors" loading={q.isLoading} value={String(d?.active_visitors ?? '–')} hint={`last ${d?.window_minutes ?? 5} min`} icon={<Activity className="h-4 w-4" />} />
        <StatCard title="Active sessions" loading={q.isLoading} value={String(d?.active_sessions ?? '–')} hint="≈ approximate" />
        <StatCard title="Top device" loading={q.isLoading} value={d?.devices[0] ? label(d.devices[0].label) : '–'} icon={<Smartphone className="h-4 w-4" />} />
        <StatCard title="Top source" loading={q.isLoading} value={d?.sources[0] ? label(d.sources[0].label) : '–'} icon={<Globe2 className="h-4 w-4" />} />
      </div>
      <p className="text-xs text-muted-foreground">“Active” = a page view, click, scroll or heartbeat in the last 5 minutes. Heartbeats are sent every 20 s while the tab is visible and the visitor has interacted in the last 5 min, so counts are approximate.</p>
      <div className="grid gap-4 lg:grid-cols-3">
        <ChartCard title="Page views per minute (last 30 min)" className="lg:col-span-2">
          <Async q={q} skeleton={<Skeleton className="h-[200px]" />}>{() => series.length ? <TimeChart data={series} dataKey="count" bucket="hour" color={COLORS[1]} height={200} /> : <div className="flex h-[200px] items-center justify-center text-xs text-muted-foreground">No page views in the last 30 minutes</div>}</Async>
        </ChartCard>
        <ChartCard title="Active pages">
          <Async q={q} skeleton={<Skeleton className="h-[200px]" />}>{(r) => r.active_pages.length ? <ul className="space-y-2 text-sm">{r.active_pages.map((p) => <li key={p.label} className="flex justify-between"><span className="truncate pr-2">{p.label}</span><b>{p.count}</b></li>)}</ul> : <EmptyState title="Nobody is on your site right now" />}</Async>
        </ChartCard>
      </div>
      <Card>
        <CardHeader><CardTitle>Recent page views</CardTitle></CardHeader>
        <CardContent>
          <Async q={q} skeleton={<Skeleton className="h-40" />} isEmpty={(r) => r.recent.length === 0} empty={<EmptyState title="No page views yet" hint="Open your tracked website and this list updates within seconds." />}>
            {(r) => (
              <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1 font-medium">When</th><th className="font-medium">Page</th><th className="font-medium">Device</th><th className="font-medium">Source</th><th className="font-medium">Country</th><th className="font-medium">Website</th></tr></thead>
                <tbody>{r.recent.map((e, i) => <tr key={i} className="border-t border-border"><td className="whitespace-nowrap py-1.5 text-xs text-muted-foreground">{ago(e.created_at)}</td><td className="max-w-[16rem] truncate" title={e.page_title ?? ''}>{e.page_path}</td><td className="whitespace-nowrap">{label(e.device_category ?? '–')} · {e.browser}</td><td>{label(e.traffic_source)}{e.referrer_domain ? ` (${e.referrer_domain})` : ''}</td><td>{countryName(e.country ?? 'Unknown')}</td><td className="text-xs text-muted-foreground">{e.website_name}</td></tr>)}</tbody></table></div>
            )}
          </Async>
        </CardContent>
      </Card>
    </>
  )
}
