import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js"
import { connection } from "next/server"
import { z } from "zod"

import { apiJson } from "@/lib/http"
import type { Locale } from "@/lib/i18n"
import { createCorrelationId, log, logError } from "@/lib/logger"
import { guardrailSpeech, READBACK_KINDS, settlementSpeech, type ReadbackKind } from "@/lib/voice-readback"

const DEFAULT_VOICE_ID = "XB0fDUnXU5powFXDhCwa"
const FAST_MODEL_ID = "eleven_flash_v2_5"
const FALLBACK_MODEL_ID = "eleven_multilingual_v2"

const bodySchema = z.object({
  text: z.string().trim().min(1).max(500).optional(),
  language: z.enum(["en", "es", "pt"]).optional(),
  kind: z.enum(READBACK_KINDS),
  reasons: z.array(z.string().trim().min(1).max(240)).max(8).optional(),
  title: z.string().trim().min(1).max(160).optional(),
  amountUsdc: z.number().positive().max(1_000_000).optional(),
})

const VOICE_SETTINGS: Record<ReadbackKind, { stability: number; similarityBoost: number; style: number; speed: number }> = {
  confirmation: { stability: 0.55, similarityBoost: 0.8, style: 0.15, speed: 1 },
  guardrail: { stability: 0.28, similarityBoost: 0.75, style: 0.55, speed: 1.05 },
  settlement: { stability: 0.48, similarityBoost: 0.8, style: 0.3, speed: 1 },
}

export async function POST(request: Request) {
  await connection()
  const correlationId = request.headers.get("x-correlation-id") ?? createCorrelationId()

  try {
    const parsed = bodySchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return apiJson({ ok: false, error: "A short phrase is required for spoken readback." }, 400, correlationId)
    }

    const language = parsed.data.language ?? "en"
    const text = resolveSpeech(parsed.data, language)
    if (!text) {
      return apiJson({ ok: false, error: "A short phrase is required for spoken readback." }, 400, correlationId)
    }

    const apiKey = process.env.ELEVENLABS_API_KEY?.trim()
    if (!apiKey) {
      log({
        level: "info",
        source: "api/voice/tts",
        correlationId,
        message: "ElevenLabs key missing. Client should use browser speech.",
        meta: { kind: parsed.data.kind, language },
      })
      return apiJson(
        {
          ok: false,
          error: "ElevenLabs is not configured.",
          data: { fallback: "speechSynthesis", text, kind: parsed.data.kind, language },
        },
        503,
        correlationId,
      )
    }

    const client = new ElevenLabsClient({ apiKey })
    const voiceId = process.env.ELEVENLABS_VOICE_ID?.trim() || DEFAULT_VOICE_ID
    const preferredModel = process.env.ELEVENLABS_TTS_MODEL?.trim() || FAST_MODEL_ID
    const audio = await synthesize(client, voiceId, text, language, parsed.data.kind, preferredModel)
    const audioBase64 = (await readAudio(audio)).toString("base64")

    log({
      level: "info",
      source: "api/voice/tts",
      correlationId,
      message: "Spoken readback synthesized.",
      meta: { kind: parsed.data.kind, language, characters: text.length },
    })

    return apiJson(
      {
        ok: true,
        data: {
          audioBase64,
          contentType: "audio/mpeg",
          text,
          kind: parsed.data.kind,
          language,
        },
      },
      200,
      correlationId,
    )
  } catch (error) {
    logError(error, { correlationId, source: "api/voice/tts" })
    return apiJson(
      {
        ok: false,
        error: "Spoken readback failed.",
        data: { fallback: "speechSynthesis" },
      },
      502,
      correlationId,
    )
  }
}

function resolveSpeech(
  input: { text?: string; kind: ReadbackKind; reasons?: string[]; title?: string; amountUsdc?: number },
  language: Locale,
): string | null {
  if (input.text) {
    return input.text
  }
  if (input.kind === "guardrail") {
    return guardrailSpeech(
      { allowed: false, riskScore: 90, reasons: input.reasons ?? ["Blocked by guardrail."] },
      language,
    )
  }
  if (input.kind === "settlement" && input.title && input.amountUsdc) {
    return settlementSpeech({ title: input.title, amountUsdc: input.amountUsdc, language })
  }
  return null
}

async function synthesize(
  client: ElevenLabsClient,
  voiceId: string,
  text: string,
  language: Locale,
  kind: ReadbackKind,
  modelId: string,
): Promise<ReadableStream<Uint8Array>> {
  try {
    return await convertSpeech(client, voiceId, text, language, kind, modelId, modelId !== FALLBACK_MODEL_ID)
  } catch (error) {
    if (modelId === FALLBACK_MODEL_ID) {
      throw error
    }
    logError(error, { source: "api/voice/tts", meta: { modelId } })
    return convertSpeech(client, voiceId, text, language, kind, FALLBACK_MODEL_ID, false)
  }
}

function convertSpeech(
  client: ElevenLabsClient,
  voiceId: string,
  text: string,
  language: Locale,
  kind: ReadbackKind,
  modelId: string,
  withLanguage: boolean,
): Promise<ReadableStream<Uint8Array>> {
  return client.textToSpeech.convert(voiceId, {
    text,
    modelId,
    outputFormat: "mp3_44100_128",
    applyTextNormalization: "on",
    ...(withLanguage ? { languageCode: language } : {}),
    voiceSettings: {
      ...VOICE_SETTINGS[kind],
      useSpeakerBoost: true,
    },
  })
}

async function readAudio(audio: ReadableStream<Uint8Array>): Promise<Buffer> {
  const reader = audio.getReader()
  const chunks: Uint8Array[] = []
  for (;;) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }
    if (value) {
      chunks.push(value)
    }
  }
  return Buffer.concat(chunks)
}
