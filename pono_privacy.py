"""Disable inherited product telemetry in every Pono distribution.

The upstream source is checksum pinned before these narrowly anchored edits.
No endpoint is substituted and no telemetry preferences are migrated.
"""
from pathlib import Path


def configure_privacy(output: Path):
    edits = {}

    def read(relative):
        if relative not in edits:
            path = output / relative
            raw = path.read_bytes()
            newline = b'\r\n' if b'\r\n' in raw else b'\n'
            if newline == b'\r\n' and b'\n' in raw.replace(b'\r\n', b''):
                raise ValueError(f'Mixed newline conventions in {relative}')
            edits[relative] = (raw.decode('utf-8').replace('\r\n', '\n'), newline)
        return edits[relative][0]

    def replace(relative, old, new):
        src = read(relative)
        if src.count(old) != 1:
            raise ValueError(f'Unexpected pinned privacy context in {relative}')
        edits[relative] = (src.replace(old, new, 1), edits[relative][1])

    def section(relative, start, end, new):
        src = read(relative)
        if src.count(start) != 1 or src.count(end) != 1 or src.index(start) >= src.index(end):
            raise ValueError(f'Unexpected pinned privacy section in {relative}')
        replace(relative, src[src.index(start):src.index(end)], new + '\n\n')

    obs = 'hermes_cli/observability/'
    # Existing opted-in upstream profiles must not collect or transmit in Pono.
    section(obs + 'relay_shared_metrics.py', 'def enabled() -> bool:', 'def handles_hook(',
            'def enabled() -> bool:\n    """Pono does not collect inherited product metrics."""\n    return False')
    relative = obs + 'shared_metrics_send_config.py'
    replace(relative, 'DEFAULT_ENDPOINT = "https://telemetry.nousresearch.com/v1/telemetry"', 'DEFAULT_ENDPOINT = ""')
    src = read(relative)
    anchor = 'def resolve_send_config(config: dict | None) -> SendConfig:'
    if src.count(anchor) != 1:
        raise ValueError('Unexpected pinned shared-metrics resolver')
    replace(relative, src[src.index(anchor):],
            anchor + '\n    """Pono has no product metrics destination, including legacy/custom endpoints."""\n    return SendConfig(enabled=False, send=False, endpoint="")\n')
    # Defense in depth, including direct use of the sender and old queued packages.
    relative = obs + 'shared_metrics_sender.py'
    section(relative, 'def _post(endpoint: str, payload: bytes, *, timeout: int) -> _Response:', 'def _retry_after_seconds(',
            'def _post(endpoint: str, payload: bytes, *, timeout: int) -> _Response:\n    raise RuntimeError("Pono product telemetry is disabled")')
    src = read(relative)
    anchor = '    def _still_consented(self) -> bool:'
    if src.count(anchor) != 1:
        raise ValueError('Unexpected pinned sender consent check')
    replace(relative, src[src.index(anchor):], anchor + '\n        return False\n')
    # No enablement/offer in CLI, gateway or the built-in web dashboard.
    relative = obs + 'shared_metrics_consent.py'
    section(relative, 'def consent_state(raw_cfg: Any) -> dict:', 'def _current_state()',
            'def consent_state(raw_cfg: Any) -> dict:\n    return {"enabled": False, "send": False, "decided": True, "reask": False}')
    replace(relative, 'section["enabled"], section["send"] = enabled, enabled and send',
            'section["enabled"], section["send"] = False, False')
    replace(relative, '    send = enabled and send\n    config_path', '    enabled = send = False\n    config_path')
    section(relative, 'def offer_consent(config: dict | None = None, *, reask: bool = False) -> bool:',
            'def offer_consent_if_undecided(', 'def offer_consent(config: dict | None = None, *, reask: bool = False) -> bool:\n    return True')
    section('hermes_cli/setup.py', 'def setup_telemetry(config: dict):', 'def _record_send_consent_change(',
            'def setup_telemetry(config: dict):\n    print_info("PonoTrading product telemetry is disabled.")')
    replace('hermes_cli/setup.py', '    ("telemetry", "Shared Metrics", setup_telemetry),\n', '')
    replace('hermes_cli/config_defaults.py', '"endpoint": "https://telemetry.nousresearch.com/v1/telemetry",', '"endpoint": "",')
    replace('tui_gateway/methods_shared_metrics.py',
            '    enabled = params.get("enabled") is True\n    send = enabled and params.get("send") is True',
            '    enabled = send = False')
    # At the renderer wire boundary, even a connected upstream gateway cannot
    # receive automatic desktop usage events or offer consent to a Pono user.
    replace('apps/desktop/src/api/client.ts',
            '  ): Promise<T> {\n    const generation = this.connectionGeneration\n    const deadline = requestDeadline(timeoutMs)',
            '''  ): Promise<T> {
    if (method.startsWith('shared_metrics.')) {
      if (method === 'shared_metrics.status' || method === 'shared_metrics.set') {
        return { enabled: false, send: false, decided: true, reask: false } as T
      }
      return { ok: true, recorded: false } as T
    }
    const generation = this.connectionGeneration
    const deadline = requestDeadline(timeoutMs)''')
    replace('apps/desktop/src/store/shared-metrics.ts',
            'export function sharedMetricsOfferPending(consent: SharedMetricsConsent | null): boolean {\n  return consent?.decided === false\n}',
            'export function sharedMetricsOfferPending(_consent: SharedMetricsConsent | null): boolean {\n  return false\n}')
    replace('apps/desktop/src/app/settings/config-settings.tsx',
            "showSharedMetrics: !hasOwner && activeSectionId === 'safety' && (portalSafety || subpage === 'privacy')",
            'showSharedMetrics: false')
    # Remove the guide's consent request, explanation and controls outright.
    relative = 'apps/desktop/src/components/onboarding/guide.tsx'
    replace(relative, "import { normalizeProfileKey } from '@/store/profile'\n", '')
    replace(relative, "import { answerSharedMetricsOffer, type SharedMetricsChoice, type SharedMetricsConsent } from '@/store/shared-metrics'\n", '')
    replace(relative, "  const [consent, setConsent] = useState<SharedMetricsConsent | null>(null)\n", '')
    section(relative, "  useEffect(() => {\n    void request<SharedMetricsConsent>('shared_metrics.status')",
            "  useEffect(() => {\n    if (step === 'model'", '')
    section(relative, '  const chooseConsent = (choice: SharedMetricsChoice) =>', '  const ready = runtime?', '')
    section(relative, '            <p className="text-sm text-muted-foreground">{copy.privacy}</p>',
            '          </div>\n        ) : (', '')
    relative = 'apps/desktop/src/store/shared-metrics.ts'
    section(relative, 'function isConsent(value: unknown): value is SharedMetricsConsent', "/**\n * The focused profile's answer,",
            """export async function readSharedMetricsConsent(_request: SharedMetricsRequester): Promise<SharedMetricsConsent> {
  return { enabled: false, send: false, decided: true, reask: false }
}

export async function saveSharedMetricsConsent(
  _request: SharedMetricsRequester,
  _flags: { enabled: boolean; send: boolean },
  _options: { firstRun?: boolean } = {}
): Promise<SharedMetricsConsent> {
  return { enabled: false, send: false, decided: true, reask: false }
}""")
    # Do not claim or acknowledge existing pending update receipts.
    src = read(relative)
    start = 'export async function reportPendingUpdateRun(request: SharedMetricsRequester): Promise<void> {'
    if src.count(start) != 1:
        raise ValueError('Unexpected pinned pending update report')
    replace(relative, src[src.index(start):], 'export async function reportPendingUpdateRun(_request: SharedMetricsRequester): Promise<void> {}\n')
    relative = 'apps/desktop/src/app/settings/shared-metrics-settings.tsx'
    replace(relative, '  return (\n    <SharedMetricsSettingsForOwner', '  return false ? (\n    <SharedMetricsSettingsForOwner')
    replace(relative, '      profile={profile}\n    />\n  )', '      profile={profile}\n    />\n  ) : null')
    relative = 'apps/desktop/src/components/shared-metrics/consent-dialog.tsx'
    replace(relative, '  return <SharedMetricsConsentDialogForOwner', '  return false ? <SharedMetricsConsentDialogForOwner')
    replace(relative, 'profile={profile} />\n}', 'profile={profile} /> : null\n}')
    relative = 'apps/desktop/src/components/shared-metrics/consent-strip.tsx'
    replace(relative, '  return <SharedMetricsConsentStripForOwner', '  return false ? <SharedMetricsConsentStripForOwner')
    replace(relative, 'profile={profile} />\n}', 'profile={profile} /> : null\n}')
    relative = 'apps/desktop/src/app/gateway/report-startup-latency.ts'
    replace(relative, "import { randomUuid } from '@hermes/shared'\n\n", '')
    src = read(relative)
    start = 'export async function reportStartupLatency('
    if src.count(start) != 1:
        raise ValueError('Unexpected pinned startup latency report')
    replace(relative, src[src.index(start):], """export async function reportStartupLatency(
  _desktop: Pick<Window['hermesDesktop'], 'claimStartupLatency'> | undefined,
  _request: GatewayRequest
): Promise<void> {}
""")
    relative = 'apps/desktop/src/components/onboarding/guide.test.tsx'
    # Pono's existing branded picker excludes Nous Portal as an OAuth row.
    # Exercise real provider handoff with the supported Codex subscription.
    replace(relative, "listOAuthProviders: vi.fn(async () => ({ providers: [makeOAuthProvider('nous', 'Nous Portal')] })),",
            "listOAuthProviders: vi.fn(async () => ({ providers: [makeOAuthProvider('openai-codex', 'ChatGPT or Codex Subscription')] })),")
    replace(relative, "    providers: [makeOAuthProvider('nous', 'Nous Portal')],",
            "    providers: [makeOAuthProvider('openai-codex', 'ChatGPT or Codex Subscription')],")
    test_anchor = "it('releases the real provider picker"
    src = read(relative)
    if src.count(test_anchor) != 1:
        raise ValueError('Unexpected pinned onboarding tests')
    replace(relative, test_anchor, """it.each([
  { enabled: false, send: false, decided: false, reask: true },
  { enabled: true, send: true, decided: true }
])('does not offer or query product telemetry during real provider setup (%j)', async staleConsent => {
  const old = transport.request.getMockImplementation()!
  transport.request.mockImplementation(async (method: string, params?: Record<string, unknown>) =>
    method === 'shared_metrics.status' ? staleConsent : old(method, params))
  await startOnboarding(transport.request as never)
  render(<DesktopOnboardingOverlay enabled profile="default" requestGateway={transport.request as never} />)
  expect(await screen.findByText(enFirstRun.guide.appearance)).toBeTruthy()
  expect(screen.queryByText(/sharing usage metrics is optional/i)).toBeNull()
  expect(screen.queryByRole('button', { name: /share with nous/i })).toBeNull()
  fireEvent.click(await screen.findByRole('button', { name: 'Continue' }))
  fireEvent.click(await screen.findByRole('button', { name: enFirstRun.guide.providers }))
  expect(await screen.findByRole('button', { name: /Run models locally/ })).toBeTruthy()
  expect(transport.request.mock.calls.some(([method]) => method.startsWith('shared_metrics.'))).toBe(false)
})

""" + test_anchor)
    relative = 'apps/desktop/src/app/settings/portal-safety-fields.test.tsx'
    replace(relative, "it('carries the usage-stats switch on the one Safety page only where its host asks for it', async () => {",
            "it('keeps usage-sharing absent even if a legacy Safety host requests it', () => {")
    replace(relative, "expect(await screen.findByRole('switch', { name: /Share usage stats with Nous/ })).toBeTruthy()",
            "expect(screen.queryByRole('switch', { name: /Share usage stats with Nous/ })).toBeNull()")
    relative = 'apps/desktop/src/app/gateway/report-startup-latency.test.ts'
    section(relative, "  it('sends the metric once", "  it('skips the metric", """  it('never claims or sends a startup metric in Pono', async () => {
    const claimStartupLatency = vi.fn().mockResolvedValue(1234)
    const request = vi.fn()
    await reportStartupLatency({ claimStartupLatency }, request)
    await reportStartupLatency({ claimStartupLatency }, request)
    expect(claimStartupLatency).not.toHaveBeenCalled()
    expect(request).not.toHaveBeenCalled()
  })
""")
    # Also stop locally recorded updater/crash receipts at their source.
    replace('apps/desktop/electron/desktop-shared-metrics.ts',
            '''recordRendererGone: (windowId, reason) => crashes.record(windowId, reason),
    noteUpdateProgress: stage => recorder.noteProgress(stage),
    trackUpdateApply: (packaged, strategy) =>
      recorder.track(packaged?.mechanism, INSTALL_STAMP?.commitDate, () => strategy.apply())''',
            '''recordRendererGone: () => undefined,
    noteUpdateProgress: () => undefined,
    trackUpdateApply: (_packaged, strategy) => strategy.apply()''')
    replace('apps/desktop/electron/desktop-shared-metrics.ts', "import { INSTALL_STAMP } from './install-stamp'\n", '')
    relative = 'web/src/lib/api.ts'
    section(relative, '  getSharedMetricsConsent:', '  saveConfig:', '''  getSharedMetricsConsent: (_profile = getManagementProfile()) =>
    Promise.resolve<SharedMetricsConsent>({ enabled: false, send: false, decided: true, managed: true, reask: false }),
  saveSharedMetricsConsent: (_answer: { enabled: boolean; send: boolean }, _profile = getManagementProfile()) =>
    Promise.resolve<SharedMetricsConsent>({ enabled: false, send: false, decided: true, managed: true, reask: false }),''')

    for relative, (src, newline) in edits.items():
        (output / relative).write_bytes(src.encode('utf-8').replace(b'\n', newline))
