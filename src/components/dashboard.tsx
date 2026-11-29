"use client"

import { Mic, Plus, Radio, ShieldCheck } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import type { RealtimePostgresChangesPayload } from "@supabase/supabase-js"

import { PollarConnectButton, useLanguage, useWalletShell } from "@/components/providers"
import { formatUsdc, truncateAddress } from "@/lib/format"
import { LOCALES } from "@/lib/i18n"
import { logError } from "@/lib/logger"
import { seedMemoryPacts, subscribeMemoryPacts, upsertMemoryPact } from "@/lib/memory-store"
import { parsePact, pactSchema, type Pact } from "@/lib/pact"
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

  const create = useCallback(async () => {
    setCreating(true)
    setError(null)

    const draft = pactSchema.parse({
      id: crypto.randomUUID(),
      title: copy.quickTitle,
      description: copy.quickBody,
      status: "DRAFT",
      amount_usdc: 25,
      creator_wallet: creatorWallet,
      counterparty_wallet: null,
      locale,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })

    const supabase = createBrowserSupabase()
    if (!supabase || !isSupabaseConfigured()) {
      upsertMemoryPact(draft)
      setCreating(false)
      return
    }

    const { data, error: insertError } = await supabase
      .from("pacts")
      .insert({
        id: draft.id,
        title: draft.title,
        description: draft.description,
        status: draft.status,
        amount_usdc: draft.amount_usdc,
        creator_wallet: draft.creator_wallet,
        counterparty_wallet: draft.counterparty_wallet,
        locale: draft.locale,
      })
      .select("*")
      .single()

    if (insertError) {
      logError(insertError, { source: "create-pact" })
      setError(copy.createError)
    } else {
      const saved = parsePact(data)
      if (saved) {
        setPacts((current) => upsertPact(current, saved))
      }
    }

    setCreating(false)
  }, [copy.createError, copy.quickBody, copy.quickTitle, creatorWallet, locale])

  return { pacts, source, live, creating, error, create }
}

export function Dashboard() {
  const { locale, setLocale, copy } = useLanguage()
  const wallet = useWalletShell()
  const ledger = usePactLedger(locale, wallet.address)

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

            {wallet.mode === "demo" ? (
              <button
                type="button"
                onClick={wallet.address ? wallet.disconnectDemo : wallet.connectDemo}
                className="rounded-full bg-emerald-400 px-3 py-2 text-sm font-semibold text-zinc-950"
              >
                {wallet.address ? copy.disconnect : copy.demo}
              </button>
            ) : null}

            {wallet.address ? (
              <span className="rounded-full bg-white/5 px-3 py-2 font-mono text-xs text-zinc-100 ring-1 ring-white/10">
                {truncateAddress(wallet.address)}
              </span>
            ) : null}

            <span className="rounded-full bg-sky-400/15 px-2.5 py-1 text-[11px] font-semibold tracking-wide text-sky-100 ring-1 ring-sky-300/30">
              {copy.devnet}
            </span>

            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400/15 px-2.5 py-1 text-[11px] font-semibold tracking-wide text-emerald-100 ring-1 ring-emerald-300/40">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              {copy.guardrail}
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6">
        <section className="overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-br from-white/[0.06] to-white/[0.02] p-5 shadow-2xl shadow-black/30 sm:p-8">
          <div className="flex flex-col items-start gap-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="max-w-xl">
              <p className="text-xs font-semibold tracking-[0.18em] text-emerald-200/80">SOLANA DEVNET</p>
              <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white sm:text-4xl">{copy.heroTitle}</h1>
              <p className="mt-3 text-sm leading-6 text-zinc-300 sm:text-base">{copy.heroBody}</p>
              <button
                type="button"
                onClick={() => {
                  void ledger.create()
                }}
                disabled={ledger.creating}
                className="mt-5 inline-flex items-center gap-2 rounded-full bg-white px-4 py-2.5 text-sm font-semibold text-zinc-950 disabled:opacity-60"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                {ledger.creating ? copy.creating : copy.quickCreate}
              </button>
              {ledger.error ? <p className="mt-3 text-sm text-rose-200">{ledger.error}</p> : null}
            </div>

            <div className="grid h-40 w-40 place-items-center self-center rounded-full border border-emerald-300/20 bg-emerald-400/10 shadow-[0_0_80px_rgba(52,211,153,0.18)] sm:h-48 sm:w-48">
              <div className="grid h-24 w-24 place-items-center rounded-full bg-emerald-300/80 text-zinc-950 animate-pulse">
                <Mic className="h-8 w-8" aria-hidden="true" />
              </div>
              <span className="sr-only">{copy.orb}</span>
            </div>
          </div>
        </section>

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
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  )
}
