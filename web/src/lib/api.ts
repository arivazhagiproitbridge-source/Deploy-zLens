import { useQuery } from '@tanstack/react-query'
import { api } from './http'
import type { Range } from './dates'
import type { BreakdownRow, EventSummary, EventTrend, FunnelResultRow, HeatmapData, HeatmapPage, ScrollRow, SeriesPoint, Summary, TopPage } from './types'

/** Which website (null = all of mine), which dates, which time zone. Every number on the dashboard follows this. */
export interface Scope { site: string | null; range: Range; tz: string }
export const scopeParams = (s: Scope) => ({ website_id: s.site, from: s.range.from.toISOString(), to: s.range.to.toISOString(), tz: s.tz, bucket: s.range.bucket })
const keyOf = (s: Scope) => [s.site, s.range.from.getTime(), s.range.to.getTime(), s.tz]

// Each hook = one FastAPI endpoint; FastAPI aggregates in PostgreSQL and enforces website ownership.
export const useSummary = (s: Scope, enabled = true) =>
  useQuery({ queryKey: ['summary', ...keyOf(s)], enabled, queryFn: () => api<Summary>('/api/analytics/overview', { params: scopeParams(s) }) })
export const useTimeseries = (s: Scope) =>
  useQuery({ queryKey: ['timeseries', ...keyOf(s), s.range.bucket], queryFn: () => api<SeriesPoint[]>('/api/analytics/timeseries', { params: scopeParams(s) }) })
export const useBreakdown = (s: Scope, dimension: string, limit = 10) =>
  useQuery({ queryKey: ['breakdown', dimension, limit, ...keyOf(s)], queryFn: () => api<BreakdownRow[]>('/api/analytics/breakdown', { params: { ...scopeParams(s), dimension, limit } }) })
export const useTopPages = (s: Scope, limit = 20) =>
  useQuery({ queryKey: ['toppages', limit, ...keyOf(s)], queryFn: () => api<TopPage[]>('/api/analytics/pages', { params: { ...scopeParams(s), limit } }) })
export const useHeatmapPages = (s: Scope) =>
  useQuery({ queryKey: ['hmpages', ...keyOf(s)], enabled: !!s.site, queryFn: () => api<HeatmapPage[]>('/api/heatmaps/pages', { params: scopeParams(s) }) })
export const useHeatmap = (s: Scope, path: string | null, device: string | null) =>
  useQuery({ queryKey: ['heatmap', path, device, ...keyOf(s)], enabled: !!s.site && !!path,
    queryFn: () => api<HeatmapData>('/api/heatmaps', { params: { ...scopeParams(s), path, device } }) })
export const useScroll = (s: Scope, device: string | null) =>
  useQuery({ queryKey: ['scroll', device, ...keyOf(s)], queryFn: () => api<ScrollRow[]>('/api/scroll-analytics', { params: { ...scopeParams(s), device } }) })
export const useEventsSummary = (s: Scope) =>
  useQuery({ queryKey: ['events', ...keyOf(s)], queryFn: () => api<EventSummary[]>('/api/events', { params: scopeParams(s) }) })
export const useEventTrend = (s: Scope, name: string | null) =>
  useQuery({ queryKey: ['eventtrend', name, ...keyOf(s)], enabled: !!name,
    queryFn: () => api<EventTrend[]>('/api/events/trend', { params: { ...scopeParams(s), name } }) })
export const useFunnelResult = (funnelId: string | null, range: Range) =>
  useQuery({ queryKey: ['funnelresult', funnelId, range.from.getTime(), range.to.getTime()], enabled: !!funnelId,
    queryFn: () => api<FunnelResultRow[]>(`/api/funnels/${funnelId}/results`, { params: { from: range.from.toISOString(), to: range.to.toISOString() } }) })
