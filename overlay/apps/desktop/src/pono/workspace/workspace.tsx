import './workspace.css'

import { type ReactNode, useState } from 'react'
import { Link, useSearchParams } from 'react-router'

import { AGENTS_ROUTE, CAPABILITIES_ROUTE, CONNECTIONS_ROUTE, PROFILES_ROUTE } from '@/app/routes'
import { writeClipboardText } from '@/lib/clipboard'
import { ExternalLink } from '@/lib/external-link'
import { Activity, BarChart3, Book, NotebookTabs, Plug } from '@/lib/icons'
import { usePortalShell } from '@/store/shell-variant'

import { ConnectorSetupPanel } from './connector-setup-panel'
import { FundedFlowConnection } from './fundedflow-connection'
import { LedgerAnalytics } from './ledger-analytics'
import { JournalStore } from './journal-store'
import { LocalLedger } from './local-ledger'
import { NativeNotebook } from './native-notebook'
import { SessionDateChart } from './session-date-chart'
import { PriceChart } from './price-chart'
import { PriceHistory } from './price-history'
import { PropAccounts } from './prop-accounts'
import { TRADING_WORKSPACE_ROUTE } from './routes'
import { MarketStructurePanel } from './market-structure-panel'
import { SessionStudyPanel } from './session-study-panel'
import { CrossSeriesPanel } from './cross-series-panel'
import { TradingSpecialists } from './specialists'

const sections = [
  {
    id: 'markets',
    label: 'Markets',
    icon: BarChart3,
    summary: 'Open your market dashboard, session prep and data connections.'
  },
  {
    id: 'price-history',
    label: 'Price history',
    icon: Activity,
    summary: 'Chart your own files, check data gaps and study price levels.'
  },
  {
    id: 'research',
    label: 'Research',
    icon: NotebookTabs,
    summary: 'Set up repeatable local studies in Python and Jupyter.'
  },
  {
    id: 'journal',
    label: 'Journal & ledger',
    icon: Book,
    summary: 'Keep a trade journal and track business income and expenses on this computer.'
  }
] as const

type Section = (typeof sections)[number]['id']
const sectionHref = (id?: Section) => (id ? `${TRADING_WORKSPACE_ROUTE}?tab=${id}` : TRADING_WORKSPACE_ROUTE)
const chartHref = `${sectionHref('price-history')}&view=chart`

const marketCurrents = 'https://ponotrading.com/market-currents/app'
const marketPrep = 'https://ponotrading.com/blog/rth-market-prep'
const fundedFlow = 'https://ponotrading.com/fundedflow-prop-firm-tracker'
const repoDocs = 'https://github.com/PonoTrading/PonoTrading-Desktop'

function WebAction({ href, children }: { href: string; children: ReactNode }) {
  return (
    <ExternalLink className="pono-workbench-action" href={href} native showExternalIcon>
      {children}
    </ExternalLink>
  )
}

function CopyCommand({ command, label }: { command: string; label: string }) {
  const [feedback, setFeedback] = useState('')
  const copy = async () => {
    try {
      await writeClipboardText(command)
      setFeedback('Copied.')
    } catch {
      setFeedback('Copy unavailable. Select the command text and copy it manually.')
    }
  }

  return (
    <div className="pono-workbench-command">
      <code>{command}</code>
      <button className="pono-workbench-action" type="button" onClick={() => void copy()} aria-label={`Copy ${label}`}>
        Copy
      </button>
      <span className="pono-workbench-feedback" role="status">
        {feedback}
      </span>
    </div>
  )
}

function Card({ status, title, children }: { status: string; title: string; children: ReactNode }) {
  return (
    <section className="pono-workbench-card">
      <p className="pono-workbench-kicker">{status}</p>
      <h3>{title}</h3>
      {children}
    </section>
  )
}

