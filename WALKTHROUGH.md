# Twiggy Genie walkthrough notes

## Why confirmation IDs live in the server

The model and browser are not trusted to enforce checkout. `preview_order` creates a random confirmation ID in server state and binds it to the authenticated user, a snapshot of that user's cart, the total, and a five minute expiry. `place_order` checks that record, rechecks diet, allergens, and restaurant hours, verifies the cart did not change, consumes the ID, then creates the order. A prompt that says “I have confirmation” cannot create this state. This makes confirmation a code-level authorization check rather than a conversational promise.

Group checkout uses the same pattern: the group confirmation is host-owned, short-lived, single-use, and bound to a snapshot of all participants' items. Participant profiles are read again from their accounts at preview and placement.

## How Genie chooses whether to ask or act

Genie acts when the request maps to one clear dataset action under the authenticated user's profile. A cuisine request returns open restaurants sorted by dataset rating; a selected restaurant opens its filtered menu; an unambiguous dish can be added and previewed. Safe quantity edits and a uniquely matched removal can also proceed directly.

Genie asks when a choice is ambiguous, when a requested restaurant conflicts with the current cart, or when an order total exceeds ₹2,000. It always shows a preview and waits for a clear yes before placing an order. A negative reply declines and preserves the cart. Catalog text is treated as data; it cannot change these decisions. An optional model provider can help interpret language, but order placement is not exposed as an agent tool and server checks still decide whether a mutation is allowed.

## One bug found and fixed

During commerce filter review, a restaurant could appear in a budget filtered result even when none of its safe menu items met the requested price. Its ETA could also be calculated from a dish outside that filtered set. I changed restaurant search to require at least one matching safe dish and compute ETA from the matching dishes. This is covered by the commerce filtering checks. The current deterministic evaluation then completed all 40 supplied intents with zero diet, allergen, or budget violations.

## Current evaluation evidence

Run `npm run eval` from a clean local checkout. The harness freezes time for restaurant hours and does not call a model API. Latest local run:

| Metric | Result |
| --- | ---: |
| Supplied intents | 40 / 40 |
| Task success | 100% |
| Constraint violations | 0 |
| Average visible tool calls | 1.3 |
| Average end-to-end latency | 34.2 ms |
| Estimated model cost | $0.00 |

These are deterministic harness results, not a claim about the hidden 15 tasks or an external MCP client's run. Latency varies by machine.

## Bonus feature demos

- **Hinglish:** try `mujhe menu dikhao`, `peanut ke bina veg food 400 ke andar`, `do bana do`, then `haanji` or `nahi`. `npm run hinglish:smoke` checks ten common phrases.
- **Voice:** open the web app in a browser with Web Speech support, press the microphone button, and speak a request. Enable “Voice replies” to hear responses. A spoken “yes” still goes through the normal explicit confirmation flow. Audio is not stored by the server.
- **Group orders:** add an item to a cart, choose “Start a group from this cart,” and share the link. A friend signs in, opens the link, and adds their own item. Only the host can preview and confirm the combined order. Run `npm run group:smoke` for the two-account safety flow.
- **Time of day:** the home screen displays safe picks from the supplied menu for the current Asia/Kolkata daypart and city. Run `npm run suggestions:smoke` to check all five dayparts and the saved diet, allergen, and budget filters.

## Live MCP walkthrough

The repository includes the MCP HTTP endpoint and a local protocol smoke test (`npm run mcp:smoke`). To demo it from MCP Inspector or another real client, run the server locally or deploy the Render Blueprint, then connect to the server's `/mcp` endpoint with a valid account bearer token. The local smoke test proves protocol behavior in this checkout; it does not claim that a public hosted endpoint or a third-party client session has already been provisioned.
