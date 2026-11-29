import { describe, expect, it, vi } from "vitest"

import { GET } from "@/app/api/health/route"
import { healthResponseSchema } from "@/lib/health"
import { pactSchema } from "@/lib/pact"

vi.mock("next/server", async () => {
  const actual = await vi.importActual<typeof import("next/server")>("next/server")
  return {
    ...actual,
    connection: async () => undefined,
  }
})

const SECRET = "super-secret-pollar-key"

function restoreEnv(key: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[key]
    return
  }
  process.env[key] = value
}

describe("pact schema", () => {
  it("accepts a ledger row and rejects an unknown status", () => {
    const pact = pactSchema.parse({
      id: "33333333-3333-4333-8333-333333333333",
      title: "Design handoff",
      description: null,
      status: "VERIFYING",
      amount_usdc: "12.5",
      creator_wallet: null,
      counterparty_wallet: null,
      locale: "pt",
      created_at: "2026-11-29T00:00:00.000Z",
      updated_at: "2026-11-29T00:00:00.000Z",
    })

    expect(pact.amount_usdc).toBe(12.5)
    expect(pact.status).toBe("VERIFYING")

    const invalid = pactSchema.safeParse({
      ...pact,
      status: "OPEN",
    })
    expect(invalid.success).toBe(false)
  })
})

describe("/api/health", () => {
  it("returns the structured envelope and never leaks env values", async () => {
    const previous = {
      url: process.env.NEXT_PUBLIC_SUPABASE_URL,
      anon: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      pollar: process.env.NEXT_PUBLIC_POLLAR_API_KEY,
      rpc: process.env.NEXT_PUBLIC_SOLANA_RPC_URL,
      built: process.env.NEXT_PUBLIC_BUILD_TIMESTAMP,
    }

    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co"
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "sb_publishable_example"
    process.env.NEXT_PUBLIC_POLLAR_API_KEY = SECRET
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL = "https://api.devnet.solana.com"
    process.env.NEXT_PUBLIC_BUILD_TIMESTAMP = "2026-11-29T00:00:00.000Z"

    try {
      const response = await GET(new Request("http://localhost/api/health"))
      expect(response.status).toBe(200)

      const json: unknown = await response.json()
      const body = healthResponseSchema.parse(json)

      expect(body.ok).toBe(true)
      expect(body.error).toBeNull()
      expect(body.supabaseConfigured).toBe(true)
      expect(body.pollarConfigured).toBe(true)
      expect(body.data?.service).toBe("pacto")
      expect(body.data?.solanaRpcConfigured).toBe(true)
      expect(body.data?.buildTimestamp).toBe("2026-11-29T00:00:00.000Z")
      expect(JSON.stringify(json)).not.toContain(SECRET)
      expect(JSON.stringify(json)).not.toContain("sb_publishable_example")
    } finally {
      restoreEnv("NEXT_PUBLIC_SUPABASE_URL", previous.url)
      restoreEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", previous.anon)
      restoreEnv("NEXT_PUBLIC_POLLAR_API_KEY", previous.pollar)
      restoreEnv("NEXT_PUBLIC_SOLANA_RPC_URL", previous.rpc)
      restoreEnv("NEXT_PUBLIC_BUILD_TIMESTAMP", previous.built)
    }
  })
})
