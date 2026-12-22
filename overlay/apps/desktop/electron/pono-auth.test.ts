// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Buffer } from 'node:buffer'
import { get } from 'node:http'
import { createHash } from 'node:crypto'
import { readPonoPublic } from './pono-public'

const openExternal = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({ shell: { openExternal } }))
const project = 'https://example.supabase.co'
const key = 'sb_publishable_fixture_only'
const uuid = '12345678-1234-4123-8123-123456789abc'
const anotherUuid = '87654321-4321-4321-8321-cba987654321'
const session = (id: unknown = uuid, email = 'demo@example.invalid', seconds = 300) =>
  Response.json({ user: { id, email }, access_token: 'fixture-token', expires_in: seconds })
const callback = 'http://127.0.0.1:43678/pono/callback'
const jwt = (role: string, ref = 'example') => 'eyJ0eXAiOiJKV1QifQ.' + Buffer.from(JSON.stringify({ role, ref })).toString('base64url') + '.fixture'
function browserGet(url: string) {
  return new Promise<{ status?: number; html: string }>((resolve, reject) => {
    get(url, { agent: false }, res => {
      let html = ''
      res.on('data', chunk => { html += chunk })
      res.on('end', () => resolve({ status: res.statusCode, html }))
    }).on('error', reject)
  })
}
async function configured(origin = project) {
  vi.resetModules()
  vi.stubEnv('PONO_SUPABASE_URL', origin)
  vi.stubEnv('PONO_SUPABASE_PUBLISHABLE_KEY', key)
  return await import('./pono-auth')
}
function mockDiscord() {
  openExternal.mockImplementation(async () => { await browserGet(callback + '?code=mock-discord') })
}
afterEach(() => { vi.doUnmock('./pono-distribution'); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); openExternal.mockReset() })

