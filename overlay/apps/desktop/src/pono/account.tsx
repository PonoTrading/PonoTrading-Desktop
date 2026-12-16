import { useEffect, useState, type ReactNode, type FormEvent } from 'react'
import { ExternalLink } from '@/lib/external-link'
import mark from './favicon.png'

type Result = { error?: string; notice?: string; email?: string }
declare global {
  interface Window {
    ponoAccount?: (action: string, email?: string, password?: string, name?: string) => Promise<Result>
  }
}

export function PonoAccount({ children }: { children: ReactNode }) {
  const [entered, enter] = useState(false)
  const [register, setRegister] = useState(false)
  const [busy, pending] = useState('')
  const [result, update] = useState<Result>({})
  const auth = window.ponoAccount
  useEffect(() => {
    function manage(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'u') {
        e.preventDefault()
        if (auth) void auth('status').then(r => { update(r); enter(false) })
      }
    }
    function open() {
      if (auth) void auth('status').then(r => { update(r); enter(false) })
    }
    window.addEventListener('pono-manage', open)
    window.addEventListener('keydown', manage)
    return () => { window.removeEventListener('keydown', manage); window.removeEventListener('pono-manage', open) }
  }, [auth])
  if (entered || !auth || new URLSearchParams(location.search).has('win')) return children
  async function run(action: string, form?: FormData) {
    if (!auth || busy) return
    pending(action)
    try {
      const response = await auth(action, String(form?.get('email') || '').trim(), String(form?.get('password') || ''), String(form?.get('name') || ''))
      update(response)
      if (response.email) enter(true)
      if (response.notice) setRegister(false)
    } catch { update({ error: 'Account service unavailable. You can still work locally.' }) }
    finally { pending('') }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    void run(register ? 'register' : 'login', new FormData(e.currentTarget))
  }
  return <main className="pono-entry">
    <div className="pono-drag" />
    <section aria-label="PonoTrading account">
      <div className="pono-word"><img src={mark} alt="" />PonoTrading</div>
      <h1>{result.email ? 'Your account' : register ? 'Create your account' : 'Welcome back'}</h1>
      <p>{result.email || (register ? 'One account for the website and desktop.' : 'Sign in to your trading workspace.')}</p>
      {result.email ? <button className="pono-action" disabled={!!busy} onClick={() => void run('logout')}>Sign out</button> : <>
        <button className="pono-discord" disabled={!!busy} onClick={() => void run('discord')}>
          <svg viewBox="0 0 24 24" width="19" fill="currentColor" aria-hidden="true"><path d="M20.3 4.6a19 19 0 0 0-4.7-1.5l-.6 1.2a17 17 0 0 0-6 0l-.6-1.2a19 19 0 0 0-4.7 1.5C.7 9.1-.2 13.4.2 17.7a19 19 0 0 0 5.8 3l1.2-2a12 12 0 0 1-1.8-.9l.5-.4a14 14 0 0 0 12.2 0l.5.4a12 12 0 0 1-1.8.9l1.2 2a19 19 0 0 0 5.8-3c.5-5-1-9.4-3.5-13.1ZM8 15.3a2 2.4 0 1 1 0-4.8 2 2.4 0 1 1 0 4.8Zm8 0a2 2.4 0 1 1 0-4.8 2 2.4 0 1 1 0 4.8Z"/></svg>
          {busy === 'discord' ? 'Waiting for Discord…' : 'Continue with Discord'}
        </button>
        {busy === 'discord' && <button onClick={() => void auth('cancel')}>Cancel</button>}
        <div className="pono-or">or use email</div>
        <form onSubmit={submit}>
          {register && <label>Display name<input required name="name" autoComplete="nickname" maxLength={60} /></label>}
          <label>Email<input type="email" required name="email" autoComplete="email" placeholder="you@example.com" /></label>
          <label>Password<input type="password" required name="password" minLength={register ? 8 : 1} autoComplete={register ? 'new-password' : 'current-password'} placeholder={register ? 'At least 8 characters' : 'Enter your password'} /></label>
          <button disabled={!!busy} className="pono-action">{busy && busy !== 'discord' ? 'Please wait…' : register ? 'Create account' : 'Sign in'}</button>
        </form>
        {(result.error || result.notice) && <p role="status">{result.error || result.notice}</p>}
        <button disabled={!!busy} onClick={() => { setRegister(!register); update({}) }}>{register ? 'Already registered? Sign in' : 'Create a free account'}</button>
      </>}
      <button disabled={!!busy} className="pono-local" onClick={() => enter(true)}>{result.email ? 'Return to workspace' : 'Continue locally'} →</button>
      <footer>{['Privacy','Terms','Disclaimer'].map(label => <ExternalLink key={label} native href={'https://ponotrading.com/' + label.toLowerCase()}>{label}</ExternalLink>)}</footer>
    </section>
  </main>
}

export function AccountPreferences() {
  const [email, setEmail] = useState('')
  useEffect(() => { void window.ponoAccount?.('status').then(r => setEmail(r.email || '')) }, [])
  return <section className="grid gap-4 p-6">
    <h2 className="text-xl">PonoTrading account</h2>
    <p>{email || 'Using a local workspace'}</p>
    <p>Account sign-in lasts for this session. Your AI provider and local chat history are managed separately.</p>
    <button className="w-fit rounded-md border px-4 py-2" onClick={() => window.dispatchEvent(new Event('pono-manage'))}>
      {email ? 'Manage sign-in' : 'Sign in or register'}
    </button>
    <ExternalLink native href="https://ponotrading.com/privacy">Privacy policy</ExternalLink>
    <ExternalLink native href="https://ponotrading.com/terms">Terms of service</ExternalLink>
  </section>
}
