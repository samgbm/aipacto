import { assessScrapeForScam, findHttpUrl, scrapeDeliverableProof, type DeliverableProof } from "@/lib/firecrawl"
import { evaluateGuardrail } from "@/lib/guardrails"
import { log, logError } from "@/lib/logger"
import type { Pact } from "@/lib/pact"
import { getPactById, savePactPatch } from "@/lib/pact-store"
import { getPolicy, recordTelemetry } from "@/lib/policy-store"
import { inspectUntrustedUrl } from "@/lib/scam-shield"
import { SolanaEscrowError, releaseEscrowOnSolana, verifyX402Payment, type ReleaseResult, type X402Payment } from "@/lib/solana"
import type { ProofOfInference } from "@/lib/ai-parser"
import { judgeDeliverable } from "@/lib/verify-oracle"
import { buildX402Challenge, type X402Challenge } from "@/lib/x402"

export class MilestoneError extends Error {
  readonly status: number
  readonly data: Record<string, unknown> | null

  constructor(message: string, status: number, data: Record<string, unknown> | null = null) {
    super(message)
    this.name = "MilestoneError"
    this.status = status
    this.data = data
  }
}

export type MilestoneData = {
  verified: boolean
  confidence: number
  evidenceSummary: string
  proof: DeliverableProof | null
  payment: X402Payment | null
  settlement: ReleaseResult | null
  telemetry: ProofOfInference | null
  pact: Pact
  challenge?: X402Challenge
}

export async function loadPayablePact(pactId: string): Promise<Pact> {
  const pact = await getPactById(pactId)
  if (!pact) {
    throw new MilestoneError("Pact not found.", 404)
  }
  if (pact.status !== "FUNDED" && pact.status !== "VERIFYING" && pact.status !== "SETTLED") {
    throw new MilestoneError("Only a funded pact can be verified.", 409, { pact })
  }
  return pact
}

export async function verifyMilestone(input: {
  pactId: string
  paymentSignature: string
  verificationUrl?: string | null
  correlationId: string
}): Promise<MilestoneData> {
  const pact = await loadPayablePact(input.pactId)
  if (pact.status === "SETTLED") {
    return settledData(pact)
  }

  let payment: X402Payment
  try {
    payment = await verifyX402Payment(input.paymentSignature, pact.id)
  } catch (error) {
    const message = error instanceof SolanaEscrowError ? error.message : "The x402 payment could not be verified."
    throw new MilestoneError(message, 402, { challenge: buildX402Challenge(pact.id), pact })
  }

  const verificationUrl = resolveVerificationUrl(input.verificationUrl, pact)
  if (!verificationUrl) {
    throw new MilestoneError("The pact needs a public proof URL before it can be verified.", 422, { payment, pact })
  }

  const wallet = pact.creator_wallet || payment.payTo
  const policy = await getPolicy(wallet)
  const decision = evaluateGuardrail(policy, {
    amountUsdc: pact.amount_usdc && pact.amount_usdc > 0 ? pact.amount_usdc : 0.01,
    spentTodayUsdc: 0,
    domain: verificationUrl,
  })
  if (!decision.allowed) {
    throw new MilestoneError("BLOCKED BY GUARDRAIL", 403, { decision, payment, pact, transactionSent: false })
  }

  const scan = await inspectUntrustedUrl(verificationUrl, input.correlationId)
  if (scan?.suspicious) {
    throw new MilestoneError("BLOCKED BY GUARDRAIL", 403, {
      decision: { allowed: false, riskScore: scan.riskScore, reasons: scan.signals },
      payment,
      pact,
      transactionSent: false,
    })
  }

  await savePactPatch(pact.id, { status: "VERIFYING", verification_url: verificationUrl }).catch((error: unknown) => {
    logError(error, { correlationId: input.correlationId, source: "verify-milestone", meta: { pactId: pact.id } })
  })

  let proof: DeliverableProof
  try {
    proof = await scrapeDeliverableProof(verificationUrl)
  } catch (error) {
    await savePactPatch(pact.id, { status: "FUNDED", verification_url: verificationUrl }).catch(() => undefined)
    const message = error instanceof Error ? error.message : "The proof URL could not be scraped."
    throw new MilestoneError(message, 502, { payment, pact })
  }

  const pageScan = assessScrapeForScam({ url: proof.url, title: proof.title, markdown: proof.markdownExcerpt })
  const { verdict, telemetry } = pageScan.suspicious
    ? {
        verdict: {
          verified: false,
          confidence: 0.95,
          evidenceSummary: pageScan.signals.join(" "),
        },
        telemetry: null,
      }
    : await judgeDeliverable({
        title: pact.title,
        description: pact.description,
        amountUsdc: pact.amount_usdc,
        proof,
      })

  if (!verdict.verified) {
    const current = await savePactPatch(pact.id, { status: "FUNDED", verification_url: verificationUrl }).catch(() => pact)
    await recordProof({
      correlationId: input.correlationId,
      payment,
      proof,
      telemetry,
      settlement: null,
      verified: false,
      confidence: verdict.confidence,
    })
    return {
      verified: false,
      confidence: verdict.confidence,
      evidenceSummary: verdict.evidenceSummary,
      proof,
      payment,
      settlement: null,
      telemetry,
      pact: current ?? pact,
    }
  }

  let settlement: ReleaseResult
  try {
    settlement = await releaseEscrowOnSolana(pact, input.correlationId)
  } catch (error) {
    const latest = await getPactById(pact.id)
    if (latest?.status === "SETTLED" && latest.settlement_signature && latest.settlement_explorer_url) {
      return settledData(latest, proof, telemetry)
    }
    const message = error instanceof SolanaEscrowError ? error.message : "The escrow could not be released."
    throw new MilestoneError(message, 502, { payment, proof, telemetry, pact })
  }

  let settled = pact
  try {
    settled =
      (await savePactPatch(pact.id, {
        status: "SETTLED",
        verification_url: verificationUrl,
        x402_signature: payment.signature,
        x402_explorer_url: payment.explorerUrl,
        settlement_signature: settlement.signature,
        settlement_explorer_url: settlement.explorerUrl,
      })) ?? settled
  } catch (error) {
    logError(error, {
      correlationId: input.correlationId,
      source: "verify-milestone",
      meta: { pactId: pact.id, settlement: settlement.signature },
    })
    settled = {
      ...pact,
      status: "SETTLED",
      verification_url: verificationUrl,
      x402_signature: payment.signature,
      x402_explorer_url: payment.explorerUrl,
      settlement_signature: settlement.signature,
      settlement_explorer_url: settlement.explorerUrl,
      updated_at: new Date().toISOString(),
    }
  }

  await recordProof({
    correlationId: input.correlationId,
    payment,
    proof,
    telemetry,
    settlement,
    verified: true,
    confidence: verdict.confidence,
  })

  return {
    verified: true,
    confidence: verdict.confidence,
    evidenceSummary: verdict.evidenceSummary,
    proof,
    payment,
    settlement,
    telemetry,
    pact: settled,
  }
}

