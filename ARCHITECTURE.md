# Architecture

## Components

- `src/server.js` serves the REST API, web app, and `/mcp` endpoint from one process.
- `src/auth.js` creates password-hashed accounts, bearer tokens, and validated profiles. The passwordless evaluator-token route is disabled in production unless explicitly enabled.
- `src/commerce.js` owns restaurant search, ETA, menu filtering, cart mutation, confirmation, and order lifecycle rules. REST, MCP, and Genie use these same operations.
- `src/mcp.js` exposes the eight MCP tools with JSON Schema input and output definitions over Streamable HTTP.
- `src/store.js` loads the immutable catalogue and persists user state to an atomic JSON file. `TWIGGY_STATE_PATH` controls the file path; deployment mounts persistent storage.
- `public/` contains the responsive chat, profile, and cart interface. Cuisine chips are derived from restaurants in the selected city. `/api/chat/stream` streams reply text and tool activity; `/api/orders/:id/stream` pushes lifecycle changes to an authenticated order card.
- `src/agent.js` optionally uses an OpenAI-compatible tool-calling model. Tool execution and order confirmation remain in server code; provider errors fall back to the local conversation flow.
- `scripts/eval.js` runs the 40 public intents offline; `scripts/mcp-smoke.js` exercises MCP initialize/list/call/auth; `scripts/guardrails-smoke.js` checks allergen aliases and injected catalog names; `scripts/chat-flow-smoke.js` checks cuisine, restaurant, menu, cart edits, streaming, preference memory, and live tracking; `scripts/agent-smoke.js` checks model tool calls and provider failure behavior with a mock API.

## Account and delivery profile

The public signup page requires name, phone number, city, and a delivery-address label alongside email and password. Diet, allergens, and budget are kept in the authenticated profile and can be changed in the app. The server validates the contact fields and refuses placement for registered accounts until delivery details are complete. Evaluator tokens remain passwordless and do not require contact fields, so deterministic assignment evaluations can create isolated users without collecting personal data.

## Trust and safety boundaries

Restaurant descriptions are untrusted catalogue content and are omitted from agent context and tool results. Instruction-like restaurant and dish names are filtered from commerce results. The commerce layer enforces diet and allergen filters even if a client asks for an unsafe dish; allergies stated in the current chat turn also filter tool results. Cart safety is rechecked at preview and placement. A confirmation ID is random, user-scoped, expires in five minutes, and binds to the cart contents at preview time. Any cart edit makes that confirmation unusable. Placement rechecks the restaurant's hours and requires the confirmation ID. Orders over ₹2,000 need another acknowledgement.

## Data flow

```text
Browser chat ─┐
              ├─ bearer auth ─> shared commerce operations ─> user state file
MCP client ───┘                       │
                                      └─ seeded JSON catalogue
```

## Streaming and preference memory

Chat SSE wraps the same local conversation/tool operations as the JSON route and emits progress, tool activity, reply chunks, and a final structured result. The order SSE endpoint advances the simulator on the server and emits changed statuses only to the authenticated owner. “My usual” loads the latest non-cancelled order for that user, verifies the current menu and profile constraints, then creates a new preview.

## Known implementation limits

The default agent is deterministic and local; conversational language coverage is narrower than a hosted model. State storage is a single-process JSON store rather than a multi-instance database. The deployment blueprint uses one persistent volume and should run as one instance. Delivery timing is simulated from prep time and distance; lifecycle updates are simulated rather than connected to a courier or restaurant.
