import { scanUrlForScamRisk, type ScamScan } from "@/lib/firecrawl"
import { log, logError } from "@/lib/logger"

/**
 * Inspect a listing or merchant URL before any escrow transaction is built.
 * A missing Firecrawl key falls back to a direct fetch plus host heuristics.
 */
export async function inspectUntrustedUrl(
  url: string | null | undefined,
  correlationId?: string,
): Promise<ScamScan | null> {
  const target = url?.trim()
  if (!target) {
    return null
  }

  let scan: ScamScan
  try {
    scan = await scanUrlForScamRisk(target)
  } catch (error) {
    const message = error instanceof Error ? error.message : "The URL could not be inspected."
    logError(error, { source: "scam-shield", correlationId, meta: { url: target } })
    scan = {
      url: target,
      suspicious: true,
      riskScore: 90,
      signals: [message],
      title: "",
      markdownExcerpt: "",
      source: "heuristic",
    }
  }

  log({
    level: scan.suspicious ? "warn" : "info",
    source: "scam-shield",
    correlationId,
    message: scan.suspicious ? "Untrusted URL flagged before funding" : "Untrusted URL inspected",
    meta: {
      url: scan.url,
      suspicious: scan.suspicious,
      riskScore: scan.riskScore,
      signals: scan.signals,
      source: scan.source,
    },
  })
  return scan
}
