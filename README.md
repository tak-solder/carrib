# carrib

A real-time 1v1 browser game prototype that runs on Cloudflare Workers and Durable Objects.

Each player commands three squads on a grid. Squads pick up packages that appear near the center and carry them back to their home column to score. Players can also drop walls to force the other side to take the long way around. The player with more points after three minutes wins.

This is an early prototype. Rules and numbers are still being tuned.

## How to play

1. Open the page and press **部屋を作る** (create room).
2. Open the same URL in a second tab or send it to a friend.
3. The match starts after a short countdown once both players are in.

Controls (PC only):

- `1` / `2` / `3` or click one of your squads to select it.
- Left-click a cell to send the selected squad there. Squads pick up a package when they walk over it.
- Right-click a cell, or press `W` and then left-click, to place a wall.
- Deliver a package to your own home column (blue: left, red: right) to score.

Wall rules:

- Each player regains one wall every 10 seconds, up to 5 in stock.
- The more of your squads stand in your home column, the faster walls come back.
- Walls cannot go on home columns or on cells with a squad or package.
- A wall that would split the board into separate areas is refused.

## Development

Requirements: Node.js 22.23+ (or 24.22+) and pnpm.

The project uses [cf](https://developers.cloudflare.com/cf/), the Cloudflare CLI. Its settings live in `cloudflare.config.ts`; cf builds with the Wrangler bundler, configured in `wrangler.config.ts`.

```sh
pnpm install
pnpm dev            # builds the client and starts `cf dev` on http://localhost:8787
pnpm dev:client     # optional: rebuild the client on change (run in another terminal)
pnpm test           # all tests (pnpm test:rules / pnpm test:worker for one group)
pnpm typecheck
pnpm lint           # oxlint
pnpm format         # oxfmt (pnpm format:check only reports)
pnpm build          # client bundle and `cf build` into .cloudflare/output
```

`cf dev` runs Durable Objects locally, so two browser tabs on `localhost:8787` can play each other without a Cloudflare account.

### Tests

- `test/*.test.ts` are rule tests for the pure simulation in `src/shared`. They are fast and need nothing else.
- `test/worker/` starts the real Worker and `MatchRoom` Durable Object in workerd through Wrangler's test harness and talks to them over WebSockets. The harness reads Wrangler settings, so `test/worker/harness.ts` derives them from `cloudflare.config.ts`.

Every pull request runs lint, format check, type check, tests and a build in GitHub Actions (`.github/workflows/ci.yml`).

## Project layout

| Path                     | What it holds                                                        |
| ------------------------ | -------------------------------------------------------------------- |
| `src/shared/config.ts`   | All tunable rules (board size, speeds, wall stock, match length)     |
| `src/shared/game.ts`     | The simulation: `createMatch`, `applyCommand`, `step`                |
| `src/shared/types.ts`    | Game state and the `Command` type players send                       |
| `src/shared/protocol.ts` | WebSocket messages and input validation                              |
| `src/worker/`            | Worker entry point and the `MatchRoom` Durable Object (one per room) |
| `src/client/`            | Browser client (Canvas 2D)                                           |
| `client/`                | Static HTML and CSS                                                  |

The server is authoritative. Browsers only send commands (`move` a squad to a cell, `placeWall` on a cell), and the Durable Object validates them, runs the simulation and broadcasts snapshots. An AI opponent can plug in later by producing the same commands.
