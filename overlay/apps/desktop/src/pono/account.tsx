import { useEffect, useState, type ReactNode } from 'react'
import { ExternalLink } from '@/lib/external-link'
import mark from './favicon.png'
import { ponoOfficialDistribution } from '../../electron/pono-distribution'

type Result = { error?: string; configured?: boolean; email?: string; required?: boolean }
declare global {
  interface Window {
    ponoAccount?: (action: string) => Promise<Result>
    onPonoAccountChanged?: (callback: () => void) => () => void
  }
}

export function PonoAccount({ children }: { children: ReactNode }) {
  const [entered, enter] = useState(false)
  const [busy, pending] = useState('')
  const [result, update] = useState<Result>({})
  const [configured, setConfigured] = useState(false)
  const auth = window.ponoAccount
  const required = ponoOfficialDistribution || result.required === true
  const secondary = new URLSearchParams(location.search).has('win')
  useEffect(() => {
    let alive = true
    let revision = 0
    async function refresh(show: boolean) {
      if (!auth) return
      const request = ++revision
      try {
        const state = await auth('status')
        if (!alive || request !== revision) return
        setConfigured(state.configured === true)
        update(state)
        if (show) enter(false)
      } catch {
        if (alive && request === revision && ponoOfficialDistribution) update({ error: 'PonoTrading sign-in service unavailable.' })
      }
    }
    function manage(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'u') {
        e.preventDefault()
        void refresh(true)
      }
    }
    function open() { void refresh(true) }
    const unsubscribe = window.onPonoAccountChanged?.(() => {
      // Remove any mounted member workspace before reading the replacement status.
      if (ponoOfficialDistribution) update({})
      void refresh(false)
    })
    void refresh(false)
    window.addEventListener('pono-manage', open)
    window.addEventListener('keydown', manage)
    return () => { alive = false; unsubscribe?.(); window.removeEventListener('keydown', manage); window.removeEventListener('pono-manage', open) }
  }, [auth])
  if (required ? Boolean(result.email) && (entered || secondary) : entered || !auth || secondary) return children
  async function run(action: string) {
    if (!auth || busy) return
    pending(action)
    try {
      const response = await auth(action)
      update(response)
      if (action === 'logout') enter(false)
      if (response.email || (!required && action === 'offline' && !response.error)) enter(true)
    } catch { update({ error: required ? 'PonoTrading sign-in service unavailable.' : 'Account service unavailable. You can still work locally.' }) }
    finally { pending('') }
  }
  return <main className="pono-entry">
    <div className="pono-drag" />
    <section aria-label="PonoTrading account">
      <div className="pono-word"><img src={mark} alt="" />PonoTrading</div>
      <h1>{result.email ? 'Your account' : 'Welcome to PonoTrading'}</h1>
      <p>{result.email || (required ? 'Sign in with Discord to open PonoTrading Desktop.' : configured ? 'Sign in with Discord, or work locally without an account.' : 'Work locally without an account.')}</p>
      {result.email ? <button className="pono-action" disabled={!!busy} onClick={() => void run('logout')}>Sign out</button> : configured && (!required || !secondary) ? <>
        <button className="pono-discord" disabled={!!busy} onClick={() => void run('discord')}>
          <svg viewBox="0 0 24 24" width="19" fill="currentColor" aria-hidden="true"><path d="M20.3 4.6a19 19 0 0 0-4.7-1.5l-.6 1.2a17 17 0 0 0-6 0l-.6-1.2a19 19 0 0 0-4.7 1.5C.7 9.1-.2 13.4.2 17.7a19 19 0 0 0 5.8 3l1.2-2a12 12 0 0 1-1.8-.9l.5-.4a14 14 0 0 0 12.2 0l.5.4a12 12 0 0 1-1.8.9l1.2 2a19 19 0 0 0 5.8-3c.5-5-1-9.4-3.5-13.1ZM8 15.3a2 2.4 0 1 1 0-4.8 2 2.4 0 1 1 0 4.8Zm8 0a2 2.4 0 1 1 0-4.8 2 2.4 0 1 1 0 4.8Z"/></svg>
          {busy === 'discord' ? 'Waiting for Discord…' : 'Continue with Discord'}
        </button>
        {busy === 'discord' && <button onClick={() => void auth?.('cancel')}>Cancel</button>}
      </> : null}
      {required && secondary && !result.email && <p>Sign in from the main PonoTrading window.</p>}
      {required && !secondary && (!auth || (!configured && !result.email)) && <p>Discord sign-in is unavailable in this build.</p>}
      {result.error && <p role="status">{result.error}</p>}
      {(result.email || !required) && <button disabled={!!busy} className="pono-local" onClick={() => result.email ? enter(true) : void run('offline')}>{result.email ? 'Return to workspace' : 'Continue locally'} →</button>}
      <footer>{['Privacy','Terms','Disclaimer'].map(label => <ExternalLink key={label} native href={'https://ponotrading.com/' + label.toLowerCase()}>{label}</ExternalLink>)}</footer>
    </section>
  </main>
}

export function AccountPreferences() {
  const [account, setAccount] = useState<Result>({})
  useEffect(() => { let alive = true; void window.ponoAccount?.('status').then(r => { if (alive) setAccount(r) }).catch(() => {}); return () => { alive = false } }, [])
  const email = account.email || ''
  return <section className="grid gap-4 p-6">
    <h2 className="text-xl">PonoTrading account</h2>
    <p>{email || 'Using a local workspace'}</p>
    <p>Account sign-in lasts for this session. Your AI provider and local chat history are managed separately.</p>
    {(email || account.configured) && <button className="w-fit rounded-md border px-4 py-2" onClick={() => window.dispatchEvent(new Event('pono-manage'))}>
      {email ? 'Manage sign-in' : 'Sign in with Discord'}
    </button>}
    <ExternalLink native href="https://ponotrading.com/privacy">Privacy policy</ExternalLink>
    <ExternalLink native href="https://ponotrading.com/terms">Terms of service</ExternalLink>
  </section>
}
