import { connection, NextResponse } from "next/server"

import { buildHealthPayload } from "@/lib/health"
import { createCorrelationId, logError } from "@/lib/logger"

export async function GET(request: Request) {
  // Cache Components prerenders GET handlers. connection() keeps the timestamp
  // and env flags on the request, and must stay outside the error handler so a
  // prerender bailout is not turned into a 500.
  await connection()

  const correlationId = request.headers.get("x-correlation-id") ?? createCorrelationId()

  try {
    const body = buildHealthPayload()
    return NextResponse.json(body, {
      headers: {
        "cache-control": "no-store",
        "x-correlation-id": correlationId,
      },
    })
  } catch (error) {
    logError(error, { correlationId, source: "api/health" })
    return NextResponse.json(
      {
        ok: false,
        data: null,
        error: "Health check failed",
        timestamp: new Date().toISOString(),
        supabaseConfigured: false,
        pollarConfigured: false,
      },
      {
        status: 500,
        headers: {
          "cache-control": "no-store",
          "x-correlation-id": correlationId,
        },
      },
    )
  }
}
