import { useSite } from '@/context/SiteContext'
import { PageHeader } from '@/components/layout/AppLayout'
import { useBreakdown, useSummary, useTimeseries } from '@/lib/api'
import { BarList, BreakdownCard, ChartCard, SeriesChart, StatCard, COLORS, countryFmt } from '@/components/charts'
import { Async, NoWebsite } from '@/components/states'
import { Skeleton } from '@/components/ui/misc'
import { fmtNumber, fmtPct, label } from '@/lib/utils'

export default function Traffic() {
  const { scope, websites, range } = useSite()
  const sum = useSummary(scope, websites.length > 0)
  const ts = useTimeseries(scope)
  const src = useBreakdown(scope, 'traffic_source')
  const ref = useBreakdown(scope, 'referrer_domain', 10)
  const camp = useBreakdown(scope, 'utm_campaign', 10)
  const medium = useBreakdown(scope, 'utm_medium', 10)
  const dev = useBreakdown(scope, 'device_category')
  const br = useBreakdown(scope, 'browser')
  const os = useBreakdown(scope, 'os')
  const ctry = useBreakdown(scope, 'country', 15)
  if (!websites.length) return <><PageHeader title="Traffic Analytics" /><NoWebsite /></>
  const s = sum.data
  const list = (q: typeof ref, fmt?: (s: string) => string) => (
    <Async q={q} skeleton={<Skeleton className="h-32" />}>{(rows) => <BarList rows={rows} format={fmt} />}</Async>
  )
  return (
    <>
      <PageHeader title="Traffic Analytics" subtitle="Where visitors come from and what they use" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard title="Sessions" loading={sum.isLoading} value={fmtNumber(s?.sessions)} />
        <StatCard title="Unique visitors" loading={sum.isLoading} value={fmtNumber(s?.unique_visitors)} />
        <StatCard title="New visitors" loading={sum.isLoading} value={fmtNumber(s?.new_visitors)} />
        <StatCard title="Bounce rate" loading={sum.isLoading} value={fmtPct(s?.bounce_rate)} />
      </div>
      <ChartCard title="Sessions over time"><SeriesChart q={ts} dataKey="sessions" bucket={range.bucket} color={COLORS[3]} /></ChartCard>
      <div className="grid gap-4 lg:grid-cols-2">
        <BreakdownCard title="Traffic source" q={src} />
        <BreakdownCard title="Device category" q={dev} />
        <ChartCard title="Top referrers (sessions)">{list(ref)}</ChartCard>
        <ChartCard title="Campaigns (utm_campaign)">{list(camp)}</ChartCard>
        <ChartCard title="Medium (utm_medium)">{list(medium, label)}</ChartCard>
        <ChartCard title="Countries">{list(ctry, countryFmt)}</ChartCard>
        <ChartCard title="Browsers">{list(br)}</ChartCard>
        <ChartCard title="Operating systems">{list(os)}</ChartCard>
      </div>
      <p className="text-xs text-muted-foreground">“Unknown” means the visitor had no referrer / UTM tag, or the country could not be determined.</p>
    </>
  )
}
