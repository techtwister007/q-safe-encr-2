# VectorScale OS

Before doing anything substantial, read **`docs/PROJECT_CONTEXT.md`**. It covers:
- what VectorScale is;
- the owner's ethos and how they like to work;
- the architecture as built;
- what is done and what is left.

This project continues earlier conversations with the owner, so build on what has been agreed rather than starting over.

The three workstreams and their status:
- core platform: `docs/PROJECT_CONTEXT.md` §8;
- customer-app UI: `docs/UI_BUILD_STATUS.md`;
- WhatsApp engine: `docs/WHATSAPP_BUILD_STATUS.md`.

Coding rules (from `AGENTS.md`):
- business logic lives in `packages/core`;
- every route goes through `route()` in `apps/server/src/routes.ts`, so it appears in the API, OpenAPI and MCP;
- data access runs in `withTx(actor, …)` under row-level security;
- use `ctx.now`, not `new Date()`;
- run `npm test` and `npm run typecheck` before committing.

The repository is public: never commit secrets, `.env` files or real customer data.
