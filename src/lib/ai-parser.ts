import { anthropic } from "@ai-sdk/anthropic"
import { openai } from "@ai-sdk/openai"
import { generateText, Output, type LanguageModel } from "ai"
import { z } from "zod"

import { log, logError } from "@/lib/logger"
import { SAMPLE_TRANSCRIPTS } from "@/lib/voice-samples"

export { SAMPLE_TRANSCRIPTS }

export const OPENAI_INTENT_MODEL = "gpt-6.2-sol"
export const ANTHROPIC_INTENT_MODEL = "claude-haiku-5-5"
export const LOCAL_INTENT_MODEL = "pacto-local-parser"
const PROVIDER_TIMEOUT_MS = 6_000

export const PactIntentSchema = z.object({
  mode: z.enum(["deliverable_escrow", "social_pact"]),
  amountUsdc: z.number().positive().max(1_000_000),
  counterpartyName: z.string().trim().min(1).max(80),
  counterpartyWallet: z.string().trim().max(64).nullable(),
  deliverableDescription: z.string().trim().min(1).max(240),
  verificationUrl: z.string().trim().max(300).nullable(),
  deadlineHours: z.number().int().positive().max(24 * 365).nullable(),
  language: z.enum(["en", "es", "pt"]),
  spokenSummary: z.string().trim().min(1).max(400),
})

export type PactIntent = z.infer<typeof PactIntentSchema>

export type ProofUsage = {
  inputTokens: number | null
  outputTokens: number | null
  totalTokens: number | null
}

export type ProofOfInference = {
  provider: "openai" | "anthropic" | "local"
  model: string
  responseId: string
  latencyMs: number
  usage: ProofUsage
  fallbackUsed: boolean
}

export type ParsedPactIntent = {
  intent: PactIntent
  telemetry: ProofOfInference
}

export class IntentParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "IntentParseError"
  }
}

type ProviderRun = {
  intent: unknown
  responseId: string
  model: string
  usage: ProofUsage
}

export type IntentAttempt = {
  provider: "openai" | "anthropic"
  model: string
  enabled: boolean
  run: (transcript: string) => Promise<ProviderRun>
}

const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const AMOUNT = /(\d+(?:[.,]\d+)?)\s*usdc\b/i
const GITHUB = /https?:\/\/github\.com\/[^\s,)]+|github\.com\/[^\s,)]+/i
const URL = /https?:\/\/[^\s,)]+/i
const DOMAIN = /\b(?:[a-z0-9-]+\.)+[a-z]{2,}\b/i
const NAME = /\b(?:for|para)\s+([A-Za-zÁÉÍÓÚÜÑáéíóúüñ][\wÁÉÍÓÚÜÑáéíóúüñ'-]{0,40})/i
const HOURS = /(\d+)\s*(?:hours|hour|horas|hora)\b/i

export function draftIntentFromTranscript(transcript: string): PactIntent {
  const text = transcript.trim()
  const amountMatch = text.match(AMOUNT)
  const amountUsdc = amountMatch ? Number(amountMatch[1].replace(",", ".")) : Number.NaN
  if (!Number.isFinite(amountUsdc) || amountUsdc <= 0) {
    throw new IntentParseError("No USDC amount was found in that phrase.")
  }

  const verificationUrl = findVerification(text)
  const named = text.match(NAME)?.[1]?.trim() ?? null
  const counterpartyName = (named || hostLabel(verificationUrl) || "counterparty").slice(0, 80)
  const deliverableDescription = findDeliverable(text, verificationUrl).slice(0, 240)
  const language = detectLanguage(text)
  const deadlineMatch = text.match(HOURS)
  const deadlineHours = deadlineMatch ? Number(deadlineMatch[1]) : null
  const mode = /\b(junta|savings|ahorro|poupança|poupanca|streak|check-in|hábito|habito)\b/i.test(text)
    ? "social_pact"
    : "deliverable_escrow"
  const walletToken = text.split(/\s+/).find((token) => SOLANA_ADDRESS.test(token.replace(/[.,]/g, "")))

  return PactIntentSchema.parse({
    mode,
    amountUsdc,
    counterpartyName,
    counterpartyWallet: walletToken ? walletToken.replace(/[.,]/g, "") : null,
    deliverableDescription,
    verificationUrl,
    deadlineHours: deadlineHours && deadlineHours > 0 && deadlineHours <= 24 * 365 ? deadlineHours : null,
    language,
    spokenSummary: spokenSummary({
      language,
      amountUsdc,
      counterpartyName,
      deliverableDescription,
      verificationUrl,
      deadlineHours,
    }),
  })
}

export async function parsePactIntent(transcript: string): Promise<ParsedPactIntent> {
  return resolvePactIntent(transcript, defaultAttempts())
}

export async function resolvePactIntent(transcript: string, attempts: IntentAttempt[]): Promise<ParsedPactIntent> {
  const phrase = transcript.trim()
  if (!phrase) {
    throw new IntentParseError("Say the amount, the person, and the deliverable.")
  }

  let fallbackUsed = false
  for (const attempt of attempts) {
    if (!attempt.enabled) {
      fallbackUsed = true
      continue
    }

    const started = Date.now()
    try {
      const result = await attempt.run(phrase)
      const intent = coerceIntent(result.intent)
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
        source: "ai-parser",
        message: "proof-of-inference",
        meta: { ...telemetry },
      })
      return { intent, telemetry }
    } catch (error) {
      fallbackUsed = true
      logError(error, { source: "ai-parser", meta: { provider: attempt.provider, model: attempt.model } })
    }
  }

  const started = Date.now()
  const intent = draftIntentFromTranscript(phrase)
  const telemetry: ProofOfInference = {
    provider: "local",
    model: LOCAL_INTENT_MODEL,
    responseId: `local_${crypto.randomUUID()}`,
    latencyMs: Date.now() - started,
    usage: { inputTokens: null, outputTokens: null, totalTokens: null },
    fallbackUsed: true,
  }
  log({
    level: "info",
    source: "ai-parser",
    message: "proof-of-inference",
    meta: { ...telemetry, reason: "provider-fallback" },
  })
  return { intent, telemetry }
}

