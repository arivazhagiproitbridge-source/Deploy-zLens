import type { ReactNode } from 'react'
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip, Bar, BarChart, XAxis, YAxis, CartesianGrid, Area, AreaChart } from 'recharts'
import { Card, CardContent, CardHeader, CardTitle } from './ui/card'
import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import { Skeleton } from './ui/misc'
import { cn, fmtNumber, label as prettify, countryName } from '@/lib/utils'
import { fmtBucket } from '@/lib/dates'
import type { BreakdownRow, SeriesPoint } from '@/lib/types'
import { Async } from './states'

export const COLORS = ['#6366f1', '#06b6d4', '#f59e0b', '#10b981', '#ec4899', '#8b5cf6', '#f97316', '#64748b']
const tipStyle = { borderRadius: 8, border: '1px solid hsl(var(--border))', background: 'hsl(var(--card))', fontSize: 12 }

export function StatCard({ title, value, hint, delta, invert, loading, icon }: {
  title: string; value: string; hint?: string; delta?: number | null; invert?: boolean; loading?: boolean; icon?: ReactNode
}) {
  const good = delta == null ? null : invert ? delta <= 0 : delta >= 0
  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">{title}{icon}</div>
        {loading ? <Skeleton className="mt-2 h-8 w-24" /> : <div className="mt-1 text-2xl font-semibold tracking-tight">{value}</div>}
        <div className="mt-1 flex min-h-4 items-center gap-1 text-xs text-muted-foreground">
          {!loading && delta != null && isFinite(delta) && (
            <span className={cn('inline-flex items-center font-medium', good ? 'text-success' : 'text-destructive')}>
              {delta >= 0 ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}{Math.abs(delta).toFixed(1)}%
            </span>
          )}
          {hint}
        </div>
      </CardContent>
    </Card>
  )
}
export function ChartCard({ title, action, children, className }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return <Card className={className}><CardHeader><CardTitle>{title}</CardTitle>{action}</CardHeader><CardContent>{children}</CardContent></Card>
}

export function TimeChart({ data, dataKey, bucket, color = COLORS[0], height = 220 }: { data: Record<string, unknown>[]; dataKey: string; bucket: 'hour' | 'day'; color?: string; height?: number }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ left: -16, right: 8, top: 8 }}>
        <defs><linearGradient id={`g-${dataKey}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity={0.3} /><stop offset="100%" stopColor={color} stopOpacity={0} /></linearGradient></defs>
        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
        <XAxis dataKey="bucket" tickFormatter={(v: string) => fmtBucket(v, bucket)} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} minTickGap={24} />
        <YAxis allowDecimals={false} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
        <Tooltip contentStyle={tipStyle} labelFormatter={(v) => fmtBucket(String(v), bucket)} />
        <Area type="monotone" dataKey={dataKey} stroke={color} strokeWidth={2} fill={`url(#g-${dataKey})`} />
      </AreaChart>
    </ResponsiveContainer>
  )
}
export function SeriesChart({ q, dataKey, bucket, color }: { q: { isLoading: boolean; isError: boolean; error: unknown; data: SeriesPoint[] | undefined; refetch: () => unknown }; dataKey: string; bucket: 'hour' | 'day'; color?: string }) {
  return (
    <Async q={q} skeleton={<Skeleton className="h-[220px] w-full" />} isEmpty={(d) => d.every((p) => (p as unknown as Record<string, number>)[dataKey] === 0)}
      empty={<div className="flex h-[220px] items-center justify-center text-xs text-muted-foreground">No activity in this period</div>}>
      {(d) => <TimeChart data={d as unknown as Record<string, unknown>[]} dataKey={dataKey} bucket={bucket} color={color} />}
    </Async>
  )
}

export function DonutChart({ rows, format = prettify }: { rows: BreakdownRow[]; format?: (s: string) => string }) {
  const total = rows.reduce((a, r) => a + r.sessions, 0)
  return (
    <div className="flex items-center gap-4">
      <div className="h-[160px] w-[160px] shrink-0">
        <ResponsiveContainer>
          <PieChart>
            <Pie data={rows} dataKey="sessions" nameKey="label" innerRadius={48} outerRadius={74} paddingAngle={2} stroke="none">
              {rows.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
            </Pie>
            <Tooltip contentStyle={tipStyle} formatter={(v, n) => [fmtNumber(Number(v)), format(String(n))]} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul className="min-w-0 flex-1 space-y-1.5 text-xs">
        {rows.slice(0, 6).map((r, i) => (
          <li key={r.label} className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: COLORS[i % COLORS.length] }} />
            <span className="truncate">{format(r.label)}</span>
            <span className="ml-auto tabular-nums text-muted-foreground">{total ? Math.round((r.sessions / total) * 100) : 0}%</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
export function BreakdownCard({ title, q, format }: { title: string; q: Parameters<typeof Async<BreakdownRow[]>>[0]['q']; format?: (s: string) => string }) {
  return (
    <ChartCard title={title}>
      <Async q={q} skeleton={<Skeleton className="h-[160px] w-full" />}>{(rows) => <DonutChart rows={rows} format={format} />}</Async>
    </ChartCard>
  )
}
export function BarList({ rows, valueKey = 'sessions', format }: { rows: BreakdownRow[]; valueKey?: 'sessions' | 'visitors'; format?: (s: string) => string }) {
  const max = Math.max(1, ...rows.map((r) => r[valueKey]))
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.label} className="text-xs">
          <div className="mb-1 flex justify-between"><span className="truncate pr-2">{format ? format(r.label) : r.label}</span><span className="tabular-nums text-muted-foreground">{fmtNumber(r[valueKey])}</span></div>
          <div className="h-1.5 rounded-full bg-muted"><div className="h-1.5 rounded-full bg-primary" style={{ width: `${(r[valueKey] / max) * 100}%` }} /></div>
        </li>
      ))}
    </ul>
  )
}
export const countryFmt = (c: string) => countryName(c)

export function SimpleBars({ data, xKey, yKey, color = COLORS[0], height = 220, unit = '' }: { data: Record<string, unknown>[]; xKey: string; yKey: string; color?: string; height?: number; unit?: string }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ left: -12, right: 8, top: 8 }}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
        <XAxis dataKey={xKey} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
        <YAxis tick={{ fontSize: 11 }} tickLine={false} axisLine={false} unit={unit} />
        <Tooltip contentStyle={tipStyle} cursor={{ fill: 'hsl(var(--muted))' }} formatter={(v) => `${v}${unit}`} />
        <Bar dataKey={yKey} fill={color} radius={[4, 4, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  )
}
