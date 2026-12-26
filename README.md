# Twiggy Genie

Twiggy Genie is a food ordering assistant with a small commerce API, a remote MCP endpoint, and a web chat with visible tool activity and a live cart. It is built with Node.js and the supplied 120-restaurant, 3,000-dish, 40-intent dataset.

## Run locally

Requires Node.js 20 or later and no package install.

```sh
npm start
```

Open `http://localhost:3000`. Create an account, set your diet and allergens, then ask Genie for a meal. User profiles, carts, confirmations, and orders are persisted in `.data/state.json` (ignored by Git). Set `TWIGGY_STATE_PATH` to change the location.

## API and authentication

Sign up at `POST /api/auth/signup` with `{ "email", "password", "profile": { "name", "phone", "address": { "label" }, "diet", "allergens", "city", "budget" } }`. New accounts require a name, valid phone number, and delivery address. Passwords are stored as scrypt hashes. Use the returned random bearer token in the `Authorization` header. `POST /api/auth/login` returns a new token. Registered accounts must also have those delivery details before a normal or group order can be placed.

For local evaluation, the automated-evaluation contract can create a fresh passwordless user:

```sh
curl -X POST http://localhost:3000/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

The response is `{ "token": "..." }`. Use it as `Authorization: Bearer ...` for MCP and authenticated API calls. This route is disabled in production unless `ENABLE_EVAL_AUTH=true` is explicitly set.

REST routes include `GET /api/restaurants`, `GET /api/restaurants/:id/menu`, `GET /api/cart`, `POST /api/cart/items`, `POST /api/orders/preview`, `POST /api/orders`, `GET /api/orders/:id`, `GET /api/orders/:id/stream`, and `DELETE /api/orders/:id`. All user data is scoped to the bearer token's user. Order preview IDs expire after five minutes and are invalidated by cart edits. Placement always requires the preview ID; totals over ₹2,000 require a second explicit acknowledgement.

## MCP

The Streamable HTTP endpoint is `POST /mcp`. It supports `initialize`, `tools/list`, and `tools/call` for these typed tools:

`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`.

For a deployed URL, create or log in to a normal user account, then connect an MCP client to `https://YOUR-HOST/mcp` and provide the returned bearer token as the `Authorization: Bearer ...` header. Do not use the evaluator-token route in production; it is disabled there by default. The MCP Inspector can connect to the Streamable HTTP URL; see [MCP Inspector](https://github.com/modelcontextprotocol/inspector). Local protocol smoke check:

```sh
npm run mcp:smoke
```

The smoke script initializes the MCP endpoint, lists all eight tools, calls restaurant search, and checks invalid-token rejection. Chat flow smoke check:

```sh
npm run chat:smoke
```

It verifies dataset-driven cuisine and restaurant selection, opening the selected restaurant menu, cart edits and restaurant switching, streaming chat, past-order memory, live lifecycle updates, declining an order, and typo-tolerant “start over” continuation. Order updates are pushed over authenticated SSE while the simulator advances every 30 seconds by default. `TWIGGY_ORDER_STEP_MS` can shorten that interval for local demonstrations.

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

The profile panel lets a user set their name, phone, delivery address label, diet, city, allergens, and default budget. Genie treats the saved budget as a consent threshold: it pauses before an add or edit would exceed it, then continues only after the user says yes. MCP `preview_order` exposes `requires_budget_confirmation`; MCP and REST placement reject an over-budget order unless the caller passes `confirm_budget: true`. The normal order preview and final yes are still required, and orders above ₹2,000 keep the separate second-confirmation rule.

Chat uses `POST /api/chat/stream` (Server-Sent Events) to stream status, tool activity, reply text, and the final cart/menu/restaurant result. The plain JSON `POST /api/chat` route remains available to API clients. After an order is confirmed in chat, the browser subscribes to `/api/orders/:id/stream` and updates its status as the simulator advances. “My usual” restores the user's latest safe order from the dataset, rechecks current availability and preferences, and previews it before asking for confirmation.