function defaultAttempts(): IntentAttempt[] {
  return [
    {
      provider: "openai",
      model: OPENAI_INTENT_MODEL,
      enabled: Boolean(process.env.OPENAI_API_KEY?.trim()),
      run: (transcript) => completeWith(openai(OPENAI_INTENT_MODEL), "openai", OPENAI_INTENT_MODEL, transcript),
    },
    {
      provider: "anthropic",
      model: ANTHROPIC_INTENT_MODEL,
      enabled: Boolean(process.env.ANTHROPIC_API_KEY?.trim()),
      run: (transcript) =>
        completeWith(anthropic(ANTHROPIC_INTENT_MODEL), "anthropic", ANTHROPIC_INTENT_MODEL, transcript),
    },
  ]
}

async function completeWith(
  model: LanguageModel,
  provider: "openai" | "anthropic",
  modelId: string,
  transcript: string,
): Promise<ProviderRun> {
  const result = await generateText({
    model,
    output: Output.object({
      schema: PactIntentSchema,
      name: "PactIntent",
      description: "Escrow or social pact extracted from a spoken English, Spanish, or Portuguese phrase.",
    }),
    prompt: intentPrompt(transcript),
    maxRetries: 0,
    abortSignal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
  })

  return {
    intent: result.output,
    responseId: result.response?.id || result.finalStep?.response.id || "",
    model: result.response?.modelId || modelId,
    usage: usageOf(result.usage),
  }
}

function intentPrompt(transcript: string): string {
  return [
    "Extract one Pacto from the transcript.",
    "mode is deliverable_escrow when funds are locked for work, and social_pact for a junta, savings circle, or habit streak.",
    "amountUsdc is the spoken USDC amount.",
    "counterpartyName is the person or destination. counterpartyWallet is a Solana address, or null.",
    "deliverableDescription is the work or purpose. verificationUrl is a URL or domain, or null. Prefix github.com paths with https://.",
    "deadlineHours is a whole number of hours, or null.",
    "language is en, es, or pt, matching the transcript.",
    "spokenSummary is one short confirmation sentence in that language. Do not invent a wallet, a URL, or an amount.",
    `Transcript: ${transcript}`,
  ].join("\n")
}

