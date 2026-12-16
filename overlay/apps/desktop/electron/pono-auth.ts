import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { shell } from 'electron'
import { anon, project } from './pono-public'

const host = '127.0.0.1'
const port = 43678
const callback = 'http://127.0.0.1:43678/pono/callback'
let cancel: (() => void) | undefined
let account: { email: string; access: string; expires: number } | undefined

// Only expose identity to the renderer. Never write tokens into preferences or agent context.
async function request(path: string, body: object, bearer?: string) {
  const res = await fetch(project + '/auth/v1/' + path, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
    headers: { apikey: anon, 'Content-Type': 'application/json', ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}) },
    body: JSON.stringify(body)
  })
  if (!res.ok) throw Error(res.status === 429 ? 'Please wait before trying again.' : 'Check your details or try a different sign-in method.')
  if (bearer) return
  const result = await res.json()
  if (!result.access_token && path === 'signup') return { notice: 'Check your email to confirm, then sign in.' }
  if (!result.user?.email || !result.access_token) throw Error('No verified session returned.')
  account = { email: result.user.email, access: result.access_token, expires: Date.now() + result.expires_in * 1000 }
  return { email: account.email }
}

function discord() {
  const verifier = randomBytes(48).toString('base64url')
  const params = new URLSearchParams({ provider: 'discord', scopes: 'identify email', redirect_to: callback,
    code_challenge_method: 's256', code_challenge: createHash('sha256').update(verifier).digest('base64url') })
  return new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url || '/', callback)
      if (req.method !== 'GET' || req.headers.host !== host + ':' + port || url.origin !== new URL(callback).origin ||
          url.pathname !== '/pono/callback') { res.writeHead(404).end(); return }
      const code = url.searchParams.get('code')
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
      res.end('Return to PonoTrading Desktop to see your sign-in status.')
      if (code) resolve(code)
      else reject(Error('Discord authorization was declined.'))
      close()
    })
    function close() { clearTimeout(timeout); server.close(); cancel = undefined }
    cancel = () => { close(); reject(Error('Discord sign-in canceled or expired.')) }
    const timeout = setTimeout(cancel, 120000)
    server.once('error', () => { close(); reject(Error('Could not open the desktop callback. Close other PonoTrading windows and retry.')) })
    server.listen(port, host, () => {
      void shell.openExternal(project + '/auth/v1/authorize?' + params).catch(() => cancel?.())
    })
  }).then(code => request('token?grant_type=pkce', { auth_code: code, code_verifier: verifier }))
}

let busy = false
export async function ponoAuth(action: string, email = '', password = '', name = '') {
  if (action === 'cancel') { cancel?.(); return {} }
  if (action === 'status') return account && account.expires > Date.now() ? { email: account.email } : {}
  if (!project || !anon || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(project)) return { error: 'Account access is disabled in this build. Choose Continue locally.' }
  if (busy) return { error: 'Sign-in is already in progress.' }
  busy = true
  try {
    if (action === 'logout') {
      const previous = account
      account = undefined
      if (previous) await request('logout?scope=local', {}, previous.access).catch(() => {})
      return {}
    }
    if (action === 'discord') return await discord()
    if (!email || !password || typeof password !== 'string' || typeof email !== 'string') return { error: 'Enter your email and password.' }
    if (action === 'register' && typeof name === 'string' && name.trim())
      return await request('signup', { email, password, data: { full_name: name.trim(), signup_source: 'pono_desktop' } })
    if (action === 'login') return await request('token?grant_type=password', { email, password })
    return { error: 'Enter a display name.' }
  } catch (e) {
    return { error: e instanceof Error && /^(Check |Please wait|Discord |Could not open|No verified)/.test(e.message) ? e.message : 'Unable to connect to PonoTrading. Check your connection and retry.' }
  } finally { busy = false }
}
