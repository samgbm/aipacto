import { connection } from "next/server"
import { z } from "zod"

import { assessTransfer } from "@/lib/assess-transfer"
import { IntentParseError, parsePactIntent, type PactIntent } from "@/lib/ai-parser"
import { DEMO_DEVNET_ADDRESS } from "@/lib/format"
import { apiJson } from "@/lib/http"
import { createCorrelationId, logError } from "@/lib/logger"
import { pactSchema, type Pact } from "@/lib/pact"
import { insertPact } from "@/lib/pact-store"
import { recordTelemetry } from "@/lib/policy-store"
import { guardrailSpeech } from "@/lib/voice-readback"

const bodySchema = z.object({
  transcript: z.string().trim().min(1).max(1_000),
  wallet: z.string().trim().min(1).max(128).optional(),
})

export async function POST(request: Request) {
  await connection()
  const correlationId = request.headers.get("x-correlation-id") ?? createCorrelationId()

  try {
    const parsed = bodySchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return apiJson({ ok: false, error: "Say a pact with an amount, a person, and a deliverable." }, 400, correlationId)
    }

    const { intent, telemetry } = await parsePactIntent(parsed.data.transcript)
    const wallet = parsed.data.wallet ?? DEMO_DEVNET_ADDRESS
    const target = guardrailTarget(parsed.data.transcript, intent)
    const assessment = await assessTransfer({
      wallet,
      amountUsdc: intent.amountUsdc,
      domain: target.domain,
      destination: target.destination,
      correlationId,
      source: "api/voice/parse",
    })

    await recordTelemetry({
      correlationId,
      level: assessment.decision.allowed ? "info" : "warn",
      source: "api/voice/parse",
      message: "proof-of-inference",
      meta: {
        provider: telemetry.provider,
        model: telemetry.model,
        responseId: telemetry.responseId,
        latencyMs: telemetry.latencyMs,
        totalTokens: telemetry.usage.totalTokens,
        usage: telemetry.usage,
        fallbackUsed: telemetry.fallbackUsed,
        language: intent.language,
        mode: intent.mode,
      },
    })

    const allowed = assessment.decision.allowed
    const spokenText = allowed ? intent.spokenSummary : guardrailSpeech(assessment.decision, intent.language)
    let pact: Pact | null = null
    if (allowed) {
      try {
        pact = await insertPact(draftFromIntent(intent, wallet))
      } catch (saveError) {
        logError(saveError, { correlationId, source: "api/voice/parse", meta: { stage: "insert-draft" } })
      }
    }

    return apiJson(
      {
        ok: true,
        data: {
          intent,
          guardrail: assessment.decision,
          spentTodayUsdc: assessment.spentTodayUsdc,
          pact,
          telemetry,
          spokenText,
          readbackKind: allowed ? "confirmation" : "guardrail",
        },
      },
      200,
      correlationId,
    )
  } catch (error) {
    if (error instanceof IntentParseError) {
      return apiJson({ ok: false, error: error.message }, 422, correlationId)
    }
    logError(error, { correlationId, source: "api/voice/parse" })
    return apiJson({ ok: false, error: "The phrase could not be turned into a pact." }, 500, correlationId)
  }
}

function draftFromIntent(intent: PactIntent, wallet: string): Pact {
  const now = new Date().toISOString()
  const title = `${intent.counterpartyName}: ${intent.deliverableDescription}`.slice(0, 160)
  const description = [
    intent.spokenSummary,
    intent.verificationUrl ? `Verify: ${intent.verificationUrl}` : null,
    intent.deadlineHours ? `Deadline: ${intent.deadlineHours}h` : null,
  ]
    .filter((line): line is string => Boolean(line))
    .join(" ")
    .slice(0, 500)

  return pactSchema.parse({
    id: crypto.randomUUID(),
    title,
    description: description || null,
    status: "DRAFT",
    amount_usdc: intent.amountUsdc,
    creator_wallet: wallet,
    counterparty_wallet: intent.counterpartyWallet,
    locale: intent.language,
    created_at: now,
    updated_at: now,
    fund_signature: null,
    fund_explorer_url: null,
    verification_url: intent.verificationUrl,
    x402_signature: null,
    x402_explorer_url: null,
    settlement_signature: null,
    settlement_explorer_url: null,
  })
}

function guardrailTarget(transcript: string, intent: PactIntent): { domain: string | null; destination: string | null } {
  const scanned = transcript.match(/\b(?:[a-z0-9-]+\.)+[a-z]{2,}\b/i)?.[0] ?? null
  const domain = intent.verificationUrl ?? scanned
  return {
    domain,
    destination: intent.counterpartyWallet ?? domain,
  }
}
