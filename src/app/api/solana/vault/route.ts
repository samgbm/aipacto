import { connection } from "next/server"

import { apiJson } from "@/lib/http"
import { createCorrelationId, logError } from "@/lib/logger"
import { readVaultStatus } from "@/lib/solana"

export async function GET(request: Request) {
  await connection()
  const correlationId = request.headers.get("x-correlation-id") ?? createCorrelationId()
  try {
    const status = await readVaultStatus()
    return apiJson({ ok: true, data: status }, 200, correlationId)
  } catch (error) {
    logError(error, { correlationId, source: "api/solana/vault" })
    return apiJson({ ok: false, error: "The escrow vault status could not be loaded." }, 500, correlationId)
  }
}
