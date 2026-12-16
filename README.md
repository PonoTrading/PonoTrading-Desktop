# PonoTrading Desktop

An open-source workspace for traders who want to investigate their own market data. The first working tool checks a file of price bars and reports the range, duplicate records and the first bar spanning a chosen price.

![PonoTrading local workspace with chats, agents and routines](docs/workspace.png)

**Development preview.** The Linux x64 prototype has reached the local workspace. Windows and Apple Silicon builds need independent testing. There are no signed installers, broker connections or live alerts in this preview.

## Try a two-bar study

With Python 3.11 or newer, run this from the repository root. The example is synthetic and runs offline without a model, account or package installation.

```sh
python overlay/skills/finance/pono-bars/scripts/bars.py overlay/skills/finance/pono-bars/example.csv --symbol DEMO --source synthetic --seconds 60 --level 101
```

Expect two bars, a high of 102, a low of 99 and a three-point range. The first bar spans 101. A price inside a bar's range does not establish an execution.

## Build the desktop

Install Python 3.11+, uv, Node 26.12.1 and pnpm 12.15.0. Run `python prepare.py` to verify and assemble [Hermes Agent v1.0.0](https://github.com/NousResearch/hermes-agent/tree/v1.0.0) with the files under `overlay/`. This downloads upstream source. For an existing archive use `--archive PATH`. Choose a new `--output PATH` for a second build. Edit tracked source under `overlay/` and keep generated trees out of commits.

| Target | From build/desktop |
| --- | --- |
| Windows 11 22H2+ | PowerShell, `./Start-PonoTrading.ps1` |
| Apple Silicon Mac, macOS 13+ | `bash Start-PonoTrading.sh` |
| Linux x64 | `bash Start-PonoTrading.sh` |

Use a short checkout path on Windows. Native dependencies may need C++ build tools, macOS command line tools or Linux GTK, NSS, ALSA and X11 development packages. See [platform checks](docs/platforms.md).

Choose **Continue locally**. Account login is disabled without independent developer configuration. Use a clean test workspace. The agent can access files and external services through enabled tools. The offline calculation works independently of the desktop.

## Build with us

- [Roadmap and first tasks](ROADMAP.md)
- [Submit an improvement](CONTRIBUTING.md)
- [Write a data adapter](docs/adapters.md)
- [Privacy and vulnerability reporting](SECURITY.md)

PonoTrading Desktop is an independent project based on Hermes. Code is available under the [MIT license](LICENSE) except where separate notices apply. Keep upstream notices. The Inter and Instrument Serif licenses are in `overlay/apps/desktop/src/pono/`. The project name and wave mark identify PonoTrading. No endorsement, third-party service access or market data rights are granted.
