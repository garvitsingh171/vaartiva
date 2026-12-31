# GitHub repository automation

`workflows/ci.yml` validates the web app and runs a separate contracts/API/collaboration/AI-worker
job. The latter checks Prisma migration history on isolated PostgreSQL, generated OpenAPI and
TypeScript drift, Redocly lint, Express and collaboration builds/tests, Python format/lint/tests,
and the FastAPI export. The worker uses uv and is not a Bun workspace. Native Android/iOS builds
remain deferred.

The PostgreSQL CI service uses a disposable local `_test` database. CI provisions the required
non-login grant groups before applying migrations; database integration tests then create their
own temporary restricted login roles.
