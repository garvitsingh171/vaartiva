# Vaartiva web

The Vaartiva web client uses Next.js App Router and TypeScript. It provides branded Better Auth
pages, account settings, personal and organization workspaces, member management, invitation acceptance, restricted guest joining and admission controls, same-origin forwarding to Express, and a core LiveKit meeting room. See [meeting management](../../docs/architecture/meeting-management.md) for room behavior and verification limits.

The repository is following a web-first delivery stage. Responsive mobile-browser layouts remain
supported. VRT-053 adds an opt-in native meeting client in `apps/mobile`; see the
[restoration runbook](../../docs/mobile-restore/RESTORATION_RUNBOOK.md) for the archived spike and
device-build prerequisites.

## Versions and prerequisites

- Node.js 20.19.0 or newer (Next.js 16 requires Node 20.9+, and ESLint 10 raises the toolchain
  minimum).
- Bun 1.3.14, as pinned by the monorepo root.
- Next.js 16.4.6, React / React DOM 19.3.1, TypeScript 5.9.3, Tailwind CSS 4.3.5, and ESLint
  10.11.0.

Install dependencies once from the monorepo root:

```bash
bun install --frozen-lockfile
```

## Commands

From the monorepo root:

```bash
bun run dev --filter=@vaartiva/web
bun run lint --filter=@vaartiva/web
bun run typecheck --filter=@vaartiva/web
bun run test --filter=@vaartiva/web
bun run build --filter=@vaartiva/web
```

To serve a completed production build, run `bun run start` from `apps/web/` after building. The
development and production servers use Node.js through Next.js; Bun is the package manager and
script runner. The production build selects Next.js's webpack compiler because Turbopack's CSS
worker requires a local port bind that fails in the repository's restricted validation environment.

For the optional responsive and keyboard regression suite, use an installed Playwright Chromium
browser and run these commands from the repository root.

```bash
bun run --cwd apps/web build
bun run --cwd apps/web test:experience
```

The suite starts a local production preview on an available loopback port, intercepts business
requests with synthetic data, checks both themes and runs automated accessibility checks. Set
`VAARTIVA_TEST_SCREENSHOTS` to an absolute directory to save screenshots. Rebuild after any UI
change. The separate database suite exercises the real local API and multi-client meeting flow.
See the [dedicated meeting review](../../docs/ux/DEDICATED_MEETINGS.md) and the [in-call interaction report](../../docs/ux/MEETING_INTERACTIONS.md) for coverage and limitations.

## Structure and conventions

- `src/app/` contains filesystem routes, the root layout, global styles, metadata, and framework
  error boundaries. The typecheck command generates Next route types before running TypeScript, so
  it also works from a clean checkout.
- `src/components/` contains the workspace shell, authentication forms, meeting room and
  feature components. The shared control styles in `globals.css` use the token adapter.
  Auth, workspace and room layouts have separate stylesheets imported by that entry point.
- `src/lib/` owns web API clients, invitation parsing and other browser helpers.

Do not create empty modules just to reserve these folders. Future route groups such as `(auth)`,
`(workspace)`, and `(meeting)` may organize routes, but their names do not enforce authorization.
The Express business API remains authoritative for authentication, access control, and business
operations.

Server Components are the default. Use a small Client Component boundary only when UI needs state,
event handlers, or browser APIs. A Server Component is not an authorization mechanism; future
server-side data access still needs explicit identity, audience, and permission checks. Do not send
credentials, private knowledge, or privileged records to the browser.

The app extends `@vaartiva/typescript-config/nextjs.json`, declares that workspace dependency
explicitly, and uses `@/*` for paths under `src/`. The Tailwind v4 theme maps utilities to the
existing `@vaartiva/design-tokens/tokens.css` export. `packages/design-tokens/tokens.json` remains the
canonical token source. The provisional voice mark and landscape are local SVGs in `public/`.
System serif headings complement the Inter/system sans stack. No external font or icon service is needed.

The workspace sidebar collapses on desktop. On mobile, open Navigation to choose a workspace or
switch views. Ctrl+K or Command+K opens meeting search in the active workspace. Escape closes
the search dialog. In a connected meeting, Hide panel keeps the video stage and chat draft mounted.

## Environment and trust boundaries

Set server-only `API_INTERNAL_URL` to the Express origin if it is not `http://127.0.0.1:5000`.
Keep it out of Client Components and client bundles.
Every `NEXT_PUBLIC_*` value is public. Database credentials, LiveKit API secrets, AI provider keys,
and service credentials remain on trusted server infrastructure. The web app does not connect
directly to PostgreSQL or call private AI workers.

## Current and deferred work

Implemented: home, authentication and settings pages, workspace selection, creation, and rename,
account API client, token-backed styling, theme controls, error and not-found pages. Workspace
selection uses account-scoped browser storage and is checked against the API's active-membership list;
the Express API remains authoritative. Organization management is at `/workspaces/:id/members`, invitation acceptance at `/invitations/accept`, guest joining at `/join`, and host admission at `/meetings/:id/guests`. See [workspace architecture](../../docs/architecture/workspaces.md) and [guest access](../../docs/architecture/guest-access.md).

Home shows upcoming occurrences, recently created meetings and activity. Open a scheduled
occurrence to see its management controls when authorized. Creation requires a personal owner
or an organization owner or admin. Schedule changes require a host or co-host and an eligible
meeting. The API validates the current session, occurrence, version and permissions on writes.

Use `/workspaces/:id/meetings` for the directory and `/workspaces/:id/settings?view=integrations`
for connections and approvals. Personal preferences and data controls remain at `/settings`.
Invitation secrets belong in the existing join fragment. Pasting a link performs local format
and origin checks before the existing API inspection. See the [web audit, visual comparisons and
validation report](../../docs/ux/PRODUCT_REDESIGN.md).

## Shared workspace artifacts

Workspace detail at `?view=collaboration` exposes scoped Tasks and Files views. Meeting detail integrates tasks, controlled
polls, a lazy-loaded whiteboard and private file discussions. Changes reconcile through shared
EventSource subscriptions plus reconnect/foreground checks. See the [domain and operating guide](../../docs/architecture/collaborative-workspace.md)
and [verification report](../../docs/architecture/collaborative-workspace-implementation-report.md).
New native UI remains deferred under ADR-0001. The web business proxy accepts up to 21 MiB; deploy
matching reverse-proxy body limits when enabling the API’s maximum 20 MiB file size.

## Knowledge library and governed memory

Workspace detail at `?view=knowledge` contains Library, Search and publications, Across meetings and
Agent memory views, using current API capabilities and server pagination. Uploads
use private signed capabilities, extracted-text preview and immutable version
history; deletion confirmation leads to tracked cleanup progress/history. Meeting
detail exposes separate-purpose consent, indexing intent, disable confirmation
and exact transcript revision preview. Its status distinguishes configured ingress
from live speech capture. Memory requires an operator-approved
policy/limit and explicit personal opt-in or organization-manager approval.
See the [operating contract](../../docs/architecture/knowledge.md#governed-library-evidence-meeting-search-and-memory-vrt-095100)
and [acceptance/verification report](../../docs/architecture/governed-knowledge-implementation-report.md).
No native knowledge-library implementation is claimed.

Finalized transcript navigation and required operator setup are documented in the
[completion guide](../../docs/architecture/transcript-knowledge-completion.md).
