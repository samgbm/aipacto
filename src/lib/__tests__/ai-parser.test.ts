import { beforeEach, describe, expect, it, vi } from "vitest"

import { POST as parseVoice } from "@/app/api/voice/parse/route"
import {
  draftIntentFromTranscript,
  PactIntentSchema,
  resolvePactIntent,
  type IntentAttempt,
  type PactIntent,
} from "@/lib/ai-parser"
import { evaluateGuardrail, defaultPolicy } from "@/lib/guardrails"
import { resetMemoryPacts } from "@/lib/memory-store"
import { listMemoryTelemetry, resetPolicyMemory } from "@/lib/policy-store"
import { SAMPLE_TRANSCRIPTS } from "@/lib/voice-samples"
import { guardrailSpeech, settlementSpeech } from "@/lib/voice-readback"

vi.mock("next/server", async () => {
  const actual = await vi.importActual<typeof import("next/server")>("next/server")
  return {
    ...actual,
    connection: async () => undefined,
  }
})

const WALLET = "PactoDemoDevnet11111111111111111111111111"

const englishPayload: PactIntent = {
  mode: "deliverable_escrow",
  amountUsdc: 10,
  counterpartyName: "Maria",
  counterpartyWallet: null,
  deliverableDescription: "ship the README",
  verificationUrl: "https://github.com/demo/repo",
  deadlineHours: null,
  language: "en",
  spokenSummary: "Lock 10 USDC for Maria to ship the README.",
}

const spanishPayload: PactIntent = {
  mode: "deliverable_escrow",
  amountUsdc: 15,
  counterpartyName: "Carlos",
  counterpartyWallet: null,
  deliverableDescription: "actualizar el README",
  verificationUrl: "https://github.com/demo/repo",
  deadlineHours: 48,
  language: "es",
  spokenSummary: "Pacto de 15 USDC para Carlos por actualizar el README.",
}

