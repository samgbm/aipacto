"use client"

import { ConversationProvider, useConversation } from "@elevenlabs/react"
import { Mic, Square } from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { useLanguage } from "@/components/providers"
import { formatUsdc } from "@/lib/format"
import type { Locale } from "@/lib/i18n"
import { logError } from "@/lib/logger"
import type { Pact } from "@/lib/pact"
import { SAMPLE_TRANSCRIPTS } from "@/lib/voice-samples"
import type { ReadbackKind } from "@/lib/voice-readback"

type VoiceOrbProps = {
  wallet: string | null
  onPact: (pact: Pact) => void
  onBlocked: (alert: { reasons: string[]; riskScore: number }) => void
}

type Phase = "idle" | "listening" | "parsing" | "speaking"

type VoiceIntent = {
  mode: "deliverable_escrow" | "social_pact"
  amountUsdc: number
  counterpartyName: string
  deliverableDescription: string
  verificationUrl: string | null
  deadlineHours: number | null
  language: Locale
  spokenSummary: string
}

type ParsePayload = {
  intent: VoiceIntent
  guardrail: { allowed: boolean; riskScore: number; reasons: string[] }
  pact: Pact | null
  telemetry: {
    provider: string
    model: string
    responseId: string
    latencyMs: number
    fallbackUsed: boolean
  }
  spokenText: string
  readbackKind: ReadbackKind
}

type SpeechRecognitionLike = {
  lang: string
  interimResults: boolean
  maxAlternatives: number
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: (() => void) | null
  start: () => void
}

type SpeechWindow = Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike
  webkitSpeechRecognition?: new () => SpeechRecognitionLike
}

const AGENT_ID = process.env.NEXT_PUBLIC_ELEVENLABS_AGENT_ID?.trim() || ""

export function VoiceOrb(props: VoiceOrbProps) {
  return (
    <ConversationProvider>
      <VoiceStation {...props} />
    </ConversationProvider>
  )
}

