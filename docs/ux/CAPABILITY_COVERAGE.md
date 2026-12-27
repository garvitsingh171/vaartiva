# Web capability coverage

This audit groups operations by the decision a user can make. I compared the [business API](../../packages/contracts/openapi/business-api.yaml), [shared contracts](../../packages/contracts/src), [API route and service implementations](../../apps/api/src/modules), [browser clients](../../apps/web/src/lib), [components](../../apps/web/src/components), [pages](../../apps/web/src/app) and [tests](../../apps/web/tests). Some implemented modules, particularly integration activity and private conversations, extend beyond the named OpenAPI operations. A route alone gives no assurance of permission, operator configuration or successful processing.

## How to read this matrix

The first column gives the classification at discovery. The placement and decision columns describe the result of this pass. “Exists” means implemented in the business API or the named service. Short contract names refer to OpenAPI operation IDs or to paths relative to the authorized meeting, workspace or user. Access always depends on the current server decision. Browser fixtures can model denial and approval but cannot prove server authorization.

1. Implemented and adequately exposed
2. Implemented with presentation problems
3. Partial web support
4. Intended user interaction missing
5. Backend only by design
6. Internal or operator only
7. Unapproved or disabled in this scope
8. Backend incomplete
9. Deferred by accepted scope

Evidence labels distinguish **review** (source, contract and policy), **fixture** (test data in a browser), **live local** (disposable services and test accounts) and **suite** (covered by repository checks, without claiming live operation). Details and outstanding checks appear in the [implementation report](DEDICATED_MEETINGS.md).

## Account and workspace

|Class and capability|Backend|Contract or event|Role|Web status|Entry|Gap|Access or consent|Recommended placement|Decision|Evidence|
|---|---|---|---|---|---|---|---|---|---|---|
|2 Sign in and register|Exists|Better Auth email, get-session, sign-out|Public and returning user|Improved|Sign in, sign up|Valid session could see entry form|Verified email and pending invitation|Auth form|Check session and continue to internal destination|Fixture|
|1 Email verification and recovery|Exists|Verify email, resend, forgot and reset|Account owner|Present|Auth routes|Delivery not exercised|Expiring token|Dedicated pages|Keep existing handlers|Fixture, review|
|7 Social login|Config gated|Better Auth Google|Eligible visitor|Conditional|Sign in|No credentials in review|Provider gate|Auth form|Leave conditional|Review|
|2 Personal workspace and selection|Exists|initializePersonalWorkspace, listMyWorkspaces, getMyWorkspace|Member|Improved|Workspace picker and brand|Wrong public destination|Membership and valid session|Shell|Use current workspace or authorized index|Fixture|
|1 Organization create and rename|Exists|createOrganizationWorkspace, renameMyWorkspace|Eligible user or manager|Present|New workspace, settings|No new gap|Role checked|Workspace settings|Retain|Fixture, suite|
|1 Members and invitations|Exists|listOrganizationMembers, changeOrganizationMemberRole, removeOrganizationMember, invitation create, inspect, resend, revoke and accept|Manager or invitee|Present|Members, accept invitation|Delivery unverified|Role, recipient and token|Member dialog|Retain confirmation and restricted actions|Fixture, suite|
|2 Profile, avatar and preferences|Exists|getMyProfile, updateMyProfile, avatar, getMySettings, updateMySettings|Account owner|Improved|Account settings|Brand destination|Owner only|Account header|Return through workspace index|Fixture|
|1 Privacy and account closure|Exists|assessAccountDeletionImpact, privacy verification, exports, deleteMyAccount, getDeletionReceiptStatus|Owner or receipt holder|Present|Account privacy and receipt|No live deletion|Step-up, expiring export and receipt|Account settings|Preserve confirmation|Fixture, review|
|1 Dashboard and inbox|Exists|listUpcomingMeetingOccurrences, listWorkspaceActivity, listMyNotifications, readMyNotifications, reconcileMyNotifications|Member|Present|Home, notifications|Dense recent rows|Authorized events only|Dashboard|Align row geometry and states|Fixture|

## Meetings and collaboration

