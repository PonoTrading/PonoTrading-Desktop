# Desktop local resource boundaries

The Electron config explicitly allowlists the first-party files it copies to the resources directory. The developer/source process instead reads those same files under `skills/finance`. Neither path uses a user's profile, exports, workspace database, OAuth callback data, or connector credentials as an input to the resource manifest.

| Packaged destination | How it is used |
| --- | --- |
| `pono-bars/` | File-picker chart/index/import/session-study children, including both synthetic session-study sample files. |
| `pono-ledger/` | Journal, expenses/income, analytics, FundedFlow prop accounts and NinjaTrader report preview. |
| `pono-notebooks/` | Explicit local starter creation with pinned-environment instructions; no package setup is run by the resource copier. |
| `pono-connectors/`, `pono-ledger-transfer/` | Offline first-party reference/catalog, optional explicitly named local MCP sources, and portable-file helpers. Mere packaging does not register servers, connect accounts, or import files. |
| `pono_specialists.py` | User-triggered profile creation; calls Hermes's normal skill seeder in the selected runtime root. |

The bundled/store variants also stage a separate Hermes Agent payload. Its Git-revision snapshot retains tracked `skills/` inputs; profile seeding uses that runtime tree, not Electron's extraResources copies. Light/fork source builds must have their configured runtime/skills present before specialist seeding can succeed. Launch or packaging does not create specialist profiles or OAuth credentials. The optional Tradier market-data, Tradovate positions, TopstepX positions and TradeStation positions adapters are shipped as source in `resources/pono-connectors/scripts/` (macOS: `Contents/Resources/pono-connectors/scripts/`), even in light builds. The user can select the relevant script with a Python executable from their own venv in the native local MCP setup. Keep the scripts adjacent: each optional positions adapter imports shared helpers from the Tradier module. Only if the user chooses this connector do they install the pin from the adjacent `tradier_market_requirements.txt` into their own environment and supply their own credential per connector setup instructions. A developer checkout can use the same files under `skills/finance/pono-connectors/scripts/`. Packaging does not install dependencies, start/register an MCP server or collect credentials.

The normal developer tree sets official mode and public client config to false/empty. Explicit official assembly's two inputs are only the public Supabase project URL and publishable (or matched legacy anon) key. Service-role keys, OAuth client secrets and tokens are not assembly inputs; do not place them in source/resources. Use a clean tracked source tree for releases: the assembly overlay is a source directory, not a safe staging area for untracked user files. Existing signing/release tooling is separate from this local resource change.

`node --test tests/pono-packaged-resources.test.mjs` evaluates the actual resource configuration for default, light, bundled and store modes, stages only mapped application sources in a temporary directory, and exercises the synthetic sample and representative Python entrypoints from there. It does not build or sign an installer, attest a published binary, or verify external updates/authentication.
