import type { Pact } from "@/lib/pact"

type Listener = (pacts: Pact[]) => void

const listeners = new Set<Listener>()
let pacts: Pact[] = []
let seeded = false

function emit(): void {
  const snapshot = listMemoryPacts()
  for (const listener of listeners) {
    listener(snapshot)
  }
}

export function listMemoryPacts(): Pact[] {
  return [...pacts]
}

export function replaceMemoryPacts(next: Pact[]): void {
  pacts = [...next].sort((a, b) => b.created_at.localeCompare(a.created_at))
  emit()
}

export function upsertMemoryPact(pact: Pact): void {
  const without = pacts.filter((item) => item.id !== pact.id)
  pacts = [pact, ...without].sort((a, b) => b.created_at.localeCompare(a.created_at))
  emit()
}

export function subscribeMemoryPacts(listener: Listener): () => void {
  listeners.add(listener)
  listener(listMemoryPacts())
  return () => {
    listeners.delete(listener)
  }
}

export function resetMemoryPacts(): void {
  pacts = []
  seeded = false
  emit()
}

export function seedMemoryPacts(): void {
  if (seeded || pacts.length > 0) {
    return
  }

  const now = new Date().toISOString()
  pacts = [
    {
      id: "11111111-1111-4111-8111-111111111111",
      title: "Escrow the design handoff",
      description: "Local demo row. Connect Supabase to follow the live ledger.",
      status: "DRAFT",
      amount_usdc: 250,
      creator_wallet: null,
      counterparty_wallet: null,
      locale: "en",
      created_at: now,
      updated_at: now,
      fund_signature: null,
      fund_explorer_url: null,
      verification_url: null,
      x402_signature: null,
      x402_explorer_url: null,
      settlement_signature: null,
      settlement_explorer_url: null,
    },
    {
      id: "22222222-2222-4222-8222-222222222222",
      title: "Junta savings circle",
      description: "A social pact waiting on its first deposit.",
      status: "FUNDED",
      amount_usdc: 80,
      creator_wallet: null,
      counterparty_wallet: null,
      locale: "es",
      created_at: now,
      updated_at: now,
      fund_signature: null,
      fund_explorer_url: null,
      verification_url: null,
      x402_signature: null,
      x402_explorer_url: null,
      settlement_signature: null,
      settlement_explorer_url: null,
    },
  ]
  seeded = true
  emit()
}
