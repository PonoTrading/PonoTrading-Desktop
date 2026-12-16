// Self-hosted development builds are local by default. Never enter service-role credentials.
export const project = process.env.PONO_SUPABASE_URL || ''
export const anon = process.env.PONO_SUPABASE_PUBLISHABLE_KEY || ''
