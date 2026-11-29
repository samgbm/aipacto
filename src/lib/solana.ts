import { createHash } from "node:crypto"

import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
  getMint,
} from "@solana/spl-token"
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SendTransactionError,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
  type ParsedInstruction,
  type ParsedTransactionWithMeta,
  type PartiallyDecodedInstruction,
} from "@solana/web3.js"
import bs58 from "bs58"

import { explorerTxUrl, pactMemo, toBaseUnits } from "@/lib/chain"
import {
  X402_AMOUNT_USDC,
  X402_MIN_LAMPORTS,
  matchX402Payment,
  x402Memo,
  x402OracleKeypair,
  type X402Instruction,
} from "@/lib/x402"
import { log, logError } from "@/lib/logger"

/** Official Circle USDC mint on Solana Devnet. */
export const DEVNET_USDC_MINT = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU")

export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr")

const FEE_FLOOR_LAMPORTS = Math.floor(0.02 * LAMPORTS_PER_SOL)

export class SolanaEscrowError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = "SolanaEscrowError"
  }
}

export type LockResult = {
  signature: string
  explorerUrl: string
  memo: string
  vaultAddress: string
  escrowAddress: string
  settlement: "usdc" | "sol"
  amountUsdc: number
}

export type VaultStatus = {
  configured: boolean
  publicKey: string | null
  sol: number | null
  usdc: number | null
  cluster: "devnet"
}

function rpcUrl(): string {
  return process.env.NEXT_PUBLIC_SOLANA_RPC_URL?.trim() || "https://api.devnet.solana.com"
}

export function getConnection(): Connection {
  return new Connection(rpcUrl(), {
    commitment: "confirmed",
    confirmTransactionInitialTimeout: 60_000,
  })
}

function readSecret(): string | undefined {
  const value = process.env["ESCROW_VAULT_SECRET_KEY"]
  const secret = value?.trim()
  return secret ? secret : undefined
}

export function loadEscrowVault(): Keypair {
  const secret = readSecret()
  if (!secret) {
    throw new SolanaEscrowError("ESCROW_VAULT_SECRET_KEY is not configured.")
  }

  let bytes: Uint8Array
  try {
    bytes = secret.startsWith("[") ? new Uint8Array(JSON.parse(secret) as number[]) : bs58.decode(secret)
  } catch (error) {
    throw new SolanaEscrowError("ESCROW_VAULT_SECRET_KEY is not a valid Solana secret key.", { cause: error })
  }

  if (bytes.length === 64) {
    return Keypair.fromSecretKey(bytes)
  }
  if (bytes.length === 32) {
    return Keypair.fromSeed(bytes)
  }
  throw new SolanaEscrowError("ESCROW_VAULT_SECRET_KEY must be a 32-byte seed or a 64-byte secret key.")
}

/** Deterministic pact escrow. The seed is recoverable from the pact id; the vault pays the lock. */
export function pactEscrowKeypair(pactId: string): Keypair {
  const seed = createHash("sha256").update(`pacto:escrow:v1:${pactId}`).digest()
  return Keypair.fromSeed(new Uint8Array(seed))
}

function memoInstruction(memo: string, signer: PublicKey): TransactionInstruction {
  return new TransactionInstruction({
    programId: MEMO_PROGRAM_ID,
    keys: [{ pubkey: signer, isSigner: true, isWritable: false }],
    data: Buffer.from(memo, "utf8"),
  })
}

async function ensureFeeBalance(connection: Connection, vault: Keypair, correlationId: string): Promise<void> {
  const balance = await connection.getBalance(vault.publicKey, "confirmed")
  if (balance >= FEE_FLOOR_LAMPORTS) {
    return
  }

  for (const sol of [1, 0.5]) {
    try {
      const signature = await connection.requestAirdrop(vault.publicKey, sol * LAMPORTS_PER_SOL)
      const latest = await connection.getLatestBlockhash("confirmed")
      await connection.confirmTransaction(
        { signature, blockhash: latest.blockhash, lastValidBlockHeight: latest.lastValidBlockHeight },
        "confirmed",
      )
      log({
        level: "info",
        source: "solana",
        correlationId,
        message: "Airdropped Devnet SOL to the escrow vault",
        meta: { signature, sol },
      })
      return
    } catch (error) {
      logError(error, { source: "solana", correlationId, meta: { step: "airdrop", sol } })
    }
  }

  const after = await connection.getBalance(vault.publicKey, "confirmed")
  if (after < Math.floor(0.005 * LAMPORTS_PER_SOL)) {
    throw new SolanaEscrowError(
      "The escrow vault needs Devnet SOL for fees. The public RPC airdrop is closed, so fund ESCROW_VAULT_SECRET_KEY from https://faucet.solana.com.",
    )
  }
}

