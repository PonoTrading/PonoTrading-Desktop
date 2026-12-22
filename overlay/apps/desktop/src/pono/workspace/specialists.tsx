import { useState } from 'react'
import { Link } from 'react-router'
import { AGENTS_ROUTE } from '@/app/routes'

const templates = [
  ['pono-market-prep', 'Market Research & Prep', 'Plan the session and check market levels.'],
  ['pono-quant', 'Quant & Data Analytics', 'Build a repeatable local market study.'],
  ['pono-trade-journal', 'Trade Journal', 'Review trades, fees and net P/L.'],
  ['pono-prop-risk', 'Prop Firm Accounts & Risk', 'Compare plan rules, limits and payouts.'],
  ['pono-business-ledger', 'Business Ledger', 'Review income, expenses and categories.']
] as const

type Id = (typeof templates)[number][0]
type Bridge = { ponoInstallSpecialist?: (id: Id) => Promise<{ ok: boolean; state: string }> }

export function TradingSpecialists() {
  const bridge = window.hermesDesktop as (typeof window.hermesDesktop & Bridge) | undefined
  const [working, setWorking] = useState<Id | null>(null)
  const [results, setResults] = useState<Partial<Record<Id, string>>>({})
  if (!bridge?.ponoInstallSpecialist) return null

  async function add(id: Id) {
    if (working) return
    setWorking(id)
    try {
      const result = await bridge?.ponoInstallSpecialist?.(id)
      const message = result?.ok && result.state === 'created' ? 'Created. Find it in Agents.'
        : result?.ok && result.state === 'existing' ? 'Already available in Agents. Nothing changed.'
        : result?.ok && result.state === 'created-skills-need-review' ? 'Created. Check bundled skills in Agents before use.'
        : result?.state === 'busy' ? 'Another specialist is being set up. Try again shortly.'
        : 'Setup could not be confirmed. Check Agents before trying again.'
      setResults(old => ({ ...old, [id]: message }))
    } catch {
      setResults(old => ({ ...old, [id]: 'Setup could not be confirmed. Check Agents before trying again.' }))
    } finally {
      setWorking(null)
    }
  }

  return (
    <section className="pono-workbench-card" aria-label="Trading specialists">
      <p className="pono-workbench-kicker">Optional AI help</p>
      <h2>Trading specialists</h2>
      <p>Start with a ready-made local agent. Nothing runs until you open a chat.</p>
      <ul>
        {templates.map(([id, name, description]) => (
          <li key={id}>
            <strong>{name}</strong>
            <p>{description}</p>
            <button type="button" className="pono-workbench-action" disabled={working !== null}
              aria-label={`Set up ${name}`} onClick={() => { void add(id) }}>
              {working === id ? 'Setting up…' : 'Set up'}
            </button>
            {results[id] && <span role="status">{results[id]}</span>}
          </li>
        ))}
      </ul>
      <Link className="pono-workbench-action" to={AGENTS_ROUTE}>Open Agents</Link>
    </section>
  )
}
