"use client"

import { RampWidget } from "@pollar/react"
import { X } from "lucide-react"
import { useEffect, useState } from "react"

import { useLanguage } from "@/components/providers"
import { explorerAddressUrl } from "@/lib/chain"
import { previewFiat } from "@/lib/fx-preview"
import { formatUsdc } from "@/lib/format"
import { logError } from "@/lib/logger"
import { parsePact, type Pact } from "@/lib/pact"

type Decision = {
  allowed: boolean
  riskScore: number
  reasons: string[]
}

type LockResult = {
  explorerUrl: string
  memo: string
  settlement: "usdc" | "sol"
  vaultAddress: string
}

export function FundPactModal({
  pact,
  wallet,
  pollarReady,
  onClose,
  onFunded,
  onBlocked,
}: {
  pact: Pact
  wallet: string
  pollarReady: boolean
  onClose: () => void
  onFunded: (pact: Pact) => void
  onBlocked: (alert: { reasons: string[]; riskScore: number }) => void
}) {
  const { copy, locale } = useLanguage()
  const [tab, setTab] = useState<"qr" | "devnet">("devnet")
  const [domain, setDomain] = useState("")
  const [locking, setLocking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lock, setLock] = useState<LockResult | null>(null)
  const [showRamp, setShowRamp] = useState(false)
  const [vault, setVault] = useState<string | null>(null)
  const preview = previewFiat(pact.amount_usdc ?? 0)

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  useEffect(() => {
    let cancelled = false
    void fetch("/api/solana/vault")
      .then(async (response) => {
        const body = (await response.json()) as { data?: { publicKey?: string | null } }
        if (!cancelled && body.data?.publicKey) {
          setVault(body.data.publicKey)
        }
      })
      .catch((loadError: unknown) => {
        logError(loadError, { source: "fund-modal" })
      })
    return () => {
      cancelled = true
    }
  }, [])

  async function lockOnDevnet() {
    setLocking(true)
    setError(null)
    try {
      const response = await fetch(`/api/pacts/${pact.id}/fund`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ wallet, domain: domain.trim() || null }),
      })
      const body = (await response.json()) as {
        error?: string | null
        data?: { decision?: Decision; pact?: unknown; lock?: LockResult }
      }
      if (response.status === 403) {
        onBlocked({
          reasons: body.data?.decision?.reasons ?? [copy.blockedTitle],
          riskScore: body.data?.decision?.riskScore ?? 100,
        })
        onClose()
        return
      }
      if (!response.ok || !body.data?.lock) {
        setError(body.error || copy.fundError)
        return
      }
      const saved = parsePact(body.data.pact)
      if (saved) {
        onFunded(saved)
      }
      setLock(body.data.lock)
    } catch (fundError) {
      logError(fundError, { source: "fund-modal" })
      setError(copy.fundError)
    } finally {
      setLocking(false)
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/70 p-3 sm:items-center" role="presentation">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="fund-pact-title"
        className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-3xl border border-white/10 bg-[#0c121b] p-5 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="fund-pact-title" className="text-lg font-semibold text-white">
              {copy.fundTitle}
            </h2>
            <p className="mt-1 text-sm text-zinc-400">{pact.title}</p>
            <p className="mt-2 font-mono text-sm text-emerald-100">
              {pact.amount_usdc === null ? "—" : formatUsdc(pact.amount_usdc, locale)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full bg-white/10 p-2 text-zinc-200"
            aria-label={copy.close}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 rounded-full bg-white/5 p-1 ring-1 ring-white/10" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "qr"}
            onClick={() => setTab("qr")}
            className={`rounded-full px-3 py-2 text-sm font-semibold ${tab === "qr" ? "bg-white text-zinc-950" : "text-zinc-300"}`}
          >
            {copy.tabQr}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "devnet"}
            onClick={() => setTab("devnet")}
            className={`rounded-full px-3 py-2 text-sm font-semibold ${tab === "devnet" ? "bg-white text-zinc-950" : "text-zinc-300"}`}
          >
            {copy.tabDevnet}
          </button>
        </div>

        {tab === "qr" ? (
          <div className="mt-4">
            <p className="text-sm font-medium text-white">{copy.previewTitle}</p>
            <p className="mt-1 text-xs text-zinc-500">{copy.previewHint}</p>
            <ul className="mt-3 grid grid-cols-2 gap-2">
              {preview.map((fiat) => (
                <li key={fiat.code} className="rounded-2xl border border-white/10 bg-white/[0.03] px-3 py-2">
                  <p className="text-[11px] font-semibold tracking-wide text-zinc-400">{fiat.code}</p>
                  <p className="font-mono text-sm text-white">{fiat.amount}</p>
                </li>
              ))}
            </ul>
            {pollarReady ? (
              <button
                type="button"
                onClick={() => setShowRamp(true)}
                className="mt-4 w-full rounded-full bg-emerald-400 px-4 py-2.5 text-sm font-semibold text-zinc-950"
              >
                {copy.openRamp}
              </button>
            ) : (
              <p className="mt-4 text-sm text-zinc-400">{copy.rampUnavailable}</p>
            )}
          </div>
        ) : (
          <div className="mt-4">
            <label className="block text-sm text-zinc-300">
              {copy.domainLabel}
              <input
                value={domain}
                onChange={(event) => setDomain(event.target.value)}
                placeholder="pay.example"
                className="mt-1 w-full rounded-2xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white"
              />
            </label>
            <p className="mt-1 text-xs text-zinc-500">{copy.domainHint}</p>
            {vault ? (
              <p className="mt-3 text-xs text-zinc-400">
                {copy.vault}{" "}
                <a className="font-mono text-sky-200 underline" href={explorerAddressUrl(vault)} target="_blank" rel="noreferrer">
                  {vault.slice(0, 4)}…{vault.slice(-4)}
                </a>
              </p>
            ) : null}
            <button
              type="button"
              onClick={() => {
                void lockOnDevnet()
              }}
              disabled={locking}
              className="mt-4 w-full rounded-full bg-white px-4 py-2.5 text-sm font-semibold text-zinc-950 disabled:opacity-60"
            >
              {locking ? copy.locking : copy.lockDevnet}
            </button>
            {lock ? (
              <div className="mt-4 rounded-2xl border border-emerald-300/30 bg-emerald-400/10 p-3 text-sm text-emerald-50">
                <p>{lock.settlement === "usdc" ? copy.settlementUsdc : copy.settlementSol}</p>
                <p className="mt-1 font-mono text-xs text-emerald-100/80">{lock.memo}</p>
                <a className="mt-2 inline-block font-semibold text-sky-200 underline" href={lock.explorerUrl} target="_blank" rel="noreferrer">
                  {copy.explorer}
                </a>
              </div>
            ) : null}
          </div>
        )}

        {error ? <p className="mt-3 text-sm text-rose-200">{error}</p> : null}
      </div>
      {showRamp && pollarReady ? <RampWidget onClose={() => setShowRamp(false)} /> : null}
    </div>
  )
}
