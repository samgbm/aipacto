import { z } from "zod"

export const healthResponseSchema = z.object({
  ok: z.boolean(),
  data: z
    .object({
      service: z.literal("pacto"),
      status: z.enum(["ok", "degraded"]),
      supabaseConfigured: z.boolean(),
      pollarConfigured: z.boolean(),
      solanaRpcConfigured: z.boolean(),
      buildTimestamp: z.string().min(1),
    })
    .nullable(),
  error: z.string().nullable(),
  timestamp: z.string().min(1),
  supabaseConfigured: z.boolean(),
  pollarConfigured: z.boolean(),
})

export type HealthResponse = z.infer<typeof healthResponseSchema>

export type RuntimeFlags = {
  supabaseConfigured: boolean
  pollarConfigured: boolean
  solanaRpcConfigured: boolean
}

function isSet(value: string | undefined): boolean {
  return typeof value === "string" && value.trim().length > 0
}

export function readRuntimeFlags(env?: NodeJS.ProcessEnv): RuntimeFlags {
  // Direct property access is required. A dynamic read of `process.env` is empty
  // in the browser bundle, so the client never sees NEXT_PUBLIC_* values.
  if (!env) {
    return {
      supabaseConfigured:
        isSet(process.env.NEXT_PUBLIC_SUPABASE_URL) && isSet(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
      pollarConfigured: isSet(process.env.NEXT_PUBLIC_POLLAR_API_KEY),
      solanaRpcConfigured: isSet(process.env.NEXT_PUBLIC_SOLANA_RPC_URL),
    }
  }

  return {
    supabaseConfigured: isSet(env.NEXT_PUBLIC_SUPABASE_URL) && isSet(env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
    pollarConfigured: isSet(env.NEXT_PUBLIC_POLLAR_API_KEY),
    solanaRpcConfigured: isSet(env.NEXT_PUBLIC_SOLANA_RPC_URL),
  }
}

export function buildHealthPayload(
  options: {
    env?: NodeJS.ProcessEnv
    now?: Date
    buildTimestamp?: string
  } = {},
): HealthResponse {
  const flags = options.env ? readRuntimeFlags(options.env) : readRuntimeFlags()
  const now = options.now ?? new Date()
  const buildTimestamp =
    options.buildTimestamp ??
    options.env?.NEXT_PUBLIC_BUILD_TIMESTAMP ??
    process.env.NEXT_PUBLIC_BUILD_TIMESTAMP ??
    now.toISOString()

  return {
    ok: true,
    data: {
      service: "pacto",
      status: "ok",
      supabaseConfigured: flags.supabaseConfigured,
      pollarConfigured: flags.pollarConfigured,
      solanaRpcConfigured: flags.solanaRpcConfigured,
      buildTimestamp,
    },
    error: null,
    timestamp: now.toISOString(),
    supabaseConfigured: flags.supabaseConfigured,
    pollarConfigured: flags.pollarConfigured,
  }
}
