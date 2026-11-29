import { connection } from "next/server"
import { z } from "zod"

import { assessTransfer } from "@/lib/assess-transfer"
import { assertPublicHttpUrl } from "@/lib/firecrawl"
import { logError } from "@/lib/logger"
import { pactLocaleSchema, pactSchema } from "@/lib/pact"
import { insertPact } from "@/lib/pact-store"
import { MilestoneError, loadPayablePact, verifyMilestone } from "@/lib/verify-milestone"
import { correlationOf } from "@/lib/x402-http"
import { buildX402Challenge } from "@/lib/x402"

export const PACTO_MCP_TOOLS = [
  {
    name: "create_pact",
    description: "Create a draft escrow pact on the Pacto ledger.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        amountUsdc: { type: "number" },
        description: { type: "string" },
        wallet: { type: "string" },
        counterpartyWallet: { type: "string" },
        verificationUrl: { type: "string" },
        locale: { type: "string", enum: ["en", "es", "pt"] },
      },
      required: ["title", "amountUsdc"],
    },
  },
  {
    name: "check_guardrail",
    description: "Evaluate a transfer against the wallet guardrail. This never signs or sends a transaction.",
    inputSchema: {
      type: "object",
      properties: {
        wallet: { type: "string" },
        amountUsdc: { type: "number" },
        domain: { type: "string" },
      },
      required: ["wallet", "amountUsdc"],
    },
  },
  {
    name: "verify_milestone",
    description: "Verify a funded pact. Without paymentSignature the tool returns an x402 Solana Devnet challenge for 0.01 USDC.",
    inputSchema: {
      type: "object",
      properties: {
        pactId: { type: "string" },
        paymentSignature: { type: "string" },
        verificationUrl: { type: "string" },
      },
      required: ["pactId"],
    },
  },
] as const

const rpcSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  method: z.string().min(1),
  params: z.unknown().optional(),
})

const callSchema = z.object({
  name: z.enum(["create_pact", "check_guardrail", "verify_milestone"]),
  arguments: z.unknown().optional(),
})

const createSchema = z.object({
  title: z.string().trim().min(1).max(160),
  amountUsdc: z.number().positive().max(1_000_000),
  description: z.string().trim().max(500).optional(),
  wallet: z.string().trim().min(1).max(128).optional(),
  counterpartyWallet: z.string().trim().min(32).max(64).optional(),
  verificationUrl: z.string().trim().max(300).optional(),
  locale: pactLocaleSchema.optional(),
})

const guardrailSchema = z.object({
  wallet: z.string().trim().min(1).max(128),
  amountUsdc: z.number().positive().max(1_000_000),
  domain: z.string().trim().max(300).optional(),
})

const verifySchema = z.object({
  pactId: z.uuid(),
  paymentSignature: z.string().trim().min(1).max(128).optional(),
  verificationUrl: z.string().trim().max(300).optional(),
})

export async function POST(request: Request) {
  await connection()
  const correlationId = correlationOf(request)
  const parsed = rpcSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return rpcError(null, -32600, "Invalid JSON-RPC request.", correlationId)
  }

  const { id, method, params } = parsed.data
  if (id === undefined && method.startsWith("notifications/")) {
    return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } })
  }

  try {
    if (method === "initialize") {
      return rpcResult(id ?? null, {
        protocolVersion: "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "pacto", version: "0.4.0" },
        instructions: "Pacto escrow tools. verify_milestone returns an x402 challenge until paymentSignature is a confirmed Devnet transaction.",
      }, correlationId)
    }

    if (method === "tools/list") {
      return rpcResult(id ?? null, { tools: PACTO_MCP_TOOLS }, correlationId)
    }

    if (method === "tools/call") {
      const call = callSchema.safeParse(params)
      if (!call.success) {
        return rpcError(id ?? null, -32602, "tools/call requires a tool name.", correlationId)
      }
      const result = await callTool(call.data.name, call.data.arguments, correlationId)
      return rpcResult(id ?? null, {
        content: [{ type: "text", text: JSON.stringify(result) }],
        structuredContent: result,
        isError: false,
      }, correlationId)
    }

    return rpcError(id ?? null, -32601, `Method not found: ${method}`, correlationId)
  } catch (error) {
    logError(error, { correlationId, source: "api/mcp", meta: { method } })
    const message = error instanceof Error ? error.message : "The MCP tool failed."
    const code = error instanceof MilestoneError ? error.status : -32000
    return rpcError(id ?? null, code === 404 || code === 409 || code === 400 ? -32602 : -32000, message, correlationId)
  }
}

async function callTool(name: (typeof PACTO_MCP_TOOLS)[number]["name"], args: unknown, correlationId: string) {
  if (name === "create_pact") {
    const input = createSchema.parse(args)
    let verificationUrl: string | null = null
    if (input.verificationUrl) {
      verificationUrl = assertPublicHttpUrl(input.verificationUrl)
    }
    const now = new Date().toISOString()
    const pact = await insertPact(
      pactSchema.parse({
        id: crypto.randomUUID(),
        title: input.title,
        description: input.description ?? null,
        status: "DRAFT",
        amount_usdc: input.amountUsdc,
        creator_wallet: input.wallet ?? null,
        counterparty_wallet: input.counterpartyWallet ?? null,
        locale: input.locale ?? "en",
        created_at: now,
        updated_at: now,
        verification_url: verificationUrl,
      }),
    )
    return { pact }
  }

  if (name === "check_guardrail") {
    const input = guardrailSchema.parse(args)
    const assessment = await assessTransfer({
      wallet: input.wallet,
      amountUsdc: input.amountUsdc,
      domain: input.domain,
      correlationId,
      source: "api/mcp",
    })
    return {
      decision: assessment.decision,
      spentTodayUsdc: assessment.spentTodayUsdc,
      transactionSent: false,
    }
  }

  const input = verifySchema.parse(args)
  const pact = await loadPayablePact(input.pactId)
  if (!input.paymentSignature) {
    if (pact.status === "SETTLED") {
      return { verified: true, pact }
    }
    return { paymentRequired: true, challenge: buildX402Challenge(pact.id), pact }
  }
  return verifyMilestone({
    pactId: pact.id,
    paymentSignature: input.paymentSignature,
    verificationUrl: input.verificationUrl,
    correlationId,
  })
}

function rpcResult(id: string | number | null, result: unknown, correlationId: string) {
  return Response.json(
    {
      jsonrpc: "2.0",
      id,
      result,
      timestamp: new Date().toISOString(),
    },
    { headers: { "cache-control": "no-store", "x-correlation-id": correlationId } },
  )
}

function rpcError(id: string | number | null, code: number, message: string, correlationId: string) {
  return Response.json(
    {
      jsonrpc: "2.0",
      id,
      error: { code, message },
      timestamp: new Date().toISOString(),
    },
    { status: 200, headers: { "cache-control": "no-store", "x-correlation-id": correlationId } },
  )
}