function VoiceStation({ wallet, onPact, onBlocked }: VoiceOrbProps) {
  const { locale, copy } = useLanguage()
  const [phase, setPhase] = useState<Phase>("idle")
  const [draft, setDraft] = useState("")
  const [level, setLevel] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [card, setCard] = useState<ParsePayload | null>(null)
  const [voiceLabel, setVoiceLabel] = useState<string | null>(null)
  const recent = useRef(new Set<string>())
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const handlers = useRef({
    submit: (_transcript: string): Promise<string> => Promise.resolve(""),
    status: (): Promise<string> => Promise.resolve(""),
  })

  const conversation = useConversation({
    clientTools: {
      createPactDraft: (parameters: Record<string, unknown>) => {
        const transcript = stringField(parameters, "transcript") || stringField(parameters, "text") || stringField(parameters, "phrase")
        return handlers.current.submit(transcript)
      },
      checkGuardrailStatus: () => handlers.current.status(),
    },
    onError: (message) => {
      logError(message, { source: "voice-orb" })
      setError(copy.voiceMic)
      setPhase("idle")
    },
  })

  const conversationRef = useRef(conversation)
  useEffect(() => {
    conversationRef.current = conversation
  })

  useEffect(() => {
    if (conversation.status !== "connected") {
      return
    }
    let frame = 0
    const tick = () => {
      const current = conversationRef.current
      const volume = Math.max(current.getInputVolume(), current.getOutputVolume())
      setLevel(Number.isFinite(volume) ? Math.min(1, volume) : 0)
      frame = window.requestAnimationFrame(tick)
    }
    frame = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(frame)
  }, [conversation.status])

  async function submit(transcript: string): Promise<string> {
    const phrase = transcript.trim()
    if (!phrase || !wallet) {
      return copy.voiceError
    }

    const key = phrase.toLowerCase()
    if (recent.current.has(key)) {
      return card?.spokenText ?? copy.voiceParsing
    }
    recent.current.add(key)

    setPhase("parsing")
    setError(null)
    setDraft(phrase)

    try {
      const response = await fetch("/api/voice/parse", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ transcript: phrase, wallet }),
      })
      const body = (await response.json()) as { ok?: boolean; error?: string | null; data?: ParsePayload | null }
      if (!response.ok || !body.ok || !body.data) {
        recent.current.delete(key)
        setError(body.error || copy.voiceError)
        setPhase("idle")
        return body.error || copy.voiceError
      }
      window.setTimeout(() => recent.current.delete(key), 8_000)

      setCard(body.data)
      if (body.data.pact) {
        onPact(body.data.pact)
      }
      if (!body.data.guardrail.allowed) {
        onBlocked({ reasons: body.data.guardrail.reasons, riskScore: body.data.guardrail.riskScore })
      }

      const liveAgent = conversationRef.current.status === "connected"
      if (!liveAgent) {
        setPhase("speaking")
        const engine = await playReadback(body.data.spokenText, body.data.intent.language, body.data.readbackKind, audioRef)
        setVoiceLabel(engine === "elevenlabs" ? copy.elevenVoice : copy.browserVoice)
      } else {
        setVoiceLabel(copy.elevenVoice)
      }
      setPhase("idle")
      return body.data.spokenText
    } catch (submitError) {
      recent.current.delete(key)
      logError(submitError, { source: "voice-orb" })
      setError(copy.voiceError)
      setPhase("idle")
      return copy.voiceError
    }
  }

  handlers.current.submit = submit
  handlers.current.status = async () => {
    if (!wallet) {
      return "No wallet is connected."
    }
    try {
      const response = await fetch(`/api/guardrails?wallet=${encodeURIComponent(wallet)}`)
      const body = (await response.json()) as {
        ok?: boolean
        data?: { isFrozen?: boolean; maxPerTxUsdc?: number; dailyLimitUsdc?: number }
      }
      if (!body.ok || !body.data) {
        return "Guardrail status is unavailable."
      }
      if (body.data.isFrozen) {
        return "Emergency freeze is on. All transfers are blocked."
      }
      return `Guardrail active. Per-transaction cap ${body.data.maxPerTxUsdc ?? 50} USDC. Daily limit ${body.data.dailyLimitUsdc ?? 150} USDC.`
    } catch (statusError) {
      logError(statusError, { source: "voice-orb" })
      return "Guardrail status is unavailable."
    }
  }

  async function onOrb() {
    setError(null)
    if (conversation.status === "connected") {
      conversation.endSession()
      setLevel(0)
      return
    }

    if (AGENT_ID) {
      try {
        await navigator.mediaDevices.getUserMedia({ audio: true })
        conversation.startSession({
          agentId: AGENT_ID,
          connectionType: "websocket",
        })
      } catch (startError) {
        logError(startError, { source: "voice-orb" })
        setError(copy.voiceMic)
      }
      return
    }

    setPhase("listening")
    try {
      const heard = await listenOnce(locale)
      await submit(heard)
    } catch (listenError) {
      logError(listenError, { source: "voice-orb" })
      setError(copy.voiceMic)
      setPhase("idle")
    }
  }

  const connected = conversation.status === "connected"
  const blocked = card ? !card.guardrail.allowed : false
  const live = connected || phase === "listening"
  const listening = phase === "listening" || (connected && conversation.mode === "listening")
  const speaking = phase === "speaking" || (connected && conversation.isSpeaking)
  const status = listening
    ? copy.voiceListening
    : phase === "parsing"
      ? copy.voiceParsing
      : speaking
        ? copy.voiceSpeaking
        : connected
          ? copy.voiceAgentLive
          : copy.voiceTap
  const samples = [
    { tag: "EN", phrase: SAMPLE_TRANSCRIPTS.en, danger: false },
    { tag: "ES", phrase: SAMPLE_TRANSCRIPTS.es, danger: false },
    { tag: copy.voiceBlock, phrase: SAMPLE_TRANSCRIPTS.block, danger: true },
  ]

  return (
    <div className="panel w-full">
      <div className="flex flex-col items-center px-5 pt-14 pb-7 sm:px-8 sm:pt-16">
        <div className="orb-stage" data-live={live} data-tone={blocked ? "danger" : undefined}>
          <span className="orb-halo" style={{ transform: `scale(${1 + level * 0.3})` }} aria-hidden="true" />
          <span className="orb-ring" aria-hidden="true" />
          <span className="orb-ring" aria-hidden="true" />
          <button
            type="button"
            onClick={() => void onOrb()}
            disabled={phase === "parsing" || phase === "speaking" || !wallet}
            aria-pressed={live}
            aria-label={connected ? copy.voiceEnd : copy.orb}
            className="orb"
          >
            {connected ? (
              <Square className="h-8 w-8" fill="currentColor" aria-hidden="true" />
            ) : (
              <Mic className="h-9 w-9" strokeWidth={1.75} aria-hidden="true" />
            )}
          </button>
        </div>
        <p className="mt-12 text-body font-medium text-ink" aria-live="polite">
          {status}
        </p>
      </div>

      <div className="border-t border-line px-5 py-5 sm:px-6 sm:py-6">
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void submit(draft)
          }}
        >
          <label className="text-caption font-medium text-ink-muted" htmlFor="voice-transcript">
            {copy.voiceHint}
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id="voice-transcript"
              name="transcript"
              autoComplete="off"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={copy.voicePlaceholder}
              className="field"
            />
            <button
              type="submit"
              disabled={phase === "parsing" || phase === "speaking" || !wallet || !draft.trim()}
              className="btn btn-primary shrink-0"
            >
              {copy.voiceSubmit}
            </button>
          </div>
        </form>

        <ul className="mt-4 divide-y divide-line overflow-hidden rounded-control border border-line">
          {samples.map((sample) => (
            <li key={sample.phrase}>
              <button
                type="button"
                onClick={() => void submit(sample.phrase)}
                disabled={phase === "parsing" || !wallet}
                className="grid min-h-11 w-full grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 px-3.5 py-2.5 text-left text-caption text-ink-muted transition-colors duration-150 hover:bg-surface-2 hover:text-ink disabled:opacity-50"
              >
                <span
                  className={`shrink-0 text-micro font-semibold ${sample.danger ? "text-danger" : "text-ink-subtle"}`}
                >
                  {sample.tag}
                </span>
                <span className="break-words">{sample.phrase}</span>
              </button>
            </li>
          ))}
        </ul>

        <p className="mt-4 text-micro text-ink-subtle">{AGENT_ID ? copy.voiceAgentLive : copy.voiceAgentOff}</p>
        {error ? <p className="mt-3 text-caption text-danger">{error}</p> : null}

        {card ? (
          <article
            id="draft-pact-card"
            aria-live="polite"
            className={`mt-5 rounded-control border p-4 sm:p-5 ${
              card.guardrail.allowed ? "border-line bg-surface-2" : "border-danger/35 bg-danger/10"
            }`}
          >
            <span className={`badge ${card.guardrail.allowed ? "tone-positive" : "tone-danger"}`}>
              {card.guardrail.allowed ? copy.draftTitle : copy.blockedCard}
            </span>
            <h3 className="mt-3 text-body font-semibold break-words text-ink">
              {card.intent.counterpartyName}: {card.intent.deliverableDescription}
            </h3>
            <p className="mt-1 text-title font-semibold text-ink tabular-nums">
              {formatUsdc(card.intent.amountUsdc, card.intent.language)}
            </p>
            <dl className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-caption">
              <dt className="text-ink-subtle">{copy.counterparty}</dt>
              <dd className="break-words text-ink">{card.intent.counterpartyName}</dd>
              <dt className="text-ink-subtle">{copy.deliverable}</dt>
              <dd className="break-words text-ink">{card.intent.deliverableDescription}</dd>
              {card.intent.verificationUrl ? (
                <>
                  <dt className="text-ink-subtle">{copy.verifyLink}</dt>
                  <dd className="break-all text-ink">{card.intent.verificationUrl}</dd>
                </>
              ) : null}
              {card.intent.deadlineHours ? (
                <>
                  <dt className="text-ink-subtle">{copy.deadlineLabel}</dt>
                  <dd className="text-ink tabular-nums">{card.intent.deadlineHours}h</dd>
                </>
              ) : null}
            </dl>
            <p className="mt-4 text-caption leading-5 text-ink-muted">{card.spokenText}</p>
            <p className="mt-4 flex flex-wrap gap-x-3 gap-y-1 border-t border-line pt-3 font-mono text-micro text-ink-subtle">
              <span>{card.telemetry.provider === "local" ? copy.parserLocal : card.telemetry.provider}</span>
              <span>{card.telemetry.model}</span>
              <span className="break-all">{card.telemetry.responseId}</span>
              <span>{card.telemetry.latencyMs}ms</span>
              {voiceLabel ? <span>{voiceLabel}</span> : null}
            </p>
          </article>
        ) : null}
      </div>
    </div>
  )
}