At the start, Genie offers safe dataset menu picks for the current time of day and user's city. Selecting a pick opens that restaurant's menu; users can still ask for any cuisine by name. Restaurant search ranks open matches by dataset rating, and a cuisine budget such as “Chinese under ₹300” filters restaurant choices and the opened menu to dishes within that item price. Genie asks before switching to a restaurant that conflicts with the current cart. Cart removal accepts partial item names. If the optional model API is unavailable, the server continues with the local conversation flow. Genie asks a short clarification when the request is ambiguous, supports cart quantity edits and a less-spicy swap, and waits for `yes` before order placement.

Diet and allergen rules are enforced inside menu and cart operations, including MCP calls. Allergens mentioned in the current request are also applied for that turn; aliases such as “peanuts,” “milk,” and “shrimp” are matched to the supplied dataset's tags. The cart is checked again at preview and placement, so profile edits cannot make an unsafe old cart orderable. Jain dishes must be marked Jain-friendly. Requested cart totals can be capped with `max_total`. Restaurant operating hours are checked when adding cart items and again at preview and placement. Restaurant descriptions are not passed to the agent, and instruction-like restaurant or dish names are filtered. ETA is prep time plus distance-based travel time at 21 km/h; when an address coordinate is unavailable, the city centre is used as the destination estimate.

Run the focused guardrail check with:

```sh
npm run guardrails:smoke
```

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
| Average end-to-end latency | 34.2 ms |
| Estimated total model cost | $0.00 |
| Estimated cost per intent | $0.00 |

These are results from the included deterministic evaluation harness, not an independent hidden-test result. The harness evaluates all 40 supplied intents (the assignment minimum is 25), runs without an external model API, freezes the restaurant-hours clock, and reports task success, diet/allergen/budget constraint violations, average visible tool calls, latency, and estimated API cost. The harness and its criteria are in `scripts/eval.js`. `WALKTHROUGH.md` explains the confirmation design, ask-versus-act behavior, a fixed evaluation failure, current results, and bonus feature demos.

## Deploy

`Dockerfile` and `render.yaml` provide a Render deployment with a persistent disk mounted at `/var/data`. Push the repository to GitHub, create a Render Blueprint from the repository, and use the resulting HTTPS URL in an MCP client. Keep the persistent disk attached because it stores profiles, password hashes, carts, and orders. The server has no external service credentials.

## Git checkpoints

Implementation is committed in small checkpoints. Sync remote changes with `git pull --rebase origin main`; publish local commits with `git push origin main`.

## Bonus: voice and Hinglish

The chat accepts common Hinglish order phrases and confirmation replies (for example, “mujhe menu dikhao”, “peanut ke bina”, “do bana do”, “haanji”, and “nahi”). Normalization happens before the same deterministic conversation and commerce guardrails run; it does not bypass diet, allergen, budget, or confirmation checks.

The web chat has optional speech input and read-aloud replies using the browser Web Speech APIs. Voice input uses the browser's `en-IN` recognition locale and fills the message box before sending the transcript through the normal chat flow. Users must press Send (or the voice button submits the recognized transcript) and still confirm an order in chat. Voice replies are off by default and can be enabled with the “Voice replies” control. Availability and recognition quality depend on the browser; Chrome-based browsers generally provide the best Web Speech support. No audio is stored by Twiggy Genie.

## Bonus: group orders

Start a group from a cart that belongs to one restaurant and share its invitation URL. Friends sign in to their own Twiggy Genie accounts, then join from that URL. Each participant adds to their own group section; their account cart is not shared. The API checks every participant's diet, allergens, and saved budget, and checks that the selected restaurant is still open. Only the group host can create the combined preview and place the order. Placement requires the preview's short-lived, single-use confirmation ID and a second yes above ₹2,000. Group routes are covered by `npm run group:smoke`.

The invitation URL is a bearer invitation: anyone who has it can request to join while the group is open, and must still authenticate as a Twiggy Genie user. Treat it like a private link. Group member identity and saved preferences are read from that member's authenticated account, not accepted from the request body.

## Bonus: time of day suggestions

`GET /api/suggestions` chooses a local Asia/Kolkata daypart and ranks real restaurant/menu data for the authenticated user's city. It applies open restaurant, diet, allergen, and saved budget constraints before returning the suggestions shown in the chat. The schedule and filtering are deterministic and use no weather or third-party API. Verify the five dayparts and safe suggestions with `npm run suggestions:smoke`.
