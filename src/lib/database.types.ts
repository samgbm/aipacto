export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      guardrail_policies: {
        Row: {
          created_at: string
          daily_cap_usdc: number | null
          blocked_domains: string[]
          emergency_freeze: boolean
          id: string
          per_tx_cap_usdc: number | null
          status: string
          updated_at: string
          wallet_address: string
        }
        Insert: {
          created_at?: string
          daily_cap_usdc?: number | null
          blocked_domains?: string[]
          emergency_freeze?: boolean
          id?: string
          per_tx_cap_usdc?: number | null
          status?: string
          updated_at?: string
          wallet_address: string
        }
        Update: {
          created_at?: string
          daily_cap_usdc?: number | null
          blocked_domains?: string[]
          emergency_freeze?: boolean
          id?: string
          per_tx_cap_usdc?: number | null
          status?: string
          updated_at?: string
          wallet_address?: string
        }
        Relationships: []
      }
      pacts: {
        Row: {
          amount_usdc: number | null
          counterparty_wallet: string | null
          created_at: string
          creator_wallet: string | null
          description: string | null
          id: string
          fund_explorer_url: string | null
          fund_signature: string | null
          locale: string
          settlement_explorer_url: string | null
          settlement_signature: string | null
          status: string
          title: string
          updated_at: string
          verification_url: string | null
          x402_explorer_url: string | null
          x402_signature: string | null
        }
        Insert: {
          amount_usdc?: number | null
          counterparty_wallet?: string | null
          created_at?: string
          creator_wallet?: string | null
          description?: string | null
          id?: string
          fund_explorer_url?: string | null
          fund_signature?: string | null
          locale?: string
          settlement_explorer_url?: string | null
          settlement_signature?: string | null
          status?: string
          title: string
          updated_at?: string
          verification_url?: string | null
          x402_explorer_url?: string | null
          x402_signature?: string | null
        }
        Update: {
          amount_usdc?: number | null
          counterparty_wallet?: string | null
          created_at?: string
          creator_wallet?: string | null
          description?: string | null
          id?: string
          fund_explorer_url?: string | null
          fund_signature?: string | null
          locale?: string
          settlement_explorer_url?: string | null
          settlement_signature?: string | null
          status?: string
          title?: string
          updated_at?: string
          verification_url?: string | null
          x402_explorer_url?: string | null
          x402_signature?: string | null
        }
        Relationships: []
      }
      social_streaks: {
        Row: {
          created_at: string
          id: string
          last_check_in: string | null
          pact_id: string | null
          streak_days: number
          updated_at: string
          wallet_address: string
        }
        Insert: {
          created_at?: string
          id?: string
          last_check_in?: string | null
          pact_id?: string | null
          streak_days?: number
          updated_at?: string
          wallet_address: string
        }
        Update: {
          created_at?: string
          id?: string
          last_check_in?: string | null
          pact_id?: string | null
          streak_days?: number
          updated_at?: string
          wallet_address?: string
        }
        Relationships: [
          {
            foreignKeyName: "social_streaks_pact_id_fkey"
            columns: ["pact_id"]
            isOneToOne: false
            referencedRelation: "pacts"
            referencedColumns: ["id"]
          },
        ]
      }
      telemetry_logs: {
        Row: {
          correlation_id: string
          created_at: string
          id: string
          level: string
          message: string
          meta: Json
          source: string
        }
        Insert: {
          correlation_id: string
          created_at?: string
          id?: string
          level: string
          message: string
          meta?: Json
          source: string
        }
        Update: {
          correlation_id?: string
          created_at?: string
          id?: string
          level?: string
          message?: string
          meta?: Json
          source?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      [_ in never]: never
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

export type PactRow = Database["public"]["Tables"]["pacts"]["Row"]
