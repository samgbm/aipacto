import { Firecrawl } from "@mendable/firecrawl-js"

import { log, logError } from "@/lib/logger"

const EXCERPT_LIMIT = 1_500
const FETCH_LIMIT = 4_000

export type PageCapture = {
  title: string
  markdown: string
  source: "firecrawl" | "fetch"
}

export type DeliverableProof = {
  title: string
  markdownExcerpt: string
  scrapedAt: string
  url: string
  source: PageCapture["source"]
}

export type ScamScan = {
  url: string
  suspicious: boolean
  riskScore: number
  signals: string[]
  title: string
  markdownExcerpt: string
  source: PageCapture["source"] | "heuristic"
}

const PHISHING_COPY = [
  /seed phrase/i,
  /private key/i,
  /recovery phrase/i,
  /connect (?:your )?wallet to claim/i,
  /claim (?:your )?airdrop/i,
  /validate your wallet/i,
  /wallet-connect-secure/i,
]

const LOOKALIKE_HOST = /(?:paypa[l1]|metamask|phantom|solflare|ledger).*(?:support|secure|claim|airdrop|login)|(?:claim|free)[-.]?(?:usdc|sol|airdrop)/i

const BRANDS: Array<{ name: string; hosts: string[] }> = [
  { name: "paypal", hosts: ["paypal.com"] },
  { name: "phantom", hosts: ["phantom.com", "phantom.app"] },
  { name: "solana", hosts: ["solana.com"] },
  { name: "metamask", hosts: ["metamask.io"] },
]

export function assertPublicHttpUrl(value: string): string {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    throw new Error("The proof URL must be an http(s) address.")
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("The proof URL must use http or https.")
  }
  if (url.username || url.password) {
    throw new Error("The proof URL cannot include credentials.")
  }

  const host = url.hostname.toLowerCase().replace(/\.+$/, "")
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "0.0.0.0" ||
    isPrivateHost(host)
  ) {
    throw new Error("The proof URL must be a public address.")
  }

  return url.toString()
}

export function findHttpUrl(value: string | null | undefined): string | null {
  const match = value?.match(/https?:\/\/[^\s<>"']+/i)?.[0]
  if (!match) {
    return null
  }
  try {
    return assertPublicHttpUrl(match.replace(/[.,)]+$/, ""))
  } catch {
    return null
  }
}

export function assessScrapeForScam(input: { url: string; title: string; markdown: string }): Omit<ScamScan, "source"> {
  const url = assertPublicHttpUrl(input.url)
  const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "")
  const text = `${input.title}\n${input.markdown}`
  const signals: string[] = []

  if (host.startsWith("xn--") || LOOKALIKE_HOST.test(host)) {
    signals.push(`The host ${host} looks like a phishing or impersonation domain.`)
  }

  for (const pattern of PHISHING_COPY) {
    if (pattern.test(text) || pattern.test(url)) {
      signals.push(`The page asks for a credential or a claim flow (${pattern.source}).`)
      break
    }
  }

  for (const brand of BRANDS) {
    const mentionsBrand = new RegExp(`\\b${brand.name}\\b`, "i").test(`${input.title} ${host}`)
    const official = brand.hosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
    if (mentionsBrand && !official) {
      signals.push(`The page presents ${brand.name} from ${host}, which is not that brand's domain.`)
    }
  }

  const riskScore = signals.length === 0 ? 5 : Math.min(100, 70 + signals.length * 10)
  return {
    url,
    suspicious: signals.length > 0,
    riskScore,
    signals,
    title: input.title.slice(0, 180),
    markdownExcerpt: input.markdown.slice(0, EXCERPT_LIMIT),
  }
}

export async function scrapeDeliverableProof(url: string): Promise<DeliverableProof> {
  const target = assertPublicHttpUrl(url)
  const page = await capturePage(target)
  return {
    title: page.title,
    markdownExcerpt: page.markdown.slice(0, EXCERPT_LIMIT),
    scrapedAt: new Date().toISOString(),
    url: target,
    source: page.source,
  }
}

export async function scanUrlForScamRisk(url: string): Promise<ScamScan> {
  const target = assertPublicHttpUrl(url)
  try {
    const page = await capturePage(target)
    return { ...assessScrapeForScam({ url: target, title: page.title, markdown: page.markdown }), source: page.source }
  } catch (error) {
    logError(error, { source: "firecrawl", meta: { url: target, step: "scam-scan" } })
    return { ...assessScrapeForScam({ url: target, title: "", markdown: "" }), source: "heuristic" }
  }
}

async function capturePage(url: string): Promise<PageCapture> {
  const scraped = await scrapeWithFirecrawl(url)
  if (scraped) {
    return scraped
  }

  log({
    level: "info",
    source: "firecrawl",
    message: "Firecrawl key missing or scrape empty. Fetching the public page directly.",
    meta: { url },
  })
  return fetchPage(url)
}

async function scrapeWithFirecrawl(url: string): Promise<PageCapture | null> {
  const apiKey = process.env.FIRECRAWL_API_KEY?.trim()
  if (!apiKey) {
    return null
  }

  try {
    const app = new Firecrawl({ apiKey, timeoutMs: 20_000 })
    const document = await app.scrape(url, { formats: ["markdown"] })
    const markdown = document.markdown?.trim() ?? ""
    if (!markdown) {
      return null
    }
    const title =
      document.metadata?.title?.trim() ||
      document.metadata?.ogTitle?.trim() ||
      new URL(url).hostname
    return { title: cleanTitle(title), markdown, source: "firecrawl" }
  } catch (error) {
    logError(error, { source: "firecrawl", meta: { url, step: "scrape" } })
    return null
  }
}

async function fetchPage(url: string): Promise<PageCapture> {
  const response = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(12_000),
    headers: {
      accept: "text/html, text/markdown, text/plain;q=0.9",
      "user-agent": "PactoOracle/1.0",
    },
  })
  if (!response.ok) {
    throw new Error(`The proof URL returned HTTP ${response.status}.`)
  }

  const type = response.headers.get("content-type") ?? ""
  const raw = (await response.text()).slice(0, 200_000)
  if (!type.includes("html")) {
    return {
      title: new URL(url).hostname,
      markdown: raw.slice(0, FETCH_LIMIT),
      source: "fetch",
    }
  }

  const title = raw.match(/<title[^>]*>([^<]{1,180})<\/title>/i)?.[1] ?? new URL(url).hostname
  const markdown = raw
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, FETCH_LIMIT)

  return { title: cleanTitle(title), markdown, source: "fetch" }
}

function cleanTitle(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, 180) || "Untitled page"
}

function isPrivateHost(host: string): boolean {
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (!ipv4) {
    return host === "::1" || host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd")
  }
  const octets = ipv4.slice(1).map((part) => Number(part))
  if (octets.some((part) => part > 255)) {
    return true
  }
  const [a, b] = octets
  return a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a === 0
}
