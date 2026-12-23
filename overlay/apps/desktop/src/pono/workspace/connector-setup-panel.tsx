import { useState } from 'react'
import { Link } from 'react-router'

import { connectorSetupData, connectorSetupRoute } from './connector-setup-data'

export function ConnectorSetupPanel() {
  const [notice, setNotice] = useState('')
  return (
    <section aria-label="Broker and market connections">
      <h2>Broker and market connections</h2>
      <p>Choose a provider to see how to set it up. This panel does not connect to accounts or check connection status.</p>
      <Link to="/settings?tab=mcp">Open Hermes MCP settings</Link>
      <p role="status">{notice}</p>
      <ul>
        {connectorSetupData.map(provider => {
          const wizard = provider.wizard
          const configureRoute = connectorSetupRoute(provider.id)
          const endpoint = 'endpoint' in provider ? provider.endpoint : undefined
          const command = wizard.kind === 'hermes_remote_oauth' && endpoint
            ? `hermes mcp add pono-${provider.id} --url ${endpoint} --auth oauth`
            : null
          return (
            <li key={provider.id}>
              <details>
                <summary>{provider.name} · {provider.kind === 'official_remote_mcp' ? 'Hosted MCP' : provider.kind === 'official_local_mcp' ? 'Local MCP' : provider.kind === 'provider_authorization_only' ? 'Provider access guide' : 'Vendor API'}</summary>
                <p>Not connected from this panel.</p>
                <p>{provider.setup}</p>
                <ul>
                  {wizard.requires.map(requirement => <li key={requirement}>{requirement}</li>)}
                </ul>
                {configureRoute && (provider.id === 'tradier' || provider.id === 'tradovate' || provider.id === 'topstepx' || provider.id === 'tradestation') && (
                  <p>Optional Pono local MCP. Setup needs your Python executable and the packaged or source adapter's local path.</p>
                )}
                {configureRoute && <Link to={configureRoute}>Configure {provider.name} in Hermes</Link>}
                {endpoint && <p>Server URL: <code>{endpoint}</code></p>}
                {command && (
                  <p>
                    <code>{command}</code>{' '}
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(command)
                          setNotice(`Copied ${provider.name} setup command. Nothing was connected.`)
                        } catch {
                          setNotice('Could not copy. Select and copy the command shown.')
                        }
                      }}
                    >
                      Copy {provider.name} setup command
                    </button>
                  </p>
                )}
                {'example' in wizard && (
                  <p>
                    Local launch: <code>{wizard.example.command} {wizard.example.args.join(' ')}</code>.
                    {' '}Start with the provider-specific research settings above. Use secure environment variables,
                    not this page, for OAuth credentials.
                  </p>
                )}
                <a href={provider.docs} target="_blank" rel="noopener noreferrer">Official {provider.name} setup</a>
              </details>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
