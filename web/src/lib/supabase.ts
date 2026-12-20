import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const isConfigured = Boolean(url && anon && !url.includes('YOUR-PROJECT'))
// The browser uses Supabase ONLY for sign-in / sign-up / password reset, with the PUBLIC anon key.
// All analytics data is requested from the FastAPI backend (see lib/http.ts), never directly from the database.
export const supabase = createClient(url || 'http://localhost:54321', anon || 'missing-key', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
})

/** Base URL of the FastAPI backend. It also serves tracker.js (the tracking snippet points here). */
export const API_URL = ((import.meta.env.VITE_API_URL as string | undefined) || 'http://localhost:8000').replace(/\/+$/, '')
