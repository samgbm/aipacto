import { connection } from "next/server"
import { z } from "zod"

import { assertPublicHttpUrl } from "@/lib/firecrawl"
import { apiJson } from "@/lib/http"
import { createCorrelationId, logError } from "@/lib/logger"
import { insertPact, listPacts } from "@/lib/pact-store"
import { pactLocaleSchema, pactSchema } from "@/lib/pact"

const createBody = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(500).nullable().optional(),
  amountUsdc: z.number().positive().max(1_000_000),
  wallet: z.string().trim().min(1).max(128).nullable().optional(),
  counterpartyWallet: z.string().trim().min(32).max(64).nullable().optional(),
  verificationUrl: z.string().trim().max(300).nullable().optional(),
  locale: pactLocaleSchema.optional(),
})

export async function GET(request: Request) {
  await connection()
  const correlationId = request.headers.get("x-correlation-id") ?? createCorrelationId()
  try {
    const pacts = await listPacts()
    return apiJson({ ok: true, data: { pacts } }, 200, correlationId)
  } catch (error) {
    logError(error, { correlationId, source: "api/pacts" })
    return apiJson({ ok: false, error: "The pact ledger could not be loaded." }, 500, correlationId)
  }
}

export async function POST(request: Request) {
  await connection()
  const correlationId = request.headers.get("x-correlation-id") ?? createCorrelationId()

  try {
    const parsed = createBody.safeParse(await request.json())
    if (!parsed.success) {
      return apiJson({ ok: false, error: "Invalid pact." }, 400, correlationId)
    }

    let verificationUrl: string | null = null
    if (parsed.data.verificationUrl) {
      try {
        verificationUrl = assertPublicHttpUrl(parsed.data.verificationUrl)
      } catch (urlError) {
        const message = urlError instanceof Error ? urlError.message : "Invalid proof URL."
        return apiJson({ ok: false, error: message }, 400, correlationId)
      }
    }

    const now = new Date().toISOString()
    const pact = pactSchema.parse({
      id: crypto.randomUUID(),
      title: parsed.data.title,
      description: parsed.data.description?.trim() ? parsed.data.description.trim() : null,
      status: "DRAFT",
      amount_usdc: parsed.data.amountUsdc,
      creator_wallet: parsed.data.wallet ?? null,
      counterparty_wallet: parsed.data.counterpartyWallet ?? null,
      locale: parsed.data.locale ?? "en",
      created_at: now,
      updated_at: now,
      verification_url: verificationUrl,
    })
    const saved = await insertPact(pact)
    return apiJson({ ok: true, data: { pact: saved } }, 201, correlationId)
  } catch (error) {
    logError(error, { correlationId, source: "api/pacts" })
    return apiJson({ ok: false, error: "The pact could not be saved." }, 500, correlationId)
  }
}
