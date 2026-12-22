import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { useStore } from '@nanostores/react'

import { $activeConnectionId } from '@/store/connections'
import { $activeGatewayProfile } from '@/store/profile'

type Kind = 'journal' | 'expenses' | 'income'
type Mode = 'local' | 'member'
type StoreScope = { available: boolean; signedIn: boolean; mode: Mode; memberAvailable: boolean; generation: number }
type Body = Record<string, string>
type RecordRow = { id: string; revision: number; [field: string]: string | number | object | undefined }
type Totals = Record<string, { count: number; gross_pnl?: string; fees?: string; net_pnl?: string; amount?: string }>
type Listing = { records: RecordRow[]; total: number; totals_by_currency: Totals }
type ImportCounts = { imported: number; duplicates: number; total: number }
type ImportPreview = ImportCounts & { preview: true; token?: string; unmapped?: number; sample?: Body[] }
type NT8 = { namespace: string; zone: string; time_format: string; currency: string; profit_basis: string; fees: string }
type Reply<T = unknown> = { ok: true; result: T } | { ok: false; error: { code: string; message: string } }
type ScopedKind = { kind: Kind; scopeGeneration?: number }
type StoreBridge = {
  ponoStoreList(input: ScopedKind & { limit: number; offset: number }): Promise<Reply<Listing>>
  ponoStoreCreate(input: ScopedKind & { record: Body }): Promise<Reply>
  ponoStoreUpdate(input: ScopedKind & { id: string; revision: number; record: Body }): Promise<Reply>
  ponoStoreDelete(input: ScopedKind & { id: string; revision: number }): Promise<Reply>
  ponoStoreImport(input: ScopedKind & { nt8?: NT8 }): Promise<Reply<ImportPreview>>
  ponoStoreConfirmImport(input: ScopedKind & { token: string }): Promise<Reply<ImportCounts>>
  ponoStoreScope?(): Promise<StoreScope>
  ponoStoreSelectScope?(mode: Mode): Promise<StoreScope>
  onPonoStoreScopeChanged?(listener: () => void): () => void
  ponoStoreExport(input: ScopedKind): Promise<Reply<{ exported: number }>>
}

const actionClass = 'pono-workbench-action'
const pageSize = 25

function getBridge(): StoreBridge | null {
  const b = window.hermesDesktop as (typeof window.hermesDesktop & Partial<StoreBridge>) | undefined
  return b?.ponoStoreList &&
    b.ponoStoreCreate &&
    b.ponoStoreUpdate &&
    b.ponoStoreDelete &&
    b.ponoStoreImport &&
    b.ponoStoreConfirmImport &&
    b.ponoStoreExport
    ? (b as StoreBridge)
    : null
}

