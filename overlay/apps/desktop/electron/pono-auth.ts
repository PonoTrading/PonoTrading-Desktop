import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { shell } from 'electron'
import { anon, project } from './pono-public'
import { ponoOfficialDistribution } from './pono-distribution'

const configured = Boolean(project && anon)

const host = '127.0.0.1'
const port = 43678
const callback = 'http://127.0.0.1:43678/pono/callback'
let cancel: (() => void) | undefined
type VerifiedAccount = { id: string; projectOrigin: string; email: string; access: string; expires: number }
let account: VerifiedAccount | undefined
let expired = false
let generation = 0
let expiryTimer: ReturnType<typeof setTimeout> | undefined
const scopeListeners = new Set<() => void>()
const userId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type PonoAccountScope = Readonly<{ key: string; generation: number; signedIn: boolean }>
function activeAccount() {
  if (account && account.expires <= Date.now()) {
    account = undefined
    expired = true
    scopeChanged()
  }
  return account
}

function scopeChanged() {
  generation++
  if (expiryTimer) {
    clearTimeout(expiryTimer)
    expiryTimer = undefined
  }
  if (account) scheduleExpiry()
  for (const listener of [...scopeListeners]) {
    try { listener() } catch { /* A UI invalidator must not break the auth transition. */ }
  }
}

function scheduleExpiry() {
  if (!account) return
  expiryTimer = setTimeout(() => {
    expiryTimer = undefined
    if (activeAccount()) scheduleExpiry()
  }, Math.min(2 ** 31 - 1, Math.max(1, account.expires - Date.now())))
  expiryTimer.unref()
}

export function onPonoAccountScopeChanged(listener: () => void): () => void {
  scopeListeners.add(listener)
  return () => { scopeListeners.delete(listener) }
}

// Main-process only. Scope keys are namespacing, not authorization tokens.
export function getPonoAccountScope(): PonoAccountScope | null {
  const session = activeAccount()
  if (expired || (ponoOfficialDistribution && !session)) return null // Never silently switch an expired account to offline storage.
  if (!session) return Object.freeze({ key: 'local-offline', generation, signedIn: false })
  const key = 'member-' + createHash('sha256').update(JSON.stringify([session.projectOrigin, session.id])).digest('hex')
  return Object.freeze({ key, generation, signedIn: true })
}

export function isPonoAccountScopeCurrent(scope: PonoAccountScope): boolean {
  const now = getPonoAccountScope()
  return !!now && now.key === scope.key && now.generation === scope.generation && now.signedIn === scope.signedIn
}

// Only expose identity to the renderer. Never write tokens into preferences or agent context.
async function request(path: 'token?grant_type=pkce' | 'logout?scope=local', body: object, bearer?: string) {
  const res = await fetch(project + '/auth/v1/' + path, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
    headers: { apikey: anon, 'Content-Type': 'application/json', ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}) },
    body: JSON.stringify(body)
  })
  if (!res.ok) throw Error(res.status === 429 ? 'Please wait before trying again.' : 'Check your details or try a different sign-in method.')
  if (bearer) return
  const result = await res.json()
  const expiresAt = Date.now() + result.expires_in * 1000
  if (typeof result.user?.id !== 'string' || !userId.test(result.user.id) || /^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(result.user.id) ||
      typeof result.user.email !== 'string' || !result.user.email || typeof result.access_token !== 'string' ||
      !result.access_token || !Number.isSafeInteger(result.expires_in) || result.expires_in <= 0 ||
      !Number.isSafeInteger(expiresAt)) throw Error('No verified session returned.')
  account = { id: result.user.id.toLowerCase(), projectOrigin: project, email: result.user.email, access: result.access_token, expires: expiresAt }
  expired = false
  scopeChanged()
  return { email: result.user.email as string }
}

function discord() {
  const verifier = randomBytes(48).toString('base64url')
  const params = new URLSearchParams({ provider: 'discord', scopes: 'identify email', redirect_to: callback,
    code_challenge_method: 's256', code_challenge: createHash('sha256').update(verifier).digest('base64url') })
  return new Promise<{ email: string }>((resolve, reject) => {
    let claimed = false
    const server = createServer(async (req, res) => {
      let url: URL
      try { url = new URL(req.url || '/', callback) } catch { res.writeHead(400).end(); return }
      if (req.method !== 'GET' || req.headers.host !== host + ':' + port || url.origin !== new URL(callback).origin ||
          url.pathname !== '/pono/callback') { res.writeHead(404).end(); return }
      const code = url.searchParams.get('code')
      const denied = url.searchParams.get('error') === 'access_denied'
      if (url.searchParams.getAll('code').length > 1 || (!code && !denied) || (code && denied) || (code && code.length > 2048)) {
        res.writeHead(400, { 'Cache-Control': 'no-store' }).end('Invalid sign-in response.')
        return
      }
      if (claimed) { res.writeHead(409).end(); return }
      claimed = true
      // Close the one-shot listener before exchanging the code. The existing
      // browser connection can still receive its final, token-free response.
      close()
      const headers = {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'"
      }
      try {
        if (denied) throw Error('Discord authorization was declined.')
        const result = await request('token?grant_type=pkce', { auth_code: code, code_verifier: verifier })
        if (!result?.email) throw Error('No verified session returned.')
        res.writeHead(200, headers).end('<!doctype html><title>PonoTrading Desktop</title><h1>Signed in to PonoTrading</h1><p>Return to PonoTrading Desktop. You can close this tab.</p>')
        resolve({ email: result.email })
      } catch (error) {
        res.writeHead(400, headers).end('<!doctype html><title>PonoTrading Desktop</title><h1>Sign-in did not finish</h1><p>Return to PonoTrading Desktop to retry or continue locally.</p>')
        reject(error)
      }
    })
    function close() { clearTimeout(timeout); server.close(); cancel = undefined }
    cancel = () => { close(); reject(Error('Discord sign-in canceled or expired.')) }
    const timeout = setTimeout(cancel, 120000)
    server.once('error', () => { close(); reject(Error('Could not open the desktop callback. Close other PonoTrading windows and retry.')) })
    server.listen(port, host, () => {
      void shell.openExternal(project + '/auth/v1/authorize?' + params).catch(() => cancel?.())
    })
  })
}

let busy = false
export async function ponoAuth(action: unknown) {
  if (action === 'cancel') { cancel?.(); return {} }
  if (action === 'status') {
    const session = activeAccount()
    const status = { configured, ...(ponoOfficialDistribution ? { required: true } : {}) }
    return session ? { ...status, email: session.email } : status
  }
  if (action === 'offline' && ponoOfficialDistribution) return { error: 'Sign in with Discord to open PonoTrading Desktop.' }
  if (busy) return { error: 'Sign-in is already in progress.' }
  busy = true
  try {
    if (action === 'logout' || action === 'offline') {
      const previous = activeAccount()
      account = undefined
      expired = false
      scopeChanged()
      if (previous) await request('logout?scope=local', {}, previous.access).catch(() => {})
      return {}
    }
    if (action !== 'discord') return { error: 'Only Discord sign-in is supported.' }
    if (!configured) return { error: 'Discord sign-in is not configured in this build. Choose Continue locally.' }
    return await discord()
  } catch (e) {
    return { error: e instanceof Error && /^(Check |Please wait|Discord |Could not open|No verified)/.test(e.message) ? e.message : 'Unable to connect to PonoTrading. Check your connection and retry.' }
  } finally { busy = false }
}
