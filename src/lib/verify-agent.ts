import { handleVerifyMilestone } from "@/lib/verify-milestone-request"
import { assessTransfer } from "@/lib/assess-transfer"
import type { VerifyAgentEvent } from "@/lib/agent-events"
import { log, logError } from "@/lib/logger"
import { getPactById } from "@/lib/pact-store"
import { inspectUntrustedUrl } from "@/lib/scam-shield"
import { SolanaEscrowError, loadEscrowVault, payX402Fee } from "@/lib/solana"
import { resolveVerificationUrl } from "@/lib/verify-milestone"
import { parseX402RequiredHeader, PAYMENT_REQUIRED_HEADER, PAYMENT_SIGNATURE_HEADER } from "@/lib/x402"

export type { VerifyAgentEvent } from "@/lib/agent-events"

export async function runVerificationAgent(input: {
  pactId: string
  verificationUrl?: string | null
  origin: string
  correlationId: string
  emit: (event: VerifyAgentEvent) => void
}): Promise<void> {
  input.emit({ step: "challenge", message: "Starting the verification agent." })
  const pact = await getPactById(input.pactId)
  if (!pact) {
    input.emit({ step: "error", message: "Pact not found." })
    return
  }
  if (pact.status === "SETTLED") {
    input.emit({
      step: "settled",
      message: "This pact is already settled.",
      x402ExplorerUrl: pact.x402_explorer_url ?? undefined,
      settlementExplorerUrl: pact.settlement_explorer_url ?? undefined,
      pact,
    })
    return
  }
  if (pact.status !== "FUNDED" && pact.status !== "VERIFYING") {
    input.emit({ step: "error", message: "Fund the pact before verifying the deliverable." })
    return
  }

  const verificationUrl = resolveVerificationUrl(input.verificationUrl, pact)
  if (!verificationUrl) {
    input.emit({ step: "error", message: "Add a public proof URL before verifying the deliverable." })
    return
  }

  const scan = await inspectUntrustedUrl(verificationUrl, input.correlationId)
  if (scan?.suspicious) {
    input.emit({ step: "error", message: scan.signals[0] ?? "The proof URL was blocked by the scam shield." })
    return
  }

  let vaultAddress: string
  try {
    vaultAddress = loadEscrowVault().publicKey.toBase58()
  } catch (error) {
    const message = error instanceof SolanaEscrowError ? error.message : "The escrow vault is not configured."
    input.emit({ step: "error", message })
    return
  }

  const feeCheck = await assessTransfer({
    wallet: vaultAddress,
    amountUsdc: 0.01,
    domain: verificationUrl,
    correlationId: input.correlationId,
    source: "api/agent/run-verify",
  })
  if (!feeCheck.decision.allowed) {
    input.emit({ step: "error", message: feeCheck.decision.reasons[0] ?? "BLOCKED BY GUARDRAIL" })
    return
  }

  const endpoint = new URL("/api/verify-milestone", input.origin)
  const payload = JSON.stringify({ pactId: pact.id, verificationUrl })
  input.emit({ step: "challenge", message: "Requesting the x402 challenge." })

  const challengeResponse = await handleVerifyMilestone(
    new Request(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-correlation-id": input.correlationId,
      },
      body: payload,
    }),
  )
  const challenge = parseX402RequiredHeader(challengeResponse.headers.get(PAYMENT_REQUIRED_HEADER))
  if (challengeResponse.status !== 402 || !challenge) {
    const body = (await challengeResponse.json().catch(() => null)) as { error?: string } | null
    input.emit({ step: "error", message: body?.error || "The oracle did not return an x402 challenge." })
    return
  }

  input.emit({
    step: "challenge",
    message: "Payment required before the oracle will read the deliverable.",
    payTo: challenge.payTo,
    memo: challenge.memo,
    amountUsdc: challenge.amountUsdc,
  })
  input.emit({ step: "paying", message: "Signing the 0.01 USDC Devnet micropayment." })

  let payment: Awaited<ReturnType<typeof payX402Fee>>
  try {
    payment = await payX402Fee({ pactId: pact.id, correlationId: input.correlationId })
  } catch (error) {
    const message = error instanceof SolanaEscrowError ? error.message : "The Devnet micropayment failed."
    logError(error, { correlationId: input.correlationId, source: "api/agent/run-verify" })
    input.emit({ step: "error", message })
    return
  }

  input.emit({
    step: "paid",
    message: "Micropayment confirmed on Solana Devnet.",
    signature: payment.signature,
    explorerUrl: payment.explorerUrl,
    x402ExplorerUrl: payment.explorerUrl,
  })
  input.emit({ step: "oracle", message: "The oracle is scraping the proof and judging the deliverable." })

  const verified = await handleVerifyMilestone(
    new Request(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-correlation-id": input.correlationId,
        [PAYMENT_SIGNATURE_HEADER]: payment.signature,
      },
      body: payload,
    }),
  )
  const body = (await verified.json().catch(() => null)) as {
    ok?: boolean
    error?: string | null
    data?: {
      verified?: boolean
      evidenceSummary?: string
      proof?: { title?: string; markdownExcerpt?: string; source?: string }
      pact?: unknown
      settlement?: { explorerUrl?: string } | null
      payment?: { explorerUrl?: string } | null
    } | null
  } | null

  if (!verified.ok || !body?.data) {
    input.emit({
      step: "error",
      message: body?.error || "The oracle rejected the payment.",
      x402ExplorerUrl: payment.explorerUrl,
    })
    return
  }

  if (!body.data.verified) {
    input.emit({
      step: "rejected",
      message: body.data.evidenceSummary || "The deliverable was not accepted.",
      evidenceSummary: body.data.evidenceSummary,
      proofTitle: body.data.proof?.title,
      proofExcerpt: body.data.proof?.markdownExcerpt,
      proofSource: body.data.proof?.source,
      x402ExplorerUrl: body.data.payment?.explorerUrl || payment.explorerUrl,
      pact: body.data.pact,
    })
    return
  }

  log({
    level: "info",
    source: "api/agent/run-verify",
    correlationId: input.correlationId,
    message: "Autonomous verification settled the pact",
    meta: {
      pactId: pact.id,
      x402Signature: payment.signature,
      settlementExplorerUrl: body.data.settlement?.explorerUrl,
    },
  })
  input.emit({
    step: "settled",
    message: body.data.evidenceSummary || "Escrow released.",
    evidenceSummary: body.data.evidenceSummary,
    proofTitle: body.data.proof?.title,
    proofExcerpt: body.data.proof?.markdownExcerpt,
    proofSource: body.data.proof?.source,
    x402ExplorerUrl: body.data.payment?.explorerUrl || payment.explorerUrl,
    settlementExplorerUrl: body.data.settlement?.explorerUrl,
    pact: body.data.pact,
  })
}
