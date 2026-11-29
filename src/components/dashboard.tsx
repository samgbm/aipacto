"use client"

import { ArrowUpRight, Plus, ShieldAlert, ShieldCheck } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import type { RealtimePostgresChangesPayload } from "@supabase/supabase-js"

import { PactoMark } from "@/components/brand"
import { FundPactModal } from "@/components/FundPactModal"
import { GuardrailPanel } from "@/components/GuardrailPanel"
import { VerifyDeliverable } from "@/components/VerifyDeliverable"
import { VoiceOrb } from "@/components/VoiceOrb"
import { PollarConnectButton, useLanguage, useWalletShell } from "@/components/providers"
import { DEMO_DEVNET_ADDRESS, formatUsdc, truncateAddress } from "@/lib/format"
import { LOCALES, type Copy } from "@/lib/i18n"
import { logError } from "@/lib/logger"
import { seedMemoryPacts, subscribeMemoryPacts, upsertMemoryPact } from "@/lib/memory-store"
import { parsePact, type Pact } from "@/lib/pact"
import { createBrowserSupabase, isSupabaseConfigured } from "@/lib/supabase"

const STATUS_TONE: Record<Pact["status"], string> = {
  DRAFT: "",
  FUNDED: "tone-info",
  VERIFYING: "tone-warning",
  SETTLED: "tone-positive",
  BLOCKED: "tone-danger",
}

const STATUS_LABEL: Record<Pact["status"], keyof Copy> = {
  DRAFT: "statusDraft",
  FUNDED: "statusFunded",
  VERIFYING: "statusVerifying",
  SETTLED: "statusSettled",
  BLOCKED: "statusBlocked",
}

function sortPacts(pacts: Pact[]): Pact[] {
  return [...pacts].sort((a, b) => b.created_at.localeCompare(a.created_at))
}

function upsertPact(current: Pact[], pact: Pact): Pact[] {
  return sortPacts([pact, ...current.filter((item) => item.id !== pact.id)])
}

function applyRealtime(current: Pact[], payload: RealtimePostgresChangesPayload<Record<string, unknown>>): Pact[] {
  if (payload.eventType === "DELETE") {
    const id = payload.old.id
    return typeof id === "string" ? current.filter((item) => item.id !== id) : current
  }

  const pact = parsePact(payload.new)
  return pact ? upsertPact(current, pact) : current
}

function usePactLedger(locale: "en" | "es" | "pt", creatorWallet: string | null) {
  const { copy } = useLanguage()
  const [pacts, setPacts] = useState<Pact[]>([])
  const [source, setSource] = useState<"supabase" | "memory">("memory")
  const [live, setLive] = useState(false)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const supabase = createBrowserSupabase()
    if (!supabase || !isSupabaseConfigured()) {
      seedMemoryPacts()
      setSource("memory")
      setLive(false)
      return subscribeMemoryPacts(setPacts)
    }

    let cancelled = false
    setSource("supabase")

    const channel = supabase
      .channel("pacts-ledger")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "pacts" },
        (payload) => {
          setPacts((current) => applyRealtime(current, payload as RealtimePostgresChangesPayload<Record<string, unknown>>))
        },
      )
      .subscribe((status) => {
        if (!cancelled) {
          setLive(status === "SUBSCRIBED")
        }
      })

    void supabase
      .from("pacts")
      .select("*")
      .order("created_at", { ascending: false })
      .then(({ data, error: readError }) => {
        if (cancelled) {
          return
        }
        if (readError) {
          logError(readError, { source: "pacts-feed" })
          setError(copy.createError)
          return
        }
        setPacts(sortPacts((data ?? []).flatMap((row) => {
          const pact = parsePact(row)
          return pact ? [pact] : []
        })))
      })

    return () => {
      cancelled = true
      void supabase.removeChannel(channel)
    }
  }, [copy.createError])

  const create = useCallback(async (amountUsdc: number) => {
    setCreating(true)
    setError(null)

    try {
      const response = await fetch("/api/pacts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: copy.quickTitle,
          description: copy.quickBody,
          amountUsdc,
          wallet: creatorWallet,
          locale,
        }),
      })
      const body = (await response.json()) as { data?: { pact?: unknown } }
      const saved = parsePact(body.data?.pact)
      if (!response.ok || !saved) {
        setError(copy.createError)
        return
      }
      upsertMemoryPact(saved)
      setPacts((current) => upsertPact(current, saved))
    } catch (createError) {
      logError(createError, { source: "create-pact" })
      setError(copy.createError)
    } finally {
      setCreating(false)
    }
  }, [copy.createError, copy.quickBody, copy.quickTitle, creatorWallet, locale])

  const replace = useCallback((pact: Pact) => {
    upsertMemoryPact(pact)
    setPacts((current) => upsertPact(current, pact))
  }, [])

  return { pacts, source, live, creating, error, create, replace }
}

