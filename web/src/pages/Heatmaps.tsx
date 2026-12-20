import { useEffect, useMemo, useRef, useState } from 'react'
import { useSite } from '@/context/SiteContext'
import { PageHeader } from '@/components/layout/AppLayout'
import { useHeatmap, useHeatmapPages } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Async, EmptyState, NoWebsite, SelectSiteHint } from '@/components/states'
import { Segmented, Skeleton } from '@/components/ui/misc'
import { fmtNumber } from '@/lib/utils'
import type { HeatmapData } from '@/lib/types'

/** Lightweight custom heatmap: draw soft dots into an alpha canvas, then colorize by intensity. No library needed. */
function HeatCanvas({ data, width, height }: { data: HeatmapData; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current; if (!c) return
    const ctx = c.getContext('2d', { willReadFrequently: true })!
    ctx.clearRect(0, 0, width, height)
    const max = Math.max(1, ...data.points.map((p) => p.n))
    const radius = Math.max(14, Math.round(width * 0.025))
    for (const p of data.points) {
      const x = (p.x / 100) * width, y = (p.y / 100) * height
      const g = ctx.createRadialGradient(x, y, 0, x, y, radius)
      const a = Math.min(1, 0.25 + (p.n / max) * 0.75)
      g.addColorStop(0, `rgba(0,0,0,${a})`); g.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = g; ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2)
    }
    // colorize: alpha -> blue/green/yellow/red gradient
    const img = ctx.getImageData(0, 0, width, height), d = img.data
    const lut = (t: number): [number, number, number] => {
      const stops: [number, [number, number, number]][] = [[0, [59, 130, 246]], [0.4, [34, 197, 94]], [0.7, [250, 204, 21]], [1, [239, 68, 68]]]
      for (let i = 1; i < stops.length; i++) if (t <= stops[i][0]) { const [t0, c0] = stops[i - 1], [t1, c1] = stops[i]; const k = (t - t0) / (t1 - t0); return [c0[0] + (c1[0] - c0[0]) * k, c0[1] + (c1[1] - c0[1]) * k, c0[2] + (c1[2] - c0[2]) * k] }
      return stops[3][1]
    }
    for (let i = 0; i < d.length; i += 4) {
      const a = d[i + 3]; if (!a) continue
      const [r, g, b] = lut(a / 255); d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = Math.min(235, a * 1.2)
    }
    ctx.putImageData(img, 0, 0)
  }, [data, width, height])
  return <canvas ref={ref} width={width} height={height} className="absolute left-0 top-0" />
}

export default function Heatmaps() {
  const { scope, websites, site } = useSite()
  const pages = useHeatmapPages(scope)
  const [path, setPath] = useState<string | null>(null)
  const [device, setDevice] = useState<'all' | 'desktop' | 'mobile'>('all')
  const [showPage, setShowPage] = useState(true)
  const hm = useHeatmap(scope, path, device === 'all' ? null : device)
  const wrap = useRef<HTMLDivElement>(null)
  const [boxW, setBoxW] = useState(700)
  useEffect(() => {
    if (!wrap.current) return
    const ro = new ResizeObserver(([e]) => setBoxW(e.contentRect.width)); ro.observe(wrap.current); return () => ro.disconnect()
  }, [path])
  useEffect(() => { if (pages.data?.length && !pages.data.some((p) => p.page_path === path)) setPath(pages.data[0].page_path) }, [pages.data, path])

  const dims = useMemo(() => {
    const d = hm.data
    const w = device === 'mobile' ? 390 : Math.round(d?.doc_width ?? 1280)
    const h = Math.min(6000, Math.max(600, Math.round(d?.doc_height ?? 1600)))
    return { w, h }
  }, [hm.data, device])
  const scale = Math.min(1, boxW / dims.w)

  if (!websites.length) return <><PageHeader title="Heatmaps" /><NoWebsite /></>
  if (!site) return <><PageHeader title="Heatmaps" /><SelectSiteHint what="Click heatmaps" /></>
  return (
    <>
      <PageHeader title="Click Heatmaps" subtitle="Where visitors click on each page"
        actions={<Segmented value={device} onChange={setDevice} options={[{ value: 'all', label: 'All devices' }, { value: 'desktop', label: 'Desktop' }, { value: 'mobile', label: 'Mobile' }]} />} />
      <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
        <Card><CardHeader><CardTitle>Tracked pages</CardTitle></CardHeader><CardContent className="p-2">
          <Async q={pages} skeleton={<Skeleton className="h-40" />} empty={<EmptyState title="No clicks recorded yet" hint="Click around on your tracked site, then refresh." />}>
            {(rows) => <ul className="max-h-[32rem] space-y-0.5 overflow-y-auto">{rows.map((p) => (
              <li key={p.page_path}><button onClick={() => setPath(p.page_path)} className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted ${path === p.page_path ? 'bg-primary/10 text-primary' : ''}`}>
                <span className="truncate pr-2">{p.page_path}</span><span className="shrink-0 text-xs text-muted-foreground">{fmtNumber(p.clicks)} clicks</span></button></li>))}</ul>}
          </Async>
        </CardContent></Card>
        <Card className="min-w-0"><CardHeader><CardTitle>{path ?? 'Select a page'}</CardTitle>
          <label className="flex items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={showPage} onChange={(e) => setShowPage(e.target.checked)} />Show page behind heatmap</label></CardHeader>
          <CardContent>
            <Async q={hm} skeleton={<Skeleton className="h-96" />} isEmpty={(d) => d.total_clicks === 0} empty={<EmptyState title="No clicks for this page / device / date range" />}>
              {(d) => (<>
                <p className="mb-2 text-xs text-muted-foreground"><b className="text-foreground">{fmtNumber(d.total_clicks)}</b> clicks · positions are stored as % of page width/height, so they are scaled to the page size shown here</p>
                <div ref={wrap} className="w-full overflow-hidden rounded-md border border-border bg-muted/40" style={{ height: dims.h * scale }}>
                  <div style={{ width: dims.w, height: dims.h, transform: `scale(${scale})`, transformOrigin: 'top left', position: 'relative' }}>
                    {showPage && path && site && <iframe title="Page preview" src={new URL(path, site.url).href} width={dims.w} height={dims.h} sandbox="allow-same-origin" className="pointer-events-none absolute left-0 top-0 border-0 bg-white" scrolling="no" />}
                    <HeatCanvas data={d} width={dims.w} height={dims.h} />
                  </div>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">If the page background is blank, the site blocks embedding (X-Frame-Options) or is not reachable from your browser – the heatmap itself is unaffected.</p>
                <h4 className="mb-1 mt-4 text-sm font-semibold">Most clicked elements</h4>
                <table className="w-full text-sm"><tbody>{d.top_elements.map((e) => <tr key={e.selector} className="border-t border-border"><td className="py-1.5 font-mono text-xs">{e.selector}</td><td className="text-right tabular-nums">{fmtNumber(e.clicks)}</td></tr>)}</tbody></table>
              </>)}
            </Async>
          </CardContent></Card>
      </div>
    </>
  )
}