export default function TradingWorkspace() {
  const [params] = useSearchParams()
  const portal = usePortalShell()
  const priceTool = params.get('view') === 'session-dates' ? 'dates' : params.get('view') === 'chart' ? 'chart' : 'check'
  const propView = params.get('view') === 'prop-accounts'
  const analyticsView = params.get('view') === 'analytics'
  const propHref = `${sectionHref('journal')}&view=prop-accounts`
  const active = sections.find((section) => section.id === params.get('tab'))
  const agentsHref = portal ? PROFILES_ROUTE : AGENTS_ROUTE
  const connectionsHref = `${portal ? CONNECTIONS_ROUTE : CAPABILITIES_ROUTE}?tab=connectors`

  return (
    <div className="pono-workbench" aria-labelledby="pono-workbench-title" data-testid="pono-trading-workspace">
      <div className="pono-workbench-inner">
        <header className={active ? 'pono-workbench-hero pono-workbench-hero-compact' : 'pono-workbench-hero'}>
          <p className="pono-workbench-kicker">PonoTrading Desktop</p>
          <h1 id="pono-workbench-title">Trading workspace</h1>
          {!active && <p>Follow the session, study your price history, and keep the business side of trading in order.</p>}
        </header>

        <nav aria-label="Trading sections" className="pono-workbench-sections">
          <Link to={sectionHref()} aria-current={!active ? 'page' : undefined}>
            Overview
          </Link>
          {sections.map((section) => (
            <Link
              key={section.id}
              to={sectionHref(section.id)}
              aria-current={active?.id === section.id ? 'page' : undefined}
            >
              {section.label}
            </Link>
          ))}
        </nav>

        {!active && (
          <div className="pono-workbench-overview">
            <section className="pono-workbench-feature" aria-labelledby="pono-workbench-start">
              <div>
                <p className="pono-workbench-kicker">Native tools · No AI required</p>
                <h2 id="pono-workbench-start">Start with a chart or record a trade</h2>
                <p>
                  Open a local chart file or try the fictional sample. Keep trades, business income and expenses on
                  this computer.
                </p>
              </div>
              <nav className="pono-workbench-actions" aria-label="Trading shortcuts">
                <Link className="pono-workbench-action pono-workbench-primary" to={chartHref}>Open chart</Link>
                <Link className="pono-workbench-action" to={sectionHref('journal')}>Open trade journal</Link>
                <Link className="pono-workbench-action" to={sectionHref('price-history')}>Open price history</Link>
              </nav>
            </section>
            <div className="pono-workbench-grid">
              {sections.map(({ id, icon: Icon, label, summary }) => (
                <Link className="pono-workbench-destination" key={id} to={sectionHref(id)}>
                  <Icon aria-hidden size={21} />
                  <span>
                    <strong>{label}</strong>
                    <span>{summary}</span>
                  </span>
                </Link>
              ))}
            </div>
            <nav className="pono-workbench-utility" aria-label="Optional setup shortcuts">
              <Link className="pono-workbench-action" to={connectionsHref}>
                <Plug size={16} aria-hidden /> Manage connections
              </Link>
              <Link className="pono-workbench-action" to={agentsHref}>Browse agents</Link>
              <Link className="pono-workbench-action" to={sectionHref('research')}>Trading specialist setup</Link>
              <p>Tools above run without a model. Connect your own services or choose an agent when you need one.</p>
            </nav>
          </div>
        )}

        {active && (
          <section aria-label={active.label} className="pono-workbench-page">
            <h2>{active.label}</h2>
            <p>{active.summary}</p>
            {active.id === 'markets' && (
              <>
                <div className="pono-workbench-grid">
                  <Card title="Market Currents" status="Opens in browser">
                    <p>
                      Follow the live session, news, squawk and calendar on PonoTrading. Site sign-in and linked Discord
                      access may be required.
                    </p>
                    <WebAction href={marketCurrents}>Open Market Currents</WebAction>
                  </Card>
                  <Card title="RTH Market Prep" status="Opens in browser">
                    <p>Read the latest session prep for ES and NQ before you mark your chart.</p>
                    <WebAction href={marketPrep}>Read market prep</WebAction>
                  </Card>
                  <Card title="Data connections" status="Optional setup">
                    <p>
                      Discover broker and market data integrations. Choose your services and approve their permissions.
                    </p>
                    <Link className="pono-workbench-action" to={connectionsHref}>
                      <Plug size={16} aria-hidden /> Manage connections
                    </Link>
                  </Card>
                </div>
                <ConnectorSetupPanel />
              </>
            )}
            {active.id === 'price-history' && (
              <>
                <nav className="pono-workbench-actions pono-chart-tabs" aria-label="Price history tools">
                  <Link
                    className="pono-workbench-action"
                    to={sectionHref('price-history')}
                    aria-current={priceTool === 'check' ? 'page' : undefined}
                  >
                    Check a file
                  </Link>
                  <Link
                    className="pono-workbench-action"
                    to={chartHref}
                    aria-current={priceTool === 'chart' ? 'page' : undefined}
                  >
                    Chart
                  </Link>
                  <Link className="pono-workbench-action" to={sectionHref('price-history')+'&view=session-dates'} aria-current={priceTool==='dates'?'page':undefined}>Daily / weekly / monthly</Link>
                </nav>
                {priceTool === 'dates' ? <SessionDateChart /> : priceTool === 'chart' ? <PriceChart /> : <PriceHistory />}
              </>
            )}
            {active.id === 'research' && (
              <>
                <div className="pono-workbench-grid">
                  <Card title="Python and Jupyter" status="Local research">
                    <NativeNotebook />
                    <details className="pono-workbench-cli">
                      <summary>Optional terminal setup</summary>
                      <p>
                        Create a new starter folder from the assembled desktop root with Python 3.11 or newer. Use the
                        generated setup instructions if you want a Jupyter environment.
                      </p>
                      <CopyCommand
                        label="notebook starter command"
                        command="python skills/finance/pono-notebooks/scripts/workbench.py create market-study"
                      />
                    </details>
                  </Card>
                  <Card title="Start with verified data" status="Local · in app">
                    <p>
                      Check timestamps, source, missing bars and duplicate records before comparing sessions. Copy the
                      result as JSON for your research notes.
                    </p>
                    <Link className="pono-workbench-action" to={sectionHref('price-history')}>
                      Check a price file
                    </Link>
                  </Card>
                </div>
                <SessionStudyPanel />
                <MarketStructurePanel />
                <CrossSeriesPanel />
                <TradingSpecialists />
              </>
            )}
            {active.id === 'journal' && (
              <>
                <nav className="pono-workbench-actions pono-journal-tabs" aria-label="Journal tools">
                  <Link className="pono-workbench-action" to={sectionHref('journal')}
                    aria-current={!propView && !analyticsView ? 'page' : undefined}>Journal &amp; ledger</Link>
                  <Link className="pono-workbench-action" to={propHref}
                    aria-current={propView ? 'page' : undefined}>Prop accounts</Link>
                  <Link className="pono-workbench-action" to={`${sectionHref('journal')}&view=analytics`}
                    aria-current={analyticsView ? 'page' : undefined}>Analytics</Link>
                </nav>
                {propView ? <PropAccounts /> : analyticsView ? <LedgerAnalytics /> : (
                  <>
                    <p>Local entries do not sync online or go to a model automatically.</p>
                    <JournalStore />
                    <LocalLedger />
                    <details className="pono-workbench-cli">
                      <summary>Optional: online FundedFlow and legacy read-only snapshots</summary>
                      <p>The online tools are separate. They do not change or sync your local entries.</p>
                      <FundedFlowConnection />
                      <WebAction href={fundedFlow}>Open FundedFlow in browser</WebAction>
                    </details>
                    <div className="pono-workbench-grid">
                      <Card title="Reconcile your CSVs" status="Local · terminal">
                        <p>
                          Summarize normalized CSV exports without sending your records to a model. Try these synthetic
                          examples from the assembled desktop root with Python 3.11 or newer.
                        </p>
                        <p>
                          <strong>Trade journal</strong> · expected net: $52.85
                        </p>
                        <CopyCommand
                          label="journal sample command"
                          command="python skills/finance/pono-ledger/scripts/ledger.py journal skills/finance/pono-ledger/examples/journal.csv --currency USD"
                        />
                        <p>
                          <strong>Business expenses</strong> · expected total: $39.89
                        </p>
                        <CopyCommand
                          label="expenses sample command"
                          command="python skills/finance/pono-ledger/scripts/ledger.py expenses skills/finance/pono-ledger/examples/expenses.csv --currency USD"
                        />
                      </Card>
                    </div>
                  </>
                )}
              </>
            )}
          </section>
        )}

        <footer className="pono-workbench-footer">
          <WebAction href={repoDocs}>Desktop docs</WebAction>
        </footer>
      </div>
    </div>
  )
}
