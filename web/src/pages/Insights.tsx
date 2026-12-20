import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { AlertTriangle, Bot, CheckCircle2, Info, Loader2, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { useSite } from '@/context/SiteContext'
import { PageHeader } from '@/components/layout/AppLayout'
import { api } from '@/lib/http'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge, Skeleton } from '@/components/ui/misc'
import { EmptyState, NoWebsite } from '@/components/states'
import { ago } from '@/lib/utils'
import type { InsightsResult } from '@/lib/types'

const icon = { good: <CheckCircle2 className="h-4 w-4 text-success" />, warning: <AlertTriangle className="h-4 w-4 text-amber-500" />, info: <Info className="h-4 w-4 text-primary" /> }

export default function Insights() {
  const { websites, scope, range } = useSite()
  const [result, setResult] = useState<InsightsResult | null>(null)
  // Show the most recent stored insight for this website so the page is not empty on arrival.
  const last = useQuery({
    queryKey: ['last-insight', scope.site],
    queryFn: () => api<InsightsResult | null>('/api/insights', { params: { website_id: scope.site } }),
  })
  useEffect(() => { setResult(null) }, [scope.site])
  const shown: InsightsResult | null = result ?? last.data ?? null

  const gen = useMutation({
    mutationFn: (force: boolean) => api<InsightsResult>('/api/insights/generate', { method: 'POST', body: { website_id: scope.site, from: range.from.toISOString(), to: range.to.toISOString(), tz: scope.tz, force } }),
    onSuccess: (d) => { setResult(d); toast.success(d.cached ? 'Showing recent insights (data unchanged)' : d.source === 'ai' ? 'AI insights generated' : 'Insights generated (rule-based)') },
    onError: (e: Error) => toast.error(e.message),
  })
  if (!websites.length) return <><PageHeader title="AI Insights" /><NoWebsite /></>

  return (
    <>
      <PageHeader title="AI Insights" subtitle="Plain-English summary of this period vs the previous one"
        actions={<Button onClick={() => gen.mutate(false)} disabled={gen.isPending}>{gen.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}Generate AI Insights</Button>} />
      {gen.isPending && <Skeleton className="h-40" />}
      {!gen.isPending && !shown && !last.isLoading && (
        <Card><CardContent><EmptyState icon={<Bot className="h-8 w-8" />} title="No insights yet" hint="Click “Generate AI Insights” to analyse the selected website and date range. Works without an AI key too (rule-based)." /></CardContent></Card>
      )}
      {shown && !gen.isPending && (
        <>
          <Card className="border-primary/30 bg-primary/5"><CardContent className="space-y-2 p-4">
            <p className="text-base font-medium">{shown.headline}</p>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {shown.source === 'ai' ? <Badge tone="primary">AI-written · {shown.provider}</Badge> : <Badge>Rule-based</Badge>}
              <span>Generated {ago(shown.generated_at)}{shown.cached ? ' (saved result)' : ''}</span>
              {shown.cached && <Button size="sm" variant="outline" disabled={gen.isPending} onClick={() => gen.mutate(true)}>Regenerate</Button>}
            </div>
            {shown.ai_error && <p className="rounded bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-400">{shown.ai_error}</p>}
          </CardContent></Card>
          <div className="grid gap-4 lg:grid-cols-2">
            {shown.sections.map((s) => (
              <Card key={s.key} className={s.key === 'recommendations' ? 'lg:col-span-2' : ''}><CardHeader><CardTitle>{s.title}</CardTitle></CardHeader>
                <CardContent>{s.items.length === 0 ? <p className="text-xs text-muted-foreground">Nothing notable for this section.</p> : (
                  <ul className="space-y-3">{s.items.map((it, i) => (
                    <li key={i} className="flex gap-2.5"><span className="mt-0.5 shrink-0">{icon[it.severity ?? 'info']}</span>
                      <div><p className="text-sm font-medium">{it.title}</p><p className="text-sm text-muted-foreground">{it.detail}</p><p className="mt-0.5 text-xs text-muted-foreground/80">Evidence: {it.evidence}</p></div></li>))}</ul>)}
                </CardContent></Card>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">Only aggregated numbers are sent to the AI provider (never visitor IDs or page content). Numbers written by the AI are checked against your data; items with unknown numbers are discarded.</p>
        </>
      )}
    </>
  )
}
