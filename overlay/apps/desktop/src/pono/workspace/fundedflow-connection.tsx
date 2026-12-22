import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import { useStore } from '@nanostores/react'

import { ExternalLink } from '@/lib/external-link'
import { $activeConnectionId } from '@/store/connections'
import { $activeGatewayProfile } from '@/store/profile'

type View = 'journal' | 'expenses'
type Dates = { from: string; to: string }
type Failure = { ok: false; error: { code: string; message: string; retryAfterSeconds?: number } }
type Reply<T> = { ok: true; result: T } | Failure
type Status = { connected: boolean; expiresAt: string | null; storage: 'memory' }
type JournalRow = { date: string; dayCount: number; realizedPnl: string }
type ExpenseRow = { date: string; amount: string; category: string; businessKey: string }
type Snapshot = {
  source: 'FundedFlow'
  mode: 'owner_read_only'
  from: string
  to: string
  fetchedAt: string
  pagesRead: number
  currency: null
  currencyNote: string
} & ({ view: 'journal'; rows: JournalRow[] } | { view: 'expenses'; rows: ExpenseRow[] })

type FundedFlowBridge = {
  ponoFundedFlowStatus: () => Promise<Reply<Status>>
  ponoFundedFlowConnect: (key: string) => Promise<Reply<Status>>
  ponoFundedFlowRead: (view: View, dates: Dates) => Promise<Reply<Snapshot>>
  ponoFundedFlowDisconnect: () => Promise<Reply<Status>>
}

const disconnected: Status = { connected: false, expiresAt: null, storage: 'memory' }
const keyPage = 'https://ponotrading.com/fundedflow/agent'
const dayMs = 86_400_000
const maxDays = 92
const pageRows = 25

function readBridge(): FundedFlowBridge | null {
  const bridge = window.hermesDesktop as (typeof window.hermesDesktop & Partial<FundedFlowBridge>) | undefined
  return bridge?.ponoFundedFlowStatus &&
    bridge.ponoFundedFlowConnect &&
    bridge.ponoFundedFlowRead &&
    bridge.ponoFundedFlowDisconnect
    ? (bridge as FundedFlowBridge)
    : null
}

function validWindow({ from, to }: Dates): boolean {
  const start = Date.parse(from)
  const end = Date.parse(to)
  const validDate = (day: string, stamp: number) =>
    /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === day

  return validDate(from, start) && validDate(to, end) && end >= start && end - start < maxDays * dayMs
}

const recentDates = (): Dates => {
  const to = Date.now()
  return { from: new Date(to - 6 * dayMs).toISOString().slice(0, 10), to: new Date(to).toISOString().slice(0, 10) }
}

