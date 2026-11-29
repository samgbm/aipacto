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
} from "@solana/web3.js"
import bs58 from "bs58"

import { explorerTxUrl, pactMemo, toBaseUnits } from "@/lib/chain"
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
