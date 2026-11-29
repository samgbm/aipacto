/** Indicative display rates for the local-bank tab. Pollar quotes the live corridor. */
export const FIAT_PREVIEW = [
  { code: "USD", rate: 1, locale: "en-US" },
  { code: "PEN", rate: 3.75, locale: "es-PE" },
  { code: "ARS", rate: 1200, locale: "es-AR" },
  { code: "BRL", rate: 5.6, locale: "pt-BR" },
] as const

export type FiatPreview = {
  code: (typeof FIAT_PREVIEW)[number]["code"]
  amount: string
}

export function previewFiat(amountUsdc: number): FiatPreview[] {
  const amount = Number.isFinite(amountUsdc) && amountUsdc > 0 ? amountUsdc : 0
  return FIAT_PREVIEW.map((fiat) => ({
    code: fiat.code,
    amount: new Intl.NumberFormat(fiat.locale, {
      style: "currency",
      currency: fiat.code,
      maximumFractionDigits: fiat.code === "ARS" ? 0 : 2,
    }).format(amount * fiat.rate),
  }))
}
