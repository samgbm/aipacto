"use client"

import { PollarProvider, usePollar, WalletButton } from "@pollar/react"
import "@pollar/react/styles.css"
import { Component, createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react"

import { DEMO_DEVNET_ADDRESS } from "@/lib/format"
import { COPY, isLocale, type Locale } from "@/lib/i18n"
import { logError } from "@/lib/logger"

const LOCALE_KEY = "pacto:locale"
const DEMO_KEY = "pacto:demo-wallet"

type LanguageContextValue = {
  locale: Locale
  setLocale: (locale: Locale) => void
  copy: (typeof COPY)[Locale]
}

type WalletContextValue = {
  mode: "pollar" | "demo" | "loading"
  address: string | null
  connectDemo: () => void
  disconnectDemo: () => void
}

const LanguageContext = createContext<LanguageContextValue | null>(null)
const WalletContext = createContext<WalletContextValue | null>(null)

export function useLanguage(): LanguageContextValue {
  const value = useContext(LanguageContext)
  if (!value) {
    throw new Error("useLanguage must be used inside AppProviders")
  }
  return value
}

export function useWalletShell(): WalletContextValue {
  const value = useContext(WalletContext)
  if (!value) {
    throw new Error("useWalletShell must be used inside AppProviders")
  }
  return value
}

function LanguageProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>("en")

  useEffect(() => {
    const stored = window.localStorage.getItem(LOCALE_KEY)
    if (stored && isLocale(stored)) {
      setLocaleState(stored)
    }
  }, [])

  useEffect(() => {
    document.documentElement.lang = locale
    window.localStorage.setItem(LOCALE_KEY, locale)
  }, [locale])

  const value = useMemo<LanguageContextValue>(
    () => ({
      locale,
      setLocale: setLocaleState,
      copy: COPY[locale],
    }),
    [locale],
  )

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
}

function DemoWalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<string | null>(null)

  useEffect(() => {
    if (window.localStorage.getItem(DEMO_KEY) === "1") {
      setAddress(DEMO_DEVNET_ADDRESS)
    }
  }, [])

  const value = useMemo<WalletContextValue>(
    () => ({
      mode: "demo",
      address,
      connectDemo: () => {
        window.localStorage.setItem(DEMO_KEY, "1")
        setAddress(DEMO_DEVNET_ADDRESS)
      },
      disconnectDemo: () => {
        window.localStorage.removeItem(DEMO_KEY)
        setAddress(null)
      },
    }),
    [address],
  )

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>
}

function PollarWalletBridge({ children }: { children: ReactNode }) {
  const { wallet, wallets } = usePollar()
  const solana = wallets.find((item) => item.chain === "SOLANA")
  const address = solana?.address ?? wallet?.address ?? null

  const value = useMemo<WalletContextValue>(
    () => ({
      mode: "pollar",
      address,
      connectDemo: () => undefined,
      disconnectDemo: () => undefined,
    }),
    [address],
  )

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>
}

type BoundaryProps = { apiKey: string; children: ReactNode }
type BoundaryState = { failed: boolean }

class PollarBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { failed: false }

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true }
  }

  componentDidCatch(error: Error): void {
    logError(error, { source: "pollar-provider" })
  }

  render() {
    if (this.state.failed) {
      return <DemoWalletProvider>{this.props.children}</DemoWalletProvider>
    }

    return (
      <PollarProvider
        client={{
          apiKey: this.props.apiKey,
          // Pollar uses this network flag for Solana Devnet (faucet + chain).
          stellarNetwork: "testnet",
          logLevel: "warn",
        }}
        appConfig={{
          application: {
            name: "Pacto",
            network: "testnet",
            chains: ["SOLANA"],
          },
          styles: {
            theme: "dark",
            // Matches .btn-primary. globals.css maps the rest of Pollar onto the Pacto tokens.
            accentColor: "#e9eaec",
            emailEnabled: true,
            embeddedWallets: true,
            providers: {
              google: true,
              apple: true,
              github: true,
            },
          },
        }}
      >
        <PollarWalletBridge>{this.props.children}</PollarWalletBridge>
      </PollarProvider>
    )
  }
}

const LOADING_WALLET: WalletContextValue = {
  mode: "loading",
  address: null,
  connectDemo: () => undefined,
  disconnectDemo: () => undefined,
}

function PollarClientGate({ apiKey, children }: { apiKey: string; children: ReactNode }) {
  const [ready, setReady] = useState(false)

  useEffect(() => {
    setReady(true)
  }, [])

  // Pollar reads Date.now() while constructing its client. Cache Components
  // prerenders client components, so the provider mounts only after hydration.
  if (!ready) {
    return <WalletContext.Provider value={LOADING_WALLET}>{children}</WalletContext.Provider>
  }

  return <PollarBoundary apiKey={apiKey}>{children}</PollarBoundary>
}

export function AppProviders({ children }: { children: ReactNode }) {
  const apiKey = process.env.NEXT_PUBLIC_POLLAR_API_KEY?.trim()

  return (
    <LanguageProvider>
      {apiKey ? (
        <PollarClientGate apiKey={apiKey}>{children}</PollarClientGate>
      ) : (
        <DemoWalletProvider>{children}</DemoWalletProvider>
      )}
    </LanguageProvider>
  )
}

export function PollarConnectButton() {
  return <WalletButton />
}
