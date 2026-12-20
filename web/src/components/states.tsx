import type { ReactNode } from 'react'
import { AlertCircle, Inbox, Globe } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button } from './ui/button'
import { Card, CardContent } from './ui/card'
import { Skeleton } from './ui/misc'

export function EmptyState({ title, hint, action, icon }: { title: string; hint?: string; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center">
      <div className="text-muted-foreground">{icon ?? <Inbox className="h-8 w-8" />}</div>
      <p className="text-sm font-medium">{title}</p>
      {hint && <p className="max-w-sm text-xs text-muted-foreground">{hint}</p>}
      {action}
    </div>
  )
}
export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  const msg = error instanceof Error ? error.message : 'Something went wrong'
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-8 text-center" role="alert">
      <AlertCircle className="h-7 w-7 text-destructive" />
      <p className="text-sm font-medium">Could not load this data</p>
      <p className="max-w-md text-xs text-muted-foreground">{msg}</p>
      {retry && <Button size="sm" variant="outline" onClick={retry}>Try again</Button>}
    </div>
  )
}
export function NoWebsite() {
  return (
    <Card><CardContent><EmptyState icon={<Globe className="h-8 w-8" />} title="Add your first website"
      hint="Register a website to get a tracking snippet. Data appears here as soon as visitors open the page."
      action={<Link to="/websites"><Button size="sm">Add website</Button></Link>} /></CardContent></Card>
  )
}
export function SelectSiteHint({ what }: { what: string }) {
  return <Card><CardContent><EmptyState title="Select a single website" hint={`${what} works on one website at a time. Pick one in the header.`} /></CardContent></Card>
}
/** Skeleton while loading, error with retry, empty state, else the content. Keeps zero data distinct from loading/failed. */
export function Async<T>({ q, empty, isEmpty, skeleton, children }: {
  q: { isLoading: boolean; isError: boolean; error: unknown; data: T | undefined; refetch: () => unknown }
  empty?: ReactNode; isEmpty?: (d: T) => boolean; skeleton?: ReactNode; children: (d: T) => ReactNode
}) {
  if (q.isLoading) return <>{skeleton ?? <div className="space-y-2 p-2"><Skeleton className="h-6 w-full" /><Skeleton className="h-6 w-4/5" /><Skeleton className="h-6 w-3/5" /></div>}</>
  if (q.isError) return <ErrorState error={q.error} retry={() => void q.refetch()} />
  if (q.data === undefined) return null
  if (isEmpty ? isEmpty(q.data) : Array.isArray(q.data) && q.data.length === 0) return <>{empty ?? <EmptyState title="No data for this period" hint="Try a wider date range, or check that the tracker is installed." />}</>
  return <>{children(q.data)}</>
}
