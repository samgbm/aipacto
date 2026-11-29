"use client"

import { RampWidget } from "@pollar/react"
import { ArrowUpRight, X } from "lucide-react"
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
    <div className="scrim fixed inset-0 z-40 flex items-end justify-center sm:items-center sm:p-6" role="presentation">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="fund-pact-title"
        className="sheet max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-sheet px-5 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:rounded-sheet sm:p-7"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id="fund-pact-title" className="text-title font-semibold text-ink">
              {copy.fundTitle}
            </h2>
            <p className="mt-1 text-caption break-words text-ink-muted">{pact.title}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn btn-ghost btn-sm -mt-1 -mr-1.5 w-9 shrink-0 px-0"
            aria-label={copy.close}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-5 text-headline font-semibold text-ink tabular-nums">
          {pact.amount_usdc === null ? "—" : formatUsdc(pact.amount_usdc, locale)}
        </p>

        <div className="segmented mt-6 w-full" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "qr"}
            onClick={() => setTab("qr")}
            className="segmented-item"
          >
            {copy.tabQr}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "devnet"}
            onClick={() => setTab("devnet")}
            className="segmented-item"
          >
            {copy.tabDevnet}
          </button>
        </div>

        {tab === "qr" ? (
          <div className="mt-6">
            <p className="text-body font-semibold text-ink">{copy.previewTitle}</p>
            <p className="mt-1 text-micro text-ink-subtle">{copy.previewHint}</p>
            <ul className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-control border border-line bg-line">
              {preview.map((fiat) => (
                <li key={fiat.code} className="bg-surface-1 px-3.5 py-3">
                  <p className="text-micro font-semibold text-ink-subtle" translate="no">
                    {fiat.code}
                  </p>
                  <p className="mt-0.5 text-body font-semibold text-ink tabular-nums">{fiat.amount}</p>
                </li>
              ))}
            </ul>
            {pollarReady ? (
              <button type="button" onClick={() => setShowRamp(true)} className="btn btn-primary mt-5 w-full">
                {copy.openRamp}
              </button>
            ) : (
              <p className="mt-5 text-caption text-ink-muted">{copy.rampUnavailable}</p>
            )}
          </div>
        ) : (
          <div className="mt-6">
            <label className="field-label">
              {copy.domainLabel}
              <input
                name="domain"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                value={domain}
                onChange={(event) => setDomain(event.target.value)}
                placeholder="pay.example"
                className="field"
              />
            </label>
            <p className="mt-1.5 text-micro text-ink-subtle">{copy.domainHint}</p>
            {vault ? (
              <p className="mt-4 flex flex-wrap items-center gap-x-2 text-caption text-ink-muted">
                {copy.vault}
                <a
                  className="link font-mono font-medium"
                  href={explorerAddressUrl(vault)}
                  target="_blank"
                  rel="noreferrer"
                  translate="no"
                >
                  {vault.slice(0, 4)}…{vault.slice(-4)}
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </p>
            ) : null}
            <button
              type="button"
              onClick={() => {
                void lockOnDevnet()
              }}
              disabled={locking}
              className="btn btn-primary mt-5 w-full"
            >
              {locking ? copy.locking : copy.lockDevnet}
            </button>
            {lock ? (
              <div className="mt-5 rounded-control border border-positive/30 bg-positive/10 p-4">
                <p className="text-caption text-ink">
                  {lock.settlement === "usdc" ? copy.settlementUsdc : copy.settlementSol}
                </p>
                <p className="mt-1.5 font-mono text-micro break-all text-ink-muted">{lock.memo}</p>
                <a className="link mt-3" href={lock.explorerUrl} target="_blank" rel="noreferrer">
                  {copy.explorer}
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </div>
            ) : null}
          </div>
        )}

        {error ? <p className="mt-4 text-caption text-danger">{error}</p> : null}
      </div>
      {showRamp && pollarReady ? <RampWidget onClose={() => setShowRamp(false)} /> : null}
    </div>
  )
}