export function Dashboard() {
  const { locale, setLocale, copy } = useLanguage()
  const wallet = useWalletShell()
  const walletAddress = wallet.address ?? (wallet.mode === "loading" ? null : DEMO_DEVNET_ADDRESS)
  const ledger = usePactLedger(locale, walletAddress)
  const [amount, setAmount] = useState("10")
  const [funding, setFunding] = useState<Pact | null>(null)
  const [frozen, setFrozen] = useState(false)
  const [block, setBlock] = useState<{ reasons: string[]; riskScore: number } | null>(null)
  const onPolicy = useCallback((policy: { isFrozen: boolean }) => {
    setFrozen(policy.isFrozen)
  }, [])

  return (
    <div className="min-h-full bg-canvas text-ink">
      <header className="z-20 border-b border-line bg-canvas/80 backdrop-blur-xl sm:sticky sm:top-0">
        <div className="mx-auto flex w-full max-w-[76rem] flex-wrap items-center gap-x-3 gap-y-3 px-5 py-3 sm:px-8">
          <div className="mr-auto flex items-center gap-3">
            <PactoMark className="h-9 w-9 shrink-0" />
            <div>
              <p className="text-lead leading-6 font-semibold tracking-[-0.015em]" translate="no">
                Pacto
              </p>
              <p className="hidden text-micro text-ink-muted sm:block">{copy.tagline}</p>
            </div>
          </div>

          <div className="order-last flex w-full flex-wrap items-center gap-2 sm:order-none sm:w-auto">
            <div className="segmented" role="group" aria-label="Language">
              {LOCALES.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setLocale(item)}
                  className="segmented-item"
                  aria-pressed={locale === item}
                >
                  {item.toUpperCase()}
                </button>
              ))}
            </div>

            <span className="badge badge-dot tone-info">{copy.devnet}</span>

            <span className={`badge ${frozen ? "tone-danger" : "tone-positive"}`}>
              {frozen ? (
                <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {frozen ? copy.frozenBadge : copy.guardrail}
            </span>

            {walletAddress ? (
              <span
                className="hidden h-8 items-center rounded-control bg-surface-2 px-2.5 font-mono text-micro text-ink-muted sm:inline-flex"
                translate="no"
              >
                {truncateAddress(wallet.address ?? walletAddress)}
              </span>
            ) : null}
          </div>

          {wallet.mode === "pollar" ? <PollarConnectButton /> : null}

          {wallet.mode === "loading" ? (
            <button type="button" disabled className="btn btn-primary">
              {copy.connect}
            </button>
          ) : null}

          {wallet.mode === "demo" ? (
            <button
              type="button"
              onClick={wallet.address ? wallet.disconnectDemo : wallet.connectDemo}
              className={wallet.address ? "btn btn-secondary" : "btn btn-primary"}
            >
              {wallet.address ? copy.disconnect : copy.demo}
            </button>
          ) : null}
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[76rem] flex-col gap-14 px-5 pt-8 pb-24 sm:px-8 sm:pt-12 lg:gap-20">
        {block ? (
          <div
            role="alert"
            className="-mb-4 flex items-start gap-3 rounded-panel border border-danger/35 bg-danger/10 p-4 sm:p-5 lg:-mb-8"
          >
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-danger" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-body font-semibold text-ink">{copy.blockedTitle}</p>
              <ul className="mt-1 space-y-1 text-caption text-ink-muted">
                {block.reasons.map((reason) => (
                  <li key={reason} className="break-words">
                    {reason}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-caption font-semibold text-danger tabular-nums">
                {copy.risk} {block.riskScore}
              </p>
            </div>
            <button type="button" onClick={() => setBlock(null)} className="btn btn-ghost btn-sm -my-1 -mr-1 shrink-0">
              {copy.dismiss}
            </button>
          </div>
        ) : null}

        <section className="grid gap-x-12 gap-y-8 lg:grid-cols-12 lg:grid-rows-[auto_1fr]">
          <div className="lg:col-span-6 lg:pt-16">
            <h1 className="text-display font-semibold sm:text-display-lg lg:text-display-xl">{copy.heroTitle}</h1>
            <p className="mt-5 max-w-[33rem] text-lead text-ink-muted">{copy.heroBody}</p>
          </div>

          <div className="lg:col-span-6 lg:col-start-7 lg:row-span-2 lg:row-start-1">
            <VoiceOrb wallet={walletAddress} onPact={ledger.replace} onBlocked={setBlock} />
          </div>

          <div className="lg:col-span-6 lg:col-start-1 lg:row-start-2">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <label className="field-label sm:w-44">
                {copy.amount}
                <span className="relative block">
                  <input
                    type="number"
                    name="amount"
                    inputMode="decimal"
                    autoComplete="off"
                    min={1}
                    step="0.01"
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                    className="field pr-16 tabular-nums"
                  />
                  <span
                    className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-caption font-medium text-ink-subtle"
                    translate="no"
                  >
                    USDC
                  </span>
                </span>
              </label>
              <button
                type="button"
                onClick={() => {
                  const parsedAmount = Number(amount)
                  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
                    return
                  }
                  void ledger.create(parsedAmount)
                }}
                disabled={ledger.creating || !walletAddress}
                className="btn btn-secondary"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                {ledger.creating ? copy.creating : copy.quickCreate}
              </button>
            </div>
            {ledger.error ? <p className="mt-3 text-caption text-danger">{ledger.error}</p> : null}
          </div>
        </section>

        <div className="grid gap-x-8 gap-y-14 lg:grid-cols-12 lg:items-start">
          <div className="lg:sticky lg:top-24 lg:col-span-5">
            <GuardrailPanel wallet={walletAddress} onPolicy={onPolicy} onBlocked={setBlock} />
          </div>

          <section className="lg:col-span-7" aria-labelledby="ledger-title">
            <div className="flex items-baseline justify-between gap-3">
              <h2 id="ledger-title" className="text-title font-semibold">
                {copy.feedTitle}
              </h2>
              <span className="inline-flex items-center gap-2 text-caption text-ink-muted">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${ledger.live ? "bg-positive" : "bg-ink-subtle"}`}
                  aria-hidden="true"
                />
                {ledger.source === "supabase" ? copy.realtime : copy.local}
              </span>
            </div>

            {ledger.pacts.length === 0 ? (
              <p className="panel mt-4 px-6 py-12 text-center text-body text-ink-muted">{copy.empty}</p>
            ) : (
              <ul className="panel mt-4 divide-y divide-line">
                {ledger.pacts.map((pact) => (
                  <li key={pact.id} className="px-5 py-5 sm:px-6">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                          <h3 className="min-w-0 text-body font-semibold break-words text-ink">{pact.title}</h3>
                          <span className={`badge ${STATUS_TONE[pact.status]}`}>{copy[STATUS_LABEL[pact.status]]}</span>
                        </div>
                        {pact.description ? (
                          <p className="mt-1 text-caption break-words text-ink-muted">{pact.description}</p>
                        ) : null}
                        {pact.fund_explorer_url ? (
                          <a href={pact.fund_explorer_url} target="_blank" rel="noreferrer" className="link mt-3">
                            {copy.explorer}
                            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </a>
                        ) : null}
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-2.5">
                        <p className="text-body font-semibold text-ink tabular-nums">
                          {pact.amount_usdc === null ? "—" : formatUsdc(pact.amount_usdc, locale)}
                        </p>
                        {pact.status === "DRAFT" && walletAddress ? (
                          <button type="button" onClick={() => setFunding(pact)} className="btn btn-secondary btn-sm">
                            {copy.fund}
                          </button>
                        ) : null}
                      </div>
                    </div>

                    {pact.status === "FUNDED" || pact.status === "VERIFYING" || pact.status === "SETTLED" ? (
                      <VerifyDeliverable pact={pact} onUpdate={ledger.replace} />
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </main>
      {funding && walletAddress ? (
        <FundPactModal
          pact={funding}
          wallet={walletAddress}
          pollarReady={wallet.mode === "pollar"}
          onClose={() => setFunding(null)}
          onFunded={(pact) => {
            ledger.replace(pact)
          }}
          onBlocked={(alert) => {
            setFunding(null)
            setBlock(alert)
          }}
        />
      ) : null}
    </div>
  )
}
