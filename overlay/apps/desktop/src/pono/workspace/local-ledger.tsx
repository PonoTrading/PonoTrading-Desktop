import { type FormEvent, useId, useState } from 'react'

import { writeClipboardText } from '@/lib/clipboard'

type Kind = 'journal' | 'expenses'
type Failure = { ok: false; error: { code: string; message: string } }
type Selection = { token: string; name: string; format: 'csv' }
type PickResult = { ok: true; selection: Selection } | Failure
type Report = Record<string, unknown>
type LedgerBridge = {
  ponoLedgerPick?: () => Promise<PickResult>
  ponoLedgerExample?: (kind: Kind) => Promise<PickResult>
  ponoLedgerAnalyze?: (request: {
    token: string
    kind: Kind
    currency: string
  }) => Promise<{ ok: true; result: Report } | Failure>
  ponoLedgerCancel?: () => Promise<boolean>
}

const labelFor: Record<Kind, string> = { journal: 'Trade journal', expenses: 'Business expenses' }

function showValue(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : 'Not reported'
}

function LedgerResult({ kind, report }: { kind: Kind; report: Report }) {
  const [notice, setNotice] = useState('')
  const totals = report.totals && typeof report.totals === 'object' ? (report.totals as Report) : {}
  const currency = showValue(report.currency)
  const metrics = [
    ['Records', totals.records, false],
    ...(kind === 'journal'
      ? [
          ['Gross P&L', totals.gross_pnl, true],
          ['Fees', totals.fees, true],
          ['Net P&L', totals.net_pnl, true]
        ]
      : [['Total expenses', totals.expenses, true]])
  ]
  const copy = async () => {
    try {
      await writeClipboardText(JSON.stringify(report, null, 2))
      setNotice('Result copied.')
    } catch {
      setNotice('Clipboard unavailable.')
    }
  }

  return (
    <section
      className="pono-workbench-results"
      data-testid="pono-ledger-results"
      aria-label="Ledger result"
      aria-live="polite"
    >
      <p className="pono-workbench-kicker">Local snapshot</p>
      <h3>
        {labelFor[kind]} · {currency}
      </h3>
      <dl className="pono-workbench-stats">
        {metrics.map(([label, value, money]) => (
          <div key={String(label)}>
            <dt>{String(label)}</dt>
            <dd>
              {money ? `${currency} ` : ''}
              {showValue(value)}
            </dd>
          </div>
        ))}
      </dl>
      <dl className="pono-workbench-details">
        <dt>First record</dt>
        <dd>{showValue(report.first_record_date)}</dd>
        <dt>Last record</dt>
        <dd>{showValue(report.last_record_date)}</dd>
      </dl>
      <p>These totals describe this file only. They are not a complete account, business ledger, or tax report.</p>
      <div className="pono-workbench-actions">
        <button type="button" className="pono-workbench-action" onClick={() => void copy()}>
          Copy ledger JSON
        </button>
        <span className="pono-workbench-feedback" role="status">
          {notice}
        </span>
      </div>
    </section>
  )
}

