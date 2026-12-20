import { useQueries } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Clock, Eye, FileText, LogOut, MousePointerClick, Repeat, UserCheck, Users } from 'lucide-react'
import { useSite } from '@/context/SiteContext'
import { PageHeader } from '@/components/layout/AppLayout'
import { useBreakdown, useSummary, useTimeseries, useTopPages } from '@/lib/api'
import { previousRange } from '@/lib/dates'
import { fmtDuration, fmtNumber, fmtPct, pctChange } from '@/lib/utils'
import { api } from '@/lib/http'
import { BreakdownCard, ChartCard, SeriesChart, StatCard, countryFmt, COLORS, BarList } from '@/components/charts'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Async, ErrorState, NoWebsite } from '@/components/states'
import { Badge, Skeleton } from '@/components/ui/misc'
import type { Summary } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { TimeChart } from '@/components/charts'

export default function Overview() {
  const { websites, websitesLoading, websitesError, refetchWebsites, scope, range, site } = useSite()
  const prevScope = { ...scope, range: previousRange(range) }
  const cur = useSummary(scope, websites.length > 0)
  const prev = useSummary(prevScope, websites.length > 0)
  const series = useTimeseries(scope)
  const src = useBreakdown(scope, 'traffic_source')
  const dev = useBreakdown(scope, 'device_category')
  const br = useBreakdown(scope, 'browser')
  const ctry = useBreakdown(scope, 'country')
  const top = useTopPages(scope, 8)

  if (websitesLoading) return <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-24" />)}</div>
  if (websitesError) return <ErrorState error={websitesError} retry={refetchWebsites} />
  if (websites.length === 0) return <><PageHeader title="Overview" /><NoWebsite /></>

  const c = cur.data, p = prev.data
  const d = (k: keyof Summary) => (c && p ? pctChange(c[k], p[k]) : null)
  const L = cur.isLoading
  const cards = [
    { title: 'Total visitors', value: fmtNumber(c?.total_visitors), hint: 'visitor-days', delta: d('total_visitors'), icon: <Users className="h-4 w-4" /> },
    { title: 'Unique visitors', value: fmtNumber(c?.unique_visitors), delta: d('unique_visitors'), icon: <UserCheck className="h-4 w-4" /> },
    { title: 'Page views', value: fmtNumber(c?.page_views), delta: d('page_views'), icon: <Eye className="h-4 w-4" /> },
    { title: 'Sessions', value: fmtNumber(c?.sessions), delta: d('sessions'), icon: <MousePointerClick className="h-4 w-4" /> },
    { title: 'Avg. session duration', value: fmtDuration(c?.avg_session_seconds), delta: d('avg_session_seconds'), icon: <Clock className="h-4 w-4" /> },
    { title: 'Bounce rate', value: fmtPct(c?.bounce_rate), delta: d('bounce_rate'), invert: true, icon: <LogOut className="h-4 w-4" /> },
    { title: 'Pages / session', value: c ? c.pages_per_session.toFixed(2) : '–', delta: d('pages_per_session'), icon: <FileText className="h-4 w-4" /> },
    { title: 'New vs returning', value: c ? `${fmtNumber(c.new_visitors)} / ${fmtNumber(c.returning_visitors)}` : '–', hint: 'new / returning', delta: null as number | null, icon: <Repeat className="h-4 w-4" /> },
  ]
  const noEvents = site && !site.last_event_at
  return (
    <>
      <PageHeader title="Overview" subtitle="Compared with the previous period of the same length" />
      {noEvents && (
        <Card className="border-primary/30 bg-primary/5"><CardContent className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
          <span><b>Waiting for the first event.</b> Install the tracking snippet on {site.name}, then open the site once.</span>
          <Link to="/websites"><Button size="sm">Get snippet</Button></Link></CardContent></Card>
      )}
      {cur.isError ? <Card><ErrorState error={cur.error} retry={() => void cur.refetch()} /></Card> : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{cards.map((k) => <StatCard key={k.title} loading={L} {...k} />)}</div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="Visitors over time"><SeriesChart q={series} dataKey="visitors" bucket={range.bucket} /></ChartCard>
        <ChartCard title="Page views over time"><SeriesChart q={series} dataKey="page_views" bucket={range.bucket} color={COLORS[1]} /></ChartCard>
        <ChartCard title="Sessions over time"><SeriesChart q={series} dataKey="sessions" bucket={range.bucket} color={COLORS[3]} /></ChartCard>
        <ChartCard title="New vs returning visitors">
          <Async q={series} skeleton={<Skeleton className="h-[220px]" />} isEmpty={(s) => s.every((x) => x.visitors === 0)}>
            {(s) => (
              <div>
                <TimeChart data={s.map((x) => ({ bucket: x.bucket, new_visitors: x.new_visitors }))} dataKey="new_visitors" bucket={range.bucket} color={COLORS[4]} height={160} />
                <div className="mt-1 flex gap-4 text-xs text-muted-foreground"><span>New: <b className="text-foreground">{fmtNumber(c?.new_visitors)}</b></span><span>Returning: <b className="text-foreground">{fmtNumber(c?.returning_visitors)}</b></span><span>(chart shows new visitors per {range.bucket})</span></div>
              </div>
            )}
          </Async>
        </ChartCard>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <BreakdownCard title="Traffic sources" q={src} />
        <BreakdownCard title="Devices" q={dev} />
        <BreakdownCard title="Browsers" q={br} format={(s) => s} />
        <ChartCard title="Countries"><Async q={ctry} skeleton={<Skeleton className="h-[160px]" />}>{(rows) => <BarList rows={rows} format={countryFmt} />}</Async></ChartCard>
      </div>
      <Card>
        <CardHeader><CardTitle>Top-performing pages</CardTitle><Link to="/pages" className="text-xs text-primary hover:underline">View all</Link></CardHeader>
        <CardContent>
          <Async q={top} skeleton={<Skeleton className="h-32" />}>
            {(rows) => (
              <table className="w-full text-sm"><thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1 font-medium">Page</th><th className="text-right font-medium">Views</th><th className="text-right font-medium">Visitors</th><th className="text-right font-medium">Avg. time</th></tr></thead>
                <tbody>{rows.map((r) => <tr key={r.page_path} className="border-t border-border"><td className="max-w-xs truncate py-1.5" title={r.page_path}>{r.page_path}</td><td className="text-right tabular-nums">{fmtNumber(r.page_views)}</td><td className="text-right tabular-nums">{fmtNumber(r.unique_visitors)}</td><td className="text-right tabular-nums">{fmtDuration(r.avg_time_seconds)}</td></tr>)}</tbody></table>
            )}
          </Async>
        </CardContent>
      </Card>
      {!site && websites.length > 1 && <PerSiteTable />}
    </>
  )
}

/** Only shown for "All websites": one summary query per site. */
function PerSiteTable() {
  const { websites, range, tz } = useSite()
  const results = useQueries({
    queries: websites.map((w) => ({
      queryKey: ['summary-site', w.id, range.from.getTime(), range.to.getTime(), w.timezone],
      queryFn: () => api<Summary>('/api/analytics/overview', { params: { website_id: w.id, from: range.from.toISOString(), to: range.to.toISOString(), tz: w.timezone || tz } }),
    })),
  })
  return (
    <Card><CardHeader><CardTitle>By website</CardTitle></CardHeader><CardContent>
      <table className="w-full text-sm"><thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1 font-medium">Website</th><th className="text-right font-medium">Visitors</th><th className="text-right font-medium">Page views</th><th className="text-right font-medium">Sessions</th><th className="text-right font-medium">Bounce</th></tr></thead>
        <tbody>{websites.map((w, i) => { const r = results[i]; return (
          <tr key={w.id} className="border-t border-border"><td className="py-1.5">{w.name} {!w.tracking_enabled && <Badge>paused</Badge>}</td>
            {r.isLoading ? <td colSpan={4}><Skeleton className="h-4" /></td> : r.isError ? <td colSpan={4} className="text-xs text-destructive">failed to load</td> : (<>
              <td className="text-right tabular-nums">{fmtNumber(r.data?.unique_visitors)}</td><td className="text-right tabular-nums">{fmtNumber(r.data?.page_views)}</td>
              <td className="text-right tabular-nums">{fmtNumber(r.data?.sessions)}</td><td className="text-right tabular-nums">{fmtPct(r.data?.bounce_rate)}</td></>)}
          </tr>) })}</tbody></table>
    </CardContent></Card>
  )
}
