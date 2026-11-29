import { evaluateGuardrail, type GuardrailDecision, type GuardrailPolicy } from "@/lib/guardrails"
import { log } from "@/lib/logger"
import { getPolicy, recordTelemetry, spentTodayUsdc } from "@/lib/policy-store"

export type Assessment = {
  policy: GuardrailPolicy
  decision: GuardrailDecision
  spentTodayUsdc: number
}

/**
 * Server-side pre-flight. This is the only place a transfer is judged, and it
 * does not import the Solana builder.
 */
export async function assessTransfer(input: {
  wallet: string
  amountUsdc: number
  domain?: string | null
  destination?: string | null
  correlationId: string
  source: string
}): Promise<Assessment> {
  const policy = await getPolicy(input.wallet)
  const spent = await spentTodayUsdc(input.wallet)
  const decision = evaluateGuardrail(policy, {
    amountUsdc: input.amountUsdc,
    spentTodayUsdc: spent,
    domain: input.domain,
    destination: input.destination,
  })

  if (!decision.allowed) {
    const meta = {
      wallet: input.wallet,
      amountUsdc: input.amountUsdc,
      spentTodayUsdc: spent,
      riskScore: decision.riskScore,
      reasons: decision.reasons,
      transactionSent: false,
    }
    log({
      level: "warn",
      source: input.source,
      correlationId: input.correlationId,
      message: "BLOCKED",
      meta,
    })
    await recordTelemetry({
      correlationId: input.correlationId,
      level: "warn",
      source: input.source,
      message: "BLOCKED",
      meta,
    })
  }

  return { policy, decision, spentTodayUsdc: spent }
}
