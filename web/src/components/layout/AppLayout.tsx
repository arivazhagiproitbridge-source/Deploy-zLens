import { useState } from 'react'
import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import {
  Activity, BarChart3, Bot, FileText, Filter, Globe, LayoutDashboard, LogOut, Menu, MousePointerClick, Moon, ScrollText, Settings, Sun, Users, Flame, X, Clock, type LucideIcon,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/context/AuthContext'
import { useSite } from '@/context/SiteContext'
import { useTheme } from '@/context/ThemeContext'
import { cn } from '@/lib/utils'
import { presetLabels, type Preset } from '@/lib/dates'
import { Button } from '../ui/button'
import { Input, Select } from '../ui/form'

const nav: { group: string; items: { to: string; label: string; icon: LucideIcon }[] }[] = [
  { group: 'Main', items: [
    { to: '/', label: 'Overview', icon: LayoutDashboard },
    { to: '/websites', label: 'Websites', icon: Globe },
  ] },
  { group: 'Analytics', items: [
    { to: '/traffic', label: 'Traffic Analytics', icon: BarChart3 },
    { to: '/pages', label: 'Pages & Screens', icon: FileText },
    { to: '/visitors', label: 'Visitors', icon: Users },
    { to: '/sessions', label: 'Sessions', icon: Clock },
  ] },
  { group: 'Behavior', items: [
    { to: '/heatmaps', label: 'Heatmaps', icon: Flame },
    { to: '/scroll', label: 'Scroll Analytics', icon: ScrollText },
    { to: '/events', label: 'Events', icon: MousePointerClick },
    { to: '/funnels', label: 'Funnels', icon: Filter },
  ] },
  { group: 'Intelligence', items: [{ to: '/insights', label: 'AI Insights', icon: Bot }] },
  { group: 'Account', items: [{ to: '/settings', label: 'Settings', icon: Settings }] },
]

export function Logo() {
  return (
    <div className="flex items-center gap-2 font-semibold">
      <span className="grid h-7 w-7 place-items-center rounded-lg bg-primary text-primary-foreground"><Activity className="h-4 w-4" /></span>
      <span className="text-base tracking-tight">zLens</span>
    </div>
  )
}

export function AppLayout() {
  const [open, setOpen] = useState(false)
  const { user, signOut } = useAuth()
  const { dark, toggle } = useTheme()
  const navigate = useNavigate()
  const { websites, selectedId, setSelectedId, rangeState, setRangeState } = useSite()

  const sidebar = (
    <nav className="flex h-full flex-col gap-4 overflow-y-auto p-3">
      <div className="flex items-center justify-between px-2 py-2"><Logo />
        <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setOpen(false)} aria-label="Close menu"><X className="h-4 w-4" /></Button>
      </div>
      {nav.map((g) => (
        <div key={g.group}>
          <p className="mb-1 px-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{g.group}</p>
          {g.items.map((i) => (
            <NavLink key={i.to} to={i.to} end={i.to === '/'} onClick={() => setOpen(false)}
              className={({ isActive }) => cn('flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition-colors',
                isActive ? 'bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}>
              <i.icon className="h-4 w-4" />{i.label}
            </NavLink>
          ))}
        </div>
      ))}
    </nav>
  )

  return (
    <div className="min-h-screen lg:flex">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 border-r border-border bg-card lg:block">{sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden"><div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          <aside className="absolute left-0 top-0 h-full w-64 border-r border-border bg-card">{sidebar}</aside></div>
      )}
      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex flex-wrap items-center gap-2 border-b border-border bg-background/90 px-4 py-2.5 backdrop-blur">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu"><Menu className="h-4 w-4" /></Button>
          <Select aria-label="Select website" className="w-auto min-w-44 max-w-60 font-medium" value={selectedId} onChange={(e) => setSelectedId(e.target.value)}>
            <option value="all">All websites</option>
            {websites.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </Select>
          <Select aria-label="Date range" className="w-auto" value={rangeState.preset} onChange={(e) => setRangeState({ ...rangeState, preset: e.target.value as Preset })}>
            {(Object.keys(presetLabels) as Preset[]).map((p) => <option key={p} value={p}>{presetLabels[p]}</option>)}
          </Select>
          {rangeState.preset === 'custom' && (
            <div className="flex items-center gap-1 text-xs text-muted-foreground">
              <Input type="date" aria-label="From date" className="w-36" value={rangeState.customFrom} max={rangeState.customTo || undefined} onChange={(e) => setRangeState({ ...rangeState, customFrom: e.target.value })} />
              to
              <Input type="date" aria-label="To date" className="w-36" value={rangeState.customTo} min={rangeState.customFrom || undefined} onChange={(e) => setRangeState({ ...rangeState, customTo: e.target.value })} />
            </div>
          )}
          <div className="ml-auto flex items-center gap-1">
            <Button variant="ghost" size="icon" onClick={toggle} aria-label="Toggle dark mode">{dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}</Button>
            <span className="hidden max-w-40 truncate text-xs text-muted-foreground sm:inline">{user?.email}</span>
            <Button variant="ghost" size="icon" aria-label="Sign out" onClick={async () => { await signOut(); toast.success('Signed out'); navigate('/login') }}><LogOut className="h-4 w-4" /></Button>
          </div>
        </header>
        <main className="mx-auto max-w-7xl space-y-5 p-4 lg:p-6"><Outlet /></main>
      </div>
    </div>
  )
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: React.ReactNode }) {
  const { site, websites } = useSite()
  return (
    <div className="flex flex-wrap items-end justify-between gap-2">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        <p className="text-sm text-muted-foreground">{subtitle ?? ''}{subtitle ? ' · ' : ''}{site ? site.name : websites.length ? 'All websites' : ''}</p>
      </div>
      {actions}
    </div>
  )
}
