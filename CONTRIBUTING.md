# Contributing

Start with a [roadmap task](ROADMAP.md), report a reproducible problem in Issues or propose a design in Discussions. Include one concrete trading question and an expected result. Use respectful, specific feedback and follow our [community rules](CODE_OF_CONDUCT.md).

Fork the repository, branch from main and open a small pull request. Include the problem, a synthetic example, test output, platforms tested and any limitations. Disclose new dependencies, external requests, license terms and costs. Contribute only code and assets you can license under the project's terms. Maintainers review and merge changes.

We welcome cross-platform fixes, security reviews, reproducible analytics, accessibility and new features. Default developer/source builds can enter with **Continue locally**, without Pono credentials or an internet connection. Developers and forks may configure a separate test sign-in project. The official distribution is a different build mode: it compiles the validated public-client configuration from maintainers' release inputs and requires Discord sign-in. A fresh official launch needs an online sign-in; while the current in-memory session remains valid, local tools can work offline. This is not a Discord guild check, paid-tier check, or proof of a signed installer. Use synthetic fixtures rather than copying deployment settings or trying to publish an official binary. See [desktop sign-in and distribution](docs/desktop-discord.md).

## Where to work

| Area | Location |
| --- | --- |
| Application and theme | overlay/apps/desktop |
| Data engine, analytics and level studies | overlay/skills/finance/pono-bars/scripts/bars.py |
| Skills | overlay/skills/finance |
| Connector interface and examples | [Adapter guide](docs/adapters.md) and examples |
| Test fixtures and regression coverage | overlay/tests/skills and tests |
| Desktop extensions | [Hermes desktop plugin SDK](https://github.com/NousResearch/hermes-agent/tree/v1.0.0/apps/desktop/src/plugins) |
| Community proposals | GitHub Discussions and Issues |

## Run the contributor checks

From the repository root, run these fixture checks with Python 3.14 and Node 26.12.1. They do not build Electron or require account, signing, or model credentials. Optional local Parquet tests may skip unless the documented PyArrow dependency is installed.

```sh
python -m unittest discover -s tests
python -m unittest discover -s overlay/tests/skills -p "test_pono*.py"
node --experimental-strip-types --test tests/pono-bars-bridge.test.mts tests/pono-chart-bridge.test.mts tests/pono-research-bridge.test.mts tests/pono-fundedflow.test.mts tests/pono-fundedflow-ipc.test.mts tests/pono-store-bridge.test.mts tests/pono-presentation.test.mjs
```

The [contributor workflow](.github/workflows/pono-contributor-checks.yml) uses read-only repository access for pull requests against main, with no release inputs, uploads, or published artifacts. The heavier [desktop checks](.github/workflows/pono-desktop.yml) run separately. Fixture checks do not certify a live OAuth callback, GUI launch, signing, or platform installers. Run the relevant platform smoke checks for desktop-specific changes and report exactly what you tested.

Use deterministic functions for prices, risk and statistics. A model may request and explain a calculation. Return the input source, time range, assumptions and validation failures. Keep permissions narrow and network access explicit. Never submit real account exports, licensed feeds, user profiles or credentials.

When changing an upstream file, place the modified copy at its matching overlay path. Preserve license notices and document changes to third-party components. Reviewers should check the upstream diff before updating the pinned version.
