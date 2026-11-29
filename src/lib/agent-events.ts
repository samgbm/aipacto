export type VerifyAgentEvent = {
  step: "challenge" | "paying" | "paid" | "oracle" | "settled" | "rejected" | "error"
  message: string
  payTo?: string
  memo?: string
  amountUsdc?: number
  signature?: string
  explorerUrl?: string
  x402ExplorerUrl?: string
  settlementExplorerUrl?: string
  evidenceSummary?: string
  proofTitle?: string
  proofExcerpt?: string
  proofSource?: string
  pact?: unknown
}
