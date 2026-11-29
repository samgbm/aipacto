import { createClient, type SupabaseClient } from "@supabase/supabase-js"

import type { Database } from "@/lib/database.types"
import { log } from "@/lib/logger"

let browserClient: SupabaseClient<Database> | null = null

export function isSupabaseConfigured(env?: NodeJS.ProcessEnv): boolean {
  const url = env ? env.NEXT_PUBLIC_SUPABASE_URL : process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = env ? env.NEXT_PUBLIC_SUPABASE_ANON_KEY : process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  return Boolean(url?.trim() && anonKey?.trim())
}

function createSupabaseClient(key: string): SupabaseClient<Database> | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  if (!url || !key.trim()) {
    return null
  }

  return createClient<Database>(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  })
}

/** Browser client. Returns null when Supabase env vars are absent so the UI can use the memory ledger. */
export function createBrowserSupabase(): SupabaseClient<Database> | null {
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()
  if (!isSupabaseConfigured() || !anonKey) {
    return null
  }

  if (typeof window === "undefined") {
    return createSupabaseClient(anonKey)
  }

  browserClient ??= createSupabaseClient(anonKey)
  return browserClient
}

/**
 * Server client. Prefers the service role key and falls back to the publishable key.
 * Returns null when neither Supabase URL nor a key is configured.
 */
function serviceRoleKey(): string | undefined {
  if (typeof window !== "undefined") {
    return undefined
  }
  // Bracket access stays out of the client bundle. This module is imported by the dashboard.
  const value = process.env["SUPABASE_SERVICE_ROLE_KEY"]
  return value?.trim()
}

export function createServerSupabase(): SupabaseClient<Database> | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  const serviceKey = serviceRoleKey()
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()
  const key = serviceKey || anonKey

  if (!url || !key) {
    log({
      level: "info",
      source: "supabase",
      message: "Supabase env is missing. Callers should use the in-memory pact ledger.",
    })
    return null
  }

  return createSupabaseClient(key)
}
