import { z } from "zod"

import { logError } from "@/lib/logger"
import { runVerificationAgent, type VerifyAgentEvent } from "@/lib/verify-agent"
import { correlationOf } from "@/lib/x402-http"

const bodySchema = z.object({
  pactId: z.uuid(),
  verificationUrl: z.string().trim().max(300).nullable().optional(),
})

export async function POST(request: Request) {
  const correlationId = correlationOf(request)
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return new Response(
      JSON.stringify({
        ok: false,
        data: null,
        error: "A pact id is required.",
        timestamp: new Date().toISOString(),
      }),
      { status: 400, headers: { "content-type": "application/json", "x-correlation-id": correlationId } },
    )
  }

  const encoder = new TextEncoder()
  const origin = new URL(request.url).origin
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (event: VerifyAgentEvent) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ ...event, timestamp: new Date().toISOString() })}\n\n`))
      }
      try {
        await runVerificationAgent({
          pactId: parsed.data.pactId,
          verificationUrl: parsed.data.verificationUrl,
          origin,
          correlationId,
          emit,
        })
      } catch (error) {
        logError(error, { correlationId, source: "api/agent/run-verify" })
        emit({ step: "error", message: "The verification agent stopped." })
      } finally {
        controller.close()
      }
    },
  })

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      "x-correlation-id": correlationId,
      "x-accel-buffering": "no",
    },
  })
}
