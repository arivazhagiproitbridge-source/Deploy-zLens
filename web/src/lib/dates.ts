// Date-range helpers. "Today" etc. are computed in the SELECTED WEBSITE's timezone so charts match what the owner expects.
export type Preset = 'today' | 'yesterday' | '7d' | '30d' | '90d' | 'custom'
export interface RangeState { preset: Preset; customFrom: string; customTo: string } // custom: yyyy-mm-dd
export interface Range { from: Date; to: Date; bucket: 'hour' | 'day' }

export const presetLabels: Record<Preset, string> = {
  today: 'Today', yesterday: 'Yesterday', '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days', custom: 'Custom range',
}

function tzOffsetMs(ts: number, tz: string) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
  const p = Object.fromEntries(f.formatToParts(new Date(ts)).map((x) => [x.type, Number(x.value)]))
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ts / 1000) * 1000
}
/** UTC instant of local midnight for y-m-d in tz */
export function zonedMidnight(y: number, m: number, d: number, tz: string) {
  const guess = Date.UTC(y, m - 1, d)
  let t = guess - tzOffsetMs(guess, tz)
  t = guess - tzOffsetMs(t, tz)
  return t
}
function localYmd(ts: number, tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ts)).map((x) => [x.type, x.value]))
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day) }
}
const addDays = ({ y, m, d }: { y: number; m: number; d: number }, n: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d + n))
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() }
}

export function computeRange(state: RangeState, tz: string, nowMs = Date.now()): Range {
  const today = localYmd(nowMs, tz)
  const mid = (o: { y: number; m: number; d: number }) => zonedMidnight(o.y, o.m, o.d, tz)
  let from: number, to: number
  switch (state.preset) {
    case 'today': from = mid(today); to = mid(addDays(today, 1)); break
    case 'yesterday': from = mid(addDays(today, -1)); to = mid(today); break
    case '7d': from = mid(addDays(today, -6)); to = mid(addDays(today, 1)); break
    case '30d': from = mid(addDays(today, -29)); to = mid(addDays(today, 1)); break
    case '90d': from = mid(addDays(today, -89)); to = mid(addDays(today, 1)); break
    default: {
      const [fy, fm, fd] = (state.customFrom || '').split('-').map(Number)
      const [ty, tm, td] = (state.customTo || '').split('-').map(Number)
      if (!fy || !ty) { from = mid(addDays(today, -6)); to = mid(addDays(today, 1)); break }
      from = zonedMidnight(fy, fm, fd, tz); to = mid(addDays({ y: ty, m: tm, d: td }, 1))
      if (to <= from) to = mid(addDays({ y: fy, m: fm, d: fd }, 1))
    }
  }
  // Round "now" up to the minute so query keys stay stable between re-renders.
  return { from: new Date(from), to: new Date(to), bucket: to - from <= 2 * 86400000 ? 'hour' : 'day' }
}
export const previousRange = (r: Range): Range => {
  const len = r.to.getTime() - r.from.getTime()
  return { from: new Date(r.from.getTime() - len), to: r.from, bucket: r.bucket }
}
export const iso = (d: Date) => d.toISOString()
export function fmtBucket(label: string, bucket: 'hour' | 'day') {
  // label arrives as 'YYYY-MM-DDTHH:mm:ss' (already in the site's timezone)
  const [d, t] = label.split('T')
  const [, mo, da] = d.split('-')
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  return bucket === 'hour' ? `${t.slice(0, 5)}` : `${months[Number(mo) - 1]} ${Number(da)}`
}
