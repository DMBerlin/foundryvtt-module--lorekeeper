# Contributing to Lorekeeper

Thanks for helping! Bug reports, translations and pull requests are all welcome.

## Before you start
- Search the [issues](https://github.com/DMBerlin/foundryvtt-module--lorekeeper/issues) first; open one to discuss larger changes before writing code.
- Read [docs/DESIGN_DECISIONS.md](docs/DESIGN_DECISIONS.md). Lorekeeper must stay **system-agnostic** and **dependency-free**, and should use Foundry's native APIs wherever they exist.
- [AGENTS.md](AGENTS.md) (in Portuguese) describes the architecture and conventions in detail.

## Setup
You need Node.js 22+ and a local Foundry VTT v14.

```bash
git clone https://github.com/DMBerlin/foundryvtt-module--lorekeeper.git
cd foundryvtt-module--lorekeeper
make link    # symlink into Foundry Data/modules (override FOUNDRY_DATA=... if needed)
make check   # must pass before every commit
```

There is no build step. Reload Foundry (F5) to see changes.

For UI or Foundry-integration changes, also run the optional Playwright smoke test against a
disposable world (`make smoke`, see [`tests/e2e/README.md`](tests/e2e/README.md)).

## Guidelines
- **Text:** every visible string goes through `{{lkLocalize "LOREKEEPER..."}}` in templates and `localize`/`format` from `scripts/i18n.mjs` in code. Add each key to **both** `lang/en.json` and `lang/pt-BR.json`; `make check` enforces it.
- **Logic:** keep pure, testable logic in `scripts/data/helpers.mjs` and add a test in `tests/` for behavior you add or fix (`node --test`).
- **Styling:** use `--lk-*` tokens rather than hard-coded colors.
- **Accessibility:** icon-only buttons need an `aria-label`; interactive elements must be real buttons or links.
- **Changelog:** record user-facing changes with `node tools/changelog.mjs add <Added|Changed|Fixed|Removed|Security> "<text>"`.

## Commits and pull requests
- Use [Conventional Commits](https://www.conventionalcommits.org/) on a single line, e.g. `fix(ui): keep badge inside button`.
- Keep commits atomic: one logical change each.
- Fill in the pull request template, including how you tested in Foundry.

## Translations
Copy `lang/en.json` to `lang/<code>.json`, translate the values, add the language to
`module.json` and to `LANGUAGE_MODES` in `scripts/constants.mjs`, then run `make check`.

By contributing you agree that your work is released under the [MIT License](LICENSE) and
that you will follow the [Code of Conduct](CODE_OF_CONDUCT.md).
