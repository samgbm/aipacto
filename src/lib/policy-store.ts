import { defaultPolicy, type GuardrailPolicy } from "@/lib/guardrails"
import { logError } from "@/lib/logger"
import { listMemoryPacts } from "@/lib/memory-store"
import { createServerSupabase, isSupabaseConfigured } from "@/lib/supabase"

type PolicyRow = {
  wallet_address: string
  per_tx_cap_usdc: number | string | null
  daily_cap_usdc: number | string | null
  emergency_freeze: boolean
  blocked_domains: string[] | null
  status: string
}

const policies = new Map<string, GuardrailPolicy>()
const telemetry: Array<Record<string, unknown>> = []

/** The spend check could not be read. Callers must not build a transaction. */
export class GuardrailStoreError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = "GuardrailStoreError"
  }
}

export function resetPolicyMemory(): void {
  policies.clear()
  telemetry.length = 0
}

export function listMemoryTelemetry(): Array<Record<string, unknown>> {
  return telemetry.map((entry) => ({ ...entry }))
}

function remoteEnabled(): boolean {
  return process.env.VITEST !== "true" && isSupabaseConfigured()
}

function asNumber(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value
  }
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) {
    return Number(value)
  }
  return fallback
}

export function normalizeDomains(domains: string[]): string[] {
  const unique = new Set<string>()
  for (const domain of domains) {
    const cleaned = domain.trim().toLowerCase()
    if (cleaned && cleaned.length <= 80) {
      unique.add(cleaned)
    }
  }
  return [...unique].slice(0, 40)
}

function fromRow(row: PolicyRow): GuardrailPolicy {
  const base = defaultPolicy(row.wallet_address)
  return {
    walletAddress: row.wallet_address,
    maxPerTxUsdc: asNumber(row.per_tx_cap_usdc, base.maxPerTxUsdc),
    dailyLimitUsdc: asNumber(row.daily_cap_usdc, base.dailyLimitUsdc),
    isFrozen: row.emergency_freeze || row.status === "FROZEN",
    blockedDomains: Array.isArray(row.blocked_domains)
      ? normalizeDomains(row.blocked_domains.filter((item) => typeof item === "string"))
      : base.blockedDomains,
  }
}

export async function getPolicy(walletAddress: string): Promise<GuardrailPolicy> {
  const cached = policies.get(walletAddress)
  if (!remoteEnabled()) {
    return cached ?? defaultPolicy(walletAddress)
  }

  const supabase = createServerSupabase()
  if (!supabase) {
    throw new GuardrailStoreError("The guardrail policy store is unavailable.")
  }

  const { data, error } = await supabase
    .from("guardrail_policies")
    .select("wallet_address, per_tx_cap_usdc, daily_cap_usdc, emergency_freeze, blocked_domains, status")
    .eq("wallet_address", walletAddress)
    .maybeSingle()

  if (error) {
    logError(error, { source: "guardrail-policy", meta: { walletAddress } })
    throw new GuardrailStoreError("The guardrail policy could not be loaded.", { cause: error })
  }
  if (!data) {
    return cached ?? defaultPolicy(walletAddress)
  }

  const policy = fromRow(data)
  policies.set(walletAddress, policy)
  return policy
}

export async function savePolicy(policy: GuardrailPolicy): Promise<GuardrailPolicy> {
  const next: GuardrailPolicy = {
    ...policy,
    blockedDomains: normalizeDomains(policy.blockedDomains),
  }
  policies.set(next.walletAddress, next)

  if (!remoteEnabled()) {
    return next
  }

  const supabase = createServerSupabase()
  if (!supabase) {
    return next
  }

  const { error } = await supabase.from("guardrail_policies").upsert(
    {
      wallet_address: next.walletAddress,
      per_tx_cap_usdc: next.maxPerTxUsdc,
      daily_cap_usdc: next.dailyLimitUsdc,
      emergency_freeze: next.isFrozen,
      blocked_domains: next.blockedDomains,
      status: next.isFrozen ? "FROZEN" : "ACTIVE",
    },
    { onConflict: "wallet_address" },
  )

  if (error) {
    logError(error, { source: "guardrail-policy", meta: { walletAddress: next.walletAddress } })
    throw new Error("The guardrail policy could not be saved.")
  }

  return next
}

export function startOfUtcDay(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString()
}

const SPEND_STATUSES = new Set(["FUNDED", "VERIFYING", "SETTLED"])

export async function spentTodayUsdc(walletAddress: string, now = new Date()): Promise<number> {
  const start = startOfUtcDay(now)
  if (!remoteEnabled()) {
    return listMemoryPacts()
      .filter(
        (pact) =>
          pact.creator_wallet === walletAddress &&
          SPEND_STATUSES.has(pact.status) &&
          pact.updated_at >= start,
      )
      .reduce((sum, pact) => sum + (pact.amount_usdc ?? 0), 0)
  }

  const supabase = createServerSupabase()
  if (!supabase) {
    throw new GuardrailStoreError("Today's spend could not be loaded.")
  }

  const { data, error } = await supabase
    .from("pacts")
    .select("amount_usdc")
    .eq("creator_wallet", walletAddress)
    .in("status", ["FUNDED", "VERIFYING", "SETTLED"])
    .gte("updated_at", start)

  if (error) {
    logError(error, { source: "guardrail-spend", meta: { walletAddress } })
    throw new GuardrailStoreError("Today's spend could not be loaded.", { cause: error })
  }

  return (data ?? []).reduce((sum, row) => sum + asNumber(row.amount_usdc, 0), 0)
}

export async function recordTelemetry(entry: {
  correlationId: string
  level: "debug" | "info" | "warn" | "error"
  source: string
  message: string
  meta?: Record<string, unknown>
}): Promise<void> {
  telemetry.push({ ...entry, created_at: new Date().toISOString() })

  if (!remoteEnabled()) {
    return
  }

  const supabase = createServerSupabase()
  if (!supabase) {
    return
  }

  const { error } = await supabase.from("telemetry_logs").insert({
    correlation_id: entry.correlationId,
    level: entry.level,
    source: entry.source,
    message: entry.message,
    meta: (entry.meta ?? {}) as never,
  })

  if (error) {
    logError(error, {
      correlationId: entry.correlationId,
      source: "telemetry",
      meta: { message: entry.message },
    })
  }
}
