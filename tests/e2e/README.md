# End-to-end smoke test

`smoke.mjs` drives a real Foundry VTT v14 world with Playwright, as a GM and (optionally) as a player.
It is **not** part of `make check` or CI because it needs a licensed Foundry server.

> Use a disposable world: the test seeds and then removes Lorekeeper demo data.

## Setup
1. Start Foundry with the module installed (`make link`) and enabled in a test world.
2. Install the test dependency once:
   ```bash
   cd tests/e2e && npm install && npx playwright install chromium
   ```

## Run
```bash
FOUNDRY_URL=http://localhost:30000 LK_GM_USER=Gamemaster LK_PLAYER_USER=Player make smoke
```

| Variable | Default | Purpose |
| --- | --- | --- |
| `FOUNDRY_URL` | `http://localhost:30000` | Running Foundry server with the world launched |
| `LK_GM_USER` | `Gamemaster` | GM user name on the join screen |
| `LK_PLAYER_USER` | _(unset)_ | Player user name; enables the player checks (a second player in the world enables the checks for grants to someone else) |
| `LK_PASSWORD` | _(empty)_ | Password shared by both users |
| `CHROME_PATH` | _(Playwright Chromium)_ | Custom Chromium executable |

The script exits non-zero when any step fails and reports console errors from either session.
