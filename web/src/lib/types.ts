export interface Website {
  id: string; name: string; url: string; description: string | null; timezone: string
  allowed_domain: string; public_key: string; tracking_enabled: boolean
  last_event_at: string | null; created_at: string
}
export interface Summary {
  page_views: number; unique_visitors: number; total_visitors: number; sessions: number; avg_session_seconds: number
  bounce_rate: number; pages_per_session: number; new_visitors: number; returning_visitors: number; avg_time_on_page_seconds: number
}
export interface SeriesPoint { bucket: string; visitors: number; page_views: number; sessions: number; new_visitors: number; returning_visitors: number }
export interface BreakdownRow { label: string; sessions: number; visitors: number }
export interface TopPage { page_path: string; page_title: string | null; page_views: number; unique_visitors: number; avg_time_seconds: number; entries: number; exits: number }
export interface Paged<T> { rows: T[]; count: number }
export interface HeatmapPage { page_path: string; clicks: number; page_views: number }
export interface HeatmapData {
  total_clicks: number; doc_height: number | null; doc_width: number | null
  points: { x: number; y: number; n: number }[]; top_elements: { selector: string; tag: string | null; clicks: number }[]
}
export interface ScrollRow { page_path: string; page_views: number; reached_25: number; reached_50: number; reached_75: number; reached_100: number }
export interface EventSummary { event_name: string; event_count: number; unique_visitors: number; last_seen: string }
export interface EventTrend { bucket: string; event_count: number; unique_visitors: number }
export interface EventDefinition { id: string; website_id: string; name: string; description: string | null; click_selector: string | null; created_at: string }
export interface Funnel { id: string; website_id: string; name: string; created_at: string; funnel_steps: FunnelStep[] }
export interface FunnelStep { id?: string; funnel_id?: string; position: number; label: string; step_type: 'pageview' | 'event'; match_value: string }
export interface FunnelResultRow { step_position: number; label: string; step_type: string; match_value: string; visitors: number }
export interface SessionRow {
  id: string; website_id: string; started_at: string; last_activity_at: string; page_count: number; interaction_count: number
  entry_path: string | null; exit_path: string | null; traffic_source: string; referrer_domain: string | null
  device_category: string | null; browser: string | null; os: string | null; country: string | null; visitor_id: string
}
export interface VisitorRow {
  id: string; website_id: string; visitor_key: string; first_seen_at: string; last_seen_at: string; session_count: number
  country: string | null; device_category: string | null; browser: string | null; os: string | null
}
export interface EventRow {
  id: number; event_type: string; event_name: string | null; page_path: string | null; page_title: string | null
  duration_ms: number | null; scroll_depth: number | null; element_selector: string | null; props: Record<string, unknown> | null; created_at: string
}
export interface InsightItem { title: string; detail: string; evidence: string; severity?: 'good' | 'info' | 'warning' }
export interface InsightSection { key: string; title: string; items: InsightItem[] }
export interface InsightsResult {
  source: 'ai' | 'rules'; provider: string | null; cached: boolean; generated_at: string; ai_error?: string | null
  headline: string; sections: InsightSection[]; stats: Record<string, unknown>
}