describe('Pono desktop Discord account', () => {
  it('accepts only publishable configuration and the matching legacy anon role', () => {
    const read = (credential: string, url = project) =>
      readPonoPublic({ PONO_SUPABASE_URL: url, PONO_SUPABASE_PUBLISHABLE_KEY: credential })
    expect(read(key).anon).toBe(key)
    expect(read(jwt('anon')).anon).toBe(jwt('anon'))
    for (const invalid of ['sb_secret_fixture_only', jwt('service_role'), jwt('anon', 'other'), 'not-a-key']) {
      expect(read(invalid)).toEqual({ project: '', anon: '' })
    }
    expect(read(key, 'https://example.supabase.co.attacker.invalid').project).toBe('')
  })
  it('uses Discord in the system browser and returns only verified account identity', async () => {
    const { ponoAuth: auth, getPonoAccountScope } = await configured()
    let callbackResult: Awaited<ReturnType<typeof browserGet>> | undefined
    let authorize: URL | undefined
    const request = vi.fn(async (url: string, options: RequestInit) => {
      expect(url).toBe(project + '/auth/v1/token?grant_type=pkce')
      const body = JSON.parse(String(options.body))
      expect(body.auth_code).toBe('simulated-one-time-code')
      expect(createHash('sha256').update(body.code_verifier).digest('base64url')).toBe(authorize!.searchParams.get('code_challenge'))
      return session()
    })
    vi.stubGlobal('fetch', request)
    openExternal.mockImplementation(async (url: string) => {
      authorize = new URL(url)
      expect(authorize.origin).toBe(project)
      expect(authorize.searchParams.get('provider')).toBe('discord')
      expect(authorize.searchParams.get('redirect_to')).toBe(callback)
      expect((await browserGet(callback + '?unrelated=yes')).status).toBe(400)
      callbackResult = await browserGet(callback + '?code=simulated-one-time-code')
    })
    const result = await auth('discord')
    expect(result).toEqual({ email: 'demo@example.invalid' })
    expect(await auth('status')).toEqual({ ...result, configured: true })
    expect(getPonoAccountScope()).toMatchObject({ signedIn: true, key: /^member-[a-f0-9]{64}$/ })
    expect(request).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(callbackResult?.status).toBe(200))
    expect(callbackResult?.html).toContain('Signed in to PonoTrading')
    expect(callbackResult?.html).not.toContain('fixture-token')
    expect(callbackResult?.html).not.toContain(uuid)
  })
  it('reports an exchange failure without admitting a user', async () => {
    const { ponoAuth: auth, getPonoAccountScope } = await configured()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 400 })))
    let callbackResult: Awaited<ReturnType<typeof browserGet>> | undefined
    openExternal.mockImplementation(async () => { callbackResult = await browserGet(callback + '?code=rejected-fixture') })
    expect(await auth('discord')).toHaveProperty('error')
    expect(await auth('status')).toEqual({ configured: true })
    expect(getPonoAccountScope()).toMatchObject({ signedIn: false, key: 'local-offline' })
    await vi.waitFor(() => expect(callbackResult?.status).toBe(400))
    expect(callbackResult?.html).not.toContain('Signed in to PonoTrading')
  })

  it('rejects mocked callback success that lacks a valid user ID', async () => {
    const { ponoAuth: auth, getPonoAccountScope } = await configured()
    let reply: Awaited<ReturnType<typeof browserGet>> | undefined
    openExternal.mockImplementation(async () => { reply = await browserGet(callback + '?code=bad-id') })
    for (const invalid of [null, 'not-a-uuid', '00000000-0000-0000-0000-000000000000']) {
      reply = undefined
      vi.stubGlobal('fetch', vi.fn(async () => session(invalid)))
      expect(await auth('discord')).toEqual({ error: 'No verified session returned.' })
      expect(await auth('status')).toEqual({ configured: true })
      expect(getPonoAccountScope()).toMatchObject({ signedIn: false, key: 'local-offline' })
      await vi.waitFor(() => expect(reply?.status).toBe(400))
    }
  })

  it('does not support native password, registration or reset actions', async () => {
    const { ponoAuth: auth } = await configured()
    const request = vi.fn()
    vi.stubGlobal('fetch', request)
    for (const action of ['login', 'register', 'reset', 'password', null, {}]) {
      expect(await auth(action)).toEqual({ error: 'Only Discord sign-in is supported.' })
    }
    expect(request).not.toHaveBeenCalled()
    expect(openExternal).not.toHaveBeenCalled()
  })
  it('allows local access in an unconfigured source build', async () => {
    vi.resetModules()
    vi.stubEnv('PONO_SUPABASE_URL', '')
    vi.stubEnv('PONO_SUPABASE_PUBLISHABLE_KEY', '')
    const { ponoAuth: auth } = await import('./pono-auth')
    expect(await auth('status')).toEqual({ configured: false })
    expect(await auth('discord')).toHaveProperty('error')
    expect(await auth('offline')).toEqual({})
    expect(openExternal).not.toHaveBeenCalled()
  })
  it('uses the immutable project user ID and invalidates generations on sign-in, account change and logout', async () => {
    const { ponoAuth: auth, getPonoAccountScope, isPonoAccountScopeCurrent: current } = await configured()
    const offline = getPonoAccountScope()!
    let fixture = { id: uuid, email: 'demo@example.invalid' }
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      url.includes('/logout?') ? new Response(null, { status: 204 }) : session(fixture.id, fixture.email)))
    mockDiscord()
    expect(await auth('discord')).toHaveProperty('email')
    const first = getPonoAccountScope()!
    expect(current(first)).toBe(true)
    expect(current(offline)).toBe(false)
    fixture = { id: uuid.toUpperCase(), email: 'changed@example.invalid' }
    mockDiscord()
    expect(await auth('discord')).toHaveProperty('email')
    const renewed = getPonoAccountScope()!
    expect(renewed.key).toBe(first.key)
    expect(current(first)).toBe(false)
    fixture = { ...fixture, id: anotherUuid }
    mockDiscord()
    expect(await auth('discord')).toHaveProperty('email')
    const other = getPonoAccountScope()!
    expect(other.key).not.toBe(first.key)
    expect(current(renewed)).toBe(false)
    expect(await auth('logout')).toEqual({})
    expect(current(other)).toBe(false)
    expect(current(offline)).toBe(false)
    expect(getPonoAccountScope()!.key).toBe(offline.key)
  })

  it('separates identical user IDs across projects', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => session()))
    const left = await configured()
    mockDiscord()
    expect(await left.ponoAuth('discord')).toHaveProperty('email')
    const right = await configured('https://another.supabase.co')
    mockDiscord()
    expect(await right.ponoAuth('discord')).toHaveProperty('email')
    expect(left.getPonoAccountScope()!.key).not.toBe(right.getPonoAccountScope()!.key)
  })

  it('notifies on expiry without waiting for another IPC request', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    vi.setSystemTime(new Date(1000))
    const { ponoAuth: auth, getPonoAccountScope, onPonoAccountScopeChanged } = await configured()
    const notify = vi.fn()
    const unsubscribe = onPonoAccountScopeChanged(notify)
    vi.stubGlobal('fetch', vi.fn(async () => session(uuid, 'demo@example.invalid', 1)))
    mockDiscord()
    expect(await auth('discord')).toHaveProperty('email')
    expect(notify).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(notify).toHaveBeenCalledTimes(2)
    expect(getPonoAccountScope()).toBeNull()
    unsubscribe()
  })

  it('blocks account work on expiry until explicit offline choice', async () => {
    const { ponoAuth: auth, getPonoAccountScope, isPonoAccountScopeCurrent: current } = await configured()
    const notify = vi.fn()
    const unsubscribe = (await import('./pono-auth')).onPonoAccountScopeChanged(notify)
    const now = vi.spyOn(Date, 'now').mockReturnValue(1000)
    const fetchMock = vi.fn(async () => session(uuid, 'demo@example.invalid', 1))
    vi.stubGlobal('fetch', fetchMock)
    mockDiscord()
    expect(await auth('discord')).toHaveProperty('email')
    const member = getPonoAccountScope()!
    now.mockReturnValue(2000)
    expect(getPonoAccountScope()).toBeNull()
    expect(current(member)).toBe(false)
    expect(await auth('status')).toEqual({ configured: true })
    expect(await auth('offline')).toEqual({})
    expect(getPonoAccountScope()).toMatchObject({ signedIn: false, key: 'local-offline' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledTimes(3)
    unsubscribe()
    await auth('offline')
    expect(notify).toHaveBeenCalledTimes(3)
  })
})

