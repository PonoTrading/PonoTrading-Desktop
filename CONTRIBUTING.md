# Contributing

Start with a [roadmap task](ROADMAP.md), report a reproducible problem in Issues or propose a design in Discussions. Include one concrete trading question and an expected result. Use respectful, specific feedback and follow our [community rules](CODE_OF_CONDUCT.md).

Fork the repository, branch from main and open a small pull request. Include the problem, a synthetic example, test output, platforms tested and any limitations. Disclose new dependencies, external requests, license terms and costs. Contribute only code and assets you can license under the project's terms. Maintainers review and merge changes. We welcome contributors who improve the shared application, especially cross-platform bugs, security reviews, reproducible analytics, accessibility, and new features. The default developer assembly works locally without Pono credentials so contributors can build and test a change. Only the official distribution requires Pono Discord sign-in; verify that behavior with synthetic account fixtures rather than attempting to publish an official binary or copying its credentials.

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

Run both checks before proposing changes.

```sh
python -m unittest discover -s overlay/tests/skills -p test_pono_bars_skill.py
python -m unittest discover -s tests
```

Use deterministic functions for prices, risk and statistics. A model may request and explain a calculation. Return the input source, time range, assumptions and validation failures. Keep permissions narrow and network access explicit. Never submit real account exports, licensed feeds, user profiles or credentials.

When changing an upstream file, place the modified copy at its matching overlay path. Preserve license notices and document changes to third-party components. Reviewers should check the upstream diff before updating the pinned version.
