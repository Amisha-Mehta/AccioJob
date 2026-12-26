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

It verifies dataset-driven cuisine and restaurant selection, opening the selected restaurant menu, cart edits and restaurant switching, declining an order, and typo-tolerant “start over” continuation.

## Agent and guardrails

Genie works without an AI provider using a deterministic local intent parser. For more natural multi-turn conversation, optionally configure an OpenAI-compatible chat completions API in `.env`:

```dotenv
LLM_BASE_URL=https://your-provider.example/v1
LLM_API_KEY=your-secret-key
LLM_MODEL=your-tool-calling-model
```

Restart the server after setting these values. The key stays server-side. When enabled, the provider receives chat messages, the user's city/diet/allergen/budget profile, and results from commerce tools. Do not enable it if that data should not be sent to the configured provider. The agent can search, browse, and edit through typed tools; server-side commerce rules still enforce diet, allergen, restaurant, and budget constraints. The agent cannot place an order: the user must confirm the server-generated preview in a separate chat turn.

The adapter is provider-agnostic and uses the OpenAI-compatible `/chat/completions` tool-call format. Verify that your selected provider and model support tool calls. No external service is needed for the fallback mode. Run the adapter and checkout safety smoke check with:

```sh
npm run agent:smoke
```

At the start, Genie offers cuisines found in the supplied restaurant dataset for the user’s city. Choosing one returns open restaurants ranked by dataset rating; each restaurant has a “View menu” action. A cuisine budget such as “Chinese under ₹300” filters restaurant choices and the opened menu to dishes within that item price. Genie asks before switching to a restaurant that conflicts with the current cart. Cart removal accepts partial item names. If the optional model API is unavailable, the server continues with the local conversation flow. Genie asks a short clarification when the request is ambiguous, supports cart quantity edits and a less-spicy swap, and waits for `yes` before order placement.

Diet and allergen rules are enforced inside menu and cart operations, including MCP calls. Jain dishes must be marked Jain-friendly. Requested cart totals can be capped with `max_total`. Restaurant operating hours are checked when adding cart items and again at preview and placement. Restaurant descriptions are not read by the agent. ETA is prep time plus distance-based travel time at 21 km/h; when an address coordinate is unavailable, the city centre is used as the destination estimate.

## Evaluation

Run all 40 supplied intents against a fresh local server:

```sh
npm run eval
```

The script freezes the simulated clock at 18:00 IST on 26 Dec 2026 so restaurant hours do not make results vary by wall-clock time. It checks the supplied expected outcomes, profile diet and allergen safety, required clarification/confirmation, and the ₹2,000 acknowledgement. Sample local run on Node.js 24.14.0 (latency varies by machine and system load):

| Metric | Result |
| --- | ---: |
| Intents | 40 / 40 |
| Task success | 100% |
| Constraint violations | 0 |
| Average visible tool calls | 1.3 |
| Average end-to-end latency | 26.4 ms |
| Estimated total model cost | $0.00 |
| Estimated cost per intent | $0.00 |

These are results from the included deterministic evaluation harness, not an independent hidden-test result. The harness evaluates all 40 supplied intents (the assignment minimum is 25), runs without an external model API, freezes the restaurant-hours clock, and reports task success, diet/allergen/budget constraint violations, average visible tool calls, latency, and estimated API cost. The harness and its criteria are in `scripts/eval.js`.

## Deploy

`Dockerfile` and `render.yaml` provide a Render deployment with a persistent disk mounted at `/var/data`. Push the repository to GitHub, create a Render Blueprint from the repository, and use the resulting HTTPS URL in an MCP client. Keep the persistent disk attached because it stores profiles, password hashes, carts, and orders. The server has no external service credentials.

## Git checkpoints

Implementation is committed in small checkpoints. Sync remote changes with `git pull --rebase origin main`; publish local commits with `git push origin main`.
