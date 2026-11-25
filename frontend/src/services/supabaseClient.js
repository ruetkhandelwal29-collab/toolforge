import { createClient } from '@supabase/supabase-js'

export const APPROVED_STAGING_REF = 'eprbvagxxbkxwozgedkx'
export const KNOWN_PRIMARY_REF = 'nqmanahvoxozqkqexdxr'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY
const mode = import.meta.env.MODE

// 1. Fail-closed security check against accidental primary project targeting in staging
if (mode === 'staging') {
  if (supabaseUrl && supabaseUrl.includes(KNOWN_PRIMARY_REF)) {
    throw new Error(
      `[FAIL-CLOSED FRONTEND GUARD] Primary project reference ("${KNOWN_PRIMARY_REF}") detected during staging execution! Supabase initialization blocked.`
    )
  }
  if (supabaseUrl && !supabaseUrl.includes(APPROVED_STAGING_REF) && !supabaseUrl.includes('placeholder')) {
    console.error(
      `[FRONTEND ENV WARNING] Staging build expected project ref "${APPROVED_STAGING_REF}".`
    )
  }
}

// 2. Secret exposure guard: Ensure no backend secrets leaked into client bundle
const envKeys = Object.keys(import.meta.env || {})
const leakedSecrets = envKeys.filter(
  (k) =>
    k.includes('SERVICE_ROLE') ||
    (k.includes('GEMINI') && !k.startsWith('VITE_SAFE_')) ||
    k.includes('DATABASE_URL')
)

if (leakedSecrets.length > 0) {
  throw new Error(
    `[SECURITY VIOLATION] Sensitive server-side keys detected in frontend environment: ${leakedSecrets.join(', ')}. Execution halted.`
  )
}

if (!supabaseUrl || !supabaseAnonKey) {
  console.warn('Supabase env vars not set. Auth will not work.')
}

export const supabase = createClient(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabaseAnonKey || 'placeholder'
)