async function usdcBalance(
  connection: Connection,
  owner: PublicKey,
): Promise<{ amount: bigint; decimals: number; programId: PublicKey; ata: PublicKey } | null> {
  const mintInfo = await connection.getAccountInfo(DEVNET_USDC_MINT, "confirmed")
  if (!mintInfo) {
    return null
  }
  const programId = mintInfo.owner.equals(TOKEN_PROGRAM_ID) ? TOKEN_PROGRAM_ID : mintInfo.owner
  const mint = await getMint(connection, DEVNET_USDC_MINT, "confirmed", programId)
  const ata = getAssociatedTokenAddressSync(DEVNET_USDC_MINT, owner, true, programId, ASSOCIATED_TOKEN_PROGRAM_ID)
  try {
    const account = await getAccount(connection, ata, "confirmed", programId)
    return { amount: account.amount, decimals: mint.decimals, programId, ata }
  } catch {
    return { amount: BigInt(0), decimals: mint.decimals, programId, ata }
  }
}

/**
 * Lock pact funds on Devnet. Callers must already have an `allowed` guardrail decision.
 * Builds one transaction: SPL USDC transfer when the vault holds the amount, otherwise a SOL lock,
 * plus the `pacto:<id>:fund` memo.
 */
export async function lockPactFunds(input: {
  pactId: string
  amountUsdc: number
  correlationId: string
}): Promise<LockResult> {
  const memo = pactMemo(input.pactId, "fund")
  const vault = loadEscrowVault()
  const escrow = pactEscrowKeypair(input.pactId)
  const connection = getConnection()

  try {
    await ensureFeeBalance(connection, vault, input.correlationId)
    const usdc = await usdcBalance(connection, vault.publicKey).catch((error: unknown) => {
      logError(error, { source: "solana", correlationId: input.correlationId, meta: { step: "usdc-balance" } })
      return null
    })

    const transaction = new Transaction()
    let settlement: LockResult["settlement"] = "sol"

    if (usdc) {
      const needed = toBaseUnits(input.amountUsdc, usdc.decimals)
      if (usdc.amount >= needed && needed > BigInt(0)) {
        const destination = getAssociatedTokenAddressSync(
          DEVNET_USDC_MINT,
          escrow.publicKey,
          true,
          usdc.programId,
          ASSOCIATED_TOKEN_PROGRAM_ID,
        )
        transaction.add(
          createAssociatedTokenAccountIdempotentInstruction(
            vault.publicKey,
            usdc.ata,
            vault.publicKey,
            DEVNET_USDC_MINT,
            usdc.programId,
            ASSOCIATED_TOKEN_PROGRAM_ID,
          ),
          createAssociatedTokenAccountIdempotentInstruction(
            vault.publicKey,
            destination,
            escrow.publicKey,
            DEVNET_USDC_MINT,
            usdc.programId,
            ASSOCIATED_TOKEN_PROGRAM_ID,
          ),
          createTransferCheckedInstruction(
            usdc.ata,
            DEVNET_USDC_MINT,
            destination,
            vault.publicKey,
            needed,
            usdc.decimals,
            [],
            usdc.programId,
          ),
        )
        settlement = "usdc"
      }
    }

    if (settlement === "sol") {
      const existing = await connection.getBalance(escrow.publicKey, "confirmed")
      const rent = await connection.getMinimumBalanceForRentExemption(0)
      const lamports = existing === 0 ? rent : Math.min(10_000, existing)
      transaction.add(
        SystemProgram.transfer({
          fromPubkey: vault.publicKey,
          toPubkey: escrow.publicKey,
          lamports,
        }),
      )
    }

    transaction.add(memoInstruction(memo, vault.publicKey))
    transaction.feePayer = vault.publicKey

    const signature = await sendAndConfirmTransaction(connection, transaction, [vault], {
      commitment: "confirmed",
      skipPreflight: false,
    })
    const explorerUrl = explorerTxUrl(signature)

    log({
      level: "info",
      source: "solana",
      correlationId: input.correlationId,
      message: "Escrow fund transaction confirmed",
      meta: {
        signature,
        explorerUrl,
        memo,
        settlement,
        amountUsdc: input.amountUsdc,
        vault: vault.publicKey.toBase58(),
        escrow: escrow.publicKey.toBase58(),
      },
    })

    return {
      signature,
      explorerUrl,
      memo,
      vaultAddress: vault.publicKey.toBase58(),
      escrowAddress: escrow.publicKey.toBase58(),
      settlement,
      amountUsdc: input.amountUsdc,
    }
  } catch (error) {
    const logs =
      error instanceof SendTransactionError ? await error.getLogs(connection).catch(() => []) : undefined
    logError(error, {
      source: "solana",
      correlationId: input.correlationId,
      meta: { pactId: input.pactId, logs },
    })
    if (error instanceof SolanaEscrowError) {
      throw error
    }
    throw new SolanaEscrowError("The Devnet escrow transaction failed.", { cause: error })
  }
}

