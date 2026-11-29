import { createHash } from "node:crypto"

import { Keypair } from "@solana/web3.js"
import { z } from "zod"

export const X402_PROTOCOL = "x402" as const
export const X402_NETWORK = "solana-devnet" as const
export const X402_AMOUNT_USDC = 0.01
export const X402_MIN_LAMPORTS = 10_000
export const PAYMENT_REQUIRED_HEADER = "X-Payment-Required"
export const PAYMENT_SIGNATURE_HEADER = "X-Payment-Signature"

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

export const x402ChallengeSchema = z.object({
  protocol: z.literal(X402_PROTOCOL),
  network: z.literal(X402_NETWORK),
  amountUsdc: z.literal(X402_AMOUNT_USDC),
  payTo: z.string().regex(BASE58),
  memo: z.string().regex(/^x402:pacto:[0-9a-f-]{36}$/i),
})

export type X402Challenge = z.infer<typeof x402ChallengeSchema>

export type X402Instruction = {
  program?: string
  programId?: string
  parsed?: unknown
  data?: string
}

/** Devnet fee sink. The seed is public; the vault pays it and the oracle only checks the confirmed transfer. */
export function x402OracleKeypair(): Keypair {
  const seed = createHash("sha256").update("pacto:x402:oracle:v1").digest()
  return Keypair.fromSeed(new Uint8Array(seed))
}

export function x402Memo(pactId: string): string {
  const id = pactId.trim()
  if (!z.uuid().safeParse(id).success) {
    throw new Error("pactId must be a uuid")
  }
  return `x402:pacto:${id}`
}

export function buildX402Challenge(pactId: string): X402Challenge {
  return x402ChallengeSchema.parse({
    protocol: X402_PROTOCOL,
    network: X402_NETWORK,
    amountUsdc: X402_AMOUNT_USDC,
    payTo: x402OracleKeypair().publicKey.toBase58(),
    memo: x402Memo(pactId),
  })
}

export function parseX402RequiredHeader(value: string | null): X402Challenge | null {
  if (!value) {
    return null
  }

  try {
    const parsed = x402ChallengeSchema.safeParse(JSON.parse(value) as unknown)
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function memoText(instruction: X402Instruction): string | null {
  if (typeof instruction.parsed === "string") {
    return instruction.parsed
  }
  if (instruction.parsed && typeof instruction.parsed === "object" && "info" in instruction.parsed) {
    const info = instruction.parsed.info
    if (typeof info === "string") {
      return info
    }
  }
  return null
}

function systemLamports(instruction: X402Instruction, payTo: string): number | null {
  if (instruction.program !== "system" || !instruction.parsed || typeof instruction.parsed !== "object") {
    return null
  }
  const parsed = instruction.parsed as { type?: unknown; info?: { destination?: unknown; lamports?: unknown } }
  if (parsed.type !== "transfer" || parsed.info?.destination !== payTo) {
    return null
  }
  return typeof parsed.info.lamports === "number" ? parsed.info.lamports : null
}

function usdcBaseUnits(instruction: X402Instruction, destinations: ReadonlySet<string>, mint: string): bigint | null {
  if (instruction.program !== "spl-token" || !instruction.parsed || typeof instruction.parsed !== "object") {
    return null
  }
  const parsed = instruction.parsed as {
    type?: unknown
    info?: {
      destination?: unknown
      mint?: unknown
      amount?: unknown
      tokenAmount?: { amount?: unknown }
    }
  }
  if (parsed.type !== "transfer" && parsed.type !== "transferChecked") {
    return null
  }
  const destination = parsed.info?.destination
  if (typeof destination !== "string" || !destinations.has(destination)) {
    return null
  }
  if (parsed.type === "transferChecked" && parsed.info?.mint !== mint) {
    return null
  }
  const raw = parsed.type === "transferChecked" ? parsed.info?.tokenAmount?.amount : parsed.info?.amount
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) {
    return null
  }
  return BigInt(raw)
}

/**
 * A confirmed payment matches when the memo names this pact and value reached the oracle.
 * USDC of at least 0.01 is the quoted rail. A Devnet SOL transfer is accepted when the
 * vault has no USDC, because the transaction is still a confirmed transfer plus memo.
 */
export function matchX402Payment(input: {
  instructions: readonly X402Instruction[]
  memo: string
  payTo: string
  usdcDestinations: readonly string[]
  usdcMint: string
  minUsdcBaseUnits: bigint
  minLamports: number
}): { asset: "usdc" | "sol" } | null {
  const memoMatches = input.instructions.some((instruction) => memoText(instruction) === input.memo)
  if (!memoMatches) {
    return null
  }

  const destinations = new Set(input.usdcDestinations)
  const paidUsdc = input.instructions.some((instruction) => {
    const amount = usdcBaseUnits(instruction, destinations, input.usdcMint)
    return amount !== null && amount >= input.minUsdcBaseUnits
  })
  if (paidUsdc) {
    return { asset: "usdc" }
  }

  const paidSol = input.instructions.some((instruction) => {
    const lamports = systemLamports(instruction, input.payTo)
    return lamports !== null && lamports >= input.minLamports
  })
  return paidSol ? { asset: "sol" } : null
}
