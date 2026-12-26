<div align="center">

# Twiggy Genie

### Dataset-grounded food discovery and ordering, with a human-confirmed checkout.

**Web experience** · **Commerce API** · **Authenticated MCP server**

</div>

![Twiggy Genie sign-up experience](docs/screenshots/signup.png)

<div align="center"><sub>Account setup captures delivery details and food preferences before checkout.</sub></div>

## Product at a glance

| Area | What the reviewer can inspect |
| --- | --- |
| Food discovery | Search restaurants by cuisine, city, rating, price, dietary fit, availability, and delivery estimate. |
| Ordering | Open a restaurant menu, edit a single-restaurant cart, preview the total, then explicitly confirm. |
| Personalization | Profile-based diet, allergens, city, address, and maximum budget are applied to results and orders. |
| Conversation | Multi-turn ordering, clarifying questions, cart edits, and common Hinglish requests. |
| Live behavior | Simulated order lifecycle, streamed chat activity, and order-status updates. |
| Dataset | Company-provided catalog: 120 restaurants, 3,000 dishes, and 40 sample intents. |

## System map

```mermaid
flowchart LR
    U[Customer] --> W[Web app]
    C[MCP client] --> M[Streamable HTTP /mcp]
    W --> A[Genie conversation layer]
    A --> E[Commerce rules]
    M --> E
    E --> R[Restaurant and dish dataset]
    E --> S[User-scoped state]
    E --> O[Cart, preview, and order lifecycle]
```

## Order and confirmation flow

```mermaid
flowchart LR
    A[Describe a craving] --> B[Search matching restaurants]
    B --> C[Choose restaurant]
    C --> D[Browse safe menu]
    D --> E[Add or edit cart]
    E --> F[Preview items, total, and ETA]
    F --> G{User confirms?}
    G -- No --> E
    G -- Yes --> H[Validate short-lived confirmation ID]
    H --> I[Place order]
    I --> J[PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED]
```

## MCP surface

| Stage | Tools | Contract |
| --- | --- | --- |
| Discover | `search_restaurants`, `get_menu` | Typed inputs and object-shaped output schemas. Search results are based on the supplied catalog. |
| Cart | `add_to_cart`, `view_cart` | User-scoped cart; diet, allergen, restaurant, and cart-limit checks run in commerce code. |
| Checkout | `preview_order`, `place_order` | Preview issues a user-bound confirmation ID that expires after five minutes; placement rejects missing, expired, or stale confirmations. |
| After checkout | `track_order`, `cancel_order` | Orders are isolated by user and follow the supported lifecycle and cancellation rules. |

**Connect an MCP client:** use the deployed URL ending in `/mcp` and a bearer token from an account created on that deployment. `place_order` requires the ID from `preview_order`; a chat reply alone cannot bypass that check.

## Guardrails

| Risk | Enforcement point |
| --- | --- |
| Diet or allergen mismatch | Menu filtering and cart validation, checked again at preview and placement. |
| Budget overrun | Cart limits and explicit budget approval before an over-budget order can be placed. |
| High-value order | Orders above ₹2,000 require a separate second acknowledgement. |
| Closed restaurant | Availability checked when adding to cart, previewing, and placing an order. |
| Prompt injection in catalog text | Restaurant descriptions are not sent to the agent; instruction-like catalog names are filtered. |
| Cross-user access | Bearer authentication resolves the user; profile, cart, confirmation, and order reads are scoped to that user. |

## Evaluation snapshot

![Recorded local evaluation results](docs/assets/evaluation.svg)

| Metric | Recorded result |
| --- | ---: |
| Supplied intents | 40 / 40 |
| Task success | 100% |
| Constraint violations | 0 |
| Average visible tool calls | 1.3 |
| Average end-to-end latency | 34.2 ms |
| Estimated model cost | $0.00 |

<sub>Recorded deterministic local baseline. The harness freezes restaurant hours and evaluates the supplied intents; these figures are not an independent hidden-test result. Latency varies by machine. Run `npm run eval` to reproduce and see the current output.</sub>

## Engineering and operation

| Item | Detail |
| --- | --- |
| Runtime | Node.js 20+; no required third-party service or model key. |
| Local start | `npm start` → `http://localhost:3000` |
| Local MCP endpoint | `http://localhost:3000/mcp` |
| Health endpoint | `GET /health` |
| Optional model | OpenAI-compatible tool-calling API; deterministic local flow remains available without it. |
| Deployment | Dockerfile and Render Blueprint are included. The Blueprint attaches a persistent disk for saved account and order state. |
| State storage | Local JSON state file; set `TWIGGY_STATE_PATH` to choose its location. Use persistent storage in deployment if account and order data must survive restarts. |
| Free demo hosting | A deployment without a persistent disk can reset profile, cart, and order state after a restart or redeploy. |

| Verification command | Coverage |
| --- | --- |
| `npm run mcp:smoke` | MCP initialize, tool discovery, search call, auth rejection, isolation, and confirmation flow. |
| `npm run guardrails:smoke` | Diet, allergen, budget, closed-restaurant, and injected-text protections. |
| `npm run chat:smoke` | Multi-turn conversation, menu selection, edits, streaming, and order preview behavior. |
| `npm run eval` | Reproducible run over the supplied intent set with success, violations, tool calls, latency, and cost. |

## Data and trust boundaries

```mermaid
flowchart TB
    D[Company-provided JSON catalog] --> Q[Search and menu filters]
    P[Authenticated profile] --> G[Commerce guardrails]
    Q --> G
    G --> K[User-scoped cart]
    K --> V[Preview + expiring confirmation]
    V -->|valid ID and required approvals| O[Order simulator]
    O --> T[Tracking stream]
```

| Boundary | Design decision |
| --- | --- |
| LLM access | Optional. The model can assist with language understanding but cannot place orders directly. |
| Confirmation | Created and validated by commerce code, bound to the user and cart, and time-limited. |
| Data source | Restaurants and dishes shown to the customer come from the supplied dataset. |
| Credentials | Passwords are stored as scrypt hashes; bearer tokens are random and stored hashed. |

<div align="center"><sub>Built for transparent discovery, safe edits, and deliberate checkout.</sub></div>
