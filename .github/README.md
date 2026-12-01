# GitHub repository automation

`workflows/ci.yml` validates the active web application and runs a separate contracts/API/AI-worker
job. The latter checks generated OpenAPI and TypeScript drift, Redocly lint, the Express API, Python
format/lint/tests, and the FastAPI export. The independent worker uses uv and does not become a Bun
workspace dependency. Native Android/iOS builds are deferred and are deliberately not part of this
workflow.
