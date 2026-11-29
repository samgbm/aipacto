<p align="center">
  <img src="src/app/icon.svg" width="72" height="72" alt="Pacto mark" />
</p>

<h1 align="center">Pacto</h1>

<p align="center">
  Voice-first AI escrow, a programmable guardrail wallet, and social savings on Solana Devnet.
  <br />
  Speak a pact in English, Spanish, or Portuguese. Lock USDC. Prove the work. Release the funds.
</p>

<p align="center">
  <a href="https://nextjs.org/docs">Next.js 16</a> ·
  <a href="https://solana.com/docs">Solana Devnet</a> ·
  <a href="https://supabase.com/docs">Supabase</a> ·
  <a href="https://elevenlabs.io/docs">ElevenLabs</a> ·
  <a href="https://docs.firecrawl.dev">Firecrawl</a> ·
  <a href="https://ai-sdk.dev">Vercel AI SDK</a>
</p>

Pacto is the Dev3pack Global Hackathon 2026 app described in [`docs/PROJECT_BRIEF.md`](docs/PROJECT_BRIEF.md). A person speaks an escrow or a savings pact. The server parses that sentence into a structured intent, checks it against a spend policy, and only then builds a Solana transaction. When the counterparty posts a public proof URL, an agent pays a small HTTP 402 fee, scrapes the page, asks a model whether the deliverable is real, and releases the escrow with a clickable Devnet Explorer link.

Missing API keys never crash local development. Each optional service degrades to a labelled fallback: an in-memory ledger, a demo Devnet wallet, a local intent parser, or a direct page fetch.

---

## Contents

