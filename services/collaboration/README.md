# Collaboration development server

This independent Hocuspocus/Yjs WebSocket process currently supports ephemeral development documents only. It does not implement durable document storage or production access control.

Copy `.env.example` to ignored `.env`, replace the token with a random local value, and run `bun run dev:collaboration` from the root. Development access requires the token and a `dev-` document name containing only letters, numbers, `_`, and `-`. The default listener is `127.0.0.1:1234`; set `COLLABORATION_HOST=0.0.0.0` only when intentionally serving a container network. `NODE_ENV=production` and `NODE_ENV=test` refuse startup with this shared-token mechanism.

Run `bun run lint --filter=@vaartiva/collaboration`, `bun run typecheck --filter=@vaartiva/collaboration`, `bun run test --filter=@vaartiva/collaboration`, and `bun run build --filter=@vaartiva/collaboration`. `SIGINT` and `SIGTERM` close the server.

Before production use, the API must issue short-lived, document-scoped authorization tied to current meeting and resource permissions, including guest grants and revocation. The service must validate those grants and must not infer access from document names. Persistence and reconnection semantics need their own reviewed implementation.
