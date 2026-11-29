import { connection } from "next/server"
import { z } from "zod"

import { assessTransfer } from "@/lib/assess-transfer"
import type { GuardrailPolicy } from "@/lib/guardrails"
import { apiJson } from "@/lib/http"
import { createCorrelationId, logError } from "@/lib/logger"
import { getPolicy, normalizeDomains, savePolicy } from "@/lib/policy-store"

const limits = z.object({
  wallet: z.string().trim().min(1).max(128),
  maxPerTxUsdc: z.number().positive().max(1_000_000),
  dailyLimitUsdc: z.number().positive().max(1_000_000),
  isFrozen: z.boolean(),
  blockedDomains: z.array(z.string().trim().min(1).max(80)).max(40),
})

const evaluateBody = z.object({
  wallet: z.string().trim().min(1).max(128),
  intent: z.enum(["test-block", "evaluate"]).default("test-block"),
  amountUsdc: z.number().finite().optional(),
  domain: z.string().trim().max(240).nullable().optional(),
})

function policyData(policy: GuardrailPolicy) {
  return {
    wallet: policy.walletAddress,
    maxPerTxUsdc: policy.maxPerTxUsdc,
    dailyLimitUsdc: policy.dailyLimitUsdc,
    isFrozen: policy.isFrozen,
    blockedDomains: policy.blockedDomains,
  }
}

export async function GET(request: Request) {
  await connection()
  const correlationId = request.headers.get("x-correlation-id") ?? createCorrelationId()

  try {
    const wallet = new URL(request.url).searchParams.get("wallet")?.trim()
    if (!wallet) {
      return apiJson({ ok: false, error: "wallet is required" }, 400, correlationId)
    }
    const policy = await getPolicy(wallet)
    return apiJson({ ok: true, data: policyData(policy) }, 200, correlationId)
  } catch (error) {
    logError(error, { correlationId, source: "api/guardrails" })
    return apiJson({ ok: false, error: "The guardrail policy could not be loaded." }, 500, correlationId)
  }
}

export async function PUT(request: Request) {
  await connection()
  const correlationId = request.headers.get("x-correlation-id") ?? createCorrelationId()

  try {
    const parsed = limits.safeParse(await request.json())
    if (!parsed.success) {
      return apiJson({ ok: false, error: "Invalid guardrail policy." }, 400, correlationId)
    }

    const policy = await savePolicy({
      walletAddress: parsed.data.wallet,
      maxPerTxUsdc: parsed.data.maxPerTxUsdc,
      dailyLimitUsdc: parsed.data.dailyLimitUsdc,
      isFrozen: parsed.data.isFrozen,
      blockedDomains: normalizeDomains(parsed.data.blockedDomains),
    })
    return apiJson({ ok: true, data: policyData(policy) }, 200, correlationId)
  } catch (error) {
    logError(error, { correlationId, source: "api/guardrails" })
    return apiJson({ ok: false, error: "The guardrail policy could not be saved." }, 500, correlationId)
  }
}

export async function POST(request: Request) {
  await connection()
  const correlationId = request.headers.get("x-correlation-id") ?? createCorrelationId()

  try {
    const parsed = evaluateBody.safeParse(await request.json())
    if (!parsed.success) {
      return apiJson({ ok: false, error: "Invalid guardrail check." }, 400, correlationId)
    }

    const amountUsdc = parsed.data.amountUsdc ?? (parsed.data.intent === "test-block" ? 200 : undefined)
    if (amountUsdc === undefined) {
      return apiJson({ ok: false, error: "amountUsdc is required." }, 400, correlationId)
    }

    const assessment = await assessTransfer({
      wallet: parsed.data.wallet,
      amountUsdc,
      domain: parsed.data.domain,
      correlationId,
      source: "api/guardrails",
    })

    const data = {
      ...policyData(assessment.policy),
      decision: assessment.decision,
      spentTodayUsdc: assessment.spentTodayUsdc,
      transactionSent: false,
    }

    if (!assessment.decision.allowed) {
      return apiJson({ ok: false, data, error: "BLOCKED BY GUARDRAIL" }, 403, correlationId)
    }

    return apiJson({ ok: true, data }, 200, correlationId)
  } catch (error) {
    logError(error, { correlationId, source: "api/guardrails" })
    return apiJson({ ok: false, error: "The guardrail check failed." }, 500, correlationId)
  }
}
