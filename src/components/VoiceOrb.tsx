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
  const scale = 1 + level * 0.16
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

  return (
    <div className="flex w-full max-w-md flex-col items-center gap-4">
      <button
        type="button"
        onClick={() => void onOrb()}
        disabled={phase === "parsing" || phase === "speaking" || !wallet}
        aria-pressed={connected || phase === "listening"}
        aria-label={connected ? copy.voiceEnd : copy.orb}
        className={`relative grid h-40 w-40 place-items-center rounded-full border transition disabled:opacity-60 sm:h-48 sm:w-48 ${
          blocked
            ? "border-rose-300/40 bg-rose-400/10 shadow-[0_0_80px_rgba(244,63,94,0.28)]"
            : "border-emerald-300/30 bg-emerald-400/10 shadow-[0_0_80px_rgba(52,211,153,0.2)]"
        }`}
        style={{ transform: `scale(${scale})` }}
      >
        <span
          className={`absolute inset-3 rounded-full border ${
            phase === "listening" || connected ? "animate-ping border-emerald-200/50" : "border-emerald-200/20"
          }`}
        />
        <span
          className={`grid h-24 w-24 place-items-center rounded-full text-zinc-950 ${
            blocked ? "bg-rose-300" : "bg-emerald-300"
          }`}
        >
          {connected ? <Square className="h-8 w-8" aria-hidden="true" /> : <Mic className="h-8 w-8" aria-hidden="true" />}
        </span>
      </button>
      <p className="text-sm text-zinc-300" aria-live="polite">
        {status}
      </p>

      <form
        className="flex w-full flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void submit(draft)
        }}
      >
        <label className="text-left text-xs font-semibold tracking-[0.14em] text-emerald-200/80" htmlFor="voice-transcript">
          {copy.voiceHint}
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="voice-transcript"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={copy.voicePlaceholder}
            className="w-full rounded-full border border-white/10 bg-black/30 px-4 py-2.5 text-sm text-white outline-none placeholder:text-zinc-500"
          />
          <button
            type="submit"
            disabled={phase === "parsing" || phase === "speaking" || !wallet || !draft.trim()}
            className="rounded-full bg-white px-4 py-2.5 text-sm font-semibold text-zinc-950 disabled:opacity-60"
          >
            {copy.voiceSubmit}
          </button>
        </div>
      </form>

      <div className="flex w-full flex-col gap-2">
        <button
          type="button"
          onClick={() => void submit(SAMPLE_TRANSCRIPTS.en)}
          disabled={phase === "parsing" || !wallet}
          className="rounded-2xl border border-white/10 bg-white/[0.03] px-3 py-2 text-left text-sm text-zinc-200 hover:bg-white/[0.06] disabled:opacity-60"
        >
          EN · {SAMPLE_TRANSCRIPTS.en}
        </button>
        <button
          type="button"
          onClick={() => void submit(SAMPLE_TRANSCRIPTS.es)}
          disabled={phase === "parsing" || !wallet}
          className="rounded-2xl border border-white/10 bg-white/[0.03] px-3 py-2 text-left text-sm text-zinc-200 hover:bg-white/[0.06] disabled:opacity-60"
        >
          ES · {SAMPLE_TRANSCRIPTS.es}
        </button>
        <button
          type="button"
          onClick={() => void submit(SAMPLE_TRANSCRIPTS.block)}
          disabled={phase === "parsing" || !wallet}
          className="rounded-2xl border border-rose-300/20 bg-rose-400/5 px-3 py-2 text-left text-sm text-rose-100 hover:bg-rose-400/10 disabled:opacity-60"
        >
          {copy.voiceBlock} · {SAMPLE_TRANSCRIPTS.block}
        </button>
      </div>

      <p className="text-center text-xs text-zinc-500">{AGENT_ID ? copy.voiceAgentLive : copy.voiceAgentOff}</p>
      {error ? <p className="text-sm text-rose-200">{error}</p> : null}

      {card ? (
        <article
          id="draft-pact-card"
          aria-live="polite"
          className={`w-full rounded-2xl border p-4 text-left ${
            card.guardrail.allowed ? "border-emerald-300/30 bg-emerald-400/10" : "border-rose-300/40 bg-rose-400/10"
          }`}
        >
          <p className="text-xs font-semibold tracking-[0.14em] text-zinc-200">
            {card.guardrail.allowed ? copy.draftTitle : copy.blockedCard}
          </p>
          <h3 className="mt-2 text-base font-medium text-white">
            {card.intent.counterpartyName}: {card.intent.deliverableDescription}
          </h3>
          <p className="mt-2 font-mono text-sm text-emerald-100">{formatUsdc(card.intent.amountUsdc, card.intent.language)}</p>
          <dl className="mt-3 space-y-1 text-sm text-zinc-300">
            <div>
              <dt className="inline text-zinc-500">{copy.counterparty} </dt>
              <dd className="inline">{card.intent.counterpartyName}</dd>
            </div>
            <div>
              <dt className="inline text-zinc-500">{copy.deliverable} </dt>
              <dd className="inline">{card.intent.deliverableDescription}</dd>
            </div>
            {card.intent.verificationUrl ? (
              <div>
                <dt className="inline text-zinc-500">{copy.verifyLink} </dt>
                <dd className="inline break-all">{card.intent.verificationUrl}</dd>
              </div>
            ) : null}
            {card.intent.deadlineHours ? (
              <div>
                <dt className="inline text-zinc-500">{copy.deadlineLabel} </dt>
                <dd className="inline">{card.intent.deadlineHours}h</dd>
              </div>
            ) : null}
          </dl>
          <p className="mt-3 text-sm leading-6 text-zinc-200">{card.spokenText}</p>
          <p className="mt-3 font-mono text-[11px] text-zinc-400">
            {card.telemetry.provider === "local" ? copy.parserLocal : card.telemetry.provider} · {card.telemetry.model} ·{" "}
            {card.telemetry.responseId} · {card.telemetry.latencyMs}ms
            {voiceLabel ? ` · ${voiceLabel}` : ""}
          </p>
        </article>
      ) : null}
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
