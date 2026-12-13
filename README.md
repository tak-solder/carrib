# carrib

A real-time 1v1 browser game prototype that runs on Cloudflare Workers and Durable Objects.

Each player commands two squads on a grid. Squads pick up packages that appear near the center and carry them back to their home column to score. Players can also drop walls to force the other side to take the long way around. The player with more points after three minutes wins. In a match between two people, a player who alone stays disconnected for 15 seconds loses (`disconnectForfeitMs`); nothing happens while both are disconnected.

This is an early prototype. Rules and numbers are still being tuned.

## How to play

1. Open the page, pick the rules and press **部屋を作る** (create room). **通常** (normal) gives each player two squads. **イージー** (easy, `?mode=easy`) gives one squad each and packages half as often (every 6 seconds instead of 3). The room keeps the rules of the person who opened it, also for rematches.
2. Open the same URL in a second tab or send it to a friend.
3. Once both players are in, a 5-second countdown starts. During it, each player picks the starting cells of their squads in their own home row. Squads you do not move stay in the middle of the row. Neither player sees the other's placement until the match starts.

Controls (PC only):

- Each player sees the board turned so that their own home is the bottom row and the opponent's is the top row.
- `1` / `2` or click one of your squads to select it.
- During the countdown, click a cell of your home row to put the selected squad there. The next squad is selected after each placement.
- Left-click a cell to send the selected squad there. Squads pick up a package when they walk over it. Hold Shift to send it onto a cell where another of your squads stands.
- Right-click within 0.2 cells of a grid line, or press `W` and then left-click anywhere, to place a wall. The wall goes on the grid line nearest to the pointer, covers the border next to the pointer and reaches toward the pointer's half. A preview shows where it would go: outside wall mode only near a line, where right-click works.
- Deliver a package to your home row to score. With a carrying squad selected, clicking any of your home cells sends it there, even one where another squad stands.

Wall rules:

- Walls lie on the borders between cells and are two cells long, as in Quoridor. Squads cannot cross them.
- Walls cannot overlap or cross each other. They may touch end to end or meet in a T.
- Walls cannot run along a home row, so a squad can always walk along its home. A wall between a home row and the row next to it is fine.
- A wall cannot close the border a squad is crossing at that moment. Squads and packages on the cells next to a wall do not matter.
- A wall that would split the board into separate areas is refused.
- Each player starts with one wall and regains one every 15 seconds, up to 5 in stock.
- A wall disappears 30 seconds after it is placed (`wall.lifetimeMs`; `null` keeps walls). It fades over its last 5 seconds but stays visible until it is gone.
- The more of your squads stand in your home column, the faster walls come back, up to twice as fast with all of them there (one every 7.5 seconds).

## Development

Requirements: pnpm and Node.js 22.23 or later in the 22 line, 24.22 or later in the 24 line, or 26.12 or later in the 26 line (what cf supports). Node 23, 25 and 26 before 26.12 are not supported.

The project uses [cf](https://developers.cloudflare.com/cf/), the Cloudflare CLI. Its settings live in `cloudflare.config.ts`. `cf build` and `cf dev` run [Vite](https://vite.dev/) (`vite.config.ts`): Vite bundles the browser client from `index.html`, and `@cloudflare/vite-plugin` builds the Worker.

```sh
pnpm install
pnpm dev            # `cf dev`: Vite dev server with the Worker, reloads on change
pnpm test           # all tests (pnpm test:rules / pnpm test:worker for one group)
pnpm typecheck
pnpm lint           # oxlint
pnpm format         # oxfmt (pnpm format:check only reports)
pnpm build          # `cf build` into .cloudflare/output
```

`cf dev` runs Durable Objects locally, so two browser tabs on `localhost:8787` can play each other without a Cloudflare account.

### Tests

- `test/*.test.ts` are rule tests for the pure simulation in `src/shared`. They are fast and need nothing else.
- `test/worker/` runs inside workerd through `@cloudflare/vitest-plugin`, which reads `cloudflare.config.ts`. The tests call the real Worker and `MatchRoom` Durable Object and talk to them over WebSockets.

Every pull request runs lint, format check, type check, tests and a build in GitHub Actions (`.github/workflows/ci.yml`).

## Deploying

Deploys live in their own workflow, `.github/workflows/deploy.yml`. When the CI workflow passes for a push to `main`, it starts and:

1. runs `cf build` on the commit CI checked,
2. applies D1 migrations from `migrations/` (skipped while that folder has no `.sql` files),
3. runs `cf deploy --prebuilt`.

If CI fails, nothing is deployed. If `main` has moved on by the time a deploy starts, that older commit is skipped so production never goes back.

Pull requests never deploy and never see the Cloudflare secrets, including pull requests from forks. Until the secrets below exist, the deploy job only prints a warning and skips.

### One-time setup

1. Create a Cloudflare API token (Cloudflare dashboard → My Profile → API Tokens). The "Edit Cloudflare Workers" template covers Workers deploys; add **Account → D1 → Edit** for migrations. Limit it to your account.
2. In the GitHub repository settings (Secrets and variables → Actions), add the repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

### Adding D1

1. Create the database once: `pnpm exec cf d1 create --name <name>` (signed in with `cf auth login`). Note the database ID it prints.
2. Add the ID as the repository **variable** `D1_DATABASE_ID` (Secrets and variables → Actions → Variables).
3. Add a binding in `cloudflare.config.ts`, for example `DB: bindings.d1({ name: "<name>" })` under `worker.env`.
4. Create migrations with `pnpm db:migration:new <what-it-does>`, which writes `migrations/0001_<what-it-does>.sql`.

The next push to `main` applies new migrations before deploying the code that uses them.

## Project layout

| Path                       | What it holds                                                                                |
| -------------------------- | -------------------------------------------------------------------------------------------- |
| `src/shared/config.ts`     | All tunable rules (board size, speeds, wall stock, match length)                             |
| `src/shared/game.ts`       | The simulation: `createMatch`, `applyCommand`, `step`                                        |
| `src/shared/types.ts`      | Game state and the `Command` type players send                                               |
| `src/shared/protocol.ts`   | WebSocket messages and input validation                                                      |
| `src/shared/ai.ts`         | The `Controller` interface for AI opponents and the driver that asks them for decisions      |
| `src/shared/bots/`         | Built-in bots (`simple.ts`: a rule bot that fetches packages and walls off the opponent)     |
| `src/worker/`              | Worker entry point and the `MatchRoom` Durable Object (one per room)                         |
| `src/worker/seats.ts`      | Who sits in each seat (a person or an AI) and when seats are freed                           |
| `src/worker/rate-limit.ts` | Per-socket message rate limit                                                                |
| `index.html`               | The page. Vite bundles it with `src/client/`                                                 |
| `src/client/`              | Browser client (Canvas 2D). `view.ts` turns the board so each player's home is at the bottom |

The server is authoritative. Browsers only send commands (`move` a squad to a cell, `placeWall` on a cell), and the Durable Object validates them, runs the simulation and broadcasts snapshots. AI opponents produce the same commands: a seat can hold a person or an AI, and the room asks the AI for a decision at an interval set by its difficulty (`aiDecisionIntervalMs` in `src/shared/config.ts`) without pausing the match.

## Playing against the bot

There is no button for it yet. Open a new room with `opponent=bot` added to the URL, for example `http://localhost:8787/?room=TEST1&opponent=bot`. The match starts right away against the simple bot. This only works for a room nobody is in yet.
