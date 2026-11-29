import type { GuardrailDecision } from "@/lib/guardrails"
import type { Locale } from "@/lib/i18n"

export const READBACK_KINDS = ["confirmation", "guardrail", "settlement"] as const

export type ReadbackKind = (typeof READBACK_KINDS)[number]

export function guardrailSpeech(decision: GuardrailDecision, language: Locale): string {
  const lead =
    language === "es"
      ? "Bloqueado por el guardián."
      : language === "pt"
        ? "Bloqueado pelo guardião."
        : "Blocked by guardrail."

  const details = decision.reasons.map((reason) => localizeReason(reason, language))
  return [lead, ...details].join(" ")
}

export function settlementSpeech(input: { title: string; amountUsdc: number; language: Locale }): string {
  const amount = formatSpokenAmount(input.amountUsdc)
  if (input.language === "es") {
    return `Hito cumplido. ${amount} USDC liberados para ${input.title}.`
  }
  if (input.language === "pt") {
    return `Marco concluído. ${amount} USDC liberados para ${input.title}.`
  }
  return `Milestone settled. ${amount} USDC released for ${input.title}.`
}

function formatSpokenAmount(amount: number): string {
  return Number.isInteger(amount) ? String(amount) : amount.toFixed(2)
}

function localizeReason(reason: string, language: Locale): string {
  if (language === "en") {
    return reason
  }

  const cap = reason.match(/(\d+(?:\.\d+)?) USDC/)?.[1]

  if (reason.includes("per-transaction cap")) {
    const amount = cap ?? "50"
    return language === "es"
      ? `El monto supera el tope por transacción de ${amount} USDC.`
      : `O valor passa do teto por transação de ${amount} USDC.`
  }

  if (reason.includes("daily spend")) {
    const amount = cap ?? "150"
    return language === "es"
      ? `El monto supera el límite diario de ${amount} USDC.`
      : `O valor passa do limite diário de ${amount} USDC.`
  }

  if (reason.includes("Emergency freeze")) {
    return language === "es"
      ? "La billetera está congelada. Todas las transferencias están bloqueadas."
      : "A carteira está congelada. Todas as transferências estão bloqueadas."
  }

  if (reason.includes("scam pattern")) {
    return language === "es"
      ? "El destino coincide con un patrón de estafa bloqueado."
      : "O destino coincide com um padrão de golpe bloqueado."
  }

  if (reason.includes("greater than zero")) {
    return language === "es" ? "El monto debe ser mayor que cero." : "O valor deve ser maior que zero."
  }

  return reason
}
