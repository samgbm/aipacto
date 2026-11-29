"use client"

import { Snowflake } from "lucide-react"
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
    <section aria-labelledby="guardrail-title">
      <h2 id="guardrail-title" className="text-title font-semibold">
        {copy.guardrailTitle}
      </h2>

      <div className="panel mt-4 p-5 sm:p-6">
        <p className="text-caption text-ink-muted">{wallet ? copy.demoPolicy : copy.connect}</p>

        <div className="mt-5 grid items-end gap-4 sm:grid-cols-2">
          <label className="field-label">
            {copy.perTx}
            <input
              type="number"
              name="maxPerTxUsdc"
              inputMode="decimal"
              autoComplete="off"
              min={1}
              step={1}
              value={form.maxPerTxUsdc}
              onChange={(event) => setForm((current) => ({ ...current, maxPerTxUsdc: event.target.value }))}
              className="field tabular-nums"
            />
          </label>
          <label className="field-label">
            {copy.daily}
            <input
              type="number"
              name="dailyLimitUsdc"
              inputMode="decimal"
              autoComplete="off"
              min={1}
              step={1}
              value={form.dailyLimitUsdc}
              onChange={(event) => setForm((current) => ({ ...current, dailyLimitUsdc: event.target.value }))}
              className="field tabular-nums"
            />
          </label>
        </div>

        <label className="field-label mt-4">
          {copy.domains}
          <textarea
            name="blockedDomains"
            autoComplete="off"
            spellCheck={false}
            value={form.blockedDomains}
            onChange={(event) => setForm((current) => ({ ...current, blockedDomains: event.target.value }))}
            rows={4}
            className="field font-mono"
          />
        </label>
        <p className="mt-1.5 text-micro text-ink-subtle">{copy.domainsHint}</p>

        <div className="mt-5 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              void persist(form)
            }}
            disabled={!wallet || saving}
            className="btn btn-primary grow"
          >
            {saving ? copy.savingPolicy : copy.savePolicy}
          </button>
          <button
            type="button"
            onClick={() => {
              void testBlock()
            }}
            disabled={!wallet || testing || saving}
            className="btn btn-secondary grow"
          >
            {testing ? copy.checking : copy.testBlock}
          </button>
        </div>

        {notice ? (
          <p className="mt-3 text-caption text-positive" aria-live="polite">
            {notice}
          </p>
        ) : null}
        {error ? <p className="mt-3 text-caption text-danger">{error}</p> : null}

        <div className="mt-6 border-t border-line pt-5">
          <button
            type="button"
            aria-pressed={form.isFrozen}
            onClick={() => {
              const next = { ...form, isFrozen: !form.isFrozen }
              setForm(next)
              void persist(next)
            }}
            disabled={!wallet || saving}
            className={`btn w-full ${form.isFrozen ? "btn-danger-solid" : "btn-danger"}`}
          >
            <Snowflake className="h-4 w-4" aria-hidden="true" />
            {form.isFrozen ? copy.unfreeze : copy.freeze}
          </button>
        </div>
      </div>
    </section>
  )
}
