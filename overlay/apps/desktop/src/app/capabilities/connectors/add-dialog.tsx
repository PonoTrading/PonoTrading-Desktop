import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import type { ProfileScope } from '@/hermes'
import { useI18n } from '@/i18n'
import { krakenMarketDraftReady, ponoLocalAdapterReady, ponoLocalAdapterScript, tastytradeSandboxDraftReady } from '@/pono/workspace/connector-setup-data'
import { notifyError } from '@/store/notifications'

import { McpJsonEditor } from '../mcp/mcp-editor'
import type { McpServersController } from '../mcp/use-mcp-servers'

import { type AddServerDraft, EMPTY_ADD_DRAFT, entryOfDraft, isDraftComplete } from './add-server-draft'
import { AddServerForm } from './add-server-form'
import { setMcpBearerToken } from './data/rpc'

export interface AddServerDialogProps {
  controller: McpServersController
  onOpenChange: (open: boolean) => void
  open: boolean
  profile: ProfileScope
  initialDraft?: Partial<AddServerDraft>
}

export function AddServerDialog({ controller, onOpenChange, open, profile, initialDraft }: AddServerDialogProps) {
  const { t } = useI18n()
  const copy = t.connectorsPage.add
  const [draft, setDraft] = useState<AddServerDraft>(() => ({ ...EMPTY_ADD_DRAFT, ...initialDraft }))
  const [raw, setRaw] = useState(false)
  const [saving, setSaving] = useState(false)
  const [authReviewed, setAuthReviewed] = useState(false)
  const tradingViewDraft = initialDraft?.name === 'pono-tradingview'
  const tradeStationHostedDraft = initialDraft?.name === 'pono-tradestation-mcp'
  const ibkrDraft = initialDraft?.name === 'pono-ibkr'
  const robinhoodDraft = initialDraft?.name === 'pono-robinhood'
  const coinbaseDraft = initialDraft?.name === 'pono-coinbase-mcp'
  const krakenDraft = initialDraft?.name === 'pono-kraken-mcp'
  const reviewAuth = ibkrDraft || robinhoodDraft || coinbaseDraft

  const name = draft.name.trim()
  const nameTaken = name !== '' && name in controller.servers
  const tastyPreset = initialDraft?.name === 'pono-tastytrade'
  const localPreset = initialDraft?.transport === 'stdio'
  const adapterScript = ponoLocalAdapterScript(initialDraft?.name)
  const missingLocalEntry = tastyPreset && !tastytradeSandboxDraftReady(draft)
  const missingAdapter = adapterScript !== undefined &&
    (draft.transport !== 'stdio' || !ponoLocalAdapterReady(draft.command, draft.args.map(row => row.value), adapterScript))
  const missingKraken = krakenDraft &&
    (draft.transport !== 'stdio' || !krakenMarketDraftReady(draft.command, draft.args.map(row => row.value)))
  const canSave = !missingKraken && (!reviewAuth || authReviewed) && !missingAdapter && !saving && !nameTaken && !missingLocalEntry && isDraftComplete(draft) && !controller.profilePending

  const discardRawDraft = () => {
    if (controller.dirty) {
      controller.resetDraft(controller.servers)
    }
  }

  const close = () => {
    discardRawDraft()
    setDraft(EMPTY_ADD_DRAFT)
    setRaw(false)
    setAuthReviewed(false)
    onOpenChange(false)
  }

  const openRaw = () => {
    controller.addServer()
    setRaw(true)
  }

  const leaveRaw = () => {
    discardRawDraft()
    setRaw(false)
  }

  const save = async () => {
    if (!canSave) return
    setSaving(true)

    try {
      if (!(await controller.addServerEntry(name, entryOfDraft(draft)))) {
        return
      }

      if (draft.transport === 'http' && draft.auth === 'bearer' && draft.bearer.trim() !== '') {
        await setMcpBearerToken(profile, name, draft.bearer.trim())
        controller.refetchConfig()
      }

      close()
    } catch (err) {
      notifyError(err, copy.saveFailed)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog onOpenChange={next => (next ? onOpenChange(true) : close())} open={open}>
      <DialogContent
        bodyClassName="gap-0 overflow-hidden p-0"
        className={
          raw ? 'h-[min(40rem,80vh)] min-w-[min(48rem,90vw)]' : 'max-h-[min(44rem,85vh)] min-w-[min(34rem,90vw)]'
        }
        fitContent
      >
        <header className="flex shrink-0 items-center border-b border-(--ui-stroke-tertiary) px-5 py-3">
          <DialogTitle className="text-base font-semibold">{copy.title}</DialogTitle>
        </header>
        <DialogDescription className="sr-only">{copy.hint}</DialogDescription>

        {raw ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <McpJsonEditor controller={controller} />
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {localPreset && (
              <p role="note">
                Opening this draft does not install or start anything. Saving tells Hermes to probe this server;
                for Alpaca, uvx may fetch the pinned package. Review before saving.
                {tastyPreset && ' Enter the absolute path to dist/index.js from your official tastytrade build in the first argument. Keep the three fixed sandbox settings (endpoint, environment and read-only) unchanged; for a different setup use the ordinary Add server form.'}
                {initialDraft?.name === 'pono-topstepx' &&
                  ' TopstepX requires separate paid API access. Start on your personal device; Topstep allows private-server read-only analytics but prohibits sending orders from a remote server. This adapter only reads positions.'}
                {adapterScript && ` Enter the absolute path to Python in your own MCP SDK environment, then the absolute path to ${adapterScript} as the sole argument. Create the Python environment and install the optional SDK separately before saving.`}
                {' Use environment-variable passthrough for any provider credentials, not pasted secret values.'}
              </p>
            )}
            {tradingViewDraft && (
              <p role="note">
                This is a normal Streamable HTTP MCP draft with OAuth, not a preconfigured account. Nothing is
                saved until you choose Save, which may start the ordinary connection probe. Sign into your own
                TradingView account and review its tool permissions before authorizing. TradingView limits MCP to
                personal individual queries, not shared, business or team access, bulk downloads, data redistribution
                or automated trading. Pono compatibility is unverified. Read the{' '}
                <a href="https://www.tradingview.com/mcp/docs/#terms-of-use" target="_blank" rel="noopener noreferrer">TradingView MCP terms</a>.
              </p>
            )}
            {tradeStationHostedDraft && (
              <p>
                TradeStation publishes this hosted OAuth endpoint. Confirm your existing MCP access in TradeStation HUB.
                Hermes compatibility is unverified. TradeStation says eligible hosted orders require explicit confirmation.
                For local positions only, choose the separate TradeStation API / Positions option. Saving may start
                the normal connection probe; review provider permissions before authorizing.
              </p>
            )}
            {ibkrDraft && (
              <p>
                Interactive Brokers publishes this endpoint. The authentication method and compatibility with Hermes
                are not verified. Use the authentication option IBKR documents for your setup. Do not save if unsure.
              </p>
            )}
            {robinhoodDraft && (
              <p>
                Robinhood documents OAuth with an agent-registered client. Hermes compatibility and client registration
                are not verified. This MCP can read private details across all your Robinhood accounts and can place,
                modify, or cancel orders in your dedicated Agentic account without per-trade confirmation once authorized.
                Review permissions before approving access. Leave it unconfigured if unsure.
              </p>
            )}
            {coinbaseDraft && (
              <p>
                Coinbase lists Hermes, but Pono client allowlisting is unverified. This MCP may expose account data,
                trading, portfolio transfers and paid x402 data. Review Coinbase permissions before approving access.
              </p>
            )}
            {krakenDraft && (
              <p>
                Enter the absolute path to your installed kraken-mcp executable. The default market scope is public
                data only: no credentials, feedback, futures toolset or live trading. This app will not install it.
              </p>
            )}
            <AddServerForm draft={draft} nameTaken={nameTaken} onChange={next => {
              if (reviewAuth) setAuthReviewed(false)
              setDraft(next)
            }} />
            {reviewAuth && (
              <label>
                <input type="checkbox" checked={authReviewed} onChange={event => setAuthReviewed(event.target.checked)} />
                I checked {robinhoodDraft ? 'Robinhood' : coinbaseDraft ? 'Coinbase' : 'IBKR'} authentication instructions and selected the appropriate option.
              </label>
            )}
          </div>
        )}

        <footer className="flex shrink-0 items-center gap-2 border-t border-(--ui-stroke-tertiary) px-5 py-3">
          {raw ? (
            <Button onClick={leaveRaw} size="sm" variant="outline">
              {t.common.back}
            </Button>
          ) : (
            <>
              {!reviewAuth && !krakenDraft && !tastyPreset && (
                <Button onClick={openRaw} size="sm" variant="outline">
                  {copy.editJson}
                </Button>
              )}
              <Button
                className="ml-auto"
                disabled={!canSave}
                loading={saving}
                onClick={() => void save()}
                size="sm"
              >
                {saving ? t.common.saving : t.common.save}
              </Button>
            </>
          )}
        </footer>
      </DialogContent>
    </Dialog>
  )
}
