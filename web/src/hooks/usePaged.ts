import { keepPreviousData, useQuery } from '@tanstack/react-query'

/** Small helper for paginated table queries (page index starts at 0). */
export function usePaged<T>(key: unknown[], pageSize: number, page: number, fetcher: (from: number, to: number) => Promise<{ rows: T[]; count: number }>, enabled = true) {
  return useQuery({
    queryKey: [...key, page, pageSize], enabled, placeholderData: keepPreviousData,
    queryFn: () => fetcher(page * pageSize, page * pageSize + pageSize - 1),
  })
}
