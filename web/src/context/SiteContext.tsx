import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/http'
import { computeRange, type Range, type RangeState } from '@/lib/dates'
import type { Scope } from '@/lib/api'
import type { Website } from '@/lib/types'

interface SiteCtx {
  websites: Website[]; websitesLoading: boolean; websitesError: Error | null; refetchWebsites: () => void
  selectedId: string | 'all'; setSelectedId: (id: string | 'all') => void
  site: Website | null            // null when "All websites" is selected
  rangeState: RangeState; setRangeState: (r: RangeState) => void
  range: Range; tz: string; scope: Scope
}
const Ctx = createContext<SiteCtx | null>(null)
const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

export function SiteProvider({ children }: { children: ReactNode }) {
  const q = useQuery({
    queryKey: ['websites'],
    queryFn: () => api<Website[]>('/api/websites'),
  })
  const websites = q.data ?? []
  const [stored, setStored] = useState<string | null>(() => localStorage.getItem('zlens-site'))
  // No saved choice yet -> default to the first website (or 'all' while there are none).
  const selectedId: string | 'all' = stored ?? websites[0]?.id ?? 'all'
  const [rangeState, setRangeState] = useState<RangeState>(() => {
    try { return JSON.parse(localStorage.getItem('zlens-range') || '') } catch { return { preset: '7d', customFrom: '', customTo: '' } }
  })
  const setSelectedId = (id: string | 'all') => { setStored(id); localStorage.setItem('zlens-site', id) }
  useEffect(() => { localStorage.setItem('zlens-range', JSON.stringify(rangeState)) }, [rangeState])
  // If the stored site no longer exists (deleted), forget it so the default applies. Wait until the list is fresh.
  const loaded = q.isSuccess && !q.isFetching
  const knownIds = (q.data ?? []).map((w) => w.id).join(',')
  useEffect(() => {
    if (loaded && stored && stored !== 'all' && !knownIds.split(',').includes(stored)) { localStorage.removeItem('zlens-site'); setStored(null) }
  }, [loaded, stored, knownIds])

  const value = useMemo<SiteCtx>(() => {
    const site = websites.find((w) => w.id === selectedId) ?? null
    const tz = site?.timezone ?? browserTz
    // Recompute the range only when its inputs change (query keys use millisecond timestamps).
    const range = computeRange(rangeState, tz, Math.floor(Date.now() / 60000) * 60000)
    return {
      websites, websitesLoading: q.isLoading, websitesError: q.error as Error | null, refetchWebsites: () => void q.refetch(),
      selectedId, setSelectedId, site, rangeState, setRangeState, range, tz, scope: { site: site?.id ?? null, range, tz },
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data, q.isLoading, q.error, selectedId, rangeState])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
export function useSite() { const c = useContext(Ctx); if (!c) throw new Error('useSite outside SiteProvider'); return c }
