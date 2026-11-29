# AIPACTO — Project Brief (Dev3pack Global Hackathon 2026) 
 

## Elevator Pitch 
AIPACTO is a voice-first AI escrow, programmable guardrail wallet, and social savings app on Solana. Users speak in English, Spanish, or Portuguese (ElevenLabs) to lock USDC via local bank QR codes (Pollar), protect their wallet with hard spend caps and scam detection (Guardrail Engine + Firecrawl), and let an autonomous x402 + MCP AI agent verify live deliverable URLs via Firecrawl before releasing funds on Solana Devnet—with live state synced via Supabase Realtime. 
 

## Core Architecture & Pinned 2026 Stack 
- **Framework:** Next.js 16 (`next@16.4.6`), React 19 (`react@19.2.0`), TypeScript (`typescript@5.9.3`), Tailwind CSS v4 (`tailwindcss@4.1.17`) 
- **Wallet & Local QR Ramps:** Pollar (`@pollar/core@0.12.1`, `@pollar/react@0.12.1`) 
- **Database & Realtime:** Supabase (`@supabase/supabase-js@2.119.2`) 
- **Solana (Devnet):** `@solana/web3.js@1.98.4`, `@solana/spl-token@0.4.15`, `bs58@6.0.0` (NEVER mix with web3.js v2 / `@solana/kit`) 
- **Voice AI:** ElevenLabs (`@elevenlabs/react@1.24.0` + `/api/voice/tts`) 
- **Agent LLM & Failover:** Vercel AI SDK v7 (`ai@7.0.184`, `@ai-sdk/openai@4.0.125`, `@ai-sdk/anthropic@4.0.105`) using `generateText` + `Output.object()`. Primary: `openai('gpt-6.2-sol')`, Automatic Fallback: `anthropic('claude-haiku-5-5')` 
- **Web Verification Oracle & Scam Shield:** Firecrawl (`@mendable/firecrawl-js@4.57.0`) 
- **Agentic Economy:** HTTP 402 (`x402`) Solana Devnet micropayment middleware (`/api/verify-milestone`) + JSON-RPC MCP Server (`/api/mcp`) 
- **Testing & Hosting:** Vitest (`vitest@4.0.14`) + Vercel Continuous Deployment from Increment 1 
 

## 5-Increment Roadmap 
1. **Inc 1:** Next.js 16 shell, Pollar wallet auth (with Devnet fallback), Supabase Realtime `pacts` ledger, `/api/health`, live Vercel CD. 
2. **Inc 2:** Programmable Guardrail Engine (caps, daily limit, emergency freeze), Pollar Local QR modal, real Solana Devnet escrow vault + SPL Memo links. 
3. **Inc 3:** ElevenLabs bilingual Voice Orb (EN/ES/PT) + TTS spoken risk warnings + `gpt-6.2-sol` / `claude-haiku-5-5` intent parser with Proof-of-Inference telemetry. 
4. **Inc 4:** Autonomous `x402` (HTTP 402) + Firecrawl milestone verification oracle + Scam Shield + `/api/mcp` endpoint. 
5. **Inc 5:** Social Accountability Pacts (*Junta*), isolated Byte Reflex Check-In mini-game (`ByteCheckInGame.tsx`), and Judge Proof Telemetry Drawer. 
 

## Non-Negotiable Hackathon Quality Rules 
- Never fake Solana transactions or HTTP 402 flows with `setTimeout` mocks; always produce clickable Solana Devnet Explorer links (`https://explorer.solana.com/tx/<sig>?cluster=devnet`). 
- Every API route must return `{ ok, data, error, timestamp }` and log structured JSON via `src/lib/logger.ts`. 
- Never crash if optional API keys are missing in local dev—surface clear status badges and graceful Devnet/demo fallbacks. 
