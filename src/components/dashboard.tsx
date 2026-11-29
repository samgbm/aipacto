"use client"

import { Plus, Radio, ShieldCheck } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import type { RealtimePostgresChangesPayload } from "@supabase/supabase-js"

import { FundPactModal } from "@/components/FundPactModal"
import { GuardrailPanel } from "@/components/GuardrailPanel"
import { VerifyDeliverable } from "@/components/VerifyDeliverable"
import { VoiceOrb } from "@/components/VoiceOrb"
import { PollarConnectButton, useLanguage, useWalletShell } from "@/components/providers"
import { DEMO_DEVNET_ADDRESS, formatUsdc, truncateAddress } from "@/lib/format"
import { LOCALES } from "@/lib/i18n"
import { logError } from "@/lib/logger"
import { seedMemoryPacts, subscribeMemoryPacts, upsertMemoryPact } from "@/lib/memory-store"
import { parsePact, type Pact } from "@/lib/pact"
import { createBrowserSupabase, isSupabaseConfigured } from "@/lib/supabase"

const STATUS_CLASS: Record<Pact["status"], string> = {
  DRAFT: "bg-zinc-500/15 text-zinc-200 ring-zinc-400/30",
  FUNDED: "bg-sky-400/15 text-sky-200 ring-sky-300/30",
  VERIFYING: "bg-amber-400/15 text-amber-100 ring-amber-300/30",
  SETTLED: "bg-emerald-400/15 text-emerald-100 ring-emerald-300/30",
  BLOCKED: "bg-rose-400/15 text-rose-100 ring-rose-300/30",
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
    <div className="min-h-full bg-[#070b12] text-zinc-100">
      <header className="sticky top-0 z-20 border-b border-white/10 bg-[#070b12]/85 backdrop-blur">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-2xl bg-emerald-400/15 text-sm font-semibold text-emerald-200 ring-1 ring-emerald-300/30">
              P
            </span>
            <div>
              <p className="text-base font-semibold tracking-tight">Pacto</p>
              <p className="text-xs text-zinc-400">{copy.tagline}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-full bg-white/5 p-1 ring-1 ring-white/10" role="group" aria-label="Language">
              {LOCALES.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setLocale(item)}
                  className={`rounded-full px-2.5 py-1 text-xs font-semibold tracking-wide ${
                    locale === item ? "bg-white text-zinc-950" : "text-zinc-300"
                  }`}
                  aria-pressed={locale === item}
                >
                  {item.toUpperCase()}
                </button>
              ))}
            </div>

            {wallet.mode === "pollar" ? <PollarConnectButton /> : null}

            {wallet.mode === "loading" ? (
              <button
                type="button"
                disabled
                className="rounded-full bg-white/10 px-3 py-2 text-sm font-semibold text-zinc-300"
              >
                {copy.connect}
              </button>
            ) : null}

            {wallet.mode === "demo" ? (
              <button
                type="button"
                onClick={wallet.address ? wallet.disconnectDemo : wallet.connectDemo}
                className="rounded-full bg-emerald-400 px-3 py-2 text-sm font-semibold text-zinc-950"
              >
                {wallet.address ? copy.disconnect : copy.demo}
              </button>
            ) : null}

            {walletAddress ? (
              <span className="rounded-full bg-white/5 px-3 py-2 font-mono text-xs text-zinc-100 ring-1 ring-white/10">
                {truncateAddress(wallet.address ?? walletAddress)}
              </span>
            ) : null}

            <span className="rounded-full bg-sky-400/15 px-2.5 py-1 text-[11px] font-semibold tracking-wide text-sky-100 ring-1 ring-sky-300/30">
              {copy.devnet}
            </span>

            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold tracking-wide ring-1 ${
                frozen
                  ? "bg-rose-400/15 text-rose-100 ring-rose-300/40"
                  : "bg-emerald-400/15 text-emerald-100 ring-emerald-300/40"
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              {frozen ? copy.frozenBadge : copy.guardrail}
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6">
        {block ? (
          <div
            role="alert"
            className="rounded-3xl border border-rose-400/60 bg-rose-500/15 p-4 text-rose-50 shadow-[0_0_48px_rgba(244,63,94,0.28)]"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-semibold tracking-[0.14em]">{copy.blockedTitle}</p>
                <ul className="mt-2 space-y-1 text-sm">
                  {block.reasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
                <p className="mt-2 font-mono text-xs text-rose-100/80">
                  {copy.risk} {block.riskScore}
                </p>
              </div>
              <button type="button" onClick={() => setBlock(null)} className="text-sm font-semibold text-rose-100">
                {copy.dismiss}
              </button>
            </div>
          </div>
        ) : null}
        <section className="overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-br from-white/[0.06] to-white/[0.02] p-5 shadow-2xl shadow-black/30 sm:p-8">
          <div className="flex flex-col items-center gap-6 lg:flex-row lg:items-start lg:justify-between">
            <div className="order-2 w-full max-w-xl lg:order-1">
              <p className="text-xs font-semibold tracking-[0.18em] text-emerald-200/80">SOLANA DEVNET</p>
              <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white sm:text-4xl">{copy.heroTitle}</h1>
              <p className="mt-3 text-sm leading-6 text-zinc-300 sm:text-base">{copy.heroBody}</p>
              <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:items-end">
                <label className="text-sm text-zinc-300">
                  {copy.amount}
                  <input
                    type="number"
                    min={1}
                    step="0.01"
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                    className="mt-1 w-full rounded-full border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm text-white sm:w-32"
                  />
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
                  className="inline-flex items-center justify-center gap-2 rounded-full bg-white px-4 py-2.5 text-sm font-semibold text-zinc-950 disabled:opacity-60"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  {ledger.creating ? copy.creating : copy.quickCreate}
                </button>
              </div>
              {ledger.error ? <p className="mt-3 text-sm text-rose-200">{ledger.error}</p> : null}
            </div>

            <div className="order-1 w-full lg:order-2 lg:w-auto">
              <VoiceOrb
                wallet={walletAddress}
                onPact={ledger.replace}
                onBlocked={setBlock}
              />
            </div>
          </div>
        </section>

        <GuardrailPanel wallet={walletAddress} onPolicy={onPolicy} onBlocked={setBlock} />

        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">{copy.feedTitle}</h2>
            <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
              <Radio className={`h-3.5 w-3.5 ${ledger.live ? "text-emerald-300" : "text-zinc-500"}`} aria-hidden="true" />
              {ledger.source === "supabase" ? copy.realtime : copy.local}
            </span>
          </div>

          {ledger.pacts.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-white/15 px-4 py-8 text-sm text-zinc-400">{copy.empty}</p>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2">
              {ledger.pacts.map((pact) => (
                <li key={pact.id} className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="text-base font-medium text-white">{pact.title}</h3>
                    <span className={`rounded-full px-2 py-1 text-[11px] font-semibold tracking-wide ring-1 ${STATUS_CLASS[pact.status]}`}>
                      {pact.status}
                    </span>
                  </div>
                  {pact.description ? <p className="mt-2 text-sm leading-6 text-zinc-400">{pact.description}</p> : null}
                  <p className="mt-4 font-mono text-sm text-emerald-100">
                    {pact.amount_usdc === null ? "—" : formatUsdc(pact.amount_usdc, locale)}
                  </p>
                  {pact.status === "DRAFT" && walletAddress ? (
                    <button
                      type="button"
                      onClick={() => setFunding(pact)}
                      className="mt-4 rounded-full bg-emerald-400 px-3 py-1.5 text-sm font-semibold text-zinc-950"
                    >
                      {copy.fund}
                    </button>
                  ) : null}
                  {pact.fund_explorer_url ? (
                    <a
                      href={pact.fund_explorer_url}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-3 inline-block text-sm font-semibold text-sky-200 underline"
                    >
                      {copy.explorer}
                    </a>
                  ) : null}
                  {pact.status === "FUNDED" || pact.status === "VERIFYING" || pact.status === "SETTLED" ? (
                    <VerifyDeliverable pact={pact} onUpdate={ledger.replace} />
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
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