export type X402Payment = {
  signature: string
  explorerUrl: string
  memo: string
  payTo: string
  asset: "usdc" | "sol"
  amountUsdc: number
}

export type ReleaseResult = {
  signature: string
  explorerUrl: string
  memo: string
  destination: string
  asset: "usdc" | "sol" | "mixed"
}

/**
 * Pay the x402 oracle fee on Devnet: 0.01 USDC when the vault holds it, otherwise a SOL
 * transfer, always with the `x402:pacto:<pactId>` memo. The caller must already have a
 * guardrail decision for this fee.
 */
export async function payX402Fee(input: { pactId: string; correlationId: string }): Promise<X402Payment> {
  const memo = x402Memo(input.pactId)
  const vault = loadEscrowVault()
  const payTo = x402OracleKeypair().publicKey
  const connection = getConnection()

  try {
    await ensureFeeBalance(connection, vault, input.correlationId)
    const usdc = await usdcBalance(connection, vault.publicKey).catch((error: unknown) => {
      logError(error, { source: "solana", correlationId: input.correlationId, meta: { step: "x402-usdc-balance" } })
      return null
    })

    const transaction = new Transaction()
    let asset: X402Payment["asset"] = "sol"
    if (usdc) {
      const needed = toBaseUnits(X402_AMOUNT_USDC, usdc.decimals)
      if (usdc.amount >= needed && needed > BigInt(0)) {
        const destination = getAssociatedTokenAddressSync(
          DEVNET_USDC_MINT,
          payTo,
          true,
          usdc.programId,
          ASSOCIATED_TOKEN_PROGRAM_ID,
        )
        transaction.add(
          createAssociatedTokenAccountIdempotentInstruction(
            vault.publicKey,
            destination,
            payTo,
            DEVNET_USDC_MINT,
            usdc.programId,
            ASSOCIATED_TOKEN_PROGRAM_ID,
          ),
          createTransferCheckedInstruction(
            usdc.ata,
            DEVNET_USDC_MINT,
            destination,
            vault.publicKey,
            needed,
            usdc.decimals,
            [],
            usdc.programId,
          ),
        )
        asset = "usdc"
      }
    }

    if (asset === "sol") {
      const existing = await connection.getBalance(payTo, "confirmed")
      const rent = await connection.getMinimumBalanceForRentExemption(0)
      const lamports = existing === 0 ? rent : X402_MIN_LAMPORTS
      transaction.add(
        SystemProgram.transfer({
          fromPubkey: vault.publicKey,
          toPubkey: payTo,
          lamports,
        }),
      )
    }

    transaction.add(memoInstruction(memo, vault.publicKey))
    transaction.feePayer = vault.publicKey
    const signature = await sendAndConfirmTransaction(connection, transaction, [vault], {
      commitment: "confirmed",
      skipPreflight: false,
    })
    const explorerUrl = explorerTxUrl(signature)
    log({
      level: "info",
      source: "solana",
      correlationId: input.correlationId,
      message: "x402 oracle fee confirmed",
      meta: { signature, explorerUrl, memo, asset, payTo: payTo.toBase58() },
    })
    return {
      signature,
      explorerUrl,
      memo,
      payTo: payTo.toBase58(),
      asset,
      amountUsdc: X402_AMOUNT_USDC,
    }
  } catch (error) {
    throw await wrapSendError(error, connection, input.correlationId, { pactId: input.pactId, step: "x402-fee" })
  }
}

