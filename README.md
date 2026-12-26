# Twiggy Genie

Twiggy Genie is a food ordering assistant with a small commerce API, a remote MCP endpoint, and a web chat with visible tool activity and a live cart. It is built with Node.js and the supplied 120-restaurant, 3,000-dish, 40-intent dataset.

## Run locally

Requires Node.js 20 or later and no package install.

```sh
npm start
```

Open `http://localhost:3000`. Create an account, set your diet and allergens, then ask Genie for a meal. User profiles, carts, confirmations, and orders are persisted in `.data/state.json` (ignored by Git). Set `TWIGGY_STATE_PATH` to change the location.

## API and authentication

Sign up at `POST /api/auth/signup` with `{ "email", "password", "profile": { "diet", "allergens", "city", "budget", "address" } }`. Passwords are stored as scrypt hashes. Use the returned random bearer token in the `Authorization` header. `POST /api/auth/login` returns a new token.

The automated-evaluation contract creates a fresh passwordless user:

```sh
curl -X POST http://localhost:3000/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

The response is `{ "token": "..." }`. Use it as `Authorization: Bearer ...` for MCP and authenticated API calls.

REST routes include `GET /api/restaurants`, `GET /api/restaurants/:id/menu`, `GET /api/cart`, `POST /api/cart/items`, `POST /api/orders/preview`, `POST /api/orders`, `GET /api/orders/:id`, and `DELETE /api/orders/:id`. All user data is scoped to the bearer token's user. Order preview IDs expire after five minutes and are invalidated by cart edits. Placement always requires the preview ID; totals over ₹2,000 require a second explicit acknowledgement.

## MCP

The Streamable HTTP endpoint is `POST /mcp`. It supports `initialize`, `tools/list`, and `tools/call` for these typed tools:

`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`.

For a deployed URL, connect an MCP client to `https://YOUR-HOST/mcp` and provide the bearer token from `/api/eval/token` as the Authorization header. The MCP Inspector can connect to the Streamable HTTP URL; see [MCP Inspector](https://github.com/modelcontextprotocol/inspector). Local protocol smoke check:

```sh
npm run mcp:smoke
```

The smoke script initializes the MCP endpoint, lists all eight tools, calls restaurant search, and checks invalid-token rejection. Chat flow smoke check:

```sh
npm run chat:smoke
```

It verifies menu browsing, selecting a menu item, declining an order, and clearing a cart after answering “no” to a keep-or-start-over question. Restaurant descriptions are never passed to the agent or treated as instructions.

## Agent and guardrails

Genie currently uses a deterministic local intent parser, so no model key is required and its estimated model cost is zero. It supports basic food and constraint matching, asks when a request is vague, shows the current restaurant’s safe menu with add buttons, supports cart quantity edits and a less-spicy swap, shows a cart preview, and waits for `yes` before order placement. Short replies such as “yes” and “no” are interpreted against the pending confirmation or cart question.

Diet and allergen rules are enforced inside menu and cart operations, including MCP calls. Jain dishes must be marked Jain-friendly. Requested cart totals can be capped with `max_total`. Restaurant operating hours are checked when adding cart items and again at preview and placement. Restaurant descriptions are not read by the agent. ETA is prep time plus distance-based travel time at 21 km/h; when an address coordinate is unavailable, the city centre is used as the destination estimate.

## Evaluation

Run all 40 supplied intents against a fresh local server:

```sh
npm run eval
```

The script freezes the simulated clock at 18:00 IST on 26 Dec 2026 so restaurant hours do not make results vary by wall-clock time. It checks the supplied expected outcomes, profile diet and allergen safety, required clarification/confirmation, and the ₹2,000 acknowledgement. Measured locally on Node.js 24:

| Metric | Result |
| --- | ---: |
| Intents | 40 / 40 |
| Task success | 100% |
| Constraint violations | 0 |
| Average visible tool calls | 1.3 |
| Average latency | 72.0 ms |
| Estimated model cost | $0.00 |

These are results from the included deterministic evaluation harness, not an independent hidden-test result. The harness and its criteria are in `scripts/eval.js`.

## Deploy

`Dockerfile` and `render.yaml` provide a Render deployment with a persistent disk mounted at `/var/data`. Push the repository to GitHub, create a Render Blueprint from the repository, and use the resulting HTTPS URL in an MCP client. Keep the persistent disk attached because it stores profiles, password hashes, carts, and orders. The server has no external service credentials.

## Git checkpoints

Implementation is committed in small checkpoints. Sync remote changes with `git pull --rebase origin main`; publish local commits with `git push origin main`.
