import { z } from "zod"

import { apiJson } from "@/lib/http"
import { logError } from "@/lib/logger"
import { MilestoneError, loadPayablePact, verifyMilestone } from "@/lib/verify-milestone"
import { correlationOf, x402PaymentRequired } from "@/lib/x402-http"
import { buildX402Challenge, PAYMENT_SIGNATURE_HEADER, x402ChallengeSchema } from "@/lib/x402"

const bodySchema = z.object({
  pactId: z.uuid(),
  verificationUrl: z.string().trim().max(300).nullable().optional(),
})

/** The /api/verify-milestone handler. The agent calls this directly so the 402 round trip stays in-process. */
export async function handleVerifyMilestone(request: Request): Promise<Response> {
  const correlationId = correlationOf(request)

  try {
    const parsed = bodySchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return apiJson({ ok: false, error: "A pact id is required." }, 400, correlationId)
    }

    const signature = request.headers.get(PAYMENT_SIGNATURE_HEADER)?.trim() || ""
    const pact = await loadPayablePact(parsed.data.pactId)
    if (!signature) {
      if (pact.status === "SETTLED") {
        return apiJson({ ok: true, data: { verified: true, pact } }, 200, correlationId)
      }
      return x402PaymentRequired(buildX402Challenge(pact.id), correlationId)
    }

    const data = await verifyMilestone({
      pactId: pact.id,
      paymentSignature: signature,
      verificationUrl: parsed.data.verificationUrl,
      correlationId,
    })
    return apiJson({ ok: true, data }, 200, correlationId)
  } catch (error) {
    if (error instanceof MilestoneError) {
      const challenge = x402ChallengeSchema.safeParse(error.data?.challenge)
      if (error.status === 402 && challenge.success) {
        return x402PaymentRequired(challenge.data, correlationId, error.message)
      }
      return apiJson({ ok: false, data: error.data, error: error.message }, error.status, correlationId)
    }
    logError(error, { correlationId, source: "api/verify-milestone" })
    return apiJson({ ok: false, error: "The milestone could not be verified." }, 500, correlationId)
  }
}