/** Confirm the signature on Devnet RPC and require the pact memo plus a transfer to the oracle. */
export async function verifyX402Payment(signature: string, pactId: string): Promise<X402Payment> {
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature)) {
    throw new SolanaEscrowError("X-Payment-Signature is not a Solana transaction signature.")
  }

  const connection = getConnection()
  const payTo = x402OracleKeypair().publicKey
  const transaction = await confirmedTransaction(connection, signature)
  if (!transaction || transaction.meta?.err) {
    throw new SolanaEscrowError("The x402 payment is not confirmed on Solana Devnet.")
  }
  if (transaction.transaction.signatures[0] !== signature) {
    throw new SolanaEscrowError("The x402 payment signature does not match the confirmed transaction.")
  }

  const destinations = await oracleUsdcDestinations(connection, payTo)
  const matched = matchX402Payment({
    instructions: transactionInstructions(transaction),
    memo: x402Memo(pactId),
    payTo: payTo.toBase58(),
    usdcDestinations: destinations,
    usdcMint: DEVNET_USDC_MINT.toBase58(),
    minUsdcBaseUnits: toBaseUnits(X402_AMOUNT_USDC, 6),
    minLamports: X402_MIN_LAMPORTS,
  })
  if (!matched) {
    throw new SolanaEscrowError("The confirmed transaction does not pay this pact's x402 memo to the oracle.")
  }

  return {
    signature,
    explorerUrl: explorerTxUrl(signature),
    memo: x402Memo(pactId),
    payTo: payTo.toBase58(),
    asset: matched.asset,
    amountUsdc: X402_AMOUNT_USDC,
  }
}

/**
 * Release the locked pact escrow to the counterparty. Callers must already have a guardrail decision.
 * USDC moves first. Any remaining SOL, including the rent deposit, follows in the same transaction.
 */
export async function releaseEscrowOnSolana(
  pact: { id: string; counterparty_wallet: string | null; creator_wallet: string | null },
  correlationId: string,
): Promise<ReleaseResult> {
  const memo = pactMemo(pact.id, "release")
  const vault = loadEscrowVault()
  const escrow = pactEscrowKeypair(pact.id)
  const destination = settlementDestination(pact, escrow.publicKey, vault.publicKey)
  const connection = getConnection()

  try {
    await ensureFeeBalance(connection, vault, correlationId)
    const transaction = new Transaction()
    let asset: ReleaseResult["asset"] | null = null

    const usdc = await usdcBalance(connection, escrow.publicKey).catch((error: unknown) => {
      logError(error, { source: "solana", correlationId, meta: { step: "release-usdc-balance" } })
      return null
    })
    if (usdc && usdc.amount > BigInt(0)) {
      const destinationAta = getAssociatedTokenAddressSync(
        DEVNET_USDC_MINT,
        destination,
        true,
        usdc.programId,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      )
      transaction.add(
        createAssociatedTokenAccountIdempotentInstruction(
          vault.publicKey,
          destinationAta,
          destination,
          DEVNET_USDC_MINT,
          usdc.programId,
          ASSOCIATED_TOKEN_PROGRAM_ID,
        ),
        createTransferCheckedInstruction(
          usdc.ata,
          DEVNET_USDC_MINT,
          destinationAta,
          escrow.publicKey,
          usdc.amount,
          usdc.decimals,
          [],
          usdc.programId,
        ),
      )
      asset = "usdc"
    }

    const lamports = await connection.getBalance(escrow.publicKey, "confirmed")
    if (lamports > 0) {
      transaction.add(
        SystemProgram.transfer({
          fromPubkey: escrow.publicKey,
          toPubkey: destination,
          lamports,
        }),
      )
      asset = asset === "usdc" ? "mixed" : "sol"
    }

    if (!asset) {
      throw new SolanaEscrowError("This pact has no locked Devnet balance to release.")
    }

    transaction.add(memoInstruction(memo, vault.publicKey))
    transaction.feePayer = vault.publicKey
    const signature = await sendAndConfirmTransaction(connection, transaction, [vault, escrow], {
      commitment: "confirmed",
      skipPreflight: false,
    })
    const explorerUrl = explorerTxUrl(signature)
    log({
      level: "info",
      source: "solana",
      correlationId,
      message: "Escrow release confirmed",
      meta: { signature, explorerUrl, memo, asset, destination: destination.toBase58(), pactId: pact.id },
    })
    return { signature, explorerUrl, memo, destination: destination.toBase58(), asset }
  } catch (error) {
    throw await wrapSendError(error, connection, correlationId, { pactId: pact.id, step: "release" })
  }
}

