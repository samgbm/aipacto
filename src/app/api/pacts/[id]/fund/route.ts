import { connection } from "next/server"
import { z } from "zod"

import { assessTransfer } from "@/lib/assess-transfer"
import { findHttpUrl } from "@/lib/firecrawl"
import { apiJson } from "@/lib/http"
import { createCorrelationId, log, logError } from "@/lib/logger"
import { getPactById, markPactFunded } from "@/lib/pact-store"
import { GuardrailStoreError } from "@/lib/policy-store"
import { inspectUntrustedUrl } from "@/lib/scam-shield"
import { SolanaEscrowError, lockPactFunds } from "@/lib/solana"

const bodySchema = z.object({
  wallet: z.string().trim().min(1).max(128),
  domain: z.string().trim().max(240).nullable().optional(),
})

type RouteContext = { params: Promise<{ id: string }> }

export async function POST(request: Request, context: RouteContext) {
  await connection()
  const correlationId = request.headers.get("x-correlation-id") ?? createCorrelationId()

  try {
    const { id } = await context.params
    if (!z.uuid().safeParse(id).success) {
      return apiJson({ ok: false, error: "Invalid pact id." }, 400, correlationId)
    }

    const parsed = bodySchema.safeParse(await request.json())
    if (!parsed.success) {
      return apiJson({ ok: false, error: "Invalid fund request." }, 400, correlationId)
    }

    const pact = await getPactById(id)
    if (!pact) {
      return apiJson({ ok: false, error: "Pact not found." }, 404, correlationId)
    }
    if (pact.status !== "DRAFT") {
      return apiJson({ ok: false, error: "Only a draft pact can be funded." }, 409, correlationId)
    }
    if (pact.amount_usdc === null || pact.amount_usdc <= 0) {
      return apiJson({ ok: false, error: "The pact needs an amount before it can be funded." }, 400, correlationId)
    }

    const proofUrl = pact.verification_url ?? findHttpUrl(parsed.data.domain ?? null)
    if (proofUrl) {
      const scan = await inspectUntrustedUrl(proofUrl, correlationId)
      if (scan?.suspicious) {
        return apiJson(
          {
            ok: false,
            data: {
              decision: { allowed: false, riskScore: scan.riskScore, reasons: scan.signals },
              transactionSent: false,
              pact,
            },
            error: "BLOCKED BY GUARDRAIL",
          },
          403,
          correlationId,
        )
      }
    }

    const domain = [proofUrl, parsed.data.domain, pact.title, pact.description].filter(Boolean).join(" ")
    const assessment = await assessTransfer({
      wallet: parsed.data.wallet,
      amountUsdc: pact.amount_usdc,
      domain,
      correlationId,
      source: "api/pacts/fund",
    })

    if (!assessment.decision.allowed) {
      return apiJson(
        {
          ok: false,
          data: {
            decision: assessment.decision,
            transactionSent: false,
            pact,
          },
          error: "BLOCKED BY GUARDRAIL",
        },
        403,
        correlationId,
      )
    }

    const locked = await lockPactFunds({
      pactId: pact.id,
      amountUsdc: pact.amount_usdc,
      correlationId,
    })

    let funded = null
    try {
      funded = await markPactFunded(pact.id, {
        signature: locked.signature,
        explorerUrl: locked.explorerUrl,
      })
    } catch (error) {
      logError(error, {
        correlationId,
        source: "api/pacts/fund",
        meta: { pactId: pact.id, signature: locked.signature },
      })
    }

    log({
      level: "info",
      source: "api/pacts/fund",
      correlationId,
      message: "Pact funded on Devnet",
      meta: {
        pactId: pact.id,
        signature: locked.signature,
        explorerUrl: locked.explorerUrl,
        memo: locked.memo,
        settlement: locked.settlement,
      },
    })

    return apiJson(
      {
        ok: true,
        data: {
          pact: funded ?? {
            ...pact,
            status: "FUNDED",
            fund_signature: locked.signature,
            fund_explorer_url: locked.explorerUrl,
          },
          lock: locked,
          decision: assessment.decision,
          transactionSent: true,
        },
      },
      200,
      correlationId,
    )
  } catch (error) {
    logError(error, { correlationId, source: "api/pacts/fund" })
    if (error instanceof GuardrailStoreError) {
      return apiJson({ ok: false, error: error.message, data: { transactionSent: false } }, 503, correlationId)
    }
    const message = error instanceof SolanaEscrowError ? error.message : "The pact could not be funded."
    const status = error instanceof SolanaEscrowError && error.message.includes("not configured") ? 503 : 502
    return apiJson({ ok: false, error: message }, status, correlationId)
  }
}