function RecordForm({
  kind,
  row,
  busy,
  cancel,
  save
}: {
  kind: Kind
  row?: RecordRow
  busy: boolean
  cancel(): void
  save(record: Body): void
}) {
  const field = (
    label: string,
    name: string,
    defaultValue = '',
    options?: { type?: string; placeholder?: string; required?: boolean }
  ) => (
    <label>
      {label}
      <input
        name={name}
        defaultValue={typeof row?.[name] === 'string' ? row[name] : defaultValue}
        required
        {...options}
      />
    </label>
  )
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const result = Object.fromEntries(
      Array.from(new FormData(event.currentTarget), ([key, v]) => [key, String(v).trim()])
    )
    result.currency = result.currency.toUpperCase()
    for (const [key, value] of Object.entries(result)) {
      if (!value && ['notes', 'account', 'entry_timestamp', 'entry_price', 'exit_price'].includes(key))
        delete result[key]
    }
    save(result)
  }
  return (
    <form
      className="pono-workbench-store-form pono-workbench-form"
      aria-label={row ? 'Edit entry' : 'Add entry'}
      onSubmit={submit}
    >
      <div className="pono-workbench-fields">
        {kind === 'journal' ? (
          <>
            {field('Close time (include offset)', 'timestamp', new Date().toISOString().replace(/\.\d+Z$/, 'Z'), {
              placeholder: '2026-12-22T09:30:00-05:00'
            })}
            {field('Symbol', 'symbol', '', { placeholder: 'e.g. MNQ' })}
            <label>
              Side
              <select name="side" defaultValue={row?.side === 'short' ? 'short' : 'long'}>
                <option value="long">Long</option>
                <option value="short">Short</option>
              </select>
            </label>
            {field('Quantity', 'quantity', '1')}
            {field('Gross P&L', 'gross_pnl', '', { placeholder: 'e.g. -18.50' })}
            {field('Fees', 'fees', '0')}
            {field('Account (optional)', 'account', '', { required: false })}
            {field('Entry time (optional)', 'entry_timestamp', '', {
              required: false,
              placeholder: '2026-12-22T09:30:00-05:00'
            })}
            {field('Entry price (optional)', 'entry_price', '', { required: false })}
            {field('Exit price (optional)', 'exit_price', '', { required: false })}
          </>
        ) : (
          <>
            {field('Date', 'date', '', { type: 'date' })}
            {field('Description', 'description')}
            {field('Category', 'category', '', { placeholder: 'e.g. Market data' })}
            {field('Amount', 'amount', '', { placeholder: 'e.g. 15.00' })}
          </>
        )}
        {field('Currency code', 'currency', 'USD', { placeholder: 'e.g. USD' })}
        <label>
          Notes (optional)
          <textarea name="notes" defaultValue={typeof row?.notes === 'string' ? row.notes : ''} rows={2} />
        </label>
      </div>
      <div className="pono-workbench-actions">
        <button className={`${actionClass} pono-workbench-primary`} disabled={busy} type="submit">
          Save entry
        </button>
        <button className={actionClass} disabled={busy} type="button" onClick={cancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}

const textField = (row: RecordRow, key: string) => (typeof row[key] === 'string' ? row[key] : '')

function NinjaTraderImport({ locked, pick }: { locked: boolean; pick: (options: NT8) => void }) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const field = (key: string) => String(data.get(key) ?? '').trim()
    pick({ namespace: field('namespace'), zone: field('zone'), time_format: field('time_format'),
      currency: field('currency').toUpperCase(), profit_basis: field('profit_basis'), fees: field('fees') })
  }
  return (
    <form className="pono-workbench-store-form" onSubmit={submit}>
      <p>Use Trade Performance → Trades, not Executions or Orders. Set the report mode to Currency.
        Use English-US number formatting.</p>
      <div className="pono-workbench-store-grid">
        <label>Stable connection label <input name="namespace" maxLength={80} placeholder="e.g. nt8-live" required disabled={locked} /></label>
        <label>Export time zone <input name="zone" placeholder="e.g. America/New_York" maxLength={80} required disabled={locked} /></label>
        <label>Export time layout <select name="time_format" required disabled={locked} defaultValue="">
          <option value="" disabled>Choose layout</option><option value="us-12h">US date, 12-hour time</option>
          <option value="us-24h">US date, 24-hour time</option><option value="iso">ISO date and time</option>
        </select></label>
        <label>Report currency <input name="currency" maxLength={3} placeholder="e.g. USD" required disabled={locked} /></label>
        <label>Profit column <select name="profit_basis" required disabled={locked} defaultValue="">
          <option value="" disabled>Confirm from report</option><option value="gross">Before fees</option>
          <option value="net">After all selected fees</option>
        </select></label>
        <label>Fees in export <select name="fees" required disabled={locked} defaultValue="">
          <option value="" disabled>Confirm from report</option><option value="itemized">Commission plus four fee columns</option>
          <option value="commission-only">Commission only; no separate fees</option>
        </select></label>
      </div>
      <button className={actionClass} disabled={locked} type="submit">Choose NinjaTrader CSV</button>
    </form>
  )
}

