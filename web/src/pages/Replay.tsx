import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Pause, Play, RotateCcw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useSite } from '@/context/SiteContext'
import { PageHeader } from '@/components/layout/AppLayout'
import { supabase } from '@/lib/supabase'
import { usePaged } from '@/hooks/usePaged'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Async, EmptyState, NoWebsite, SelectSiteHint } from '@/components/states'
import { Pager } from '@/components/Pager'
import { Button } from '@/components/ui/button'
import { Badge, Segmented, Skeleton } from '@/components/ui/misc'
import { Link } from 'react-router-dom'
import { ago, countryName, fmtDuration, label } from '@/lib/utils'
import type { ReplaySession } from '@/lib/types'
import 'rrweb/dist/style.css'

type Row = ReplaySession & { sessions: { device_category: string | null; browser: string | null; country: string | null; entry_path: string | null; page_count: number } | null }
type RrEvent = { type: number; timestamp: number; data?: { href?: string; width?: number; height?: number } }
interface ReplayerLike { play: (t?: number) => void; pause: (t?: number) => void; setConfig: (c: { speed?: number }) => void; getCurrentTime: () => number; destroy: () => void; on: (e: string, cb: () => void) => void; wrapper: HTMLElement; getMetaData: () => { totalTime: number } }

function Player({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const rp = useRef<ReplayerLike | null>(null)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState<'1' | '2' | '4' | '8'>('1')
  const [time, setTime] = useState(0)
  const [total, setTotal] = useState(0)
  const [error, setError] = useState<string>()
  const chunks = useQuery({
    queryKey: ['replay-chunks', sessionId],
    queryFn: async () => {
      const { data, error } = await supabase.from('replay_chunks').select('seq,events').eq('session_id', sessionId).order('seq')
      if (error) throw new Error(error.message)
      const events = (data ?? []).flatMap((c) => c.events as RrEvent[]).sort((a, b) => a.timestamp - b.timestamp)
      return events
    },
  })
  const nav = useMemo(() => (chunks.data ?? []).filter((e) => e.type === 4 && e.data?.href).map((e) => ({ t: e.timestamp - chunks.data![0].timestamp, href: e.data!.href! })), [chunks.data])

  useEffect(() => {
    const events = chunks.data
    if (!events || events.length < 2 || !frame.current || !box.current) return
    const hasSnapshot = events.some((e) => e.type === 2)
    if (!hasSnapshot) { setError('This recording has no full snapshot (it may have been cut off). It cannot be played.'); return }
    let cancelled = false
    let timer: number | undefined
    void import('rrweb').then(({ Replayer }) => {
      if (cancelled || !frame.current) return
      frame.current.innerHTML = ''
      const r = new Replayer(events as never, { root: frame.current, speed: 1, skipInactive: true, mouseTail: true, UNSAFE_replayCanvas: false }) as unknown as ReplayerLike
      rp.current = r
      const meta = events.find((e) => e.type === 4)?.data
      const fit = () => {
        const w = meta?.width || 1280, h = meta?.height || 720
        const s = Math.min(1, (box.current?.clientWidth ?? w) / w)
        r.wrapper.style.transform = `scale(${s})`; r.wrapper.style.transformOrigin = 'top left'
        frame.current!.style.height = `${h * s}px`
      }
      fit(); window.addEventListener('resize', fit)
      setTotal(r.getMetaData().totalTime)
      r.on('finish', () => setPlaying(false))
      timer = window.setInterval(() => setTime(r.getCurrentTime()), 200)
      r.play(0); setPlaying(true)
      ;(r as unknown as { _fit: () => void })._fit = fit
    }).catch((e) => setError(e instanceof Error ? e.message : 'Could not start the player'))
    return () => {
      cancelled = true; if (timer) clearInterval(timer)
      const fit = (rp.current as unknown as { _fit?: () => void } | null)?._fit; if (fit) window.removeEventListener('resize', fit)
      try { rp.current?.destroy() } catch { /* already gone */ }; rp.current = null
    }
  }, [chunks.data])

  const toggle = () => { const r = rp.current; if (!r) return; if (playing) { r.pause(); setPlaying(false) } else { r.play(time >= total ? 0 : time); setPlaying(true) } }
  const seek = (t: number) => { const r = rp.current; if (!r) return; setTime(t); if (playing) r.play(t); else r.pause(t) }
  const changeSpeed = (s: '1' | '2' | '4' | '8') => { setSpeed(s); rp.current?.setConfig({ speed: Number(s) }) }

  return (
    <Card>
      <CardHeader><CardTitle>Replay</CardTitle><Button size="sm" variant="ghost" onClick={onClose}>Close</Button></CardHeader>
      <CardContent className="space-y-3">
        {chunks.isLoading && <Skeleton className="h-64" />}
        {chunks.isError && <p className="text-sm text-destructive">{(chunks.error as Error).message}</p>}
        {error && <p className="text-sm text-destructive">{error}</p>}
        {chunks.data && chunks.data.length < 2 && !error && <EmptyState title="Recording is empty" />}
        <div ref={box} className="w-full overflow-hidden rounded-md border border-border bg-muted/40"><div ref={frame} /></div>
        {chunks.data && chunks.data.length >= 2 && (<>
          <div className="flex flex-wrap items-center gap-3">
            <Button size="icon" variant="outline" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>{playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}</Button>
            <Button size="icon" variant="ghost" onClick={() => seek(0)} aria-label="Restart"><RotateCcw className="h-4 w-4" /></Button>
            <input type="range" aria-label="Seek" className="min-w-40 flex-1" min={0} max={Math.max(1, total)} value={Math.min(time, total)} onChange={(e) => seek(Number(e.target.value))} />
            <span className="w-24 text-xs tabular-nums text-muted-foreground">{fmtDuration(time / 1000)} / {fmtDuration(total / 1000)}</span>
            <Segmented value={speed} onChange={changeSpeed} options={[{ value: '1', label: '1×' }, { value: '2', label: '2×' }, { value: '4', label: '4×' }, { value: '8', label: '8×' }]} />
          </div>
          {nav.length > 0 && <div><p className="mb-1 text-xs font-medium text-muted-foreground">Page navigation</p><ol className="space-y-0.5 text-xs">{nav.map((n, i) => <li key={i}><button className="hover:text-primary" onClick={() => seek(n.t)}><span className="mr-2 tabular-nums text-muted-foreground">{fmtDuration(n.t / 1000)}</span>{(() => { try { return new URL(n.href).pathname } catch { return n.href } })()}</button></li>)}</ol></div>}
        </>)}
      </CardContent>
    </Card>
  )
}

export default function Replay() {
  const { websites, site, range } = useSite()
  const [page, setPage] = useState(0)
  const [sel, setSel] = useState<string | null>(null)
  const qc = useQueryClient()
  const q = usePaged<Row>(['replays', site?.id, range.from.getTime(), range.to.getTime()], 15, page, async (from, to) => {
    const { data, error, count } = await supabase.from('replay_sessions').select('*, sessions(device_category,browser,country,entry_path,page_count)', { count: 'exact' })
      .eq('website_id', site!.id).gte('started_at', range.from.toISOString()).lt('started_at', range.to.toISOString()).order('started_at', { ascending: false }).range(from, to)
    if (error) throw new Error(error.message)
    return { rows: data as unknown as Row[], count: count ?? 0 }
  }, !!site)
  const del = useMutation({
    mutationFn: async (id: string) => { const { error } = await supabase.from('replay_sessions').delete().eq('session_id', id); if (error) throw new Error(error.message) },
    onSuccess: () => { toast.success('Recording deleted'); setSel(null); void qc.invalidateQueries({ queryKey: ['replays'] }) }, onError: (e: Error) => toast.error(e.message),
  })
  if (!websites.length) return <><PageHeader title="Session Replay" /><NoWebsite /></>
  if (!site) return <><PageHeader title="Session Replay" /><SelectSiteHint what="Session replay" /></>
  return (
    <>
      <PageHeader title="Session Replay" subtitle="Watch real visits (inputs are masked)" />
      {!site.replay_enabled && (
        <Card className="border-amber-500/40 bg-amber-500/5"><CardContent className="p-4 text-sm">Recording is <b>off</b> for this website. Turn it on in <Link className="text-primary underline" to="/websites">Websites → Edit</Link>. Remember to inform your visitors that sessions are recorded. Recordings are deleted after {site.replay_retention_days} days.</CardContent></Card>
      )}
      <div className="grid gap-4 xl:grid-cols-[26rem_1fr]">
        <Card className="min-w-0"><CardContent className="p-0">
          <Async q={q} isEmpty={(d) => d.rows.length === 0} empty={<EmptyState title="No recordings in this period" hint={site.replay_enabled ? 'Browse your tracked site; recordings appear a few seconds later.' : 'Enable recording first.'} />}>
            {(d) => (<>
              <ul className="divide-y divide-border">{d.rows.map((r) => (
                <li key={r.session_id}><button onClick={() => setSel(r.session_id)} className={`flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-sm hover:bg-muted/50 ${sel === r.session_id ? 'bg-primary/5' : ''}`}>
                  <span className="min-w-0"><span className="block truncate font-medium">{r.sessions?.entry_path ?? '/'}</span>
                    <span className="block text-xs text-muted-foreground">{ago(r.started_at)} · {label(r.sessions?.device_category ?? '–')} · {r.sessions?.browser} · {countryName(r.sessions?.country ?? 'Unknown')}</span></span>
                  <span className="shrink-0 text-right"><Badge>{fmtDuration((new Date(r.ended_at).getTime() - new Date(r.started_at).getTime()) / 1000)}</Badge><span className="block text-xs text-muted-foreground">{r.sessions?.page_count ?? 0} pages · {(r.bytes / 1024).toFixed(0)} KB</span></span></button></li>))}</ul>
              <Pager page={page} setPage={setPage} count={d.count} pageSize={15} />
            </>)}
          </Async>
        </CardContent></Card>
        {sel ? (
          <div className="min-w-0 space-y-2"><Player key={sel} sessionId={sel} onClose={() => setSel(null)} />
            <Button size="sm" variant="outline" onClick={() => confirm('Delete this recording permanently?') && del.mutate(sel)}><Trash2 className="h-3.5 w-3.5 text-destructive" />Delete recording</Button></div>
        ) : <Card className="min-w-0"><CardContent><EmptyState title="Select a recording" hint="Choose a session on the left to watch it." /></CardContent></Card>}
      </div>
    </>
  )
}