|Class and capability|Backend|Contract or event|Role|Web status|Entry|Gap|Access or consent|Recommended placement|Decision|Evidence|
|---|---|---|---|---|---|---|---|---|---|---|
|2 Directory, instant and scheduled creation|Exists|listWorkspaceMeetings, createMeeting, previewMeetingSchedule|Eligible member|Improved|Home and Meetings|Inconsistent rows and return links|Creation entitlement, one-time secrets|Directory and creation dialog|Align surfaces and preserve query|Fixture|
|4 Title and description|Exists|updateMeeting PATCH with expectedVersion|Host or co-host of scheduled meeting|Added|Edit details|Metadata mutation had no editor|Role, state and version|Management dialog|Explicit save and reload on conflict|Fixture, review|
|1 Recurring schedules and exceptions|Exists|getMeetingOccurrence, update and cancel schedule or occurrence|Authorized organizer|Present|Manage occurrence or series|Avoid losing occurrence|Role and version|Schedule editor|Keep occurrence query on launch and return|Fixture, suite|
|3 Start, end and leave|Exists|startMeetingMediaSession, endMeetingMediaSession, media-connection/release|Host or connected participant|Improved|Meeting actions, guest console, room|Shared page confused start with join|End needs moderator and confirmation|Separate launch and leave|Leave releases own connection|Live local, review|
|3 Registered invitation and recovery|Exists|resolveMeetingInvitation, requestMeetingAdmission, getOwnMeetingAdmission, cancelOwnMeetingAdmission, own events|Signed-in invitee|Improved|Invitation link and join form|Entry mixed with work|Passcode and admission, current user|Dedicated join flow|Preserve restricted recovery and work dialog|Live local, fixture|
|2 Guest entry and sign-out|Exists|inspectGuestInvitation, redeemGuestInvitation, getGuestSession, getGuestAdmission, streamGuestAdmissionEvents, signOutGuest|Guest|Improved|Join link|Cluttered work area|Guest cookie, one-use invitation, no workspace session|Guest join|Keep restricted endpoints and explicit connect|Live local|
|3 Invitation management|Exists|list, create and revoke guest invitation, revokeGuest|Moderator|Improved|Guests & waiting room|Embedded preview and duplicate requests|Host authorization, copy once|Guest console|Separate history, revocation and invitations|Fixture, live local|
|3 Guest and member admission|Exists|listMeetingGuests, listPendingMeetingAdmissions, streamHostAdmissionEvents, guest and member admit and deny|Host or co-host|Added in call, improved outside|Waiting room and host console|Host had to leave call|Server role and state on every action|Shared queue|Refresh on events, polling and stale decision|Fixture, live local|
|3 Lobby and handoff|Exists|Registered and guest media-token, media-connection, heartbeat, handoff, release|Eligible host or admitted user|Improved|Join meeting and invitation flows|Workspace loss and duplicates|No automatic capture or replacement|Dedicated lobby|New window, fallback and explicit switch|Live local|
|2 Video, audio, screen and recovery|Exists|LiveKit room events and publish grants|Participant|Improved|Room toolbar|Controls outside viewport|Device permission and server grants|Stage and device dialog|Viewport grid, speaker and presentation states|Live local|
|2 People, hand, chat and removal|Exists|Engagement participants, hands, chat and participant removal|Participants, moderator for removal|Improved|Toolbar and More|Panels displaced controls|Separate guest routes, moderator checks|Room panel|Retain draft and update streams|Live local, suite|
|1 Agenda and facilitator|Exists|getMeetingAgenda, agenda events, create, update, delete, reorder, getMeetingFacilitator|Authorized reader or editor|Present|Meeting work|Crowded navigation|Guest reads and capability checks|Agenda|Use compact section control on phones|Fixture, live local|
|1 Notes and history|Exists|Notes metadata, Hocuspocus, versions, preview, restore|Authorized collaborator|Present|Notes|Recovery must survive switches|Document grants, explicit restore|Meeting work|Preserve mounted editors|Live local|
|1 Decision register|Exists|Meeting and guest decisions, create, update|Reader or editor|Present|Decisions|Retry after disconnect|Permissions and version|Meeting work|Retain reconnect and task link|Live local, fixture|
|1 Whiteboard|Exists|Meeting or guest whiteboard metadata, collaboration channel|Authorized collaborator|Present|Whiteboard|No new gap|Document permission|Meeting work|Keep restricted joins|Suite, review|
|1 Polls and votes|Exists|Meeting polls, update, submitPollBallot, listNamedPollBallots, poll events|Eligible voters and managers|Present|Polls|No new gap|Ballot visibility and eligibility|Meeting work|Retain restricted results|Suite, live local|
|1 Tasks|Exists|listWorkspaceTasks, getWorkspaceTask, create, update and stream events|Member with capabilities|Present|Tasks & files, meeting tasks|No new gap|Workspace, meeting and assignee checks|Board|Keep contextual actions|Fixture, suite|
|1 Files, discussion and mentions|Exists|Workspace files, initialize, upload, finalize, download, rename, delete, file events, comments and mentions|Authorized member|Present|Tasks & files and meeting files|No new gap|Scope, integrity and management rights|File list|Keep existing lifecycle|Fixture, suite|

