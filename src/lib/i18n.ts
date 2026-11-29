export const LOCALES = ["en", "es", "pt"] as const

export type Locale = (typeof LOCALES)[number]

export type Copy = {
  tagline: string
  guardrail: string
  connect: string
  demo: string
  disconnect: string
  connected: string
  heroTitle: string
  heroBody: string
  quickCreate: string
  creating: string
  feedTitle: string
  empty: string
  orb: string
  devnet: string
  realtime: string
  local: string
  quickTitle: string
  quickBody: string
  createError: string
  amount: string
}

export const COPY: Record<Locale, Copy> = {
  en: {
    tagline: "Voice-first escrow on Solana",
    guardrail: "ACTIVE",
    connect: "Connect wallet",
    demo: "Demo Devnet Wallet",
    disconnect: "Disconnect",
    connected: "Connected",
    heroTitle: "Speak a pact into escrow",
    heroBody:
      "The ElevenLabs voice orb arrives in a later increment. Draft a pact here and watch the ledger move.",
    quickCreate: "Quick Create Pact",
    creating: "Creating…",
    feedTitle: "Live Pacts",
    empty: "No pacts yet. Create one, or insert a row in the Supabase pacts table.",
    orb: "Voice orb",
    devnet: "Devnet",
    realtime: "Realtime",
    local: "Local ledger",
    quickTitle: "Voice pact draft",
    quickBody: "Draft created from the Pacto dashboard.",
    createError: "The pact could not be saved.",
    amount: "Amount",
  },
  es: {
    tagline: "Custodia por voz en Solana",
    guardrail: "ACTIVO",
    connect: "Conectar billetera",
    demo: "Billetera demo en Devnet",
    disconnect: "Desconectar",
    connected: "Conectada",
    heroTitle: "Di un pacto y ponlo en custodia",
    heroBody:
      "El orbe de voz de ElevenLabs llega en un incremento posterior. Crea un pacto y mira el libro en vivo.",
    quickCreate: "Crear pacto rápido",
    creating: "Creando…",
    feedTitle: "Pactos en vivo",
    empty: "Aún no hay pactos. Crea uno o inserta una fila en la tabla pacts de Supabase.",
    orb: "Orbe de voz",
    devnet: "Devnet",
    realtime: "Tiempo real",
    local: "Libro local",
    quickTitle: "Borrador de pacto de voz",
    quickBody: "Borrador creado desde el panel de Pacto.",
    createError: "No se pudo guardar el pacto.",
    amount: "Monto",
  },
  pt: {
    tagline: "Custódia por voz na Solana",
    guardrail: "ATIVO",
    connect: "Conectar carteira",
    demo: "Carteira demo na Devnet",
    disconnect: "Desconectar",
    connected: "Conectada",
    heroTitle: "Fale um pacto e coloque-o em custódia",
    heroBody:
      "O orbe de voz da ElevenLabs chega num incremento seguinte. Crie um pacto e acompanhe o livro ao vivo.",
    quickCreate: "Criar pacto rápido",
    creating: "A criar…",
    feedTitle: "Pactos ao vivo",
    empty: "Ainda não há pactos. Crie um ou insira uma linha na tabela pacts do Supabase.",
    orb: "Orbe de voz",
    devnet: "Devnet",
    realtime: "Tempo real",
    local: "Livro local",
    quickTitle: "Rascunho de pacto de voz",
    quickBody: "Rascunho criado no painel do Pacto.",
    createError: "Não foi possível guardar o pacto.",
    amount: "Valor",
  },
}

export function isLocale(value: string): value is Locale {
  return LOCALES.some((locale) => locale === value)
}
