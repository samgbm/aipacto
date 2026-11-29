"use client"

import { ShieldAlert } from "lucide-react"
import { useEffect, useState } from "react"

import { useLanguage } from "@/components/providers"
import { DEFAULT_BLOCKED_DOMAINS } from "@/lib/guardrails"
import { logError } from "@/lib/logger"

type PolicyForm = {
  maxPerTxUsdc: string
  dailyLimitUsdc: string
  isFrozen: boolean
  blockedDomains: string
}

type Decision = {
  allowed: boolean
  riskScore: number
  reasons: string[]
}

const INITIAL: PolicyForm = {
  maxPerTxUsdc: "50",
  dailyLimitUsdc: "150",
  isFrozen: false,
  blockedDomains: DEFAULT_BLOCKED_DOMAINS.join("\n"),
}

function domainsOf(value: string): string[] {
  return value
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter(Boolean)
}

export function GuardrailPanel({
  wallet,
  onPolicy,
  onBlocked,
}: {
  wallet: string | null
  onPolicy: (policy: { isFrozen: boolean }) => void
  onBlocked: (alert: { reasons: string[]; riskScore: number }) => void
}) {
  const { copy } = useLanguage()
  const [form, setForm] = useState<PolicyForm>(INITIAL)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!wallet) {
      return
    }

    let cancelled = false
    void fetch(`/api/guardrails?wallet=${encodeURIComponent(wallet)}`)
      .then(async (response) => {
        const body = (await response.json()) as {
          ok?: boolean
          data?: {
            maxPerTxUsdc?: number
            dailyLimitUsdc?: number
            isFrozen?: boolean
            blockedDomains?: string[]
          }
        }
        if (cancelled || !response.ok || !body.data) {
          return
        }
        const next = {
          maxPerTxUsdc: String(body.data.maxPerTxUsdc ?? 50),
          dailyLimitUsdc: String(body.data.dailyLimitUsdc ?? 150),
          isFrozen: Boolean(body.data.isFrozen),
          blockedDomains: (body.data.blockedDomains ?? [...DEFAULT_BLOCKED_DOMAINS]).join("\n"),
        }
        setForm(next)
        onPolicy({ isFrozen: next.isFrozen })
      })
      .catch((loadError: unknown) => {
        logError(loadError, { source: "guardrail-panel" })
      })

    return () => {
      cancelled = true
    }
  }, [onPolicy, wallet])

  async function persist(next: PolicyForm) {
    if (!wallet) {
      return false
    }
    const maxPerTxUsdc = Number(next.maxPerTxUsdc)
    const dailyLimitUsdc = Number(next.dailyLimitUsdc)
    if (!Number.isFinite(maxPerTxUsdc) || maxPerTxUsdc <= 0 || !Number.isFinite(dailyLimitUsdc) || dailyLimitUsdc <= 0) {
      setError(copy.invalidAmount)
      return false
    }

    setSaving(true)
    setError(null)
    setNotice(null)
    try {
      const response = await fetch("/api/guardrails", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          wallet,
          maxPerTxUsdc,
          dailyLimitUsdc,
          isFrozen: next.isFrozen,
          blockedDomains: domainsOf(next.blockedDomains),
        }),
      })
      if (!response.ok) {
        setError(copy.policyError)
        return false
      }
      onPolicy({ isFrozen: next.isFrozen })
      setNotice(copy.savedPolicy)
      return true
    } catch (saveError) {
      logError(saveError, { source: "guardrail-panel" })
      setError(copy.policyError)
      return false
    } finally {
      setSaving(false)
    }
  }

  async function testBlock() {
    if (!wallet) {
      return
    }
    setTesting(true)
    setError(null)
    try {
      const saved = await persist(form)
      if (!saved) {
        return
      }
      const response = await fetch("/api/guardrails", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ wallet, intent: "test-block", amountUsdc: 200 }),
      })
      const body = (await response.json()) as { data?: { decision?: Decision } }
      const decision = body.data?.decision
      if (response.status === 403 && decision && decision.allowed === false) {
        onBlocked({ reasons: decision.reasons, riskScore: decision.riskScore })
        return
      }
      setError(copy.policyError)
    } catch (testError) {
      logError(testError, { source: "guardrail-panel" })
      setError(copy.policyError)
    } finally {
      setTesting(false)
    }
  }

  return (
    <section className="rounded-3xl border border-white/10 bg-white/[0.03] p-5">
      <div className="flex items-center gap-2">
        <ShieldAlert className="h-4 w-4 text-emerald-200" aria-hidden="true" />
        <h2 className="text-lg font-semibold">{copy.guardrailTitle}</h2>
      </div>
      <p className="mt-1 text-sm text-zinc-400">{wallet ? copy.demoPolicy : copy.connect}</p>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-sm text-zinc-300">
          {copy.perTx}
          <input
            type="number"
            min={1}
            step={1}
            value={form.maxPerTxUsdc}
            onChange={(event) => setForm((current) => ({ ...current, maxPerTxUsdc: event.target.value }))}
            className="mt-1 w-full rounded-2xl border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm text-white"
          />
        </label>
        <label className="text-sm text-zinc-300">
          {copy.daily}
          <input
            type="number"
            min={1}
            step={1}
            value={form.dailyLimitUsdc}
            onChange={(event) => setForm((current) => ({ ...current, dailyLimitUsdc: event.target.value }))}
            className="mt-1 w-full rounded-2xl border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm text-white"
          />
        </label>
      </div>

      <label className="mt-3 block text-sm text-zinc-300">
        {copy.domains}
        <textarea
          value={form.blockedDomains}
          onChange={(event) => setForm((current) => ({ ...current, blockedDomains: event.target.value }))}
          rows={3}
          className="mt-1 w-full rounded-2xl border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm text-white"
        />
      </label>
      <p className="mt-1 text-xs text-zinc-500">{copy.domainsHint}</p>

      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          onClick={() => {
            void persist(form)
          }}
          disabled={!wallet || saving}
          className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-zinc-950 disabled:opacity-50"
        >
          {saving ? copy.savingPolicy : copy.savePolicy}
        </button>
        <button
          type="button"
          onClick={() => {
            void testBlock()
          }}
          disabled={!wallet || testing || saving}
          className="rounded-full bg-rose-500/15 px-4 py-2 text-sm font-semibold text-rose-100 ring-1 ring-rose-400/40 disabled:opacity-50"
        >
          {testing ? copy.checking : copy.testBlock}
        </button>
      </div>

      <button
        type="button"
        aria-pressed={form.isFrozen}
        onClick={() => {
          const next = { ...form, isFrozen: !form.isFrozen }
          setForm(next)
          void persist(next)
        }}
        disabled={!wallet || saving}
        className={`mt-4 w-full rounded-2xl px-4 py-3 text-sm font-semibold disabled:opacity-50 ${
          form.isFrozen ? "bg-rose-500 text-white" : "bg-rose-500/20 text-rose-50 ring-1 ring-rose-400/50"
        }`}
      >
        {form.isFrozen ? copy.unfreeze : copy.freeze}
      </button>

      {notice ? <p className="mt-3 text-sm text-emerald-200">{notice}</p> : null}
      {error ? <p className="mt-3 text-sm text-rose-200">{error}</p> : null}
    </section>
  )
}