## Consent, AI and Knowledge

|Class and capability|Backend|Contract or event|Role|Web status|Entry|Gap|Access or consent|Recommended placement|Decision|Evidence|
|---|---|---|---|---|---|---|---|---|---|---|
|2 Transcription and guest consent|Exists, policy gated|getParticipantTranscription, requestTranscription, participant and guest decisions|Host requests, each participant decides|Improved|Meeting privacy|Difficult to find while connected|Notice, current consent and policy|Header and lobby|Persistent status and separate review|Fixture, suite|
|2 AI speech and presence|Exists, policy gated|readAiPresence, readGuestAiPresence, speech read, enable and decide|Host and individual participants|Improved|AI speech|Unclear relationship to joining|Independent choices and speech floor|Privacy dialog|Keep consent separate from join and from text|Fixture, suite|
|2 Assistant context, keywords and facilitation|Exists, gated|meetingAssistantContextRead and Decide, facilitation controls and suggestions|Authorized participants|Improved|Facilitation & keywords, Reminders|Hard to locate|Separate context decision, permitted audience|Dialog and More|Keep existing decisions and reminder handling|Fixture, review|
|2 Captions, public Ask and cancellation|Exists, gated|readLiveCaptions, readMeetingAssistant, readAssistantHistory, askVaartiva, streamAssistantResponse, cancelAssistantRequest|Eligible member|Improved|Captions and Assistant|Needed room entry point|Shared audience, consent and availability|Toolbar|Preserve subscriptions and public label|Fixture, suite|
|1 Private conversations|Exists, gated|private-assistant messages, events, cancellation and deletion|Conversation owner|Present|Private assistant|No live model test|Owner and workspace, delegation checks|Private thread|Keep apart from shared chat|Suite, review|
|2 Agents, roster and delegations|Exists, synthetic gate|Meeting agent roster, register, set, delegation, floor, speech request and specialized execution APIs|Authorized member or manager|Improved|More, Meeting AI agents and assistant|Clutter in main room|Grants, budget and interruption policy|Contextual panels|Preserve local gates and cancellation|Suite, review|
|1 Transcript and revisions|Exists|listTranscriptSegments, getTranscriptIndexing, setTranscriptIndexing, recordTranscriptConsent|Eligible member or manager|Present|Transcript|No new gap|Separate indexing agreement, exact revision|Meeting work|Keep correction, consent and unavailable states|Fixture|
|1 Library, documents and grants|Exists|listKnowledgeLibrary, listKnowledgeScopes, createKnowledgeScope, document and grant endpoints|Reader, writer or manager|Present|Knowledge library|No new gap|Workspace and document ACL|Library and details|Keep permission-based controls|Fixture, suite|
|1 Upload and download|Exists|initiateKnowledgeUpload, completeKnowledgeUpload, ingestion status, retry, authorizeKnowledgeDownload, getExtractedKnowledge|Authorized document user|Present|Upload and version details|No new gap|Signed upload and download, quarantine and clean content|Document dialogs|Keep integrity and retry|Fixture, suite|
|4 Version from existing file|Exists|ingestWorkspaceFile, listWorkspaceFiles|Document writer with file access|Added with scope limits|Use an existing file|No entry point|File read and destination write, quarantine|Document details|Explicit copy with stable retry ID. Workspace or same meeting, occurrence files deferred|Fixture, review|
|1 Evidence, citations and search|Exists, gated|searchKnowledge, searchMeetingKnowledge, resolveKnowledgeCitation, resolveKnowledgeEvidence|Authorized reader|Present|Search and publications, Across meetings|No new gap|Recheck exact source permission|Knowledge|Keep unavailable results and scoped previews|Fixture, suite|
|1 Publication and redaction|Exists|create, list, get and review KnowledgePublication|Eligible author or reviewer|Present|Search and publications|No new gap|Destination permission and review|Publication review|Keep derivative separate from source|Fixture, review|
|1 Embeddings and usage|Config gated|getKnowledgeProcessingPolicy, getDocumentEmbeddingStatus, setDocumentEmbeddingApproval, setQueryEmbeddingApproval, getEmbeddingUsage|Eligible user|Conditional|Knowledge discovery|No live embedding run|Independent approval and budget|Search controls|Retain availability and approval|Suite, review|
|1 Agent memory|Config gated|getAgentMemoryPolicy, setAgentMemoryPreference, memory list, create, update, get, delete|Authorized owner|Present|Agent memory|No new gap|Opt-in and explicit decision|Knowledge|Retain scoped memory review|Fixture|
|1 Deletion and cleanup|Exists|deleteKnowledgeDocument, listKnowledgeDeletions, getKnowledgeDeletion, retryKnowledgeDeletion|Authorized manager|Present|Deletion requests|No new gap|Removal, retention and cleanup are distinct|History drawer|Retain tracking and retry|Fixture, suite|
|5 Transcription, speech and model pipeline|Internal|Ingestion grants, capture streams, track reconciliation, segment delivery, ownership renewal, permitAssistantSpeech and interruption|Trusted services|Excluded|None|Internal lifecycle|Service authentication and consent|No user controls|Expose derived status only|Review, live local floor test|
|6 Operational controls|Internal|Health, worker credentials, outbox, retries, webhooks, inbox processing and raw audit storage|Operator or service|Excluded|None|No user entitlement|Internal authority|Operations tooling only|No browser dispatch controls added|Review|

