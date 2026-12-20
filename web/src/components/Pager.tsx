import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from './ui/button'
export function Pager({ page, setPage, count, pageSize }: { page: number; setPage: (n: number) => void; count: number; pageSize: number }) {
  const pages = Math.max(1, Math.ceil(count / pageSize))
  return (
    <div className="flex items-center justify-between border-t border-border px-4 py-2 text-xs text-muted-foreground">
      <span>{count.toLocaleString()} total</span>
      <div className="flex items-center gap-1">
        <Button size="icon" variant="ghost" disabled={page === 0} onClick={() => setPage(page - 1)} aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></Button>
        <span>Page {page + 1} / {pages}</span>
        <Button size="icon" variant="ghost" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)} aria-label="Next page"><ChevronRight className="h-4 w-4" /></Button>
      </div>
    </div>
  )
}
