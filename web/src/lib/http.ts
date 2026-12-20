import { API_URL, supabase } from './supabase'

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) { super(message); this.status = status }
}

type Params = Record<string, string | number | boolean | null | undefined>
interface Options { method?: 'GET' | 'POST' | 'PUT' | 'DELETE'; params?: Params; body?: unknown }

/** FastAPI errors: {detail: "text"} or {detail: [{loc, msg}, ...]} for validation problems. */
function messageFrom(detail: unknown, status: number): string {
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail) && detail.length) {
    const d = detail[0] as { loc?: unknown[]; msg?: string }
    const field = d.loc?.filter((x) => x !== 'body' && x !== 'query').join('.')
    return field ? `${field}: ${d.msg ?? 'invalid'}` : d.msg ?? 'Invalid request'
  }
  return status === 401 ? 'Please sign in again.' : `Request failed (${status})`
}

/** Calls the zLens API with the signed-in user's Supabase access token. */
export async function api<T>(path: string, { method = 'GET', params, body }: Options = {}): Promise<T> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(params ?? {})) if (v !== null && v !== undefined && v !== '') qs.set(k, String(v))
  const url = `${API_URL}${path}${qs.size ? `?${qs}` : ''}`
  let res: Response
  try {
    res = await fetch(url, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new ApiError(`Cannot reach the zLens API at ${API_URL}. Is the backend running?`, 0)
  }
  if (res.status === 204) return undefined as T
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(messageFrom(json?.detail, res.status), res.status)
  return json as T
}
