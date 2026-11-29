"use client"

import { useState } from "react"

import { useLanguage } from "@/components/providers"
import type { Copy } from "@/lib/i18n"
import { logError } from "@/lib/logger"
import { parsePact, type Pact } from "@/lib/pact"
import type { VerifyAgentEvent } from "@/lib/agent-events"

type VerifyDeliverableProps = {
  pact: Pact
  onUpdate: (pact: Pact) => void
}

const STEP_LABEL: Record<VerifyAgentEvent["step"], keyof Copy> = {
  challenge: "stepChallenge",
  paying: "stepPaying",
  paid: "stepPaid",
  oracle: "stepOracle",
  settled: "stepSettled",
  rejected: "stepRejected",
  error: "verifyError",
}

export function VerifyDeliverable({ pact, onUpdate }: VerifyDeliverableProps) {
  const { locale, copy } = useLanguage()
  const [url, setUrl] = useState(pact.verification_url ?? "")
  const [running, setRunning] = useState(false)
  const [events, setEvents] = useState<VerifyAgentEvent[]>([])
  const [error, setError] = useState<string | null>(null)
  const [x402Url, setX402Url] = useState(pact.x402_explorer_url)
  const [settlementUrl, setSettlementUrl] = useState(pact.settlement_explorer_url)
  const [excerpt, setExcerpt] = useState<string | null>(null)
  const [proofTitle, setProofTitle] = useState<string | null>(null)

  async function verify() {
    const proofUrl = url.trim()
    if (!proofUrl) {
      setError(copy.verifyHint)
      return
    }

    setRunning(true)
    setError(null)
    setEvents([])
    setExcerpt(null)

    try {
      const response = await fetch("/api/agent/run-verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pactId: pact.id, verificationUrl: proofUrl }),
      })
      if (!response.ok || !response.body) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null
        setError(body?.error || copy.verifyError)
        return
      }

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ""
      while (true) {
        const chunk = await reader.read()
        if (chunk.done) {
          break
        }
        buffer += decoder.decode(chunk.value, { stream: true })
        const frames = buffer.split("\n\n")
        buffer = frames.pop() ?? ""
        for (const frame of frames) {
          const line = frame.split("\n").find((item) => item.startsWith("data:"))
          if (!line) {
            continue
          }
          const event = JSON.parse(line.slice(5).trim()) as VerifyAgentEvent
          setEvents((current) => [...current.filter((item) => item.step !== event.step), event])
          if (event.x402ExplorerUrl) {
            setX402Url(event.x402ExplorerUrl)
          }
          if (event.settlementExplorerUrl) {
            setSettlementUrl(event.settlementExplorerUrl)
          }
          if (event.proofExcerpt) {
            setExcerpt(event.proofExcerpt)
            setProofTitle(event.proofTitle ?? null)
          }
          if (event.step === "error") {
            setError(event.message)
          }
          const saved = parsePact(event.pact)
          if (saved) {
            onUpdate(saved)
            if (saved.status === "SETTLED") {
              void speakSettlement(saved.title, saved.amount_usdc ?? 0, locale)
            }
          }
        }
      }
    } catch (verifyError) {
      logError(verifyError, { source: "verify-deliverable" })
      setError(copy.verifyError)
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="mt-4 border-t border-white/10 pt-4">
      {pact.status !== "SETTLED" ? (
        <>
          <label className="block text-sm text-zinc-300">
            {copy.verifyUrl}
            <input
              type="url"
              inputMode="url"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://github.com/vercel/next.js"
              className="mt-1 w-full rounded-2xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white"
            />
          </label>
          <p className="mt-1 text-xs text-zinc-500">{copy.verifyHint}</p>
          <button
            type="button"
            onClick={() => void verify()}
            disabled={running}
            className="mt-3 w-full rounded-full bg-sky-300 px-3 py-2 text-sm font-semibold text-zinc-950 disabled:opacity-60 sm:w-auto"
          >
            {running ? copy.verifying : copy.verify}
          </button>
        </>
      ) : null}

      {events.length > 0 ? (
        <ol className="mt-3 space-y-1 text-xs text-zinc-300">
          {events.map((event) => (
            <li key={event.step}>
              <span className="font-semibold text-white">{copy[STEP_LABEL[event.step]]}.</span> {event.message}
            </li>
          ))}
        </ol>
      ) : null}

      {error ? <p className="mt-2 text-sm text-rose-200">{error}</p> : null}

      {proofTitle || excerpt ? (
        <p className="mt-3 text-xs leading-5 text-zinc-400">
          <span className="font-semibold text-zinc-200">{copy.proofExcerpt}. </span>
          {proofTitle ? `${proofTitle}. ` : null}
          {excerpt}
        </p>
      ) : null}

      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {x402Url ? (
          <a href={x402Url} target="_blank" rel="noreferrer" className="text-sm font-semibold text-sky-200 underline">
            {copy.x402Link}
          </a>
        ) : null}
        {settlementUrl ? (
          <a href={settlementUrl} target="_blank" rel="noreferrer" className="text-sm font-semibold text-emerald-200 underline">
            {copy.settlementLink}
          </a>
        ) : null}
      </div>
    </div>
  )
}

async function speakSettlement(title: string, amountUsdc: number, language: "en" | "es" | "pt") {
  try {
    const response = await fetch("/api/voice/tts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "settlement", title, amountUsdc, language }),
    })
    const body = (await response.json()) as {
      data?: { audioBase64?: string; contentType?: string; text?: string } | null
    }
    if (response.ok && body.data?.audioBase64) {
      const binary = atob(body.data.audioBase64)
      const bytes = new Uint8Array(binary.length)
      for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index)
      }
      const url = URL.createObjectURL(new Blob([bytes], { type: body.data.contentType || "audio/mpeg" }))
      const audio = new Audio(url)
      audio.onended = () => URL.revokeObjectURL(url)
      await audio.play()
      return
    }
    const text = body.data?.text
    if (text && window.speechSynthesis) {
      window.speechSynthesis.speak(new SpeechSynthesisUtterance(text))
    }
  } catch (error) {
    logError(error, { source: "verify-deliverable" })
  }
}