function FundedFlowResults({ snapshot }: { snapshot: Snapshot }) {
  const [page, setPage] = useState(0)
  const start = page * pageRows
  const end = Math.min(start + pageRows, snapshot.rows.length)
  return (
    <section
      className="pono-workbench-results"
      aria-label="FundedFlow read result"
      data-testid="pono-fundedflow-results"
    >
      <p className="pono-workbench-kicker">FundedFlow · read-only snapshot</p>
      <h3>{snapshot.view === 'journal' ? 'Journal calendar' : 'Expense entries'}</h3>
      <p>
        {snapshot.from} to {snapshot.to} (FundedFlow record dates). Retrieved {snapshot.fetchedAt}; this is a retrieval
        time, not a sync guarantee.
      </p>
      <p>{snapshot.currencyNote} Amounts are shown as supplied; no combined total is calculated.</p>
      {snapshot.rows.length === 0 ? (
        <p role="status">No records in this date range.</p>
      ) : (
        <>
          <div className="pono-workbench-table-wrap">
            {snapshot.view === 'journal' ? (
              <table className="pono-workbench-table" aria-label="FundedFlow daily journal records">
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Account-day rows</th>
                    <th scope="col">Realized P&L</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.rows.slice(start, end).map((row, index) => (
                    <tr key={`${row.date}-${start + index}`}>
                      <td>{row.date}</td>
                      <td>{row.dayCount}</td>
                      <td>{row.realizedPnl}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <table className="pono-workbench-table" aria-label="FundedFlow expense entries">
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Category</th>
                    <th scope="col">Business</th>
                    <th scope="col">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.rows.slice(start, end).map((row, index) => (
                    <tr key={`${row.date}-${start + index}`}>
                      <td>{row.date}</td>
                      <td>{row.category}</td>
                      <td>{row.businessKey}</td>
                      <td>{row.amount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div className="pono-workbench-actions">
            <span role="status">
              Showing {start + 1}–{end} of {snapshot.rows.length} records.
            </span>
            <button
              type="button"
              className="pono-workbench-action"
              disabled={page === 0}
              onClick={() => setPage(page - 1)}
            >
              Previous records
            </button>
            <button
              type="button"
              className="pono-workbench-action"
              disabled={end === snapshot.rows.length}
              onClick={() => setPage(page + 1)}
            >
              Next records
            </button>
          </div>
        </>
      )}
    </section>
  )
}

export function FundedFlowConnection() {
  const id = useId()
  const profile = useStore($activeGatewayProfile)
  const connection = useStore($activeConnectionId)
  const owner = JSON.stringify([profile, connection])
  const ownerAtLoad = useRef(owner)
  const [statusOwner, setStatusOwner] = useState(owner)
  const keyField = useRef<HTMLInputElement>(null)
  const operation = useRef(0)
  const bridge = readBridge()
  const [status, setStatus] = useState<Status>(disconnected)
  const [pending, setPending] = useState<'status' | 'connect' | 'read' | 'disconnect' | null>(bridge ? 'status' : null)
  const [view, setView] = useState<View>('journal')
  const [dates, setDates] = useState(recentDates)
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (!bridge) return
    const request = ++operation.current
    const switched = ownerAtLoad.current !== owner
    ownerAtLoad.current = owner

    async function setup() {
      try {
        const reply = await (switched ? bridge!.ponoFundedFlowDisconnect() : bridge!.ponoFundedFlowStatus())
        if (request !== operation.current) return
        setStatus(reply.ok ? reply.result : disconnected)
        setStatusOwner(owner)
        if (switched) {
          setSnapshot(null)
          setNotice('Profile changed. Connect again to read FundedFlow.')
        }
        if (!reply.ok) setError(reply.error.message)
      } catch {
        if (request === operation.current) {
          setStatus(disconnected)
          setStatusOwner(owner)
          setSnapshot(null)
          setError('FundedFlow connection status is unavailable.')
        }
      } finally {
        if (request === operation.current) setPending(null)
      }
    }

    void setup()
    return () => {
      operation.current += 1
    }
  }, [bridge, owner])

  if (!bridge) return null

  function failure(reply: Failure) {
    setError(
      reply.error.retryAfterSeconds
        ? `${reply.error.message} Try again in about ${reply.error.retryAfterSeconds} seconds.`
        : reply.error.message
    )
    if (['not_connected', 'unauthorized', 'forbidden', 'not_allowed'].includes(reply.error.code))
      setStatus(disconnected)
  }

  async function connect() {
    const input = keyField.current
    if (!bridge || !input || pending) return
    if (!input.value.trim()) {
      input.value = ''
      setError('Paste your dedicated FundedFlow read-only key first.')
      input.focus()
      return
    }
    const request = ++operation.current
    setError('')
    setNotice('')
    setSnapshot(null)
    setPending('connect')
    try {
      let replyPromise: Promise<Reply<Status>>
      try {
        replyPromise = bridge.ponoFundedFlowConnect(input.value.trim())
      } finally {
        input.value = ''
      }
      const reply = await replyPromise
      if (request !== operation.current) return
      if (reply.ok) {
        setStatus(reply.result)
      } else {
        failure(reply)
      }
    } catch {
      if (request === operation.current) setError('Could not connect to FundedFlow.')
    } finally {
      if (request === operation.current) setPending(null)
    }
  }

  async function disconnect() {
    if (!bridge) return
    const request = ++operation.current
    setPending('disconnect')
    setStatus(disconnected)
    setSnapshot(null)
    setError('')
    setNotice('')
    if (keyField.current) keyField.current.value = ''
    try {
      const reply = await bridge.ponoFundedFlowDisconnect()
      if (request !== operation.current) return
      if (reply.ok) {
        setNotice('Disconnected. To revoke the key itself, use FundedFlow key settings.')
      } else {
        failure(reply)
      }
    } catch {
      if (request === operation.current)
        setError('Could not confirm the connection was cleared. Close this desktop window to end the session.')
    } finally {
      if (request === operation.current) setPending(null)
    }
  }

  async function read(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!bridge || !status.connected || pending) return
    setError('')
    setNotice('')
    setSnapshot(null)
    if (!validWindow(dates)) {
      setError('Choose a valid date range of at most 92 days, including the first and last days.')
      return
    }
    const request = ++operation.current
    setPending('read')
    try {
      const reply = await bridge.ponoFundedFlowRead(view, dates)
      if (request !== operation.current) return
      if (reply.ok) {
        setSnapshot(reply.result)
      } else {
        failure(reply)
      }
    } catch {
      if (request === operation.current) setError('Could not read FundedFlow records.')
    } finally {
      if (request === operation.current) setPending(null)
    }
  }

  const visible = statusOwner === owner
  const connected = visible && status.connected
  return (
    <div className="pono-workbench-local-stack">
      <section className="pono-workbench-card" aria-labelledby={`${id}-fundedflow`}>
        <p className="pono-workbench-kicker">Optional connection · read only</p>
        <h3 id={`${id}-fundedflow`}>Read your FundedFlow records</h3>
        <p aria-live="polite" data-testid="pono-fundedflow-status">
          {connected ? 'Connected with a verified read-only key' : 'Not connected'}
          {connected && status.expiresAt ? ` · key expires ${status.expiresAt}` : ''}
        </p>
        <p>
          Read journal days or expense entries on demand. Records appear here, not in chat. The key is held only for
          this desktop session, not saved.
        </p>
        {!connected && (
          <>
            <p>
              Create a dedicated key in FundedFlow with only <strong>Read</strong> on and both write opt-ins off. Choose{' '}
              <strong>Show key instead</strong> and paste that key here, never in chat. A short setup code will not
              work.
            </p>
            <ExternalLink native showExternalIcon className="pono-workbench-action" href={keyPage}>
              Open FundedFlow key settings
            </ExternalLink>
            <div className="pono-workbench-form">
              <label htmlFor={`${id}-key`}>
                FundedFlow read-only key
                <input
                  id={`${id}-key`}
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={64}
                  ref={keyField}
                  disabled={Boolean(pending) || !visible}
                  data-context-menu-skip=""
                  onKeyDown={event => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      void connect()
                    }
                  }}
                />
              </label>
              <div className="pono-workbench-actions">
                <button
                  type="button"
                  className="pono-workbench-action pono-workbench-primary"
                  disabled={Boolean(pending) || !visible}
                  onClick={() => void connect()}
                >
                  Connect FundedFlow
                </button>
                {pending === 'connect' && (
                  <button type="button" className="pono-workbench-action" onClick={() => void disconnect()}>
                    Cancel connection
                  </button>
                )}
              </div>
            </div>
          </>
        )}
        {connected && (
          <form className="pono-workbench-form" onSubmit={event => void read(event)}>
            <div className="pono-workbench-fields">
              <label htmlFor={`${id}-view`}>
                FundedFlow view
                <select
                  id={`${id}-view`}
                  value={view}
                  disabled={Boolean(pending)}
                  onChange={event => {
                    setView(event.target.value as View)
                    setSnapshot(null)
                  }}
                >
                  <option value="journal">Journal calendar</option>
                  <option value="expenses">Expenses</option>
                </select>
              </label>
              <label htmlFor={`${id}-from`}>
                From
                <input
                  id={`${id}-from`}
                  type="date"
                  required
                  value={dates.from}
                  disabled={Boolean(pending)}
                  onChange={event => {
                    setDates(current => ({ ...current, from: event.target.value }))
                    setSnapshot(null)
                  }}
                />
              </label>
              <label htmlFor={`${id}-to`}>
                To
                <input
                  id={`${id}-to`}
                  type="date"
                  required
                  value={dates.to}
                  disabled={Boolean(pending)}
                  onChange={event => {
                    setDates(current => ({ ...current, to: event.target.value }))
                    setSnapshot(null)
                  }}
                />
              </label>
            </div>
            <p>Up to 92 calendar days. Dates use FundedFlow's stored record dates.</p>
            <div className="pono-workbench-actions">
              <button
                type="submit"
                className="pono-workbench-action pono-workbench-primary"
                disabled={Boolean(pending)}
              >
                Read records
              </button>
              <button type="button" className="pono-workbench-action" onClick={() => void disconnect()}>
                Disconnect FundedFlow
              </button>
            </div>
          </form>
        )}
        {pending && (
          <p role="status">
            {
              {
                status: 'Checking this window’s connection…',
                connect: 'Verifying the key’s read-only permissions…',
                read: 'Reading the requested record dates…',
                disconnect: 'Clearing the local connection…'
              }[pending]
            }
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
        {error && (
          <p role="alert" className="pono-workbench-error">
            {error}
          </p>
        )}
      </section>
      {connected && snapshot && <FundedFlowResults snapshot={snapshot} />}
    </div>
  )
}