export function resolveVerificationUrl(override: string | null | undefined, pact: Pact): string | null {
  return findHttpUrl(override) ?? findHttpUrl(pact.verification_url) ?? findHttpUrl(pact.description)
}

function settledData(pact: Pact, proof: DeliverableProof | null = null, telemetry: ProofOfInference | null = null): MilestoneData {
  return {
    verified: true,
    confidence: 1,
    evidenceSummary: "This pact is already settled.",
    proof,
    payment: pact.x402_signature
      ? {
          signature: pact.x402_signature,
          explorerUrl: pact.x402_explorer_url ?? "",
          memo: `x402:pacto:${pact.id}`,
          payTo: "",
          asset: "usdc",
          amountUsdc: 0.01,
        }
      : null,
    settlement:
      pact.settlement_signature && pact.settlement_explorer_url
        ? {
            signature: pact.settlement_signature,
            explorerUrl: pact.settlement_explorer_url,
            memo: `pacto:${pact.id}:release`,
            destination: pact.counterparty_wallet ?? pact.creator_wallet ?? "",
            asset: "sol",
          }
        : null,
    telemetry,
    pact,
  }
}

async function recordProof(input: {
  correlationId: string
  payment: X402Payment
  proof: DeliverableProof
  telemetry: ProofOfInference | null
  settlement: ReleaseResult | null
  verified: boolean
  confidence: number
}): Promise<void> {
  const meta = {
    x402Signature: input.payment.signature,
    x402ExplorerUrl: input.payment.explorerUrl,
    firecrawlExcerpt: input.proof.markdownExcerpt,
    firecrawlSource: input.proof.source,
    llmResponseId: input.telemetry?.responseId ?? null,
    provider: input.telemetry?.provider ?? null,
    model: input.telemetry?.model ?? null,
    fallbackUsed: input.telemetry?.fallbackUsed ?? null,
    settlementSignature: input.settlement?.signature ?? null,
    settlementExplorerUrl: input.settlement?.explorerUrl ?? null,
    verified: input.verified,
    confidence: input.confidence,
  }
  log({
    level: input.verified ? "info" : "warn",
    source: "verify-milestone",
    correlationId: input.correlationId,
    message: "milestone-proof",
    meta,
  })
  await recordTelemetry({
    correlationId: input.correlationId,
    level: input.verified ? "info" : "warn",
    source: "verify-milestone",
    message: "milestone-proof",
    meta,
  })
}
