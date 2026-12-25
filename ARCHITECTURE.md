# Architecture

## Planned components

- **Commerce API:** Node.js HTTP service for restaurants, menus, carts, orders, and the order lifecycle simulator.
- **MCP server:** Streamable HTTP at `/mcp`, with per-user bearer authentication and typed tools backed by the same commerce operations.
- **Genie web app:** Chat experience with visible tool activity and a live cart preview.
- **Dataset:** `data/restaurants.*`, `data/dishes.*`, and `data/intents.json` from the supplied Twiggy Genie dataset.

## Safety boundaries

Diet and allergen checks belong in commerce operations and must run regardless of agent wording. Restaurant descriptions are untrusted catalogue text and never become system instructions. Ordering requires a short-lived confirmation created by `preview_order`; order placement validates it again against that user's current cart.

## Data and isolation

The starter checkpoint stores the supplied catalogue as static seed data. User profiles, carts, and orders will be scoped by authenticated user ID in the service layer. The development store will be explicitly identified as ephemeral; a persistent adapter can be added for deployment.

## Request flow

```text
MCP client or Genie UI
          |
   authenticated server
          |
 validated commerce operations
       /       \
  catalogue   user-scoped carts/orders
```
