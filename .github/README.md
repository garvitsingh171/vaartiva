# GitHub repository automation

`workflows/ci.yml` validates the web app and runs a separate contracts/API/collaboration/AI-worker
job. The latter checks Prisma migration history on isolated PostgreSQL, generated OpenAPI and
TypeScript drift, Redocly lint, Express and collaboration builds/tests, Python format/lint/tests,
and the FastAPI export. The worker uses uv and is not a Bun workspace. Native Android/iOS builds
remain deferred.
