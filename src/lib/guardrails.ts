export const DEFAULT_MAX_PER_TX_USDC = 50
export const DEFAULT_DAILY_LIMIT_USDC = 150

/** Patterns matched case-insensitively against the transfer context before signing. */
export const DEFAULT_BLOCKED_DOMAINS = [
  "claim-airdrop",
  "wallet-connect-secure",
  "seed-phrase",
  "free-usdc-drop",
] as const

export type GuardrailPolicy = {
  walletAddress: string
  maxPerTxUsdc: number
  dailyLimitUsdc: number
  isFrozen: boolean
  blockedDomains: string[]
}

export type TransferRequest = {
  amountUsdc: number
  spentTodayUsdc: number
  /** Counterparty URL, domain, or free text scanned for scam patterns. */
  domain?: string | null
  destination?: string | null
}

export type GuardrailDecision = {
  allowed: boolean
  riskScore: number
  reasons: string[]
}

export function defaultPolicy(walletAddress: string): GuardrailPolicy {
  return {
    walletAddress,
    maxPerTxUsdc: DEFAULT_MAX_PER_TX_USDC,
    dailyLimitUsdc: DEFAULT_DAILY_LIMIT_USDC,
    isFrozen: false,
    blockedDomains: [...DEFAULT_BLOCKED_DOMAINS],
  }
}

function clampScore(score: number): number {
  return Math.max(0, Math.min(100, Math.round(score)))
}

function matchesPattern(value: string, pattern: string): boolean {
  const haystack = value.toLowerCase()
  const needle = pattern.trim().toLowerCase()
  if (!needle) {
    return false
  }
  if (!needle.includes("*")) {
    return haystack.includes(needle)
  }

  let index = 0
  for (const part of needle.split("*").filter(Boolean)) {
    const found = haystack.indexOf(part, index)
    if (found < 0) {
      return false
    }
    index = found + part.length
  }
  return true
}

function scamMatch(policy: GuardrailPolicy, request: TransferRequest): string | null {
  const haystacks = [request.domain, request.destination].filter(
    (value): value is string => typeof value === "string" && value.trim().length > 0,
  )
  if (haystacks.length === 0) {
    return null
  }

  for (const pattern of policy.blockedDomains) {
    if (haystacks.some((value) => matchesPattern(value, pattern))) {
      return pattern
    }
  }
  return null
}

/**
 * Deterministic pre-flight check. Callers must run this before building or signing a transaction.
 */
export function evaluateGuardrail(policy: GuardrailPolicy, request: TransferRequest): GuardrailDecision {
  const reasons: string[] = []
  const amount = request.amountUsdc
  const spent = request.spentTodayUsdc

  if (!Number.isFinite(amount) || amount <= 0) {
    reasons.push("Amount must be greater than zero.")
  }
  if (!Number.isFinite(spent) || spent < 0) {
    reasons.push("Today's spend total is invalid.")
  }
  if (policy.isFrozen) {
    reasons.push("Emergency freeze is on. All transfers are blocked.")
  }
  if (Number.isFinite(amount) && amount > policy.maxPerTxUsdc) {
    reasons.push(`Amount exceeds the per-transaction cap of ${policy.maxPerTxUsdc} USDC.`)
  }
  if (Number.isFinite(amount) && Number.isFinite(spent) && spent + amount > policy.dailyLimitUsdc) {
    reasons.push(`Amount exceeds the daily spend limit of ${policy.dailyLimitUsdc} USDC.`)
  }

  const scam = scamMatch(policy, request)
  if (scam) {
    reasons.push(`Destination matches the blocked scam pattern "${scam}".`)
  }

  if (reasons.length > 0) {
    let riskScore = 70
    if (policy.isFrozen || !Number.isFinite(amount) || amount <= 0) {
      riskScore = 100
    } else if (scam) {
      riskScore = 95
    } else if (amount > policy.maxPerTxUsdc) {
      riskScore = 90
    } else if (spent + amount > policy.dailyLimitUsdc) {
      riskScore = 85
    }
    return { allowed: false, riskScore, reasons }
  }

  const perTxPressure = policy.maxPerTxUsdc > 0 ? amount / policy.maxPerTxUsdc : 1
  const dailyPressure = policy.dailyLimitUsdc > 0 ? (spent + amount) / policy.dailyLimitUsdc : 1
  return {
    allowed: true,
    riskScore: clampScore(perTxPressure * 55 + dailyPressure * 35),
    reasons: [],
  }
}