## Integrations and boundaries

|Class and capability|Backend|Contract or event|Role|Web status|Entry|Gap|Access or consent|Recommended placement|Decision|Evidence|
|---|---|---|---|---|---|---|---|---|---|---|
|2 Provider discovery|Exists|listConnectorConnections and ConnectorDefinition|Workspace member|Redesigned|Integrations, Connections|Generic marks and long lists|Current workspace and definitions|App directory|Search, filter and show status from API|Fixture|
|2 GitHub, Slack, Jira, Notion, Calendar, Drive, Gmail and Meet|Config gated|integrations/providers authorize, grant, callback, resources, provider-refresh and provider-revoke|Connection owner|Improved|Provider details and accounts|Permissions buried in card copy|Explicit account and resource scopes, allowed redirect origins|Provider drawer|Local logos, disclosure and actual availability|Fixture, review|
|1 Synthetic notes and local grants|Synthetic|authorizeSyntheticConnector, grant, completeSyntheticConnector, refresh and revoke|Connection owner|Present|Synthetic fixture|Test-only surface|Enabled definition and explicit grant|Connections|Retain local path and simulated account label|Fixture|
|2 Internal tasks|Exists, gated|integrations/internal-tasks and action proposal|Authorized user|Improved|Directory and Approvals|Real effects mixed with simulations|Exact approval|Own provider details|Identify real internal effect|Review, suite|
|1 Resource selection and productivity|Config gated|resources, read, source-options, source-proposal and proposal creation|Owner with scopes|Present|Productivity|No real provider exercise|Authorized resources and review|Productivity|Keep source-specific validation and human approval|Suite, review|
|1 Exact approval and rejection|Exists|listConnectorProposals, decideConnectorProposal with digest|Proposal owner|Present|Approvals|No new gap|Current revision and digest|Review|Retain immutable payload, expiry and decision|Fixture|
|2 History, execution and recovery|Exists|integration-activity/history and detail, action-executions, cancel and reconcile|Authorized owner|Improved|Activity|Execution rows lacked context|Use only returned proposals and results|Activity and execution history|Show time, matched connector and action, decision, error and recovery|Fixture, review|
|1 Health, sync and audit|Config gated|integration-activity/health, sync-scopes, request and audit|Owner or authorized auditor|Present|Activity|No production sync|Role, scope and simulation checks|Activity|Retain authorized filtering, cursor and health|Suite, review|
|1 External meeting import|Config gated|external-capabilities, external-meetings and external-imports|Eligible connection owner|Conditional|External meetings|No live import|Explicit destination and proposal approval|External meetings|Keep capability and transcript gates|Review|
|7 Real external effects and unapproved inference|Disabled for this review|Operator settings, authorization and execution policy|No additional role|Blocked|Capability status|No production approvals|Configuration, consent and exact approval|Status only when unavailable|No flag changes, external calls or new providers|Review|
|8 Zoom RTMS live media|Incomplete|zoomGate and guarded activation|Operator|Status only|External meetings|No real media implementation|Provider approval and capture policy|Availability panel|Show actual gate with mark, no connect action|Review|
|9 Native mobile|Deferred|Web-first scope|Mobile web user|Responsive web|Same routes|No native client|Same business contracts|Web breakpoints|Preserve mobile and recovery documents|Fixture|

The matrix tracks product functions. It does not equate every helper endpoint with a separate feature. Durable jobs, credential rotation, candidate generation, private execution leases and raw provider payloads remain under their existing owners. No internal API was promoted into a general-purpose browser control.

