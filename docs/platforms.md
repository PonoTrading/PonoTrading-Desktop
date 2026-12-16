# Platform checks

After assembly, run the platform launcher with -BuildOnly or --build-only to compile. Use -Smoke on Windows or --smoke on macOS and Linux for a separate test profile and local startup check. The manual GitHub Actions workflow runs all three on request. Runner charges may apply. It does not publish artifacts.

Record OS version, architecture, commit and whether local startup, theme persistence and shutdown succeeded. Never upload profiles or raw debug logs. A passing build does not establish signed installer support.

The public project tracks Pono changes separately. The verified source archive is expanded locally, excluding upstream workflows and the optional Unbroker directory. A checksum mismatch stops assembly. Review the upstream tag, dependency changes, login integrations, notices and regression tests before changing the digest.