export function LocalLedger() {
  const bridge = window.hermesDesktop as (typeof window.hermesDesktop & LedgerBridge) | undefined
  const id = useId()
  const [kind, setKind] = useState<Kind>('journal')
  const [currency, setCurrency] = useState('USD')
  const [selection, setSelection] = useState<Selection | null>(null)
  const [report, setReport] = useState<Report | null>(null)
  const [busy, setBusy] = useState<'pick' | 'run' | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  if (!bridge?.ponoLedgerPick || !bridge.ponoLedgerAnalyze) {
    return null
  }

  const reset = () => {
    setReport(null)
    setError('')
    setMessage('')
  }

  const failure = ({ error }: Failure) => {
    if (error.code.toLowerCase() === 'cancelled') {
      setMessage(error.message)
    } else {
      setError(error.message)
    }
  }

  const pick = async () => {
    reset()
    setBusy('pick')
    try {
      const response = await bridge.ponoLedgerPick!()
      if (response.ok) {
        setSelection(response.selection)
      } else {
        failure(response)
      }
    } catch {
      setError('Could not open the local CSV picker.')
    } finally {
      setBusy(null)
    }
  }

  const analyze = async (file: Selection, requestedCurrency: string) => {
    const response = await bridge.ponoLedgerAnalyze!({ token: file.token, kind, currency: requestedCurrency })
    if (response.ok) {
      setReport(response.result)
    } else {
      failure(response)
    }
  }

  const run = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!selection || busy) return

    const selectedCurrency = currency.trim().toUpperCase()
    if (!/^[A-Z]{3}$/.test(selectedCurrency)) {
      setError('Enter one three-letter currency code, such as USD.')
      return
    }
    reset()
    setBusy('run')
    try {
      await analyze(selection, selectedCurrency)
    } catch {
      setError('Could not run the local ledger tool.')
    } finally {
      setBusy(null)
    }
  }

  const sample = async () => {
    if (!bridge.ponoLedgerExample || busy) return

    reset()
    setBusy('run')
    try {
      const response = await bridge.ponoLedgerExample(kind)
      if (!response.ok) {
        failure(response)
        return
      }
      setSelection(response.selection)
      setCurrency('USD')
      await analyze(response.selection, 'USD')
    } catch {
      setError('Could not run the bundled ledger sample.')
    } finally {
      setBusy(null)
    }
  }

  const cancel = async () => {
    try {
      if (await bridge.ponoLedgerCancel?.()) {
        setMessage('Cancellation requested.')
      }
    } catch {
      setMessage('The local tool did not accept cancellation.')
    }
  }

  return (
    <div className="pono-workbench-local-stack">
      <section className="pono-workbench-card" aria-labelledby={`${id}-ledger`}>
        <p className="pono-workbench-kicker">Local · no AI or sign-in</p>
        <h3 id={`${id}-ledger`}>Summarize a journal or expense file</h3>
        <p>
          Use a normalized CSV with one trade or expense per row. Files are read locally; nothing is sent to FundedFlow
          or a model.
        </p>
        <form className="pono-workbench-form" onSubmit={event => void run(event)}>
          <div className="pono-workbench-fields">
            <label htmlFor={`${id}-kind`}>
              Record type
              <select
                id={`${id}-kind`}
                value={kind}
                disabled={Boolean(busy)}
                onChange={event => {
                  setKind(event.target.value as Kind)
                  setSelection(null)
                  reset()
                }}
              >
                <option value="journal">Trade journal</option>
                <option value="expenses">Business expenses</option>
              </select>
            </label>
            <label htmlFor={`${id}-currency`}>
              Currency
              <input
                id={`${id}-currency`}
                maxLength={3}
                required
                value={currency}
                disabled={Boolean(busy)}
                onChange={event => {
                  setCurrency(event.target.value.toUpperCase())
                  reset()
                }}
              />
            </label>
          </div>
          <details>
            <summary>Required CSV columns</summary>
            {kind === 'journal' ? (
              <p>
                <code>id,date,currency,gross_pnl,fees</code>. Use signed pre-fee P&L and positive fees or zero. Do not
                use already-net figures as gross P&L.
              </p>
            ) : (
              <p>
                <code>id,date,currency,category,amount</code>. Use positive costs or zero. Do not include refunds or
                repeat fees already in the journal.
              </p>
            )}
            <p>
              Dates are YYYY-MM-DD. Use one two-decimal currency and unique record IDs. Raw broker CSVs must be mapped
              to these headers first.
            </p>
          </details>
          {selection && (
            <p className="pono-workbench-file">
              File: <strong>{selection.name}</strong>
            </p>
          )}
          <div className="pono-workbench-actions">
            <button
              type="button"
              className="pono-workbench-action"
              disabled={Boolean(busy)}
              onClick={() => void pick()}
            >
              Choose ledger CSV
            </button>
            {bridge.ponoLedgerExample && (
              <button
                type="button"
                className="pono-workbench-action"
                disabled={Boolean(busy)}
                onClick={() => void sample()}
              >
                {kind === 'journal' ? 'Run journal sample' : 'Run expenses sample'}
              </button>
            )}
            <button
              type="submit"
              className="pono-workbench-action pono-workbench-primary"
              disabled={!selection || Boolean(busy)}
            >
              Summarize CSV
            </button>
            {busy === 'run' && bridge.ponoLedgerCancel && (
              <button type="button" className="pono-workbench-action" onClick={() => void cancel()}>
                Cancel summary
              </button>
            )}
          </div>
        </form>
        {(busy || message) && (
          <p role="status">
            {message || (busy === 'pick' ? 'Waiting for file selection…' : 'Computing the totals locally…')}
          </p>
        )}
        {error && (
          <p role="alert" className="pono-workbench-error">
            {error}
          </p>
        )}
      </section>
      {report && <LedgerResult kind={kind} report={report} />}
    </div>
  )
}