describe('official distribution', () => {
  async function official(configured: boolean) {
    vi.resetModules()
    vi.doMock('./pono-distribution', () => ({
      ponoOfficialDistribution: true,
      officialPonoProject: configured ? project : '',
      officialPonoPublishableKey: configured ? key : ''
    }))
    vi.stubEnv('PONO_SUPABASE_URL', 'https://other.supabase.co')
    vi.stubEnv('PONO_SUPABASE_PUBLISHABLE_KEY', key)
    return await import('./pono-auth')
  }

  it('fails closed with broken build config even if a developer project is in the environment', async () => {
    const { ponoAuth, getPonoAccountScope } = await official(false)
    expect(await ponoAuth('status')).toEqual({ required: true, configured: false })
    expect(await ponoAuth('discord')).toHaveProperty('error')
    expect(await ponoAuth('offline')).toHaveProperty('error')
    expect(getPonoAccountScope()).toBeNull()
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('opens only after official Discord exchange and locks again on sign-out or expiry', async () => {
    const { ponoAuth, getPonoAccountScope } = await official(true)
    const now = vi.spyOn(Date, 'now').mockReturnValue(1000)
    mockDiscord()
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      expect(new URL(url).origin).toBe(project)
      return url.includes('/logout') ? new Response(null, { status: 204 }) : session(uuid, 'demo@example.invalid', 1)
    }))
    expect(await ponoAuth('status')).toEqual({ required: true, configured: true })
    expect(getPonoAccountScope()).toBeNull()
    expect(await ponoAuth('offline')).toHaveProperty('error')
    expect(await ponoAuth('discord')).toEqual({ email: 'demo@example.invalid' })
    expect(await ponoAuth('offline')).toHaveProperty('error')
    expect(getPonoAccountScope()?.signedIn).toBe(true)
    await ponoAuth('logout')
    expect(getPonoAccountScope()).toBeNull()
    await ponoAuth('discord')
    now.mockReturnValue(2000)
    expect(getPonoAccountScope()).toBeNull()
    expect(await ponoAuth('status')).toEqual({ required: true, configured: true })
  })
})
