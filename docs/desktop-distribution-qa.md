# Clean desktop distribution acceptance

A successful development bundle or source smoke test is not a clean installer test. A native, unpacked official-distribution candidate is an intermediate QA target; it must not be published or signed as a public installer just because the developer tests pass.

## Candidate setup

- Use a disposable native host or VM and separate OS test user (Windows x64, Apple Silicon macOS, or Linux x64). Use a fresh short working path on Windows. Never overwrite a current user installation or migrate an existing profile into QA.
- Verify the pinned upstream archive, prepare a fresh official assembly from the reviewed source with only its public Supabase project URL and publishable/matched legacy anon key. Never include service-role keys, OAuth client secrets, account tokens, or real user data. Keep the generated checkout private and do not push its runtime configuration or local build commit.
- The upstream bundle driver snapshots a clean tracked Git tree. Review its required native toolchain, SDK, cache, Node/pnpm and Python prerequisites before use. Start with an isolated unpacked output, signing and publication disabled, and inspect actual produced files rather than infer package type from a command flag. Do not install or launch anything in a current user's session.
- In the exact candidate, verify the resource manifest, native renderer/main/preload assembly and actual bundled/store Python and site-packages; on Windows check that the pinned runtime can load `ZoneInfo("America/New_York")`. Run the synthetic local Journal, Business Ledger, chart, and NinjaTrader receipt/ET cases against that runtime (including the explicit-ID distinction in the [NinjaTrader guide](ninjatrader-journal-import.md)). No broker keys, network account access, or actual trade history are needed.

## Separate launch and authorization tests

A disposable OS user and distinct **both** Electron user data and Hermes home are important because a developer-machine override alone may not isolate legacy settings, the protocol association, or gateway registration. Check `HERMES_DESKTOP_USER_DATA_DIR` and `HERMES_HOME` in the pinned runtime; do not reuse an existing profile or credentials.

- Official candidate must have the required Discord entry gate; contributor/source default remains independent. Synthetic configuration tests are not proof of a real Discord sign-in. An authentic official candidate needs a deliberately authorized end-to-end redirect, correct account identity, sign-out/expiry and local data retention/re-entry checks.
- Confirm that an authenticated local file workflow needs no model provider, hosting, or broker; any model selected by the user retains the general connector/permission controls.
- The broker catalog should be disconnected until explicitly configured and authorized. Confirm native draft fields and permitted capabilities with mock tools, then validate each provider only with a test account and user approval. Vendor terms and client eligibility still apply.
- Check current Windows native titlebar controls and gateway ownership/disabled-state preservation separately from the data fixtures. See [gateway startup review](windows-gateway-startup-identity.md). Do not change a shared service or protocol identity as a side effect of QA.

In a separate in-place upgrade fixture, record a synthetic prop fee or payout and match it to a business ledger row; verify that the same scoped database retains this relationship after upgrading. Separate prop JSON and ledger CSV exports deliberately omit cash-link metadata and detailed import provenance; they are not a full workspace backup. Test portable transfers separately and do not copy an active database as a backup.

Repeat on each native platform; a Linux source build does not establish Windows or macOS installer operation. Signing/notarization, upgrade/data retention, and actual public GitHub release artifacts require separate verification and deliberate release authorization.