function LocalEntries({
  kind,
  bridge,
  reviewingScope,
  scopeGeneration
}: {
  kind: Kind
  bridge: StoreBridge
  reviewingScope: boolean
  scopeGeneration?: number
}) {
  const [listing, setListing] = useState<Listing | null>(null)
  const [offset, setOffset] = useState(0)
  const [reload, setReload] = useState(0)
  const [editor, setEditor] = useState<'new' | RecordRow | null>(null)
  const [remove, setRemove] = useState<RecordRow | null>(null)
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const confirmation = useRef<HTMLDivElement>(null)
  const inFlight = useRef(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  useEffect(() => {
    if (remove || preview) confirmation.current?.focus()
  }, [remove, preview])
  useEffect(() => {
    let current = true
    setLoading(true)
    void bridge
      .ponoStoreList({ kind, ...(scopeGeneration === undefined ? {} : { scopeGeneration }), limit: pageSize, offset })
      .then((reply) => {
        if (!current) return
        if (reply.ok) {
          if (offset && offset >= reply.result.total) setOffset(Math.max(0, offset - pageSize))
          setListing(reply.result)
        } else {
          setListing(null)
          setError(reply.error.message)
        }
      })
      .catch(() => {
        if (current) {
          setListing(null)
          setError('Could not load your local records.')
        }
      })
      .finally(() => {
        if (current) setLoading(false)
      })
    return () => {
      current = false
    }
  }, [bridge, kind, offset, reload, scopeGeneration])

  const scopeArgs = scopeGeneration === undefined ? { kind } : { kind, scopeGeneration }
  const run = async <T,>(operation: () => Promise<Reply<T>>, success: (value: T) => string, refresh = true) => {
    if (inFlight.current || reviewingScope) return
    inFlight.current = true
    setBusy(true)
    setNotice('')
    setError('')
    try {
      const reply = await operation()
      if (!alive.current) return
      if (!reply.ok) {
        if (reply.error.code !== 'cancelled') setError(reply.error.message)
        return
      }
      setNotice(success(reply.result))
      if (refresh) {
        setEditor(null)
        setRemove(null)
        setReload((n) => n + 1)
      }
    } catch {
      if (alive.current) setError('Could not complete this local operation.')
    } finally {
      inFlight.current = false
      if (alive.current) setBusy(false)
    }
  }

  const journal = kind === 'journal'
  const title = journal ? 'Trade journal' : kind === 'income' ? 'Business income' : 'Business expenses'
  const date = (row: RecordRow) => textField(row, journal ? 'timestamp' : 'date')
  const name = (row: RecordRow) => textField(row, journal ? 'symbol' : 'description')
  const locked = busy || loading || reviewingScope
  const editing = Boolean(editor || remove || preview)
  let table: ReactNode = null
  if (listing && listing.records.length) {
    table = (
      <>
        <div className="pono-workbench-table-wrap">
          <table className="pono-workbench-table" aria-label={`${title} entries`}>
            <thead>
              <tr>
                <th scope="col">{journal ? 'Trade time' : 'Date'}</th>
                <th scope="col">{journal ? 'Symbol' : 'Description'}</th>
                <th scope="col">{journal ? 'Side / qty.' : 'Category'}</th>
                <th scope="col">{journal ? 'Gross P&L / fees' : 'Amount'}</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {listing.records.map((row) => (
                <tr key={row.id}>
                  <td>{date(row)}</td>
                  <td>
                    {name(row)}
                    {textField(row, 'notes') && <small>{textField(row, 'notes')}</small>}
                  </td>
                  <td>{journal ? `${row.side} / ${row.quantity}` : textField(row, 'category')}</td>
                  <td>
                    {textField(row, 'currency')} {journal ? `${row.gross_pnl} / ${row.fees}` : textField(row, 'amount')}
                  </td>
                  <td>
                    <button
                      className={actionClass}
                      type="button"
                      aria-label={`Edit ${name(row)}`}
                      disabled={locked || editing}
                      onClick={() => {
                        setEditor(row)
                        setRemove(null)
                      }}
                    >
                      Edit
                    </button>{' '}
                    <button
                      className={actionClass}
                      type="button"
                      aria-label={`Delete ${name(row)}`}
                      disabled={locked || editing}
                      onClick={() => {
                        setEditor(null)
                        setRemove(row)
                      }}
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {listing.total > pageSize && (
          <div className="pono-workbench-actions" aria-label="Pagination">
            <button
              className={actionClass}
              type="button"
              disabled={locked || !offset}
              onClick={() => setOffset(offset - pageSize)}
            >
              Previous
            </button>
            <span>
              {offset + 1}–{offset + listing.records.length} of {listing.total}
            </span>
            <button
              className={actionClass}
              type="button"
              disabled={locked || offset + pageSize >= listing.total}
              onClick={() => setOffset(offset + pageSize)}
            >
              Next
            </button>
          </div>
        )}
      </>
    )
  }

  return (
    <div aria-busy={locked}>
      <h3>{title}</h3>
      <div className="pono-workbench-actions">
        <button
          className={`${actionClass} pono-workbench-primary`}
          disabled={locked || editing}
          type="button"
          onClick={() => {
            setRemove(null)
            setEditor('new')
          }}
        >
          Add entry
        </button>
        <button
          className={actionClass}
          disabled={locked || editing}
          type="button"
          onClick={() =>
            void run(
              () => bridge.ponoStoreImport({ ...scopeArgs }),
              (value) => {
                setPreview(value)
                return ''
              },
              false
            )
          }
        >
          Import CSV
        </button>
        <button
          className={actionClass}
          disabled={locked || editing}
          type="button"
          onClick={() =>
            void run(
              () => bridge.ponoStoreExport({ ...scopeArgs }),
              (value) => `Exported ${value.exported} entries.`,
              false
            )
          }
        >
          Export CSV
        </button>
        <button
          className={actionClass}
          disabled={locked || editing}
          type="button"
          onClick={() => {
            setError('')
            setReload((n) => n + 1)
          }}
        >
          Refresh
        </button>
      </div>
      <p>
        Preview your CSV before adding entries to this computer. Use a local folder or a folder your computer already
        syncs, such as Google Drive. Export a CSV to get the import column layout.
      </p>
      {kind === 'journal' && !editor && !remove && !preview && (
        <details>
          <summary>Import NinjaTrader 8 Trades</summary>
          <NinjaTraderImport locked={locked} pick={(nt8) => void run(
            () => bridge.ponoStoreImport({ ...scopeArgs, nt8 }),
            (value) => { setPreview(value); return '' }, false
          )} />
        </details>
      )}
      {loading && <p role="status">Loading local entries…</p>}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {editor && (
        <RecordForm
          key={editor === 'new' ? 'new' : editor.id}
          kind={kind}
          row={editor === 'new' ? undefined : editor}
          busy={locked}
          cancel={() => setEditor(null)}
          save={(record) =>
            void run(
              () =>
                editor === 'new'
                  ? bridge.ponoStoreCreate({ ...scopeArgs, record })
                  : bridge.ponoStoreUpdate({ ...scopeArgs, id: editor.id, revision: editor.revision, record }),
              () => 'Entry saved.'
            )
          }
        />
      )}
      {preview && (
        <div
          ref={confirmation}
          tabIndex={-1}
          className="pono-workbench-store-form"
          role="group"
          aria-label="Confirm CSV import"
        >
          <p>
            {preview.imported} new entries · {preview.duplicates} duplicate entries that will be skipped.
          </p>
          {!!preview.unmapped && <p>
            Preview only: {preview.unmapped} trades have no stable source ID. Supply a Pono Stable Trade ID column
            from your records, or use the normalized CSV workflow. NinjaTrader report row numbers are not stable IDs.
          </p>}
          {!!preview.sample?.length && (
            <ul aria-label="NinjaTrader sample rows">
              {preview.sample.map((row, index) => (
                <li key={index}>{row.symbol} · {row.side} {row.quantity} · {row.timestamp} · {row.currency} {row.net_pnl} net
                  ({row.fees} fees)</li>
              ))}
            </ul>
          )}
          <div className="pono-workbench-actions">
            <button
              className={actionClass}
              type="button"
              disabled={locked || !preview.imported || !preview.token}
              onClick={() => {
                const token = preview.token
                if (!token) return
                setPreview(null)
                void run(
                  () => bridge.ponoStoreConfirmImport({ ...scopeArgs, token }),
                  (value) => `Imported ${value.imported}; skipped ${value.duplicates} duplicate entries.`
                )
              }}
            >
              Add CSV entries
            </button>
            <button className={actionClass} type="button" disabled={locked} onClick={() => setPreview(null)}>
              Cancel import
            </button>
          </div>
        </div>
      )}
      {remove && (
        <div
          ref={confirmation}
          tabIndex={-1}
          className="pono-workbench-store-form"
          role="group"
          aria-label="Confirm delete"
        >
          <p>Delete {name(remove)} from this computer? A CSV export or FundedFlow account will not be changed.</p>
          <div className="pono-workbench-actions">
            <button
              className={actionClass}
              disabled={locked}
              type="button"
              onClick={() =>
                void run(
                  () => bridge.ponoStoreDelete({ ...scopeArgs, id: remove.id, revision: remove.revision }),
                  () => 'Entry deleted.'
                )
              }
            >
              Delete local entry
            </button>
            <button className={actionClass} disabled={locked} type="button" onClick={() => setRemove(null)}>
              Keep entry
            </button>
          </div>
        </div>
      )}
      {listing?.total === 0 && <p>No local entries yet.</p>}
      {listing && Object.entries(listing.totals_by_currency).length > 0 && (
        <div className="pono-workbench-store-totals" aria-label="All local totals by currency">
          {Object.entries(listing.totals_by_currency).map(([currency, t]) => (
            <p key={currency}>
              <strong>{currency}</strong>{' '}
              {journal
                ? `Net P&L ${t.net_pnl} · Fees ${t.fees}`
                : `${kind === 'income' ? 'Income' : 'Expenses'} ${t.amount}`}
            </p>
          ))}
        </div>
      )}
      {table}
    </div>
  )
}

export function JournalStore() {
  const bridge = getBridge()
  const [kind, setKind] = useState<Kind>('journal')
  const connection = useStore($activeConnectionId)
  const profile = useStore($activeGatewayProfile)
  const [scope, setScope] = useState<StoreScope | null>(null)
  const [checking, setChecking] = useState(false)
  const [scopeError, setScopeError] = useState('')
  const [switchTo, setSwitchTo] = useState<Mode | null>(null)
  const [switching, setSwitching] = useState(false)
  const scopeRequest = useRef(0)
  const previousMode = useRef<Mode>('local')
  const switchPrompt = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (switchTo) switchPrompt.current?.focus()
  }, [switchTo])
  useEffect(() => {
    const read = () => {
      const attempt = ++scopeRequest.current
      if (bridge?.ponoStoreScope) {
        setChecking(true)
        void bridge
          .ponoStoreScope()
          .then((next) => {
            if (scopeRequest.current !== attempt) return
            setScope(next)
            previousMode.current = next.mode
            setScopeError('')
          })
          .catch(() => {
            if (scopeRequest.current === attempt) setScopeError('Could not check the current journal workspace.')
          })
          .finally(() => {
            if (scopeRequest.current === attempt) setChecking(false)
          })
      }
    }
    read()
    const off = bridge?.onPonoStoreScopeChanged?.(read)
    return () => {
      scopeRequest.current += 1
      off?.()
    }
  }, [bridge, connection, profile])
  if (!bridge) return null
  const select = async (mode: Mode) => {
    if (!bridge.ponoStoreSelectScope || switching || checking) return
    const attempt = ++scopeRequest.current
    setSwitching(true)
    setScopeError('')
    try {
      const next = await bridge.ponoStoreSelectScope(mode)
      if (scopeRequest.current === attempt) {
        setScope(next)
        previousMode.current = next.mode
      }
      if (next.mode !== mode || !next.available) {
        setScopeError('Could not open that workspace. Your saved entries have not moved.')
      } else {
        setSwitchTo(null)
      }
    } catch {
      setScopeError('Could not change workspaces. Your saved entries have not moved.')
    } finally {
      setSwitching(false)
    }
  }
  const mode = scope?.mode ?? previousMode.current
  const local = mode === 'local'
  return (
    <section className="pono-workbench-card pono-workbench-store" aria-label="Local journal and business ledger">
      <p className="pono-workbench-kicker">Local storage · no subscription</p>
      <p>Entries are saved on this computer. Workspaces keep separate records and never merge or sync automatically.</p>
      {scope && (
        <p role="status">
          {local
            ? 'Local workspace · works offline, no sign-in needed.'
            : scope.available
              ? 'Pono member workspace · on this computer, not synced.'
              : 'Pono member workspace is locked. Stay here or explicitly switch to your local workspace.'}
        </p>
      )}
      {scopeError && <p role="alert">{scopeError}</p>}
      {scope && !scope.available && local && <p role="alert">Your local workspace is not available in this window.</p>}
      {bridge.ponoStoreSelectScope && scope && (
        <div className="pono-workbench-actions" aria-label="Journal storage workspace">
          <button
            className={actionClass}
            type="button"
            disabled={checking || switching || local}
            onClick={() => setSwitchTo('local')}
          >
            Use local workspace
          </button>
          <button
            className={actionClass}
            type="button"
            disabled={checking || switching || !scope.memberAvailable || (!local && scope.available)}
            onClick={() => setSwitchTo('member')}
          >
            Use verified Pono member workspace
          </button>
          {!scope.memberAvailable && <p>Sign in with Discord in the app to unlock your separate member workspace.</p>}
        </div>
      )}
      {switchTo && (
        <div
          ref={switchPrompt}
          tabIndex={-1}
          className="pono-workbench-store-form"
          role="group"
          aria-label="Confirm workspace switch"
        >
          <p>
            Open the {switchTo === 'local' ? 'local' : 'verified Pono member'} workspace? Saved records stay separate.
            Save any draft you want to keep before switching.
          </p>
          <div className="pono-workbench-actions">
            <button
              className={actionClass}
              disabled={switching || checking}
              type="button"
              onClick={() => void select(switchTo)}
            >
              Switch workspace
            </button>
            <button className={actionClass} disabled={switching} type="button" onClick={() => setSwitchTo(null)}>
              Stay here
            </button>
          </div>
        </div>
      )}
      <div className="pono-workbench-actions" aria-label="Local record views">
        <button
          className={actionClass}
          type="button"
          aria-pressed={kind === 'journal'}
          onClick={() => setKind('journal')}
        >
          Trade journal
        </button>
        <button
          className={actionClass}
          type="button"
          aria-pressed={kind === 'expenses'}
          onClick={() => setKind('expenses')}
        >
          Business expenses
        </button>
        <button
          className={actionClass}
          type="button"
          aria-pressed={kind === 'income'}
          onClick={() => setKind('income')}
        >
          Business income
        </button>
      </div>
      {(!bridge.ponoStoreScope || scope?.available) && (
        <LocalEntries
          key={JSON.stringify([scope?.generation, mode, kind, profile])}
          kind={kind}
          bridge={bridge}
          reviewingScope={checking || switching}
          scopeGeneration={scope?.generation}
        />
      )}
    </section>
  )
}