function coerceIntent(raw: unknown): PactIntent {
  const parsed = PactIntentSchema.parse(raw)
  const wallet = parsed.counterpartyWallet && SOLANA_ADDRESS.test(parsed.counterpartyWallet) ? parsed.counterpartyWallet : null
  return PactIntentSchema.parse({
    ...parsed,
    counterpartyWallet: wallet,
    verificationUrl: parsed.verificationUrl ? normalizeUrl(parsed.verificationUrl) : null,
  })
}

function usageOf(usage: { inputTokens?: number; outputTokens?: number; totalTokens?: number } | undefined): ProofUsage {
  const inputTokens = usage?.inputTokens ?? null
  const outputTokens = usage?.outputTokens ?? null
  const totalTokens =
    usage?.totalTokens ?? (inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null)
  return { inputTokens, outputTokens, totalTokens }
}

function detectLanguage(text: string): "en" | "es" | "pt" {
  const lower = text.toLowerCase()
  if (/\b(cria|atualizar|poupança|poupanca|você|voce|não|nao)\b/.test(lower)) {
    return "pt"
  }
  if (/\b(crea|crear|actualizar|envía|envia|enviar|pacto|bloqueo|para|horas)\b/.test(lower)) {
    return "es"
  }
  return "en"
}

function findVerification(text: string): string | null {
  const github = text.match(GITHUB)?.[0]
  if (github) {
    return normalizeUrl(github)
  }
  const url = text.match(URL)?.[0]
  if (url) {
    return normalizeUrl(url)
  }
  const domain = text.match(DOMAIN)?.[0]
  return domain ?? null
}

function normalizeUrl(value: string): string {
  const trimmed = value.trim().replace(/[.,)]+$/, "")
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed
  }
  if (/^github\.com\//i.test(trimmed)) {
    return `https://${trimmed}`
  }
  return trimmed
}

function hostLabel(verificationUrl: string | null): string | null {
  if (!verificationUrl) {
    return null
  }
  return verificationUrl.replace(/^https?:\/\//, "").split("/")[0] || null
}

function findDeliverable(text: string, verificationUrl: string | null): string {
  const spanish = text.match(/\bpor\s+(.+?)(?:\s+en\s+|$)/i)?.[1]
  if (spanish && !isMostlyUrl(spanish)) {
    return cleanPhrase(spanish)
  }

  const english = text.match(/\bto\s+(.+?)(?:\s+on\s+|\s+at\s+|$)/i)?.[1]
  if (english && !isMostlyUrl(english)) {
    return cleanPhrase(english)
  }

  const host = hostLabel(verificationUrl)
  if (host && !/github\.com$/i.test(host)) {
    return `transfer to ${host}`
  }
  if (verificationUrl) {
    return "ship the linked deliverable"
  }
  return "escrow deliverable"
}

function isMostlyUrl(value: string): boolean {
  const trimmed = value.trim()
  return URL.test(trimmed) || DOMAIN.test(trimmed) || GITHUB.test(trimmed)
}

function cleanPhrase(value: string): string {
  return value.replace(/\s+/g, " ").replace(/[.,]+$/, "").trim()
}

function spokenSummary(input: {
  language: "en" | "es" | "pt"
  amountUsdc: number
  counterpartyName: string
  deliverableDescription: string
  verificationUrl: string | null
  deadlineHours: number | null
}): string {
  const amount = Number.isInteger(input.amountUsdc) ? String(input.amountUsdc) : input.amountUsdc.toFixed(2)
  const check = input.verificationUrl ? ` ${input.verificationUrl}.` : ""
  const deadline =
    input.deadlineHours === null
      ? ""
      : input.language === "es"
        ? ` Plazo de ${input.deadlineHours} horas.`
        : input.language === "pt"
          ? ` Prazo de ${input.deadlineHours} horas.`
          : ` Deadline ${input.deadlineHours} hours.`

  if (input.language === "es") {
    return `Pacto de ${amount} USDC para ${input.counterpartyName} por ${input.deliverableDescription}.${check}${deadline}`.slice(0, 400)
  }
  if (input.language === "pt") {
    return `Pacto de ${amount} USDC para ${input.counterpartyName} por ${input.deliverableDescription}.${check}${deadline}`.slice(0, 400)
  }
  return `Lock ${amount} USDC for ${input.counterpartyName} to ${input.deliverableDescription}.${check}${deadline}`.slice(0, 400)
}
