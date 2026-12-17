# Platform checks

The first push creating public `main` starts three independent GitHub Actions jobs. Later runs are manual under **Actions → PonoTrading desktop checks → Run workflow**. Choose **all** or one runner. The default Mac check uses **macos-latest**. Choose **macos-15** for the older image. The jobs use standard hosted runners, run the data tests, build from source and open a temporary local profile. A setup job caches the pinned upstream source (the optional archive_run input can seed a cold cache from a previous run) and shares it as a one-day workflow artifact. Each runner independently checks its SHA-256 digest before extraction. The jobs do not publish installers or use broker credentials.

| Runner | Target | Local test from a fresh source checkout |
| --- | --- | --- |
| Windows 2025 | x64 | `python prepare.py` then `.\build\desktop\Start-PonoTrading.ps1 -Smoke` in PowerShell |
| macOS latest or 15 | Apple Silicon | `python3 prepare.py` then `bash build/desktop/Start-PonoTrading.sh --smoke` |
| Ubuntu 24.04 | x64 | `python3 prepare.py` then `bash build/desktop/Start-PonoTrading.sh --smoke` |

Install the prerequisites in the [README](../README.md) first. Run preparation once per checkout. On Windows use a short path such as `C:\Pono`. If the source is already assembled, run only the launcher command. A successful test prints `PonoTrading local workspace ready` with the OS and architecture and exits successfully. It checks the title, theme, Discord button, local gateway connection and welcome screen. It does not authenticate with Discord or place trades.

For manual checks, omit the smoke flag, choose **Continue locally**, change the theme, quit and reopen. Confirm the theme persists. Record OS version, architecture, commit, result and any sanitized error message. Never upload profiles or raw debug logs. A passing build does not establish signed installer support.

The public project tracks Pono changes separately. The verified source archive is expanded locally, excluding upstream workflows and the optional Unbroker directory. A checksum mismatch stops assembly. Review the upstream tag, dependency changes, login integrations, notices and regression tests before changing the digest.