- [Product](#product)
- [Roadmap](#roadmap)
- [Architecture](#architecture)
- [Pact lifecycle](#pact-lifecycle)
- [Systems](#systems)
- [Solana settlement](#solana-settlement)
- [HTTP 402 oracle](#http-402-oracle)
- [MCP server](#mcp-server)
- [Voice and language](#voice-and-language)
- [Design system](#design-system)
- [Data model](#data-model)
- [HTTP API](#http-api)
- [Repository map](#repository-map)
- [Technology](#technology)
- [Local development](#local-development)
- [Configuration](#configuration)
- [Testing and build](#testing-and-build)
- [Security boundaries](#security-boundaries)
- [Further reading](#further-reading)

---

## Product

Three jobs share one ledger and one policy engine.

| Surface | What the person does | What the system does |
| --- | --- | --- |
| Voice orb | Speaks a pact: amount, person, deliverable, optional URL and deadline | Parses intent, evaluates the guardrail, drafts a pact, speaks the confirmation or the block |
| Escrow ledger | Creates, funds, and watches pacts | Writes the row, locks Devnet funds, streams status over Supabase Realtime |
| Deliverable oracle | Pastes a public proof URL and asks the agent to verify | Pays 0.01 USDC over x402, scrapes the page, judges it, releases escrow |
| Guardrail wallet | Sets a per-transaction cap, a daily cap, an emergency freeze, and blocked patterns | Refuses to construct or sign a transfer that fails the policy |
| Local QR ramp | Opens the fund sheet and previews USD, PEN, ARS, and BRL | Pollar quotes the live corridor when a key is present |

The header shows the wallet, the network badge (`Devnet`), the ledger source (`Realtime` or `Local`), and the language switch (`EN` / `ES` / `PT`). One primary action per view is white. Green means settled or safe, red means blocked, blue is network info, amber is in progress.

### A spoken pact

Any of these reaches `POST /api/voice/parse`:

```text
Lock 25 USDC for Ana when github.com/ana/handoff is merged, 48 hours
Bloquea 40 USDC para Luis, entrega en https://example.com/proof
Trava 15 USDC para a junta de poupança
```

The parser returns a `PactIntent`:

| Field | Meaning |
| --- | --- |
| `mode` | `deliverable_escrow` or `social_pact` (junta, savings, streak, check-in) |
| `amountUsdc` | Positive amount, at most 1,000,000 |
| `counterpartyName` | Person or host extracted from the phrase |
| `counterpartyWallet` | Base58 address when one was spoken |
| `deliverableDescription` | What must be shown before release |
| `verificationUrl` | Public `http` or `https` proof, when present |
| `deadlineHours` | Optional hour count, at most one year |
| `language` | `en`, `es`, or `pt` |
| `spokenSummary` | Sentence the orb reads back |

Every model call also returns Proof-of-Inference telemetry: `provider`, `model`, `responseId`, `latencyMs`, `usage`, `fallbackUsed`.

---

## Roadmap

The brief defines five increments. The table is the state of this repository.

| Increment | Scope | In this tree |
| --- | --- | --- |
| 1 | Next.js 16 shell, Pollar auth with a Devnet demo wallet, Supabase Realtime `pacts` ledger, `/api/health` | Shipped |
| 2 | Guardrail engine, Pollar local QR fund sheet, real Devnet escrow lock, SPL Memo | Shipped |
| 3 | ElevenLabs voice orb, spoken risk warnings, `gpt-6.2-sol` with Anthropic failover | Shipped |
| 4 | x402 milestone oracle, Firecrawl proof and scam shield, `/api/mcp` | Shipped |
| 5 | Social accountability (*Junta*), Byte reflex check-in, judge telemetry drawer | Schema only. `social_streaks` exists. `ByteCheckInGame.tsx` is not in the app yet. A demo junta row is seeded in the memory ledger. |

---

## Architecture

The browser never signs an escrow release and never holds the vault secret. Policy, scraping, model calls, and Solana construction run on the server. The browser subscribes to the ledger and renders the result.

```mermaid
flowchart LR
  subgraph client [Browser]
    UI[Dashboard]
    Orb[Voice orb]
    Wallet[Pollar or demo wallet]
  end

  subgraph next [Next.js 16 server]
    API[Route handlers]
    Guard[Guardrail engine]
    Parser[Intent parser]
    Oracle[Deliverable oracle]
    Agent[Verification agent]
    MCP[MCP JSON-RPC]
    X402[x402 challenge]
    Vault[Escrow signer]
  end

  subgraph outside [External systems]
    SB[(Supabase Postgres and Realtime)]
    SOL[Solana Devnet]
    LLM[OpenAI then Anthropic]
    EL[ElevenLabs]
    FC[Firecrawl]
    QR[Pollar local QR]
  end

  UI --> API
  Orb --> API
  Wallet --> UI
  UI -. realtime .-> SB
  API --> Guard
  API --> Parser
  API --> Oracle
  API --> Agent
  API --> MCP
  Guard --> SB
  Parser --> LLM
  Oracle --> LLM
  Oracle --> FC
  Agent --> X402
  Agent --> Vault
  Vault --> SOL
  API --> EL
  UI --> QR
  API --> SB
```

### Runtime shape

```mermaid
flowchart TB
  Request[HTTP request] --> Corr[Correlation id]
  Corr --> Validate[Zod parse]
  Validate --> Policy{Guardrail before any signature?}
  Policy -->|blocked| Refuse[403 BLOCKED BY GUARDRAIL]
  Policy -->|allowed| Work[Ledger, chain, model, or scrape]
  Work --> Envelope["JSON envelope ok, data, error, timestamp"]
  Refuse --> Envelope
  Work --> Log[Structured log, secrets redacted]
  Refuse --> Log
```

Every route handler returns the same envelope from `src/lib/http.ts`:

```json
{
  "ok": true,
  "data": {},
  "error": null,
  "timestamp": "2026-11-29T00:00:00.000Z"
}
```

`x-correlation-id` is set on the response. Logs are one JSON object per line, written by `src/lib/logger.ts`. Keys that look like secrets are replaced with `[redacted]`. Token usage fields are kept.

### Process boundaries

| Boundary | Holds | Does not hold |
| --- | --- | --- |
| Browser | Publishable Supabase key, Pollar public key, locale, pact list | Service role key, escrow secret, LLM keys, Firecrawl key |
| Route handlers | Server secrets, via `process.env` only | A path that builds a transaction before `evaluateGuardrail` returns `allowed` |
| Supabase anon role | `select` and `insert` on `pacts`, and only drafts | Updates, guardrail rows, telemetry, streaks |
| Service role | Ledger updates, policies, telemetry | Anything sent to the client |
| Escrow vault | Devnet keypair from `ESCROW_VAULT_SECRET_KEY` | A mainnet key. The app targets Devnet RPC only. |

When Supabase is unset, `src/lib/pact-store.ts` and `src/lib/policy-store.ts` keep pacts and policies in process memory. The dashboard then subscribes to `src/lib/memory-store.ts` and badges the feed as local. Two demo rows are seeded so the ledger is never an empty error.

---

## Pact lifecycle

```mermaid
stateDiagram-v2
  [*] --> DRAFT: voice parse or POST /api/pacts
  DRAFT --> FUNDED: guardrail allows and Devnet lock confirms
  DRAFT --> BLOCKED: cap, freeze, or scam pattern
  FUNDED --> VERIFYING: x402 paid and scrape started
  VERIFYING --> FUNDED: proof rejected or scrape failed
  VERIFYING --> SETTLED: oracle accepts and escrow releases
  FUNDED --> SETTLED: agent completes verify
  SETTLED --> [*]
```

| Status | Colour token | Meaning |
| --- | --- | --- |
| `DRAFT` | neutral | Row exists. No chain lock yet. |
| `FUNDED` | `info` | Devnet lock confirmed. `fund_signature` and `fund_explorer_url` are set. |
| `VERIFYING` | `warning` | Proof URL is being scraped and judged. |
| `SETTLED` | `positive` | Oracle accepted the page and the release transaction confirmed. |
| `BLOCKED` | `danger` | Policy or scam shield refused the transfer. No signature was sent. |

Only a `DRAFT` can be funded. Only `FUNDED` or `VERIFYING` can enter the oracle. A `SETTLED` pact short-circuits and returns the existing Explorer URLs.

On-chain memos tie a signature back to the row:

| Action | Memo |
| --- | --- |
| Lock | `pacto:<pactId>:fund` |
| Release | `pacto:<pactId>:release` |
| Oracle fee | `x402:pacto:<pactId>` |

Explorer links always use the Devnet cluster:

```text
https://explorer.solana.com/tx/<signature>?cluster=devnet
https://explorer.solana.com/address/<address>?cluster=devnet
```

---

## Systems

### 1. Guardrail engine

`src/lib/guardrails.ts` is a pure function. Callers run it before `lockPactFunds`, before the x402 fee, and before a voice draft is accepted as a transfer. Defaults:

| Control | Default |
| --- | --- |
| Per-transaction cap | 50 USDC |
| Daily cap | 150 USDC |
| Emergency freeze | off |
| Blocked patterns | `claim-airdrop`, `wallet-connect-secure`, `seed-phrase`, `free-usdc-drop` |

Patterns are case-insensitive substrings. A `*` is a wildcard between required fragments. The decision is `{ allowed, riskScore, reasons }`.

| Condition | Allowed | Risk |
| --- | --- | --- |
| Freeze, non-positive amount, or invalid spend total | no | 100 |
| Destination matches a blocked pattern | no | 95 |
| Amount above the per-transaction cap | no | 90 |
| Amount would cross the daily cap | no | 85 |
| Other policy failure | no | 70 |
| Allowed | yes | `0.55 × (amount / per-tx cap) + 0.35 × ((spent + amount) / daily cap)`, clamped 0–100 |

Policies live in `guardrail_policies`, keyed by wallet. Without Supabase they live in memory for the process. `GET` and `PUT /api/guardrails` read and write them. `POST /api/guardrails` runs a dry evaluation (`test-block` or `evaluate`) and does not sign.

Spent-today is the sum of funded pact amounts for that wallet since 00:00 UTC.

### 2. Scam shield

`src/lib/scam-shield.ts` inspects a public URL before funding and again before verification. Firecrawl scrapes the page when `FIRECRAWL_API_KEY` is set. Otherwise the server fetches the URL itself. A failed inspection is treated as suspicious (risk 90) so a dead or hostile URL cannot skip the check.

Copy that forces a block includes seed-phrase and private-key language, “connect your wallet to claim”, airdrop claims, and lookalike wallet-connect hosts. `assertPublicHttpUrl` rejects non-http(s) URLs before any fetch.

### 3. Intent parser

`src/lib/ai-parser.ts` calls the Vercel AI SDK with `generateText` and `Output.object()`. The structured output is `PactIntentSchema` (Zod 4).

```mermaid
flowchart TD
  Phrase[Transcript] --> OpenAI{OPENAI_API_KEY set?}
  OpenAI -->|yes| GPT[gpt-6.2-sol, 6s timeout]
  OpenAI -->|no| Skip1[Mark fallback and continue]
  GPT -->|object parses| Done[Proof-of-Inference]
  GPT -->|error or timeout| Haiku
  Skip1 --> Haiku{ANTHROPIC_API_KEY set?}
  Haiku -->|yes| Claude[claude-haiku-5-5, 6s timeout]
  Haiku -->|no| Local
  Claude -->|object parses| Done
  Claude -->|error or timeout| Local[pacto-local-parser]
  Local --> Done
```

The local parser is deterministic. It requires a `USDC` amount, detects EN/ES/PT, pulls a GitHub or http URL, a base58 address, a name after “for” or “para”, and an hour count. Junta, savings, ahorro, poupança, streak, and check-in phrases become `social_pact`. Telemetry for this path uses provider `local`, model `pacto-local-parser`, and `fallbackUsed: true` when a hosted model was skipped or failed.

### 4. Deliverable oracle

`src/lib/verify-oracle.ts` judges a scraped page against the pact title, description, and amount. Same provider order as the parser, with a 12 second timeout and a local verifier (`pacto-local-verifier`) when both keys are absent. The verdict is `{ verified, confidence, evidenceSummary }`.

A page that itself matches scam copy never reaches the model. It returns `verified: false` at confidence 0.95.

### 5. Verification agent

`POST /api/agent/run-verify` streams `VerifyAgentEvent` steps while `src/lib/verify-agent.ts` walks the paid oracle:

```mermaid
sequenceDiagram
  actor Person
  participant UI as Verify panel
  participant Agent as runVerificationAgent
  participant API as POST /api/verify-milestone
  participant Chain as Solana Devnet
  participant Crawl as Firecrawl or fetch
  participant Model as Oracle model

  Person->>UI: Verify deliverable
  UI->>Agent: pact id and proof URL
  Agent->>Agent: Scam shield and guardrail on the 0.01 fee
  Agent->>API: No payment signature
  API-->>Agent: 402 and X-Payment-Required challenge
  Agent->>Chain: payX402Fee, memo x402:pacto:id
  Chain-->>Agent: Confirmed signature
  Agent->>API: X-Payment-Signature
  API->>Chain: verify memo and amount
  API->>Crawl: Scrape proof URL
  Crawl-->>API: Title and excerpt
  API->>Model: Judge deliverable
  Model-->>API: Verdict and telemetry
  API->>Chain: Release escrow, memo pacto:id:release
  API-->>Agent: Settled pact and Explorer URLs
  Agent-->>UI: step settled
```

| Step | UI copy key | Meaning |
| --- | --- | --- |
| `challenge` | `stepChallenge` | Asking the oracle for the payment terms |
| `paying` | `stepPaying` | Vault is sending the 0.01 fee |
| `paid` | `stepPaid` | Fee transaction confirmed |
| `oracle` | `stepOracle` | Page scraped, model judging |
| `settled` | `stepSettled` | Release confirmed |
| `rejected` | `stepRejected` | Page did not prove the deliverable. Pact returns to `FUNDED` |
| `error` | `verifyError` | Configuration, policy, or chain failure |

### 6. Ledger

`src/lib/pact-store.ts` is the only writer the routes use.

| Operation | Supabase configured | Fallback |
| --- | --- | --- |
| List and get | `pacts` ordered by `created_at desc` | Memory list |
| Insert draft | Insert as `DRAFT` | Memory insert |
| Mark funded | Service-role update with signature and Explorer URL | Memory patch |
| Patch status and proofs | Service-role update | Memory patch |

The browser reads `pacts` with the publishable key and subscribes to `postgres_changes` on `public.pacts`. Inserts from the client are limited by row-level security to drafts with a title of 1–160 characters. Status changes that record money are server-side.

### 7. Wallet shell

`src/components/providers.tsx` wraps the tree in language and wallet context. With `NEXT_PUBLIC_POLLAR_API_KEY`, the header mounts Pollar. Without it, the header shows a demo Devnet wallet button. The demo address is the constant `PactoDemoDevnet11111111111111111111111111` in `src/lib/format.ts`. It is a display identity for local policy and pact rows. Chain settlement still uses the server vault.

The fund sheet (`FundPactModal`) has two tabs:

| Tab | Behaviour |
| --- | --- |
| Local QR | Shows indicative USD, PEN, ARS, and BRL amounts from `src/lib/fx-preview.ts`. Pollar quotes the live corridor when the ramp is available. |
| Devnet | `POST /api/pacts/:id/fund`. Guardrail, then scam shield, then `lockPactFunds`. |

Indicative display rates (the ramp’s own quote replaces these when Pollar is live):

| Code | Rate per 1 USDC | Locale |
| --- | --- | --- |
| USD | 1 | en-US |
| PEN | 3.75 | es-PE |
| ARS | 1200 | es-AR |
| BRL | 5.6 | pt-BR |

---

## Solana settlement

Pinned clients: `@solana/web3.js@1.98.4` and `@solana/spl-token@0.4.15`. This repo does not use `@solana/web3.js` v2 or `@solana/kit`.

| Constant | Value |
| --- | --- |
| Cluster | Devnet, `NEXT_PUBLIC_SOLANA_RPC_URL` (default public Devnet in `.env.example`) |
| USDC mint | `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` |
| Memo program | `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr` |
| Vault | Keypair decoded from `ESCROW_VAULT_SECRET_KEY` (base58, 64 bytes) |
| Per-pact escrow | Keypair derived from the pact id, used as the lock destination |

`lockPactFunds` builds one transaction:

1. The vault must already hold fee SOL. The helper tops up when the vault itself can pay.
2. If the vault’s USDC associated token account covers the pact amount, the instruction is an SPL transfer into the pact escrow’s token account.
3. Otherwise the lock is a SOL transfer of equivalent display value. The result records `settlement: "usdc" | "sol"`.
4. An SPL Memo instruction carries `pacto:<id>:fund`.

`releaseEscrowOnSolana` sends the locked balance to the counterparty (or back through the vault path the release helper encodes) with memo `pacto:<id>:release`. Amounts are converted with `toBaseUnits` so decimal USDC does not pick up binary float error.

`GET /api/solana/vault` reports whether the vault key is loaded and what the Devnet account can see. It does not return the secret.

Transactions are submitted and confirmed. There is no `setTimeout` stand-in for a signature.

---

## HTTP 402 oracle

`POST /api/verify-milestone` is the paid endpoint. `src/lib/x402.ts` defines the challenge.

| Field | Value |
| --- | --- |
| Protocol | `x402` |
| Network | `solana-devnet` |
| Price | `0.01` USDC |
| SOL fallback | at least `10_000` lamports when the vault has no USDC |
| Payee | Public key of the oracle keypair. Seed is `sha256("pacto:x402:oracle:v1")`. The seed is public. The vault pays. The oracle only checks a confirmed transfer. |
| Memo | `x402:pacto:<uuid>` |
| Challenge header | `X-Payment-Required` (JSON) |
| Payment header | `X-Payment-Signature` (Devnet transaction signature) |

```mermaid
sequenceDiagram
  participant Client
  participant Oracle as /api/verify-milestone
  participant Chain as Solana Devnet

  Client->>Oracle: POST pactId, no signature
  Oracle-->>Client: 402, challenge JSON
  Client->>Chain: Transfer 0.01 USDC or SOL fallback, plus memo
  Chain-->>Client: signature
  Client->>Oracle: POST with X-Payment-Signature
  Oracle->>Chain: Load confirmed transaction
  alt Memo and amount match
    Oracle->>Oracle: Scrape, judge, maybe release
    Oracle-->>Client: 200, proofs and Explorer URLs
  else Mismatch
    Oracle-->>Client: 402, same challenge
  end
```

A match requires the memo instruction to equal `x402:pacto:<id>` and either an SPL USDC transfer of at least 0.01 to the oracle token account or a system transfer of at least 10,000 lamports to the oracle address. USDC is the quoted rail. SOL is accepted only so a vault with no Devnet USDC can still complete a real confirmed payment.

---

## MCP server

`POST /api/mcp` speaks JSON-RPC 2.0 for a small Model Context Protocol tool surface. Protocol version string: `2025-06-18`. Server name: `pacto`, version `0.4.0`.

| Method | Result |
| --- | --- |
| `initialize` | Capabilities `{ tools: { listChanged: false } }` and short instructions |
| `notifications/*` | `204` when `id` is omitted |
| `tools/list` | The three tools below |
| `tools/call` | Runs one tool and returns its structured result |

| Tool | Required arguments | Effect |
| --- | --- | --- |
| `create_pact` | `title`, `amountUsdc` | Inserts a `DRAFT`. Optional description, wallets, verification URL, locale. |
| `check_guardrail` | `wallet`, `amountUsdc` | Evaluates policy. Never signs. |
| `verify_milestone` | `pactId` | Without `paymentSignature`, returns the x402 challenge. With a confirmed signature, runs the oracle. |

Invalid JSON-RPC returns code `-32600`. Tool argument errors use the standard JSON-RPC error object plus the correlation header.

---

## Voice and language

| Piece | Module | Role |
| --- | --- | --- |
| Orb | `src/components/VoiceOrb.tsx` | `@elevenlabs/react` `useConversation` when `NEXT_PUBLIC_ELEVENLABS_AGENT_ID` is set. Otherwise the browser speech path and a text field. |
| Parse | `POST /api/voice/parse` | Transcript in, intent and guardrail decision out, pact drafted when the phrase is a create. |
| Readback | `src/lib/voice-readback.ts` | EN/ES/PT lines for confirmation, guardrail block, and settlement. |
| Speech | `POST /api/voice/tts` | ElevenLabs TTS for the readback. Skipped cleanly when `ELEVENLABS_API_KEY` is empty. |

Copy for the whole interface lives in `src/lib/i18n.ts`. There are no hardcoded user-facing strings in components. Layouts are written to survive the longest of English, Spanish, and Portuguese. Locales: `en`, `es`, `pt`.

| Readback kind | English lead |
| --- | --- |
| `guardrail` | “Blocked by guardrail.” plus each reason |
| `settlement` | “Milestone settled. \<amount\> USDC released for \<title\>.” |
| `confirmation` | The parser’s `spokenSummary` |

---

## Design system

The source of truth is `src/app/globals.css`. Tailwind v4’s default colour, type, and shadow scales are cleared (`--color-*: initial`, `--text-*: initial`, `--shadow-*: initial`). Classes such as `text-zinc-400` or `text-sm` generate nothing. Components use Pacto tokens and the classes in `@layer components`.

The mark is a “P” whose bowl is a ring. It is the same drawing as the voice orb and the favicon.

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="64" height="64">
  <defs>
    <radialGradient id="g" cx="32%" cy="22%" r="100%">
      <stop offset="0" stop-color="#5ddb8b"/>
      <stop offset="0.55" stop-color="#42cf7b"/>
      <stop offset="1" stop-color="#2cb467"/>
    </radialGradient>
  </defs>
  <rect width="32" height="32" rx="9" fill="url(#g)"/>
  <g fill="none" stroke="#001c0b" stroke-width="2.6" stroke-linecap="round">
    <circle cx="17.5" cy="13.5" r="5.5"/>
    <path d="M12 9.5v14"/>
  </g>
</svg>
```

The favicon file is [`src/app/icon.svg`](src/app/icon.svg). The React component is [`src/components/brand.tsx`](src/components/brand.tsx). The orb is the only object allowed a gradient, a glow, or motion beyond small opacity and transform transitions.

### Colour

Neutrals carry the interface. Hue is reserved for state. Surfaces step by lightness. Depth is the step plus a hairline, not a drop shadow.

| Token | Value | Use |
| --- | --- | --- |
| `canvas` | `#000` | Page background |
| `surface-1` | `oklch(0.185 0.004 260)` | Raised list |
| `surface-2` | `oklch(0.225 0.005 260)` | Nested block |
| `surface-3` | `oklch(0.275 0.006 260)` | Stronger fill |
| `surface-4` | `oklch(0.325 0.006 260)` | Highest fill |
| `line` | white at 8% | Hairline |
| `line-strong` | white at 16% | Emphasis hairline |
| `ink` | `oklch(0.97 0.002 260)` | Primary text |
| `ink-muted` | `oklch(0.76 0.008 260)` | Secondary text |
| `ink-subtle` | `oklch(0.62 0.008 260)` | Tertiary text on `canvas` or `surface-1` only |
| `brand` | `oklch(0.76 0.17 153)` | Brand green |
| `positive` | `oklch(0.8 0.16 153)` | Settled, safe |
| `info` | `oklch(0.76 0.12 245)` | Network, funded |
| `warning` | `oklch(0.84 0.14 82)` | In progress |
| `danger` | `oklch(0.72 0.18 24)` | Blocked |
| `focus` | white at 92% | `:focus-visible` ring |

### Type

UI is [Hanken Grotesk](https://fonts.google.com/specimen/Hanken+Grotesk). Addresses, signatures, memos, and telemetry use [Geist Mono](https://vercel.com/font). Money and counts use tabular figures.

| Token | Size | Line height | Tracking |
| --- | --- | --- | --- |
| `micro` | 0.75rem | 1rem | — |
| `caption` | 0.8125rem | 1.125rem | — |
| `body` | 0.9375rem | 1.5rem | — |
| `lead` | 1.0625rem | 1.75rem | — |
| `title` | 1.25rem | 1.75rem | −0.012em |
| `headline` | 1.75rem | 2.125rem | −0.02em |
| `display` | 2.5rem | 2.625rem | −0.028em |
| `display-lg` | 3.5rem | 3.625rem | −0.032em |
| `display-xl` | 4rem | 4.125rem | −0.035em |

### Shape, depth, motion

| Token | Value | Use |
| --- | --- | --- |
| `radius-control` | 0.75rem | Buttons, inputs |
| `radius-panel` | 1.25rem | Cards and lists |
| `radius-sheet` | 1.75rem | Dialogs |
| `shadow-control` | inset hairline plus a 1px drop | Controls |
| `shadow-float` | wide soft shadow | Sheets and menus only |
| `--ease-out-strong` | `cubic-bezier(0.23, 1, 0.32, 1)` | 150–250ms on `transform` and `opacity` |

Motion respects `prefers-reduced-motion`. Touch targets are at least 44px. Inputs stay at 16px on small screens so iOS does not zoom. The layout is checked at 360px wide. Sentence case everywhere. Icons are `lucide-react`. No emoji as icons.

### Component classes

| Class | Role |
| --- | --- |
| `.btn` + `.btn-primary` | The one white primary action |
| `.btn-secondary`, `.btn-ghost` | Supporting actions |
| `.btn-danger`, `.btn-danger-solid` | Destructive |
| `.btn-sm` | Compact |
| `.field`, `.field-label` | Inputs |
| `.panel` | One list surface. Do not nest a panel in a panel. Use `bg-surface-2` inside. |
| `.badge`, `.badge-dot`, `.tone-info`, `.tone-positive`, `.tone-warning`, `.tone-danger` | Status |
| `.segmented`, `.segmented-item` | Tabs, including the language switch |
| `.link` | Text links |
| `.scrim`, `.sheet` | Modal layer |

Pollar’s embedded UI is themed with the `--pollar-*` variables at the bottom of `globals.css`. Rules for contributors live in [`.cursor/rules/design-system.mdc`](.cursor/rules/design-system.mdc).

### Screen map

```mermaid
flowchart TB
  Page[src/app/page.tsx] --> Dash[Dashboard]
  Dash --> Header[Mark, tagline, locale, network, ledger badge, wallet]
  Dash --> Create[Amount and quick create]
  Dash --> Guard[Guardrail panel]
  Dash --> Feed[Pact rows]
  Feed --> Fund[Fund sheet: QR or Devnet]
  Feed --> Verify[Verify deliverable]
  Dash --> Orb[Voice orb]
```

| Component | File |
| --- | --- |
| Page shell | `src/app/page.tsx`, `src/app/layout.tsx` |
| Dashboard | `src/components/dashboard.tsx` |
| Providers | `src/components/providers.tsx` |
| Voice orb | `src/components/VoiceOrb.tsx` |
| Guardrails | `src/components/GuardrailPanel.tsx` |
| Fund sheet | `src/components/FundPactModal.tsx` |
| Verify | `src/components/VerifyDeliverable.tsx` |
| Mark | `src/components/brand.tsx` |

Theme colour is `#000000`. `color-scheme` is `dark`.

---

## Data model

Schema: [`supabase/schema.sql`](supabase/schema.sql). Generated row types: `src/lib/database.types.ts`. Runtime validation: `src/lib/pact.ts`.

```mermaid
erDiagram
  pacts ||--o{ social_streaks : "optional pact_id"
  pacts {
    uuid id PK
    text title
    text description
    text status
    numeric amount_usdc
    text creator_wallet
    text counterparty_wallet
    text locale
    text fund_signature
    text fund_explorer_url
    text verification_url
    text x402_signature
    text x402_explorer_url
    text settlement_signature
    text settlement_explorer_url
    timestamptz created_at
    timestamptz updated_at
  }
  guardrail_policies {
    uuid id PK
    text wallet_address UK
    numeric daily_cap_usdc
    numeric per_tx_cap_usdc
    boolean emergency_freeze
    text_array blocked_domains
    text status
  }
  telemetry_logs {
    uuid id PK
    text correlation_id
    text level
    text source
    text message
    jsonb meta
    timestamptz created_at
  }
  social_streaks {
    uuid id PK
    text wallet_address UK
    uuid pact_id FK
    int streak_days
    timestamptz last_check_in
  }
```

| Table | Realtime | Client access |
| --- | --- | --- |
| `pacts` | yes, replica identity full | `select` all, `insert` drafts only |
| `telemetry_logs` | yes | none (`using (false)`) |
| `guardrail_policies` | no | none |
| `social_streaks` | no | none |

`set_updated_at()` maintains `updated_at`. The function is revoked from `anon` and `authenticated`. Indexes cover `pacts(created_at desc)`, `pacts(status)`, `telemetry_logs(created_at desc)`, and `telemetry_logs(correlation_id)`.

Apply the file in the Supabase SQL editor or as a migration before expecting Realtime. The publication block adds `pacts` and `telemetry_logs` to `supabase_realtime` when that publication is not `FOR ALL TABLES`.

---

## HTTP API

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Service `pacto`, status, and which public integrations are configured. No secrets. |
| `GET` | `/api/pacts` | List pacts. |
| `POST` | `/api/pacts` | Create a draft. |
| `POST` | `/api/pacts/:id/fund` | Guardrail, scam shield, Devnet lock. |
| `GET` | `/api/guardrails?wallet=` | Read policy, creating the default if needed. |
| `PUT` | `/api/guardrails` | Save caps, freeze, and blocked domains. |
| `POST` | `/api/guardrails` | Dry-run an evaluation. |
| `POST` | `/api/voice/parse` | Transcript to intent, policy decision, and optional draft. |
| `POST` | `/api/voice/tts` | Spoken readback audio. |
| `POST` | `/api/verify-milestone` | x402 challenge, then verify and maybe release. |
| `POST` | `/api/agent/run-verify` | Agent that pays the challenge and streams steps. |
| `GET` | `/api/solana/vault` | Vault configuration and Devnet balances. |
| `POST` | `/api/mcp` | JSON-RPC tools. |

Health payload (`src/lib/health.ts`) reports `supabaseConfigured`, `pollarConfigured`, `solanaRpcConfigured`, and `buildTimestamp`. The timestamp is baked at build time via `next.config.ts` (`NEXT_PUBLIC_BUILD_TIMESTAMP`).

### Fund request

`POST /api/pacts/:id/fund`

```json
{ "wallet": "<signer or demo address>", "domain": "optional proof or counterparty text" }
```

| Status | When |
| --- | --- |
| 200 | Lock confirmed. `data` includes the pact, signature, and Explorer URL. |
| 400 | Bad id, bad body, or missing amount |
| 403 | `BLOCKED BY GUARDRAIL`. `transactionSent` is false. |
| 404 | Unknown pact |
| 409 | Pact is not a draft |
| 502 | Vault or RPC failure after the policy check |

### Voice parse

`POST /api/voice/parse`

```json
{ "transcript": "Lock 25 USDC for Ana when github.com/ana/handoff is merged", "wallet": "optional" }
```

The handler parses, runs `assessTransfer`, and returns the intent, the decision, Proof-of-Inference, and the speech line. A blocked phrase does not create a funded pact.

---

## Repository map

```text
aipacto/
├── docs/PROJECT_BRIEF.md          Hackathon brief and pinned stack
├── supabase/schema.sql            Ledger, policies, telemetry, streaks, RLS
├── src/app/
│   ├── layout.tsx                 Fonts, metadata, providers
│   ├── page.tsx                   Renders the dashboard
│   ├── globals.css                Tokens and component classes
│   ├── icon.svg                   Favicon mark
│   └── api/                       Route handlers listed above
├── src/components/                Dashboard, orb, fund sheet, guardrails, verify
├── src/lib/
│   ├── ai-parser.ts               Intent models and local fallback
│   ├── verify-oracle.ts           Deliverable judgement
│   ├── verify-milestone.ts        Paid verify pipeline
│   ├── verify-agent.ts            Agent that pays and streams steps
│   ├── x402.ts                    Challenge, memo, payment match
│   ├── solana.ts                  Lock, fee, release, vault status
│   ├── guardrails.ts              Pure policy
│   ├── scam-shield.ts             URL inspection
│   ├── firecrawl.ts               Scrape and phishing heuristics
│   ├── pact-store.ts              Supabase or memory ledger
│   ├── policy-store.ts            Policies, daily spend, telemetry rows
│   ├── i18n.ts                    EN / ES / PT copy
│   ├── logger.ts                  JSON logs and correlation ids
│   └── __tests__/                 Vitest suites
├── .env.example                   Variable names, no secrets
└── .cursor/rules/design-system.mdc
```

Path alias `@/` points at `src/` (`tsconfig.json`).

---

## Technology

Versions below are the ones this repo installs (`package.json`). The brief’s pin list is the hackathon contract. Where a caret range has resolved ahead of the brief, the installed major stays inside that contract: Next.js 16, React 19, Tailwind 4, AI SDK 7, Solana web3.js 1.98, SPL Token 0.4.

| Area | Package | Installed | Role |
| --- | --- | --- | --- |
| App framework | [`next`](https://nextjs.org/docs) | 16.4.6 | App Router, `src/` directory, `cacheComponents`, `partialPrefetching` |
| UI | [`react`](https://react.dev) / `react-dom` | 19.3.1 | Client dashboard |
| Language | [`typescript`](https://www.typescriptlang.org/docs/) | 5.9.3 | Strict |
| Style | [`tailwindcss`](https://tailwindcss.com/docs) | 4.3.5 | Tokens in `@theme`, PostCSS and Turbopack loaders |
| Validation | [`zod`](https://zod.dev) | 4.6.7 | Env-facing payloads, pacts, intents, verdicts |
| Wallet ramp | [`@pollar/core`](https://www.npmjs.com/package/@pollar/core), `@pollar/react` | 0.12.0 | Embedded wallet and local QR |
| Database | [`@supabase/supabase-js`](https://supabase.com/docs/reference/javascript) | 2.119.2 | Postgres and Realtime |
| Chain | [`@solana/web3.js`](https://solana.com/docs/clients/javascript) | 1.98.4 | Devnet connection, transactions, confirmation |
| Tokens | [`@solana/spl-token`](https://spl.solana.com/token) | 0.4.15 | USDC transfer and associated token accounts |
| Encoding | [`bs58`](https://www.npmjs.com/package/bs58) | 6.0.0 | Vault secret decode |
| Voice UI | [`@elevenlabs/react`](https://elevenlabs.io/docs/eleven-agents/libraries/react) | 1.24.0 | `useConversation` |
| Voice server | `@elevenlabs/elevenlabs-js` | 2.80.0 | TTS route |
| Models | [`ai`](https://ai-sdk.dev/docs/reference/ai-sdk-core/generate-text) | 7.0.184 | `generateText` + `Output.object()` |
| OpenAI provider | `@ai-sdk/openai` | 4.0.125 | Primary `openai('gpt-6.2-sol')` |
| Anthropic provider | `@ai-sdk/anthropic` | 4.0.111 | Fallback `anthropic('claude-haiku-5-5')` |
| Scrape | [`@mendable/firecrawl-js`](https://docs.firecrawl.dev) | 4.57.0 | Proof pages and scam scans |
| Icons | [`lucide-react`](https://lucide.dev) | 1.83.0 | UI icons |
| Tests | [`vitest`](https://vitest.dev) | 5.1.2 | `src/**/*.test.ts` |
| Lint | `eslint`, `eslint-config-next` | 9 / 16.4.6 | `npm run lint` |

`next.config.ts` keeps these packages external on the server: `@solana/web3.js`, `@solana/spl-token`, `bs58`, `@elevenlabs/elevenlabs-js`, `@mendable/firecrawl-js`. An override pins `uuid` to 9.0.1 under `rpc-websockets`.

Models are called only through `generateText` and `Output.object()`. `generateObject` is not used.

| Call site | Primary | Fallback | Local model | Timeout |
| --- | --- | --- | --- | --- |
| Intent | `gpt-6.2-sol` | `claude-haiku-5-5` | `pacto-local-parser` | 6s |
| Deliverable judge | `gpt-6.2-sol` | `claude-haiku-5-5` | `pacto-local-verifier` | 12s |

---

## Local development

Requires Node.js compatible with Next.js 16 (current Active LTS is a safe choice).

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

With an empty `.env.local` you still get:

- the dark dashboard and the three demo-or-created pact rows in memory
- the demo Devnet wallet button
- the local intent parser
- guardrail evaluation in memory
- clear badges instead of a crashed render

Chain lock, live Realtime, Pollar, ElevenLabs audio, hosted models, and Firecrawl turn on as each variable is filled. See [Configuration](#configuration).

### Suggested first session

1. Leave Supabase empty and create a draft from the amount field. The row appears in the local feed.
2. Open the guardrail panel, set a 10 USDC per-transaction cap, and try to fund a larger draft. The sheet must stop with a spoken-style block and no Explorer link.
3. Add Supabase URL and publishable key, run `supabase/schema.sql`, reload. The badge switches to Realtime.
4. Add `ESCROW_VAULT_SECRET_KEY` for a Devnet key with SOL (and USDC if you want the SPL rail). Fund a draft under the cap. The row should link to `explorer.solana.com` with `cluster=devnet`.
5. Add `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` and speak a pact. The response includes Proof-of-Inference. Pull the key and confirm the local parser still returns a draft.
6. Fund a pact that has a public proof URL, then run verify. The first response is HTTP 402. The agent pays and, if the oracle agrees, writes `SETTLED` plus two Explorer URLs (fee and release).

### Scripts

| Script | Command |
| --- | --- |
| Dev server | `npm run dev` |
| Production build | `npm run build` |
| Production server | `npm start` |
| Unit tests | `npm run test` |
| Lint | `npm run lint` |

---

## Configuration

Copy [`.env.example`](.env.example) to `.env.local`. Never commit `.env` or `.env.local`. Never put the service role key in a `NEXT_PUBLIC_` variable.

| Variable | Scope | Required | Effect when empty |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | browser and server | for live ledger | In-memory pacts and policies |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | browser and server | for live ledger | Same. Publishable or legacy anon key. |
| `SUPABASE_SERVICE_ROLE_KEY` | server | for status updates | Client can still read and insert drafts. Funding updates fall back to memory. |
| `NEXT_PUBLIC_POLLAR_API_KEY` | browser | for embedded wallet | Demo Devnet wallet button |
| `NEXT_PUBLIC_SOLANA_RPC_URL` | browser flag and server RPC | for chain | Health reports Solana unset. Example value: `https://api.devnet.solana.com` |
| `ESCROW_VAULT_SECRET_KEY` | server | for lock, fee, and release | Fund and verify return a clear vault error. No fake signature. |
| `ELEVENLABS_API_KEY` | server | for TTS | Readback text still shows. Audio route no-ops. |
| `NEXT_PUBLIC_ELEVENLABS_AGENT_ID` | browser | for live conversation | Browser speech and the text field |
| `OPENAI_API_KEY` | server | for primary model | Skip to Anthropic, then the local parser or verifier |
| `ANTHROPIC_API_KEY` | server | for failover | Skip to the local model |
| `FIRECRAWL_API_KEY` | server | for hosted scrape | Direct fetch plus heuristics |
| `NEXT_PUBLIC_BUILD_TIMESTAMP` | set by `next.config.ts` | automatic | Health uses the request time if absent |

`/api/health` exposes only booleans for Supabase, Pollar, and Solana RPC, plus the service name and build timestamp.

---

## Testing and build

Vitest runs in Node, includes `src/**/*.test.ts`, and aliases `@` to `src`. Suites:

| File | Covers |
| --- | --- |
| `src/lib/__tests__/guardrails.test.ts` | Caps, freeze, scam patterns, risk scores |
| `src/lib/__tests__/ai-parser.test.ts` | Local intent extraction and provider fallback |
| `src/lib/__tests__/x402.test.ts` | Challenge shape and payment matching |
| `src/lib/__tests__/health.test.ts` | Health envelope and runtime flags |

```bash
npm run test
npm run build
```

Both should be clean before a commit. TypeScript errors fail the build. ESLint uses `eslint-config-next` 16.

The App Router in this Next.js release differs from older training-era examples. Project notes from the framework live in `AGENTS.md` and under `node_modules/next/dist/docs/` after install.

---

## Security boundaries

- Guardrail evaluation is server-side and happens before any Solana transaction is constructed or signed. A blocked response includes `transactionSent: false`.
- The escrow secret and the service role key are read only in server modules. They are not prefixed with `NEXT_PUBLIC_`.
- Logger redaction drops object keys matching key, token, secret, password, authorization, or cookie, except token-usage counters.
- Row level security is on for every table. Anon and authenticated roles cannot read or write policies, telemetry, or streaks. They cannot update pacts.
- Proof URLs must be public `http` or `https`. The scam shield runs on fund and on verify.
- x402 checks a confirmed transaction. A header that names a signature is not enough. The memo and the paid amount have to match the challenge.
- The oracle payee is derived from a public seed so verifiers can recompute the address. That key is a fee sink, not the escrow vault.
- This build targets Solana Devnet. Do not point `ESCROW_VAULT_SECRET_KEY` at a mainnet wallet.

---

## Further reading

| Topic | Where |
| --- | --- |
| Hackathon brief | [`docs/PROJECT_BRIEF.md`](docs/PROJECT_BRIEF.md) |
| Visual rules | [`.cursor/rules/design-system.mdc`](.cursor/rules/design-system.mdc) |
| Agent constraints for this repo | [`.cursorrules`](.cursorrules) and [`AGENTS.md`](AGENTS.md) |
| SQL ledger | [`supabase/schema.sql`](supabase/schema.sql) |
| Next.js 16 | [nextjs.org/docs](https://nextjs.org/docs) |
| Solana web3.js 1.x | [solana-labs/solana-web3.js](https://github.com/solana-labs/solana-web3.js) |
| SPL Token | [spl.solana.com/token](https://spl.solana.com/token) |
| Devnet Explorer | [explorer.solana.com/?cluster=devnet](https://explorer.solana.com/?cluster=devnet) |
| Devnet USDC mint | [explorer address](https://explorer.solana.com/address/4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU?cluster=devnet) |
| Supabase Realtime | [supabase.com/docs/guides/realtime](https://supabase.com/docs/guides/realtime) |
| Row level security | [supabase.com/docs/guides/database/postgres/row-level-security](https://supabase.com/docs/guides/database/postgres/row-level-security) |
| AI SDK `generateText` | [ai-sdk.dev](https://ai-sdk.dev/docs/reference/ai-sdk-core/generate-text) |
| ElevenLabs React | [elevenlabs.io/docs](https://elevenlabs.io/docs/eleven-agents/libraries/react) |
| Firecrawl | [docs.firecrawl.dev](https://docs.firecrawl.dev) |
| MCP tools and JSON-RPC | [modelcontextprotocol.io](https://modelcontextprotocol.io) |
| HTTP 402 | [RFC 9110, section 15.5.3](https://www.rfc-editor.org/rfc/rfc9110#section-15.5.3) |
| Tailwind v4 theme | [tailwindcss.com/docs/theme](https://tailwindcss.com/docs/theme) |

Pacto is a hackathon prototype. The ledger, the policy, and the Devnet transactions are real. Social streaks and the check-in game from increment 5 are the next product surface, not a hidden screen.