async function confirmedTransaction(connection: Connection, signature: string): Promise<ParsedTransactionWithMeta | null> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const transaction = await connection.getParsedTransaction(signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    })
    if (transaction && !transaction.meta?.err) {
      return transaction
    }
    if (attempt < 4) {
      await new Promise((resolve) => setTimeout(resolve, 700))
    }
  }
  return connection.getParsedTransaction(signature, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
  })
}

function transactionInstructions(transaction: ParsedTransactionWithMeta): X402Instruction[] {
  const inner = transaction.meta?.innerInstructions?.flatMap((group) => group.instructions) ?? []
  return [...transaction.transaction.message.instructions, ...inner].map(toX402Instruction)
}

function toX402Instruction(instruction: ParsedInstruction | PartiallyDecodedInstruction): X402Instruction {
  if ("parsed" in instruction) {
    return {
      program: instruction.program,
      programId: instruction.programId.toBase58(),
      parsed: instruction.parsed,
    }
  }

  if (!instruction.programId.equals(MEMO_PROGRAM_ID)) {
    return { programId: instruction.programId.toBase58() }
  }

  try {
    const memo = Buffer.from(bs58.decode(instruction.data)).toString("utf8")
    return { programId: instruction.programId.toBase58(), parsed: memo, data: memo }
  } catch {
    return { programId: instruction.programId.toBase58() }
  }
}

async function oracleUsdcDestinations(connection: Connection, owner: PublicKey): Promise<string[]> {
  const programs = [TOKEN_PROGRAM_ID]
  const mintInfo = await connection.getAccountInfo(DEVNET_USDC_MINT, "confirmed").catch(() => null)
  if (mintInfo && !mintInfo.owner.equals(TOKEN_PROGRAM_ID)) {
    programs.push(mintInfo.owner)
  }
  return programs.map((programId) =>
    getAssociatedTokenAddressSync(DEVNET_USDC_MINT, owner, true, programId, ASSOCIATED_TOKEN_PROGRAM_ID).toBase58(),
  )
}

function settlementDestination(pact: { id: string; counterparty_wallet: string | null; creator_wallet: string | null }, escrow: PublicKey, vault: PublicKey): PublicKey {
  for (const value of [pact.counterparty_wallet, pact.creator_wallet]) {
    if (!value) {
      continue
    }
    try {
      const key = new PublicKey(value)
      if (!key.equals(escrow)) {
        return key
      }
    } catch {
      continue
    }
  }
  return vault
}

async function wrapSendError(
  error: unknown,
  connection: Connection,
  correlationId: string,
  meta: Record<string, unknown>,
): Promise<SolanaEscrowError> {
  const logs = error instanceof SendTransactionError ? await error.getLogs(connection).catch(() => []) : undefined
  logError(error, { source: "solana", correlationId, meta: { ...meta, logs } })
  if (error instanceof SolanaEscrowError) {
    return error
  }
  return new SolanaEscrowError("The Devnet transaction failed.", { cause: error })
}

export async function readVaultStatus(): Promise<VaultStatus> {
  if (!readSecret()) {
    return { configured: false, publicKey: null, sol: null, usdc: null, cluster: "devnet" }
  }

  try {
    const vault = loadEscrowVault()
    const connection = getConnection()
    const [lamports, usdc] = await Promise.all([
      connection.getBalance(vault.publicKey, "confirmed"),
      usdcBalance(connection, vault.publicKey).catch(() => null),
    ])
    return {
      configured: true,
      publicKey: vault.publicKey.toBase58(),
      sol: lamports / LAMPORTS_PER_SOL,
      usdc: usdc ? Number(usdc.amount) / 10 ** usdc.decimals : 0,
      cluster: "devnet",
    }
  } catch (error) {
    logError(error, { source: "solana", meta: { step: "vault-status" } })
    return { configured: true, publicKey: null, sol: null, usdc: null, cluster: "devnet" }
  }
}
