const MEMO_ACTION = /^[a-z][a-z0-9_-]{0,31}$/

/** Audit memo written on every escrow transaction: `pacto:<pactId>:<action>`. */
export function pactMemo(pactId: string, action: string): string {
  const id = pactId.trim()
  if (!id || id.includes(":")) {
    throw new Error("pactId must be present and cannot contain a colon")
  }
  if (!MEMO_ACTION.test(action)) {
    throw new Error("action must be a short lowercase token")
  }
  return `pacto:${id}:${action}`
}

export function explorerTxUrl(signature: string): string {
  return `https://explorer.solana.com/tx/${encodeURIComponent(signature)}?cluster=devnet`
}

export function explorerAddressUrl(address: string): string {
  return `https://explorer.solana.com/address/${encodeURIComponent(address)}?cluster=devnet`
}

/** Convert a UI amount into SPL base units without binary floating-point drift. */
export function toBaseUnits(amount: number, decimals: number): bigint {
  if (!Number.isFinite(amount) || amount < 0 || !Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new Error("amount must be a non-negative finite number")
  }

  const fixed = amount.toFixed(decimals)
  const [whole, fraction = ""] = fixed.split(".")
  return BigInt(`${whole}${fraction}`)
}
