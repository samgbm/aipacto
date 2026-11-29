import { NextResponse } from "next/server"

import { createCorrelationId } from "@/lib/logger"
import { PAYMENT_REQUIRED_HEADER, type X402Challenge } from "@/lib/x402"

export function x402PaymentRequired(challenge: X402Challenge, correlationId: string, error = "Payment Required") {
  const timestamp = new Date().toISOString()
  return NextResponse.json(
    {
      ok: false,
      data: challenge,
      error,
      timestamp,
      protocol: challenge.protocol,
      network: challenge.network,
      amountUsdc: challenge.amountUsdc,
      payTo: challenge.payTo,
      memo: challenge.memo,
    },
    {
      status: 402,
      headers: {
        "cache-control": "no-store",
        "x-correlation-id": correlationId,
        [PAYMENT_REQUIRED_HEADER]: JSON.stringify(challenge),
        "X-Payment-Protocol": challenge.protocol,
        "X-Payment-Network": challenge.network,
        "X-Payment-Amount": String(challenge.amountUsdc),
      },
    },
  )
}

export function correlationOf(request: Request): string {
  return request.headers.get("x-correlation-id") ?? createCorrelationId()
}
