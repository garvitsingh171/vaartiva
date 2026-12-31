# Vaartiva

Vaartiva is a web meeting app for small teams. Schedule a discussion, admit guests, take shared notes and turn a decision into an assigned task. A participant can ask a private question about an authorized document without putting that document in the room chat.

![A local Vaartiva room with two browser participants and meeting chat](docs/meeting.png)

**Local preview.** Real browser sessions and a local LiveKit server have exercised the room. The image uses synthetic devices and accounts. There is no verified public demo URL yet.

## Start locally

Use a **clean checkout** with Docker Compose v2, Bun 1.3.14, Node 22.13+ and uv with Python 3.12. Keep any previous stack and database volumes separate. Existing contributors should read the [database switch](docs/DEPLOYMENT.md) first.

```sh
bun install --frozen-lockfile
uv sync --directory services/ai-worker --locked
bun run infra:setup
bun run infra:check-ports
bun run dev:local
```

The setup creates ignored local credentials, service signing keys and environment files. Compose starts PostgreSQL with pgvector, runs migrations, prepares private Moto storage, then starts the app, LiveKit, Mailpit and the worker. For document processing, replace the final command with the following and allow memory and time for ClamAV's signature download.

```sh
docker compose --env-file infra/.env -f infra/compose.yaml --profile knowledge up --build
```

1. Open [localhost](http://localhost:3000), register and confirm the email in [Mailpit](http://localhost:8025). Create a team workspace. No database seed or paid AI key is needed.
2. Create an instant room. Open an invite in a separate browser profile. Admit the guest, share a screen, send a message and save a decision.
3. With the knowledge profile running, upload a short fictional Markdown document. Check ingestion status, search for an exact phrase and open the source. See [the AI guide](docs/AI.md) for a local assistant walkthrough.

Run `bun run infra:smoke` from another terminal. The API exposes [health](http://localhost:5000/health) and [readiness](http://localhost:5000/ready). The [Python health endpoint](http://localhost:8000/health) checks the process. Stop with Ctrl+C. Keep your volumes.

## How it fits together

Next.js calls Express through same-origin rewrites. Better Auth identifies the user. Express checks access before querying PostgreSQL through Prisma or issuing a scoped media, collaboration or storage grant. LiveKit handles media. Hocuspocus synchronizes Yjs documents. FastAPI processes signed jobs. LangGraph routes private drafts and checks citations. GitHub issue reads can use a restricted MCP client.

| Works locally without external accounts | Needs more setup or verification |
|---|---|
| Password login, team roles, guest admission, scheduled and recurring rooms, chat, polls, notes, boards and tasks | Google login, cloud email, R2 and hosted networking |
| Scanned document ingestion with the knowledge profile, text retrieval and source navigation | OpenAI generation and embeddings, multilingual Deepgram captions and Flux speech |
| Local simulations for cited drafts and action approval | Real OAuth accounts, GitHub MCP interoperability and provider writes |

The target is six people plus Vaartiva. In one local test, six Chromium sessions including four guests each sent a synthetic camera stream and received five remote feeds. A separate test used six SDK listeners alongside a simulated voice participant. The combined workload on real devices remains unverified. Recording, native apps and permanent personal memory are deferred.

## Read or contribute

- [Feature status, evidence and sprint plan](docs/PRD.md)
- [Service boundaries and decisions](docs/ARCHITECTURE.md)
- [Database, ER diagram and model guide](docs/DATABASE.md)
- [Assistant, retrieval benchmarks and integrations](docs/AI.md)
- [Fresh databases, environment and hosting](docs/DEPLOYMENT.md)
- [Demo, résumé and interview guide](docs/PORTFOLIO.md)

Run `bun run check` for the JavaScript workspaces, then `uv run --directory services/ai-worker --locked pytest`. Database and browser suites need isolated services. Follow [CI](.github/workflows/ci.yml) and keep test databases on loopback with a name ending in `_test`.
