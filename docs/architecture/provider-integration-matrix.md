# Provider activation matrix

Snapshot for the 30 December 2026 review. **No external provider was live-verified.** Connect, read, process, publish and deploy are independent permissions. Treat a token, enabled flag, HTTP 200 or simulated receipt as evidence for that step only. See [external setup](../setup/external-services-setup.md) and [release evidence](../release/production-readiness-report.md).

| Provider or service | Implemented contract | Local evidence | Additional activation requirements |
| --- | --- | --- | --- |
| PostgreSQL 17 with pgvector | Auth and business identities, restricted functions, row security, vectors, leases and migrations | Disposable database and drift checks | Restricted identities, encrypted backups, restore, grants and capacity |
| SMTP / optional Google sign-in | Better Auth email links and optional OAuth identity | Local mail sink, session and verification tests | DNS, TLS, delivery, OAuth app, real browser callback |
| LiveKit | Media session grants, admission, tracks, assistant output, explicit cleanup | Local RTC and browser tests with synthetic participants | Region, firewall, TURN and real device matrix |
| Cloudflare R2 | S3-compatible private objects and expiring capabilities | Moto integration | Approved bucket location and access, CORS, authorized R2 round trip |
| ClamAV | Signed processing readiness, bounded scan and quarantine | Isolated test signature and fake scanner failures | Current database, limits, isolation, update monitoring |
| Deepgram | India endpoint, Nova-3 multi, opt-out, ephemeral and durable modes | Injected transport, consent, budget, RTC | Reviewed managed deployment and workspace grants, entitlement, billing, real acceptance |
| Vertex AI / Google TTS | Lazy streaming Gemini adapter, incremental synthesis, bounded publication | Mock text, simulated speech and transport tests | ADR-0008 restricts real activation. Review and code change required |
| OpenAI embeddings | `text-embedding-3-small`, 1536 dimensions | Mock vectors, policy, retrieval and usage tests | Exact configuration, pricing, processing terms, per-version and query approval |
| Logical specialists | Registry, structured drafts, private retrieval, reminders, bounded delegation | Mock model and evaluation | Real execution disabled. Keyword inference and real proactive processing lack approval |
| GitHub App | Installation and repository selection, issue reads and reviewed creates, signed webhook hints | Mock issue and ambiguous write tests | Approved sandbox app and installation, reconciliation tests, production guard |
| Google Calendar | Owned events and calendars, event creation and incremental sync | Mock create, conflict and cursor expiry | Dedicated web OAuth app, owned calendar, production guard |
| Notion | Authorized pages and reviewed notes publication | Simulated publish | External audience policy and production guard |
| Slack | Listed channels, summaries and action notices, signed webhook hints | Simulated publish and replay rejection | Channel audience policy, per-scope webhook routing and production guard |
| Jira | Site, project, type, field and issue reads, reviewed issue create | Simulated metadata and create | Transfer approval, tenant-specific fields and production guard |
| Google Drive | App-authorized file selection and private immutable snapshot handoff | Simulated import through knowledge checks | Revoked-source retention decision and production guard |
| Gmail | Verified identity, reviewed draft only | Mock draft | External audience policy and production guard. Sending excluded |
| Google Meet | Separate discovery and synthetic transcript handoff | Fixture import and source checks | Real artifact retrieval and processing explicitly blocked. No recording import |
| Zoom | Feasibility and disabled status | Negative tests only | Proposed ADR-0009. No operational OAuth or RTMS adapter |
| Redis | Optional infrastructure | No runtime dependency | No queue or authorization function depends on it |

## Model and regional checks

Use the [managed contract](managed-transcription.md) and [Deepgram regional handling](https://developers.deepgram.com/trust-security/your-data). Confirm India account entitlement, [model and language support](https://developers.deepgram.com/docs/models-languages-overview), [limits](https://developers.deepgram.com/reference/api-rate-limits) and opt-out terms with the actual account. Model capability alone cannot establish Hinglish or technical vocabulary accuracy.

[ADR-0008](adr/ADR-0008-conversational-providers.md) approves configuration of `gemini-3.8-flash` in Tokyo and Chirp 3 HD Aoede in Singapore. The [model specification](https://docs.cloud.google.com/gemini/platform/models/gemini/3-8-flash) and [lifecycle](https://docs.cloud.google.com/gemini/platform/models/model-versions) replace the retired 2.5 Flash selection. Check the project's serving tier for the single region before approval. Confirm exact en-IN and hi-IN voices via the [regional TTS endpoint](https://docs.cloud.google.com/text-to-speech/docs/endpoints). Preserve the disabled state if availability, pricing, retention or residency differs. No global or alternate-model fallback.

For detailed effect restrictions see [execution](action-execution.md), [productivity](productivity-connectors.md), [external meetings](connector-sync-and-external-meetings.md) and [Zoom feasibility](zoom-rtms-feasibility.md). The production connector key store and outbound transport are intentionally closed. Ownership of a destination does not itself approve a source audience transfer.
