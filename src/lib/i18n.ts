export const LOCALES = ["en", "es", "pt"] as const

export type Locale = (typeof LOCALES)[number]

export type Copy = {
  tagline: string
  guardrail: string
  frozenBadge: string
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
  invalidAmount: string
  perTx: string
  daily: string
  freeze: string
  unfreeze: string
  domains: string
  domainsHint: string
  savePolicy: string
  savingPolicy: string
  savedPolicy: string
  testBlock: string
  checking: string
  blockedTitle: string
  dismiss: string
  fund: string
  fundTitle: string
  close: string
  tabQr: string
  tabDevnet: string
  previewTitle: string
  previewHint: string
  openRamp: string
  rampUnavailable: string
  lockDevnet: string
  locking: string
  explorer: string
  vault: string
  policyError: string
  fundError: string
  demoPolicy: string
  domainLabel: string
  domainHint: string
  settlementUsdc: string
  settlementSol: string
  guardrailTitle: string
  risk: string
  voiceHint: string
  voicePlaceholder: string
  voiceSubmit: string
  voiceListening: string
  voiceParsing: string
  voiceSpeaking: string
  voiceTap: string
  voiceEnd: string
  voiceAgentLive: string
  voiceAgentOff: string
  voiceError: string
  voiceMic: string
  draftTitle: string
  blockedCard: string
  counterparty: string
  deliverable: string
  verifyLink: string
  deadlineLabel: string
  parserLocal: string
  browserVoice: string
  elevenVoice: string
  voiceBlock: string
  verify: string
  verifying: string
  verifyUrl: string
  verifyHint: string
  x402Link: string
  settlementLink: string
  verifyError: string
  stepChallenge: string
  stepPaying: string
  stepPaid: string
  stepOracle: string
  stepSettled: string
  stepRejected: string
  proofExcerpt: string
  statusDraft: string
  statusFunded: string
  statusVerifying: string
  statusSettled: string
  statusBlocked: string
}

