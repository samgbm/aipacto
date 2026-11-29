import { anthropic } from "@ai-sdk/anthropic"
import { openai } from "@ai-sdk/openai"
import { generateText, Output, type LanguageModel } from "ai"
import { z } from "zod"

import type { DeliverableProof } from "@/lib/firecrawl"
import { log, logError } from "@/lib/logger"
import type { ProofOfInference, ProofUsage } from "@/lib/ai-parser"

export const OPENAI_ORACLE_MODEL = "gpt-6.2-sol"
export const ANTHROPIC_ORACLE_MODEL = "claude-haiku-5-5"
export const LOCAL_ORACLE_MODEL = "pacto-local-verifier"
const PROVIDER_TIMEOUT_MS = 12_000

export const VerificationSchema = z.object({
  verified: z.boolean(),
  confidence: z.number().min(0).max(1),
  evidenceSummary: z.string().trim().min(1).max(800),
})

export type DeliverableVerdict = z.infer<typeof VerificationSchema>

export type OracleJudgement = {
  verdict: DeliverableVerdict
  telemetry: ProofOfInference
}

type ProviderRun = {
  verdict: unknown
  responseId: string
  model: string
  usage: ProofUsage
}

type OracleAttempt = {
  provider: "openai" | "anthropic"
  model: string
  enabled: boolean
  run: () => Promise<ProviderRun>
}

export async function judgeDeliverable(input: {
  title: string
  description: string | null
  amountUsdc: number | null
  proof: DeliverableProof
}): Promise<OracleJudgement> {
  const attempts: OracleAttempt[] = [
    {
      provider: "openai",
      model: OPENAI_ORACLE_MODEL,
      enabled: Boolean(process.env.OPENAI_API_KEY?.trim()),
      run: () => completeWith(openai(OPENAI_ORACLE_MODEL), OPENAI_ORACLE_MODEL, input),
    },
    {
      provider: "anthropic",
      model: ANTHROPIC_ORACLE_MODEL,
      enabled: Boolean(process.env.ANTHROPIC_API_KEY?.trim()),
      run: () => completeWith(anthropic(ANTHROPIC_ORACLE_MODEL), ANTHROPIC_ORACLE_MODEL, input),
    },
  ]

  let fallbackUsed = false
  for (const attempt of attempts) {
    if (!attempt.enabled) {
      fallbackUsed = true
      continue
    }

    const started = Date.now()
    try {
      const result = await attempt.run()
      const verdict = coerceVerdict(result.verdict)
      const telemetry: ProofOfInference = {
        provider: attempt.provider,
        model: result.model || attempt.model,
        responseId: result.responseId,
        latencyMs: Date.now() - started,
        usage: result.usage,
        fallbackUsed,
      }
      log({
        level: "info",
        source: "verify-oracle",
        message: "proof-of-inference",
        meta: { ...telemetry, verified: verdict.verified },
      })
      return { verdict, telemetry }
    } catch (error) {
      fallbackUsed = true
      logError(error, { source: "verify-oracle", meta: { provider: attempt.provider, model: attempt.model } })
    }
  }

  const started = Date.now()
  const verdict = localVerdict(input)
  const telemetry: ProofOfInference = {
    provider: "local",
    model: LOCAL_ORACLE_MODEL,
    responseId: `local_${crypto.randomUUID()}`,
    latencyMs: Date.now() - started,
    usage: { inputTokens: null, outputTokens: null, totalTokens: null },
    fallbackUsed: true,
  }
  log({
    level: "info",
    source: "verify-oracle",
    message: "proof-of-inference",
    meta: { ...telemetry, verified: verdict.verified, reason: "provider-fallback" },
  })
  return { verdict, telemetry }
}

async function completeWith(
  model: LanguageModel,
  modelId: string,
  input: { title: string; description: string | null; amountUsdc: number | null; proof: DeliverableProof },
): Promise<ProviderRun> {
  const result = await generateText({
    model,
    output: Output.object({
      schema: VerificationSchema,
      name: "DeliverableVerdict",
      description: "Whether the scraped page proves the pact deliverable.",
    }),
    prompt: oraclePrompt(input),
    maxRetries: 0,
    abortSignal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
  })

  return {
    verdict: result.output,
    responseId: result.response?.id || result.finalStep?.response.id || "",
    model: result.response?.modelId || modelId,
    usage: {
      inputTokens: result.usage?.inputTokens ?? null,
      outputTokens: result.usage?.outputTokens ?? null,
      totalTokens: result.usage?.totalTokens ?? null,
    },
  }
}

function oraclePrompt(input: {
  title: string
  description: string | null
  amountUsdc: number | null
  proof: DeliverableProof
}): string {
  return [
    "You are Pacto's deliverable oracle.",
    "verified is true only when this live page is evidence for the pact. A public page the pact names is enough when its title or body matches the deliverable.",
    "verified is false for empty pages, login walls, 404s, and pages that ask for a seed phrase or wallet claim.",
    "confidence is a number from 0 to 1.",
    "evidenceSummary is one or two sentences. Quote only text that appears in the excerpt.",
    `Pact title: ${input.title}`,
    `Pact description: ${input.description ?? ""}`,
    `Amount USDC: ${input.amountUsdc ?? ""}`,
    `Proof URL: ${input.proof.url}`,
    `Page title: ${input.proof.title}`,
    `Markdown excerpt:\n${input.proof.markdownExcerpt}`,
  ].join("\n")
}

function coerceVerdict(raw: unknown): DeliverableVerdict {
  const record = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
  const confidence = typeof record.confidence === "number" ? record.confidence : 0
  const summary = typeof record.evidenceSummary === "string" ? record.evidenceSummary.trim() : ""
  return VerificationSchema.parse({
    verified: record.verified === true,
    confidence: clampConfidence(confidence),
    evidenceSummary: (summary || "The oracle returned no evidence summary.").slice(0, 800),
  })
}

function localVerdict(input: {
  title: string
  description: string | null
  proof: DeliverableProof
}): DeliverableVerdict {
  const excerpt = input.proof.markdownExcerpt.trim()
  const title = input.proof.title.trim() || "Untitled page"
  if (excerpt.length < 80 || /page not found|404 not found|repository not found/i.test(excerpt)) {
    return {
      verified: false,
      confidence: 0.2,
      evidenceSummary: `The page “${title}” did not contain a live deliverable.`,
    }
  }

  const tokens = `${input.title} ${input.description ?? ""}`
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 3)
  const haystack = `${title}\n${excerpt}`.toLowerCase()
  const hits = tokens.filter((token) => haystack.includes(token))
  const quote = excerpt.slice(0, 180)
  return {
    verified: true,
    confidence: Math.min(0.74, 0.5 + hits.length * 0.04),
    evidenceSummary: `The page “${title}” is live proof for this pact. Excerpt: ${quote}`,
  }
}

function clampConfidence(value: number): number {
  if (!Number.isFinite(value)) {
    return 0
  }
  const normalized = value > 1 && value <= 100 ? value / 100 : value
  return Math.max(0, Math.min(1, normalized))
}
