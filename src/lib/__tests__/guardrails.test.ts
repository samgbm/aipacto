import { beforeEach, describe, expect, it, vi } from "vitest"

import { POST as fundPact } from "@/app/api/pacts/[id]/fund/route"
import { POST as checkGuardrail } from "@/app/api/guardrails/route"
import { explorerTxUrl, pactMemo, toBaseUnits } from "@/lib/chain"
import { evaluateGuardrail, defaultPolicy } from "@/lib/guardrails"
import { resetMemoryPacts, upsertMemoryPact } from "@/lib/memory-store"
import { resetPolicyMemory, savePolicy } from "@/lib/policy-store"
import { lockPactFunds } from "@/lib/solana"

vi.mock("next/server", async () => {
  const actual = await vi.importActual<typeof import("next/server")>("next/server")
  return {
    ...actual,
    connection: async () => undefined,
  }
})

vi.mock("@/lib/solana", async () => {
  const actual = await vi.importActual<typeof import("@/lib/solana")>("@/lib/solana")
  return {
    ...actual,
    lockPactFunds: vi.fn(),
  }
})

const WALLET = "PactoDemoDevnet11111111111111111111111111"
const PACT_ID = "44444444-4444-4444-8444-444444444444"

function draftPact(amount: number) {
  const now = "2026-11-29T12:00:00.000Z"
  return {
    id: PACT_ID,
    title: "Design handoff",
    description: "Ship the files",
    status: "DRAFT" as const,
    amount_usdc: amount,
    creator_wallet: WALLET,
    counterparty_wallet: null,
    locale: "en" as const,
    created_at: now,
    updated_at: now,
    fund_signature: null,
    fund_explorer_url: null,
    verification_url: null,
    x402_signature: null,
    x402_explorer_url: null,
    settlement_signature: null,
    settlement_explorer_url: null,
  }
}

describe("evaluateGuardrail", () => {
  const policy = defaultPolicy(WALLET)

  it("allows a transfer inside the per-transaction and daily caps", () => {
    const decision = evaluateGuardrail(policy, { amountUsdc: 10, spentTodayUsdc: 0 })
    expect(decision.allowed).toBe(true)
    expect(decision.reasons).toEqual([])
    expect(decision.riskScore).toBeGreaterThanOrEqual(0)
    expect(decision.riskScore).toBeLessThan(100)
  })

  it("blocks a transfer over the per-transaction cap", () => {
    const decision = evaluateGuardrail(policy, { amountUsdc: 200, spentTodayUsdc: 0 })
    expect(decision.allowed).toBe(false)
    expect(decision.riskScore).toBeGreaterThanOrEqual(90)
    expect(decision.reasons.some((reason) => reason.includes("per-transaction cap"))).toBe(true)
  })

  it("blocks every transfer while the wallet is frozen", () => {
    const decision = evaluateGuardrail(
      { ...policy, isFrozen: true },
      { amountUsdc: 5, spentTodayUsdc: 0 },
    )
    expect(decision.allowed).toBe(false)
    expect(decision.riskScore).toBe(100)
    expect(decision.reasons.some((reason) => reason.includes("Emergency freeze"))).toBe(true)
  })

  it("blocks a destination that matches a scam pattern", () => {
    const decision = evaluateGuardrail(policy, {
      amountUsdc: 5,
      spentTodayUsdc: 0,
      domain: "https://claim-airdrop.example",
    })
    expect(decision.allowed).toBe(false)
    expect(decision.reasons.some((reason) => reason.includes("claim-airdrop"))).toBe(true)
  })
})

describe("chain memo", () => {
  it("formats the audit memo and the Devnet explorer link", () => {
    expect(pactMemo(PACT_ID, "fund")).toBe(`pacto:${PACT_ID}:fund`)
    expect(explorerTxUrl("sig123")).toBe("https://explorer.solana.com/tx/sig123?cluster=devnet")
    expect(toBaseUnits(10, 6)).toBe(BigInt(10_000_000))
  })
})

describe("guardrail API", () => {
  beforeEach(() => {
    resetPolicyMemory()
  })

  it("returns HTTP 403 for a 200 USDC test and does not report a transaction", async () => {
    const response = await checkGuardrail(
      new Request("http://localhost/api/guardrails", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ wallet: WALLET, intent: "test-block", amountUsdc: 200 }),
      }),
    )

    expect(response.status).toBe(403)
    const body = (await response.json()) as {
      ok: boolean
      error: string
      data: { transactionSent: boolean; decision: { allowed: boolean } }
    }
    expect(body.ok).toBe(false)
    expect(body.error).toBe("BLOCKED BY GUARDRAIL")
    expect(body.data.transactionSent).toBe(false)
    expect(body.data.decision.allowed).toBe(false)
    expect(lockPactFunds).not.toHaveBeenCalled()
  })
})

describe("fund route", () => {
  beforeEach(() => {
    resetPolicyMemory()
    resetMemoryPacts()
    vi.mocked(lockPactFunds).mockReset()
  })

  it("rejects a frozen wallet before any escrow transaction is built", async () => {
    upsertMemoryPact(draftPact(5))
    await savePolicy({ ...defaultPolicy(WALLET), isFrozen: true })

    const response = await fundPact(
      new Request(`http://localhost/api/pacts/${PACT_ID}/fund`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ wallet: WALLET }),
      }),
      { params: Promise.resolve({ id: PACT_ID }) },
    )

    expect(response.status).toBe(403)
    expect(lockPactFunds).not.toHaveBeenCalled()
  })

  it("locks funds only after the guardrail allows the transfer", async () => {
    upsertMemoryPact(draftPact(10))
    vi.mocked(lockPactFunds).mockResolvedValue({
      signature: "sig123",
      explorerUrl: explorerTxUrl("sig123"),
      memo: pactMemo(PACT_ID, "fund"),
      vaultAddress: "vault",
      escrowAddress: "escrow",
      settlement: "usdc",
      amountUsdc: 10,
    })

    const response = await fundPact(
      new Request(`http://localhost/api/pacts/${PACT_ID}/fund`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ wallet: WALLET }),
      }),
      { params: Promise.resolve({ id: PACT_ID }) },
    )

    expect(response.status).toBe(200)
    expect(lockPactFunds).toHaveBeenCalledOnce()
    const body = (await response.json()) as { data: { lock: { explorerUrl: string; memo: string } } }
    expect(body.data.lock.memo).toBe(`pacto:${PACT_ID}:fund`)
    expect(body.data.lock.explorerUrl).toContain("explorer.solana.com/tx/sig123")
  })
})
