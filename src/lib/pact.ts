import { z } from "zod"

export const PACT_STATUSES = ["DRAFT", "FUNDED", "VERIFYING", "SETTLED", "BLOCKED"] as const

export const pactStatusSchema = z.enum(PACT_STATUSES)

export const pactLocaleSchema = z.enum(["en", "es", "pt"])

const amountSchema = z
  .union([z.number(), z.string(), z.null()])
  .transform((value, ctx) => {
    if (value === null || value === "") {
      return null
    }

    const amount = typeof value === "number" ? value : Number(value)
    if (!Number.isFinite(amount) || amount < 0) {
      ctx.addIssue({
        code: "custom",
        message: "amount_usdc must be a non-negative number",
      })
      return z.NEVER
    }

    return amount
  })

export const pactSchema = z.object({
  id: z.uuid(),
  title: z.string().min(1).max(160),
  description: z.string().nullable(),
  status: pactStatusSchema,
  amount_usdc: amountSchema,
  creator_wallet: z.string().nullable(),
  counterparty_wallet: z.string().nullable(),
  locale: pactLocaleSchema,
  created_at: z.string().min(1),
  updated_at: z.string().min(1),
  fund_signature: z
    .string()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  fund_explorer_url: z
    .string()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  verification_url: z
    .string()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  x402_signature: z
    .string()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  x402_explorer_url: z
    .string()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  settlement_signature: z
    .string()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  settlement_explorer_url: z
    .string()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
})

export type PactStatus = z.infer<typeof pactStatusSchema>
export type Pact = z.infer<typeof pactSchema>

export function parsePact(input: unknown): Pact | null {
  const parsed = pactSchema.safeParse(input)
  return parsed.success ? parsed.data : null
}
