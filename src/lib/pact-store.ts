import { logError } from "@/lib/logger"
import { listMemoryPacts, upsertMemoryPact } from "@/lib/memory-store"
import { parsePact, type Pact, type PactStatus } from "@/lib/pact"

type PactPatch = Partial<
  Pick<
    Pact,
    | "status"
    | "verification_url"
    | "x402_signature"
    | "x402_explorer_url"
    | "settlement_signature"
    | "settlement_explorer_url"
    | "fund_signature"
    | "fund_explorer_url"
  >
>
import { createServerSupabase, isSupabaseConfigured } from "@/lib/supabase"

function remoteEnabled(): boolean {
  return process.env.VITEST !== "true" && isSupabaseConfigured()
}

export async function getPactById(id: string): Promise<Pact | null> {
  if (!remoteEnabled()) {
    return listMemoryPacts().find((pact) => pact.id === id) ?? null
  }

  const supabase = createServerSupabase()
  if (!supabase) {
    return listMemoryPacts().find((pact) => pact.id === id) ?? null
  }

  const { data, error } = await supabase.from("pacts").select("*").eq("id", id).maybeSingle()
  if (error) {
    logError(error, { source: "pacts", meta: { pactId: id } })
    return null
  }
  return data ? parsePact(data) : null
}

export async function listPacts(): Promise<Pact[]> {
  if (!remoteEnabled()) {
    return listMemoryPacts()
  }

  const supabase = createServerSupabase()
  if (!supabase) {
    return listMemoryPacts()
  }

  const { data, error } = await supabase.from("pacts").select("*").order("created_at", { ascending: false })
  if (error) {
    logError(error, { source: "pacts" })
    return []
  }
  return (data ?? []).flatMap((row) => {
    const pact = parsePact(row)
    return pact ? [pact] : []
  })
}

export async function insertPact(pact: Pact): Promise<Pact> {
  if (!remoteEnabled()) {
    upsertMemoryPact(pact)
    return pact
  }

  const supabase = createServerSupabase()
  if (!supabase) {
    upsertMemoryPact(pact)
    return pact
  }

  const { data, error } = await supabase
    .from("pacts")
    .insert({
      id: pact.id,
      title: pact.title,
      description: pact.description,
      status: pact.status,
      amount_usdc: pact.amount_usdc,
      creator_wallet: pact.creator_wallet,
      counterparty_wallet: pact.counterparty_wallet,
      locale: pact.locale,
      verification_url: pact.verification_url,
    })
    .select("*")
    .single()

  if (error) {
    logError(error, { source: "pacts", meta: { pactId: pact.id } })
    throw new Error("The pact could not be saved.")
  }

  return parsePact(data) ?? pact
}

export async function markPactFunded(
  id: string,
  funding: { signature: string; explorerUrl: string },
): Promise<Pact | null> {
  const current = await getPactById(id)
  if (!current) {
    return null
  }

  const next: Pact = {
    ...current,
    status: "FUNDED" satisfies PactStatus,
    fund_signature: funding.signature,
    fund_explorer_url: funding.explorerUrl,
    updated_at: new Date().toISOString(),
  }

  if (!remoteEnabled()) {
    upsertMemoryPact(next)
    return next
  }

  const supabase = createServerSupabase()
  if (!supabase) {
    upsertMemoryPact(next)
    return next
  }

  const { data, error } = await supabase
    .from("pacts")
    .update({
      status: "FUNDED",
      fund_signature: funding.signature,
      fund_explorer_url: funding.explorerUrl,
    })
    .eq("id", id)
    .select("*")
    .single()

  if (error) {
    logError(error, { source: "pacts", meta: { pactId: id, signature: funding.signature } })
    throw new Error("The pact was locked on Devnet, but the ledger update failed.")
  }

  const saved = parsePact(data)
  if (saved) {
    upsertMemoryPact(saved)
  }
  return saved
}

export async function savePactPatch(id: string, patch: PactPatch): Promise<Pact | null> {
  const current = await getPactById(id)
  if (!current) {
    return null
  }

  const next: Pact = {
    ...current,
    ...patch,
    updated_at: new Date().toISOString(),
  }

  if (!remoteEnabled()) {
    upsertMemoryPact(next)
    return next
  }

  const supabase = createServerSupabase()
  if (!supabase) {
    upsertMemoryPact(next)
    return next
  }

  const { data, error } = await supabase.from("pacts").update(patch).eq("id", id).select("*").single()
  if (error) {
    logError(error, { source: "pacts", meta: { pactId: id, status: patch.status } })
    throw new Error("The pact ledger could not be updated.")
  }

  const saved = parsePact(data)
  if (saved) {
    upsertMemoryPact(saved)
  }
  return saved
}