export const COPY: Record<Locale, Copy> = {
  en: {
    tagline: "Voice-first escrow on Solana",
    guardrail: "Active",
    frozenBadge: "Frozen",
    connect: "Connect wallet",
    demo: "Demo Devnet wallet",
    disconnect: "Disconnect",
    connected: "Connected",
    heroTitle: "Speak a pact into escrow",
    heroBody: "Set a hard spend cap, fund with a local bank QR or Devnet USDC, and let the guardrail stop an unsafe transfer before it is signed.",
    quickCreate: "Quick create pact",
    creating: "Creating…",
    feedTitle: "Live pacts",
    empty: "No pacts yet. Create one, or insert a row in the Supabase pacts table.",
    orb: "Voice orb",
    devnet: "Devnet",
    realtime: "Realtime",
    local: "Local ledger",
    quickTitle: "Voice pact draft",
    quickBody: "Draft created from the Pacto dashboard.",
    createError: "The pact could not be saved.",
    amount: "Amount",
    invalidAmount: "Enter a USDC amount greater than zero.",
    perTx: "Per-transaction cap (USDC)",
    daily: "Daily spend limit (USDC)",
    freeze: "Emergency freeze wallet",
    unfreeze: "Unfreeze wallet",
    domains: "Blocked scam patterns",
    domainsHint: "One pattern per line. A transfer that mentions one of these is rejected before signing.",
    savePolicy: "Save guardrails",
    savingPolicy: "Saving…",
    savedPolicy: "Guardrails saved",
    testBlock: "Test guardrail block (200 USDC)",
    checking: "Checking…",
    blockedTitle: "Blocked by guardrail",
    dismiss: "Dismiss",
    fund: "Fund pact",
    fundTitle: "Fund pact",
    close: "Close",
    tabQr: "Local bank QR",
    tabDevnet: "Instant Devnet USDC",
    previewTitle: "Local fiat preview",
    previewHint: "Indicative preview. Pollar quotes the live PEN, ARS, BRL, or USD corridor.",
    openRamp: "Open Pollar QR checkout",
    rampUnavailable: "Pollar QR checkout appears when a Pollar key is configured. This preview shows the local fiat amount.",
    lockDevnet: "Lock on Devnet",
    locking: "Locking on Devnet…",
    explorer: "View on Solana Explorer",
    vault: "Escrow vault",
    policyError: "The guardrail policy could not be saved.",
    fundError: "The pact could not be funded.",
    demoPolicy: "Guardrails are stored for this wallet.",
    domainLabel: "Counterparty domain",
    domainHint: "Optional. Checked against the scam list before the transaction is built.",
    settlementUsdc: "USDC locked in the Devnet escrow.",
    settlementSol: "Devnet lock confirmed with the pact memo. The vault had no USDC, so the transaction locks SOL.",
    guardrailTitle: "Guardrail engine",
    risk: "Risk",
    voiceHint: "Speak in English or Spanish, or tap a sample. No microphone required.",
    voicePlaceholder: "Lock 10 USDC for Maria to ship the README…",
    voiceSubmit: "Parse pact",
    voiceListening: "Listening…",
    voiceParsing: "Reading the pact…",
    voiceSpeaking: "Speaking the terms…",
    voiceTap: "Tap to speak",
    voiceEnd: "End voice session",
    voiceAgentLive: "ElevenLabs agent connected",
    voiceAgentOff: "Samples and text work without a microphone. Add an agent id for the live conversation.",
    voiceError: "That phrase could not become a pact.",
    voiceMic: "Microphone unavailable. Use a sample or type the phrase.",
    draftTitle: "Draft pact",
    blockedCard: "Blocked pact",
    counterparty: "Counterparty",
    deliverable: "Deliverable",
    verifyLink: "Verification",
    deadlineLabel: "Deadline",
    parserLocal: "Local parser",
    browserVoice: "Browser voice",
    elevenVoice: "ElevenLabs",
    voiceBlock: "Over-cap sample",
    verify: "Verify deliverable",
    verifying: "Verifying…",
    verifyUrl: "Proof URL",
    verifyHint: "Public page the oracle scrapes before it releases escrow.",
    x402Link: "x402 fee on Explorer",
    settlementLink: "Escrow payout on Explorer",
    verifyError: "The deliverable could not be verified.",
    stepChallenge: "x402 payment required",
    stepPaying: "Paying 0.01 USDC on Devnet",
    stepPaid: "Micropayment confirmed",
    stepOracle: "Scraping the proof and judging it",
    stepSettled: "Escrow released",
    stepRejected: "Deliverable not accepted",
    proofExcerpt: "Proof excerpt",
    statusDraft: "Draft",
    statusFunded: "Funded",
    statusVerifying: "Verifying",
    statusSettled: "Settled",
    statusBlocked: "Blocked",
  },
  es: {
    tagline: "Custodia por voz en Solana",
    guardrail: "Activo",
    frozenBadge: "Congelado",
    connect: "Conectar billetera",
    demo: "Billetera demo en Devnet",
    disconnect: "Desconectar",
    connected: "Conectada",
    heroTitle: "Di un pacto y ponlo en custodia",
    heroBody: "Fija un tope de gasto, fondea con QR bancario local o USDC en Devnet, y deja que el guardián detenga una transferencia insegura antes de firmarla.",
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
    invalidAmount: "Ingresa un monto en USDC mayor que cero.",
    perTx: "Tope por transacción (USDC)",
    daily: "Límite diario (USDC)",
    freeze: "Congelar billetera de emergencia",
    unfreeze: "Descongelar billetera",
    domains: "Patrones de estafa bloqueados",
    domainsHint: "Un patrón por línea. Una transferencia que mencione uno se rechaza antes de firmar.",
    savePolicy: "Guardar guardianes",
    savingPolicy: "Guardando…",
    savedPolicy: "Guardianes guardados",
    testBlock: "Probar bloqueo (200 USDC)",
    checking: "Revisando…",
    blockedTitle: "Bloqueado por el guardián",
    dismiss: "Cerrar",
    fund: "Fondear pacto",
    fundTitle: "Fondear pacto",
    close: "Cerrar",
    tabQr: "QR bancario local",
    tabDevnet: "USDC Devnet al instante",
    previewTitle: "Vista en moneda local",
    previewHint: "Vista indicativa. Pollar cotiza el corredor real en PEN, ARS, BRL o USD.",
    openRamp: "Abrir pago QR de Pollar",
    rampUnavailable: "El pago QR de Pollar aparece cuando hay una clave de Pollar. Esta vista muestra el monto en moneda local.",
    lockDevnet: "Bloquear en Devnet",
    locking: "Bloqueando en Devnet…",
    explorer: "Ver en Solana Explorer",
    vault: "Bóveda de custodia",
    policyError: "No se pudo guardar la política.",
    fundError: "No se pudo fondear el pacto.",
    demoPolicy: "Los guardianes se guardan para esta billetera.",
    domainLabel: "Dominio de la contraparte",
    domainHint: "Opcional. Se compara con la lista de estafas antes de construir la transacción.",
    settlementUsdc: "USDC bloqueado en la custodia de Devnet.",
    settlementSol: "Bloqueo confirmado en Devnet con el memo del pacto. La bóveda no tenía USDC, así que la transacción bloquea SOL.",
    guardrailTitle: "Motor de guardianes",
    risk: "Riesgo",
    voiceHint: "Habla en inglés o español, o toca un ejemplo. No hace falta micrófono.",
    voicePlaceholder: "Crea un pacto de 15 USDC para Carlos…",
    voiceSubmit: "Leer pacto",
    voiceListening: "Escuchando…",
    voiceParsing: "Leyendo el pacto…",
    voiceSpeaking: "Diciendo los términos…",
    voiceTap: "Toca para hablar",
    voiceEnd: "Terminar voz",
    voiceAgentLive: "Agente de ElevenLabs conectado",
    voiceAgentOff: "Los ejemplos y el texto funcionan sin micrófono. Agrega un agent id para la conversación en vivo.",
    voiceError: "Esa frase no se pudo convertir en un pacto.",
    voiceMic: "Micrófono no disponible. Usa un ejemplo o escribe la frase.",
    draftTitle: "Borrador de pacto",
    blockedCard: "Pacto bloqueado",
    counterparty: "Contraparte",
    deliverable: "Entregable",
    verifyLink: "Verificación",
    deadlineLabel: "Plazo",
    parserLocal: "Lector local",
    browserVoice: "Voz del navegador",
    elevenVoice: "ElevenLabs",
    voiceBlock: "Ejemplo sobre el tope",
    verify: "Verificar entregable",
    verifying: "Verificando…",
    verifyUrl: "URL de prueba",
    verifyHint: "Página pública que el oráculo lee antes de liberar la custodia.",
    x402Link: "Comisión x402 en Explorer",
    settlementLink: "Pago de custodia en Explorer",
    verifyError: "No se pudo verificar el entregable.",
    stepChallenge: "Pago x402 requerido",
    stepPaying: "Pagando 0.01 USDC en Devnet",
    stepPaid: "Micropago confirmado",
    stepOracle: "Leyendo la prueba y evaluándola",
    stepSettled: "Custodia liberada",
    stepRejected: "Entregable no aceptado",
    proofExcerpt: "Extracto de la prueba",
    statusDraft: "Borrador",
    statusFunded: "Fondeado",
    statusVerifying: "Verificando",
    statusSettled: "Liquidado",
    statusBlocked: "Bloqueado",
  },
  pt: {
    tagline: "Custódia por voz na Solana",
    guardrail: "Ativo",
    frozenBadge: "Congelada",
    connect: "Conectar carteira",
    demo: "Carteira demo na Devnet",
    disconnect: "Desconectar",
    connected: "Conectada",
    heroTitle: "Fale um pacto e coloque-o em custódia",
    heroBody: "Defina um teto de gasto, financie com QR bancário local ou USDC na Devnet, e deixe o guardião impedir uma transferência insegura antes da assinatura.",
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
    invalidAmount: "Informe um valor em USDC maior que zero.",
    perTx: "Teto por transação (USDC)",
    daily: "Limite diário (USDC)",
    freeze: "Congelar carteira de emergência",
    unfreeze: "Descongelar carteira",
    domains: "Padrões de golpe bloqueados",
    domainsHint: "Um padrão por linha. Uma transferência que mencione um deles é recusada antes da assinatura.",
    savePolicy: "Guardar guardiões",
    savingPolicy: "A guardar…",
    savedPolicy: "Guardiões guardados",
    testBlock: "Testar bloqueio (200 USDC)",
    checking: "A verificar…",
    blockedTitle: "Bloqueado pelo guardião",
    dismiss: "Fechar",
    fund: "Financiar pacto",
    fundTitle: "Financiar pacto",
    close: "Fechar",
    tabQr: "QR bancário local",
    tabDevnet: "USDC Devnet imediato",
    previewTitle: "Prévia em moeda local",
    previewHint: "Prévia indicativa. A Pollar cotiza o corredor real em PEN, ARS, BRL ou USD.",
    openRamp: "Abrir checkout QR da Pollar",
    rampUnavailable: "O checkout QR da Pollar aparece quando há uma chave Pollar. Esta prévia mostra o valor em moeda local.",
    lockDevnet: "Bloquear na Devnet",
    locking: "A bloquear na Devnet…",
    explorer: "Ver no Solana Explorer",
    vault: "Cofre de custódia",
    policyError: "Não foi possível guardar a política.",
    fundError: "Não foi possível financiar o pacto.",
    demoPolicy: "Os guardiões ficam guardados para esta carteira.",
    domainLabel: "Domínio da contraparte",
    domainHint: "Opcional. É comparado com a lista de golpes antes de a transação ser construída.",
    settlementUsdc: "USDC bloqueado na custódia da Devnet.",
    settlementSol: "Bloqueio confirmado na Devnet com o memo do pacto. O cofre não tinha USDC, então a transação bloqueia SOL.",
    guardrailTitle: "Motor de guardiões",
    risk: "Risco",
    voiceHint: "Fale em inglês ou espanhol, ou toque um exemplo. Não precisa de microfone.",
    voicePlaceholder: "Crie um pacto de 15 USDC para Carlos…",
    voiceSubmit: "Ler pacto",
    voiceListening: "A ouvir…",
    voiceParsing: "A ler o pacto…",
    voiceSpeaking: "A dizer os termos…",
    voiceTap: "Toque para falar",
    voiceEnd: "Terminar voz",
    voiceAgentLive: "Agente ElevenLabs ligado",
    voiceAgentOff: "Os exemplos e o texto funcionam sem microfone. Adicione um agent id para a conversa ao vivo.",
    voiceError: "Essa frase não virou um pacto.",
    voiceMic: "Microfone indisponível. Use um exemplo ou escreva a frase.",
    draftTitle: "Rascunho de pacto",
    blockedCard: "Pacto bloqueado",
    counterparty: "Contraparte",
    deliverable: "Entrega",
    verifyLink: "Verificação",
    deadlineLabel: "Prazo",
    parserLocal: "Leitor local",
    browserVoice: "Voz do navegador",
    elevenVoice: "ElevenLabs",
    voiceBlock: "Exemplo acima do teto",
    verify: "Verificar entrega",
    verifying: "A verificar…",
    verifyUrl: "URL da prova",
    verifyHint: "Página pública que o oráculo lê antes de liberar a custódia.",
    x402Link: "Taxa x402 no Explorer",
    settlementLink: "Pagamento da custódia no Explorer",
    verifyError: "Não foi possível verificar a entrega.",
    stepChallenge: "Pagamento x402 necessário",
    stepPaying: "A pagar 0.01 USDC na Devnet",
    stepPaid: "Micropagamento confirmado",
    stepOracle: "A ler a prova e a avaliá-la",
    stepSettled: "Custódia liberada",
    stepRejected: "Entrega não aceite",
    proofExcerpt: "Trecho da prova",
    statusDraft: "Rascunho",
    statusFunded: "Financiado",
    statusVerifying: "A verificar",
    statusSettled: "Liquidado",
    statusBlocked: "Bloqueado",
  },
}

export function isLocale(value: string): value is Locale {
  return LOCALES.some((locale) => locale === value)
}
