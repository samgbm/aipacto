/** Display-only Devnet address. It never signs and it is not a custodial key. */
export const DEMO_DEVNET_ADDRESS = "PactoDemoDevnet11111111111111111111111111"

export function truncateAddress(address: string): string {
  if (address.length <= 11) {
    return address
  }

  return `${address.slice(0, 4)}…${address.slice(-4)}`
}

export function formatUsdc(amount: number, locale: string): string {
  const formatted = new Intl.NumberFormat(locale === "pt" ? "pt-BR" : locale === "es" ? "es-ES" : "en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount)

  return `${formatted} USDC`
}
