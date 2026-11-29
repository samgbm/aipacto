import { NextResponse } from "next/server"

export function apiJson(
  body: { ok: boolean; data?: unknown; error?: string | null },
  status = 200,
  correlationId?: string,
) {
  return NextResponse.json(
    {
      ok: body.ok,
      data: body.data ?? null,
      error: body.error ?? null,
      timestamp: new Date().toISOString(),
    },
    {
      status,
      headers: {
        "cache-control": "no-store",
        ...(correlationId ? { "x-correlation-id": correlationId } : {}),
      },
    },
  )
}
