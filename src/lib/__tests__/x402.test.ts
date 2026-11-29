import { beforeEach, describe, expect, it, vi } from "vitest"

import { POST as listTools } from "@/app/api/mcp/route"
import { POST as verifyMilestone } from "@/app/api/verify-milestone/route"
import { resetMemoryPacts, upsertMemoryPact } from "@/lib/memory-store"
import { releaseEscrowOnSolana } from "@/lib/solana"
import { buildX402Challenge, matchX402Payment, parseX402RequiredHeader, PAYMENT_REQUIRED_HEADER, PAYMENT_SIGNATURE_HEADER, X402_MIN_LAMPORTS } from "@/lib/x402"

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
    verifyX402Payment: vi.fn(async () => {
      throw new actual.SolanaEscrowError("The x402 payment is not confirmed on Solana Devnet.")
    }),
    releaseEscrowOnSolana: vi.fn(),
  }
})

const PACT_ID = "55555555-5555-4555-8555-555555555555"

function fundedPact() {
  const now = "2026-11-29T12:00:00.000Z"
  return {
    id: PACT_ID,
    title: "Ship the README",
    description: "Verify: https://github.com/vercel/next.js",
    status: "FUNDED" as const,
    amount_usdc: 10,
    creator_wallet: "PactoDemoDevnet11111111111111111111111111",
    counterparty_wallet: null,
    locale: "en" as const,
    created_at: now,
    updated_at: now,
    fund_signature: "fundsig",
    fund_explorer_url: "https://explorer.solana.com/tx/fundsig?cluster=devnet",
    verification_url: "https://github.com/vercel/next.js",
    x402_signature: null,
    x402_explorer_url: null,
    settlement_signature: null,
    settlement_explorer_url: null,
  }
}

describe("x402 challenge", () => {
  beforeEach(() => {
    resetMemoryPacts()
    upsertMemoryPact(fundedPact())
    vi.mocked(releaseEscrowOnSolana).mockReset()
  })

  it("returns HTTP 402 and a parseable payment header when no signature is sent", async () => {
    const response = await verifyMilestone(
      new Request("http://localhost/api/verify-milestone", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pactId: PACT_ID }),
      }),
    )

    expect(response.status).toBe(402)
    const header = response.headers.get(PAYMENT_REQUIRED_HEADER)
    const challenge = parseX402RequiredHeader(header)
    const body = (await response.json()) as {
      ok: boolean
      error: string
      protocol: string
      network: string
      amountUsdc: number
      payTo: string
      memo: string
      data: { payTo: string; memo: string }
    }

    expect(challenge).toEqual(buildX402Challenge(PACT_ID))
    expect(challenge).toMatchObject({
      protocol: "x402",
      network: "solana-devnet",
      amountUsdc: 0.01,
      memo: `x402:pacto:${PACT_ID}`,
    })
    expect(body.ok).toBe(false)
    expect(body.error).toBe("Payment Required")
    expect(body.protocol).toBe("x402")
    expect(body.network).toBe("solana-devnet")
    expect(body.amountUsdc).toBe(0.01)
    expect(body.memo).toBe(`x402:pacto:${PACT_ID}`)
    expect(body.data.payTo).toBe(challenge?.payTo)
    expect(body.payTo).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/)
    expect(releaseEscrowOnSolana).not.toHaveBeenCalled()
  })

  it("rejects a tampered x402 header and an unconfirmed signature", async () => {
    expect(parseX402RequiredHeader(JSON.stringify({ ...buildX402Challenge(PACT_ID), amountUsdc: 1 }))).toBeNull()

    const response = await verifyMilestone(
      new Request("http://localhost/api/verify-milestone", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [PAYMENT_SIGNATURE_HEADER]: "5".repeat(88),
        },
        body: JSON.stringify({ pactId: PACT_ID }),
      }),
    )

    expect(response.status).toBe(402)
    expect(parseX402RequiredHeader(response.headers.get(PAYMENT_REQUIRED_HEADER))?.memo).toBe(`x402:pacto:${PACT_ID}`)
    expect(releaseEscrowOnSolana).not.toHaveBeenCalled()
  })

  it("accepts a confirmed memo plus a Devnet transfer to the oracle", () => {
    const challenge = buildX402Challenge(PACT_ID)
    const matched = matchX402Payment({
      instructions: [
        { program: "spl-memo", parsed: challenge.memo },
        {
          program: "system",
          parsed: { type: "transfer", info: { destination: challenge.payTo, lamports: X402_MIN_LAMPORTS, source: "vault" } },
        },
      ],
      memo: challenge.memo,
      payTo: challenge.payTo,
      usdcDestinations: [],
      usdcMint: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
      minUsdcBaseUnits: BigInt(10_000),
      minLamports: X402_MIN_LAMPORTS,
    })

    expect(matched).toEqual({ asset: "sol" })
    expect(
      matchX402Payment({
        instructions: [{ program: "spl-memo", parsed: "x402:pacto:other" }],
        memo: challenge.memo,
        payTo: challenge.payTo,
        usdcDestinations: [],
        usdcMint: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
        minUsdcBaseUnits: BigInt(10_000),
        minLamports: X402_MIN_LAMPORTS,
      }),
    ).toBeNull()
  })
})

describe("MCP tools/list", () => {
  it("returns the three Pacto tools", async () => {
    const response = await listTools(
      new Request("http://localhost/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
    )
    const body = (await response.json()) as { result: { tools: Array<{ name: string }> } }
    expect(response.status).toBe(200)
    expect(body.result.tools.map((tool) => tool.name)).toEqual(["create_pact", "check_guardrail", "verify_milestone"])
  })
})

describe("scam shield heuristics", () => {
  it("flags a claim page and leaves a public repository alone", async () => {
    const { assessScrapeForScam } = await import("@/lib/firecrawl")
    const phishing = assessScrapeForScam({
      url: "https://claim-airdrop.example/drop",
      title: "Claim free USDC",
      markdown: "Connect wallet to claim. Enter your seed phrase.",
    })
    const github = assessScrapeForScam({
      url: "https://github.com/vercel/next.js",
      title: "vercel/next.js",
      markdown: "The React Framework for the Web.",
    })

    expect(phishing.suspicious).toBe(true)
    expect(phishing.signals.length).toBeGreaterThan(0)
    expect(github.suspicious).toBe(false)
  })
})
