import { Buffer } from 'node:buffer'

// Unconfigured clones are local-only. A public client may never use an elevated key.
export function readPonoPublic(env: NodeJS.ProcessEnv) {
  const project = env.PONO_SUPABASE_URL?.trim() ?? ''
  const anon = env.PONO_SUPABASE_PUBLISHABLE_KEY?.trim() ?? ''
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(project)) return { project: '', anon: '' }
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(anon)) return { project, anon }
  if (/^[\w-]+\.[\w-]+\.[\w-]+$/.test(anon)) {
    try {
      const claims = JSON.parse(Buffer.from(anon.split('.')[1], 'base64url').toString('utf8'))
      // Classification only, not verification. Supabase itself verifies the credential.
      if (claims.role === 'anon' && claims.ref === new URL(project).hostname.split('.')[0]) return { project, anon }
    } catch { /* Reject malformed or privileged configurations. */ }
  }
  return { project: '', anon: '' }
}

export const { project, anon } = readPonoPublic(process.env)