function request(body: unknown): Request {
  return new Request("http://localhost/api/voice/parse", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

describe("PactIntentSchema", () => {
  it("parses an English escrow payload", () => {
    const parsed = PactIntentSchema.parse(englishPayload)
    expect(parsed).toEqual(englishPayload)
    expect(parsed.language).toBe("en")
  })

  it("parses a Spanish escrow payload", () => {
    const parsed = PactIntentSchema.parse(spanishPayload)
    expect(parsed.language).toBe("es")
    expect(parsed.amountUsdc).toBe(15)
    expect(parsed.counterpartyName).toBe("Carlos")
    expect(parsed.deadlineHours).toBe(48)
  })

  it("rejects an unknown mode", () => {
    const result = PactIntentSchema.safeParse({ ...englishPayload, mode: "wire" })
    expect(result.success).toBe(false)
  })
})

describe("draftIntentFromTranscript", () => {
  it("extracts the English sample into a schema-valid pact", () => {
    const intent = draftIntentFromTranscript(SAMPLE_TRANSCRIPTS.en)
    expect(PactIntentSchema.parse(intent)).toMatchObject({
      mode: "deliverable_escrow",
      amountUsdc: 10,
      counterpartyName: "Maria",
      deliverableDescription: "ship the README",
      verificationUrl: "https://github.com/demo/repo",
      language: "en",
    })
    expect(intent.spokenSummary).toContain("Maria")
    expect(intent.spokenSummary).toContain("10")
  })

  it("extracts the Spanish sample into a schema-valid pact", () => {
    const intent = draftIntentFromTranscript(SAMPLE_TRANSCRIPTS.es)
    expect(PactIntentSchema.parse(intent)).toMatchObject({
      mode: "deliverable_escrow",
      amountUsdc: 15,
      counterpartyName: "Carlos",
      deliverableDescription: "actualizar el README",
      verificationUrl: "https://github.com/demo/repo",
      language: "es",
    })
    expect(intent.spokenSummary.toLowerCase()).toContain("carlos")
  })

  it("extracts an over-cap transfer that the guardrail blocks", () => {
    const intent = draftIntentFromTranscript(SAMPLE_TRANSCRIPTS.block)
    expect(intent.amountUsdc).toBe(300)
    expect(intent.verificationUrl).toBe("unknown-site.xyz")
    const decision = evaluateGuardrail(defaultPolicy(WALLET), {
      amountUsdc: intent.amountUsdc,
      spentTodayUsdc: 0,
      domain: intent.verificationUrl,
    })
    expect(decision.allowed).toBe(false)
    expect(guardrailSpeech(decision, "en")).toContain("Blocked by guardrail")
  })
})

describe("resolvePactIntent", () => {
  const success = (provider: "openai" | "anthropic"): IntentAttempt => ({
    provider,
    model: provider === "openai" ? "gpt-6.2-sol" : "claude-haiku-5-5",
    enabled: true,
    run: async () => ({
      intent: provider === "openai" ? englishPayload : spanishPayload,
      responseId: provider === "openai" ? "resp_test_primary" : "msg_test_fallback",
      model: provider === "openai" ? "gpt-6.2-sol" : "claude-haiku-5-5",
      usage: { inputTokens: 20, outputTokens: 30, totalTokens: 50 },
    }),
  })

  it("keeps the primary provider when it returns a valid pact", async () => {
    const parsed = await resolvePactIntent(SAMPLE_TRANSCRIPTS.en, [success("openai"), success("anthropic")])
    expect(parsed.telemetry).toMatchObject({
      provider: "openai",
      model: "gpt-6.2-sol",
      responseId: "resp_test_primary",
      fallbackUsed: false,
    })
    expect(parsed.intent.counterpartyName).toBe("Maria")
  })

  it("fails over to Anthropic and marks the proof", async () => {
    const failing: IntentAttempt = {
      ...success("openai"),
      run: async () => {
        throw new Error("primary timed out")
      },
    }
    const parsed = await resolvePactIntent(SAMPLE_TRANSCRIPTS.es, [failing, success("anthropic")])
    expect(parsed.telemetry).toMatchObject({
      provider: "anthropic",
      responseId: "msg_test_fallback",
      fallbackUsed: true,
    })
    expect(parsed.intent.language).toBe("es")
  })

  it("uses the local parser when both providers are unavailable", async () => {
    const parsed = await resolvePactIntent(SAMPLE_TRANSCRIPTS.en, [
      { ...success("openai"), enabled: false },
      { ...success("anthropic"), enabled: false },
    ])
    expect(parsed.telemetry.provider).toBe("local")
    expect(parsed.telemetry.fallbackUsed).toBe(true)
    expect(parsed.telemetry.responseId.startsWith("local_")).toBe(true)
    expect(parsed.intent.counterpartyName).toBe("Maria")
  })
})

describe("POST /api/voice/parse", () => {
  beforeEach(() => {
    resetMemoryPacts()
    resetPolicyMemory()
    vi.stubEnv("OPENAI_API_KEY", "")
    vi.stubEnv("ANTHROPIC_API_KEY", "")
  })

  it("turns the Spanish sample into a draft pact and stores proof-of-inference", async () => {
    const response = await parseVoice(request({ transcript: SAMPLE_TRANSCRIPTS.es, wallet: WALLET }))
    const body = (await response.json()) as {
      ok: boolean
      data: {
        pact: { status: string; amount_usdc: number; title: string; locale: string }
        telemetry: { provider: string; fallbackUsed: boolean; responseId: string }
        readbackKind: string
        spokenText: string
      }
    }

    expect(response.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.data.pact.status).toBe("DRAFT")
    expect(body.data.pact.amount_usdc).toBe(15)
    expect(body.data.pact.locale).toBe("es")
    expect(body.data.pact.title).toContain("Carlos")
    expect(body.data.readbackKind).toBe("confirmation")
    expect(body.data.spokenText.toLowerCase()).toContain("carlos")
    expect(body.data.telemetry.fallbackUsed).toBe(true)

    const proof = listMemoryTelemetry().find((entry) => entry.message === "proof-of-inference")
    expect(proof?.source).toBe("api/voice/parse")
    expect(proof?.meta).toMatchObject({ provider: "local", fallbackUsed: true })
  })

  it("blocks an over-cap phrase and returns a spoken guardrail warning", async () => {
    const response = await parseVoice(request({ transcript: SAMPLE_TRANSCRIPTS.block, wallet: WALLET }))
    const body = (await response.json()) as {
      ok: boolean
      data: {
        pact: unknown
        guardrail: { allowed: boolean; reasons: string[] }
        readbackKind: string
        spokenText: string
      }
    }

    expect(body.ok).toBe(true)
    expect(body.data.pact).toBeNull()
    expect(body.data.guardrail.allowed).toBe(false)
    expect(body.data.readbackKind).toBe("guardrail")
    expect(body.data.spokenText).toContain("Blocked by guardrail")
    expect(body.data.guardrail.reasons.some((reason) => reason.includes("per-transaction cap"))).toBe(true)
  })
})

describe("spoken readback copy", () => {
  it("announces a milestone settlement in Spanish", () => {
    expect(settlementSpeech({ title: "README", amountUsdc: 15, language: "es" })).toBe(
      "Hito cumplido. 15 USDC liberados para README.",
    )
  })
})
