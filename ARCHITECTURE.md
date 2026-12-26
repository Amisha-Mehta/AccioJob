# Architecture

## Components

- `src/server.js` serves the REST API, web app, and `/mcp` endpoint from one process.
- `src/auth.js` creates password-hashed accounts, bearer tokens, and profiles. Evaluator tokens are random and passwordless.
- `src/commerce.js` owns restaurant search, ETA, menu filtering, cart mutation, confirmation, and order lifecycle rules. REST, MCP, and Genie use these same operations.
- `src/mcp.js` exposes the eight MCP tools with JSON Schema input and output definitions over Streamable HTTP.
- `src/store.js` loads the immutable catalogue and persists user state to an atomic JSON file. `TWIGGY_STATE_PATH` controls the file path; deployment mounts persistent storage.
- `public/` contains the responsive chat, profile, and cart interface. Cuisine chips are derived from restaurants in the selected city. `/api/chat` presents open restaurants in rating order, opens their filtered menus, and reports the commerce tools it called.
- `src/agent.js` optionally uses an OpenAI-compatible tool-calling model. Tool execution and order confirmation remain in server code; provider errors fall back to the local conversation flow.
- `scripts/eval.js` runs the 40 public intents offline; `scripts/mcp-smoke.js` exercises MCP initialize/list/call/auth; `scripts/chat-flow-smoke.js` checks cuisine, restaurant, menu, cart-switch, and follow-up flows; `scripts/agent-smoke.js` checks model tool calls and provider failure behavior with a mock API.

## Trust and safety boundaries

Restaurant descriptions are untrusted catalogue content and are omitted from agent context and tool results. The commerce layer enforces diet and allergen filters even if a client asks for an unsafe dish. A confirmation ID is random, user-scoped, expires in five minutes, and binds to the cart contents at preview time. Any cart edit makes that confirmation unusable. Placement rechecks the restaurant's hours and requires the confirmation ID. Orders over ₹2,000 need another acknowledgement.

## Data flow

```text
Browser chat ─┐
              ├─ bearer auth ─> shared commerce operations ─> user state file
MCP client ───┘                       │
                                      └─ seeded JSON catalogue
```

## Known implementation limits

The agent is deterministic and local; it does not use an LLM, so conversational language coverage is intentionally limited. State storage is a single-process JSON store rather than a multi-instance database. The deployment blueprint uses one persistent volume and should run as one instance. Delivery timing is simulated from prep time and distance; status moves through the lifecycle when tracked. The UI displays tool traces after a response rather than streaming them token by token.
