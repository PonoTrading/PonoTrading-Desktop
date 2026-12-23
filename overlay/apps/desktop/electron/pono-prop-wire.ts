// Strict command allowlist for the native local prop-account child.
const commands = {
  examples: { args: [], output: ['examples'] },
  list: { args: [], output: ['format', 'templates', 'versions', 'accounts'] },
  'create-template': { args: ['record'], output: ['template_id', 'version', 'body'] },
  'revise-template': { args: ['id', 'version', 'record'], output: ['template_id', 'version', 'body'] },
  'archive-template': { args: ['id', 'version'], output: ['archived'] },
  'create-account': { args: ['id', 'version', 'record'], output: ['id', 'template_id', 'version', 'revision', 'body'] },
  'update-account': { args: ['id', 'revision', 'record'], output: ['id', 'template_id', 'version', 'revision', 'body'] },
  'delete-account': { args: ['id', 'revision'], output: ['id', 'deleted'] },
  'add-event': { args: ['id', 'record'], output: ['id', 'account_id', 'body'] },
  'delete-event': { args: ['id'], output: ['deleted'] },
  events: { args: ['id', 'limit', 'offset'], output: ['account_id', 'limit', 'offset', 'total', 'events'] },
  risk: { args: ['id'], output: ['account_id', 'currency', 'observations', 'last_observed_equity', 'observed_floor',
    'observed_drawdown_room', 'observed_daily_loss_room', 'observed_daily_limit_touch', 'observed_drawdown_breach',
    'base_profit_target_remaining', 'total_actual_fees', 'total_actual_payouts', 'net_cash', 'coverage', 'eligibility'] },
  'cash-status': { args: ['id', 'offset'], output: ['event_id', 'kind', 'currency', 'amount',
    'offset', 'candidates', 'has_more', 'linked', 'state'] },
  'link-cash': { args: ['id', 'entry-id', 'revision'], output: ['linked', 'already_linked'] },
  'unlink-cash': { args: ['id', 'entry-id'], output: ['unlinked'] },
  export: { args: [], output: ['format', 'templates', 'versions', 'accounts', 'events'] },
  import: { args: ['record'], output: ['imported', 'identical'] }
} as const

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const maxBytes = 8 * 1024 * 1024

export function propCommand(payload: Record<string, unknown>) {
  if (typeof payload.command !== 'string' || !Object.hasOwn(commands, payload.command)) return null
  const command = payload.command as keyof typeof commands
  const spec = commands[command]
  const allowed: string[] = ['command', 'scopeGeneration', ...spec.args]
  if (Object.keys(payload).some(key => !allowed.includes(key))) return null
  const fields: string[] = []
  let input: string | undefined
  for (const arg of spec.args) {
    const value = payload[arg]
    if (arg === 'record') {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return null
      try {
        input = JSON.stringify(value)
        if (!input || Buffer.byteLength(input, 'utf8') > maxBytes) return null
      } catch { return null }
    } else if (arg === 'id' || arg === 'entry-id') {
      if (typeof value !== 'string' || !uuid.test(value)) return null
      fields.push('--' + arg + '=' + value)
    } else {
      const min = arg === 'offset' ? 0 : 1
      const max = arg === 'limit' ? 500 : arg === 'offset' ? 0x7fffffff : 1_000_000
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) return null
      fields.push('--' + arg + '=' + value)
    }
  }
  return { command, fields, input, outputKeys: spec.output }
}