function stringField(parameters: Record<string, unknown>, key: string): string {
  const value = parameters[key]
  return typeof value === "string" ? value.trim() : ""
}

function listenOnce(locale: Locale): Promise<string> {
  const speechWindow = window as SpeechWindow
  const Recognition = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition
  if (!Recognition) {
    return Promise.reject(new Error("Microphone recognition is unavailable."))
  }

  return new Promise((resolve, reject) => {
    const recognition = new Recognition()
    recognition.lang = locale === "es" ? "es-ES" : locale === "pt" ? "pt-BR" : "en-US"
    recognition.interimResults = false
    recognition.maxAlternatives = 1
    recognition.onresult = (event) => {
      resolve(event.results[0]?.[0]?.transcript ?? "")
    }
    recognition.onerror = () => reject(new Error("Microphone recognition failed."))
    recognition.start()
  })
}

async function playReadback(
  text: string,
  language: Locale,
  kind: ReadbackKind,
  audioRef: { current: HTMLAudioElement | null },
): Promise<"elevenlabs" | "browser"> {
  window.speechSynthesis?.cancel()
  audioRef.current?.pause()

  try {
    const response = await fetch("/api/voice/tts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, language, kind }),
    })
    const body = (await response.json()) as { ok?: boolean; data?: { audioBase64?: string; contentType?: string } | null }
    if (response.ok && body.data?.audioBase64) {
      const binary = atob(body.data.audioBase64)
      const bytes = new Uint8Array(binary.length)
      for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index)
      }
      const url = URL.createObjectURL(new Blob([bytes], { type: body.data.contentType || "audio/mpeg" }))
      const audio = new Audio(url)
      audioRef.current = audio
      audio.onended = () => URL.revokeObjectURL(url)
      await audio.play()
      return "elevenlabs"
    }
  } catch (playbackError) {
    logError(playbackError, { source: "voice-orb" })
  }

  await speakWithBrowser(text, language)
  return "browser"
}

function speakWithBrowser(text: string, language: Locale): Promise<void> {
  return new Promise((resolve) => {
    if (!window.speechSynthesis) {
      resolve()
      return
    }
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = language === "es" ? "es-ES" : language === "pt" ? "pt-BR" : "en-US"
    utterance.rate = language === "en" ? 1 : 1
    utterance.onend = () => resolve()
    utterance.onerror = () => resolve()
    window.speechSynthesis.speak(utterance)
    window.setTimeout(resolve, 4000)
  })
}
