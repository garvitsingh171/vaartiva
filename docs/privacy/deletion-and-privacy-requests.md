# Data Deletion, Export, and Privacy Requests

**Status:** Current-account export and closure implemented for the current data model; production privacy policy and operations still require approval. User-facing legal deadlines require jurisdiction review.

`GET /me/privacy/deletion/impact` shows the current verified account's workspace
impact. Active organization OWNER memberships block closure. The acceptance
transaction rechecks ownership under locks. `POST /me/privacy/deletion` requires
an email confirmation bound to the account, session and DELETE purpose plus the
typed phrase. Acceptance disables the account and revokes sessions immediately;
the restricted processor later removes account credentials, minimizes the retained
user row, closes the personal workspace, removes non-owner organization
memberships, and deletes and verifies private avatar and export objects. A
receipt permits minimal status checks after access ends. Completion is reported
only after the processor verifies its current online-store scope.

## Implemented account export

Verified registered accounts request a code at `POST /me/privacy/verification`,
confirm it at `/me/privacy/verification/confirm`, then call
`POST /me/privacy/exports`. Download requires a new EXPORT confirmation and a
same-origin API request with the download header. Codes are random, stored only
as hashes, expire after ten minutes, are bound to one session and purpose, and
can authorize one action within five minutes. Email/password and Google accounts
use the same verified-email step. Challenge issuance is limited per account and
purpose across sessions. A session refresh alone is not proof.

The API stores one active export request per account. An explicitly invoked
`privacy:exports:process` command claims requests with leases, rechecks active
account state, writes a bounded ZIP to the private bucket, verifies upload size,
and publishes metadata. The ZIP contains account and preference fields, provider
types without tokens, own memberships, personal-workspace meeting metadata,
accepted invitation metadata, own privacy request status, selected own security
activity, and the avatar when present. Organization-wide directories, mutable
organization meeting content, passwords, OAuth tokens, sessions, invitation
secrets, and future media/AI resources are omitted. The manifest lists categories
and checksums. Snapshot fields are selected explicitly. Organization names are
omitted from export because access can change after generation.

The VRT-068 export extension adds `meeting-chat-authored.json`, containing only messages
authored by the requesting registered account and bounded by the existing 20 MiB archive
limit. It does not export other participants' messages. Restricted guest chat has no
separate export flow yet. Meeting chat is shared durable content: account closure
minimizes the account record and revokes future access, but does not erase shared
messages. A reviewed shared-content deletion and retention policy is still required.

The collaboration extension adds `collaboration-activity.json` to archive schema version 3.
It contains only checkpoint metadata created by the requesting account and decision attribution
(created/owned/finalized by that account), under the existing active-account export lease and a
10,000-record-per-category bound. Shared note bytes, version contents, decision text, labels and
other participants' identities are excluded. A requesting account does not acquire rights to
export all shared material merely because it created a checkpoint or decision. The manifest
explicitly identifies shared content as requiring the existing review process.

The authenticated download endpoint checks owner, READY state, account lifecycle,
expiration, code consumption, object size and SHA-256. Archives have no public
URL. Development availability defaults to 24 hours after generation; production
requires an explicit reviewed setting. `privacy:exports:process` also claims
expired and terminally failed requests, deletes each stored key and verifies
absence before recording cleanup. The processor must be run or scheduled by an
operator; the API starts no background worker.

A failed request with a scheduled retry still occupies the one-active-export
slot. The processor retries it after backoff; a second request cannot displace
it. If the final processing lease expires after a worker crash, the cleanup
claim marks that request expired and verifies removal of every recorded object
key before a replacement export can be requested.

## Implemented account closure

Eligible closure requests atomically write a durable request, cancel exports,
close the personal workspace, set `DELETION_PENDING`, revoke sessions, and append
security evidence. The retained personal OWNER membership is structural only:
ordinary RLS authority excludes closed workspaces and disabled accounts. Active
organization OWNER memberships block acceptance. No ownership transfer is
automatic. The `privacy:deletions:process` command uses the privacy role's narrow
functions, retries partial cleanup with backoff, and verifies private object
absence before setting `DELETED`. It keeps historical memberships, meeting
relationships, and audit IDs intact. Non-owner organization memberships are
marked removed. Pending invitations issued by the account are revoked; redeemed
guest identities and other participants' data remain.

Closing a personal workspace also invalidates its outstanding guest invitation
tokens and existing guest sessions at the RLS authority boundary. Receipt status
lookups require a same-origin request and are limited per connecting address.

The account email becomes a non-deliverable unique tombstone address, display name
is minimized, OAuth/password credential rows and sessions are removed, and
preferences reset. Password-reset verification rows are removed only when their
stored value matches the deleted user ID and the known Better Auth reset prefix.
Other Better Auth verification and rate-limit records are not broadly deleted
because their identifier/key formats can involve other accounts or IPs. They
are covered only by separately approved retention rules.
The receipt is a 256-bit opaque value stored by digest; its status endpoint returns
only IN_PROGRESS, PARTIAL or COMPLETED until the configured expiry. Preserve the
receipt outside the browser if later status checks are needed.

Production acceptance is disabled until explicit approved deletion and receipt
policy versions, a receipt lifetime, and the execution flag are configured.
An approved shared-resource and ownership-resolution process is still needed for
organization owners. Backup erasure, provider-side token revocation and already
downloaded copies are not claimed by the online cleanup result.

## 1. Supported request types

- Access to personal information held under a user's identity, subject to authentication and applicable limits.
- Export of permitted user content and explainable metadata, scoped to current permissions and rights.
- Deletion of owned private documents, recordings under approved policy, notes, and user/account data.
- Withdrawal of an identified processing consent without needing full account deletion.
- Correction of appropriate profile data and dispute of incorrect consent evidence, where relevant.

Do not confuse **deleting an account** with **leaving an organization**, **revoking meeting participation**, **deleting shared content**, or **withdrawing recording consent**. Each can affect different resources and other participants.

## 2. Core lifecycle

```mermaid
flowchart TD
    A["Authenticated privacy request"] --> B["Verify identity, scope and policy"]
    B --> C{"Authorized and executable?"}
    C -->|No| D["Explain refusal / review route"]
    C -->|Yes| E["Record request + policy version"]
    E --> F["Revoke read + processing access"]
    F --> G["Queue deletion / export jobs"]
    G --> H["Purge DB, objects, embeddings, caches"]
    H --> I["Provider reconciliation / backup schedule"]
    I --> J{"All required steps verified?"}
    J -->|No| K["PENDING / PARTIAL + retry + notify"]
    K --> H
    J -->|Yes| L["COMPLETED + minimal evidence"]
```

**Statuses:** `REQUESTED`, `VALIDATING`, `APPROVED`, `IN_PROGRESS`, `PARTIAL`, `COMPLETED`, `REJECTED`, `ON_HOLD`, `FAILED` (exact names proposed, not a migration design).

## 3. Deletion scope and order

1. Authenticate requester and resolve account/tenant ownership, current memberships, and exact resource IDs.
2. Determine lawful purpose, scope, retention duties, third-party participant rights, account billing state, and any documented legal holds.
3. Commit a tombstone/deny-access change immediately to prevent new reads, retrieval, sharing, AI indexing, exports, and task creation.
4. Cancel and invalidate relevant AI jobs, cached context, cached results and short-lived capabilities.
5. Delete authorized primary content, attachments, recordings, transcript segments, AI outputs, vector chunks/embeddings and object derivatives.
6. Revoke Vaartiva-managed URLs and grants; confirm deletion from controlled external processors where API/contract permits.
7. Verify affected resources are absent from online stores, search results and authorized exports; retain only minimal required audit proof.
8. Reconcile backup expiration and guard any restore by reapplying tombstones before opening access.
9. Report accurately which operations completed, which are pending, and which cannot be reversed (for example, copies downloaded by others).

## 4. Account closure

- Provide a discoverable in-app initiation path for Android and iOS account deletion, with an appropriate web request path for Google Play where required.
- Require fresh authentication for irreversible operations and prevent destructive requests from another tenant.
- Distinguish user-owned private content from organization-owned shared documents; use relevant ownership, legal, and contract rules.
- Revoke sessions, membership and ability to request new media tokens; propagate restrictions to AI systems.
- Explain whether organization-shared content attributed to the user remains, is pseudonymized or is deleted under an approved policy; do not guess.
- Track subprocessors and storage buckets for personal data, including provider logs where included in deletion obligations.

## 5. Shared conversations and participant withdrawal

A meeting recording/transcript contains multiple people's information. One participant's withdrawal or deletion request may require **redaction, suspension of access, stopping capture, or legal review**; it does not automatically mean the requester has authority to erase every other participant's records. Do not promise automatic removal of a person's words from a mixed recording before a technically and legally valid mechanism exists.

If safe partial deletion is not implemented, gate availability of affected recording/transcription features or quarantine affected content pending a documented manual review. A summary containing a withdrawn participant's private content may need regeneration from still-authorized sources.

## 6. Export requirements

- Recheck permission at generation and download time; do not allow another tenant's material into export.
- Secure links must expire and be revocable; exported archives must not contain raw credentials, private notes of others, or internal debugging data.
- Identify export provenance, permitted audience and retention; explain that Vaartiva cannot retract files already downloaded elsewhere.

## 7. Holds, operational evidence, and timelines

- Record hold reason/category, approver, affected resource set, expiration/review date and access restrictions. Holds must not become general-purpose indefinite retention.
- Separate retention of evidence from retention of raw content: a hashed/metadata receipt may establish deletion progress without keeping deleted transcripts.
- **Proposed engineering objective:** online deletions reconciled within 24 hours of approved execution; **not** a jurisdictional legal response deadline. Legal request acknowledgment and completion deadlines remain TBD until reviewed.
- Provider or backup retention may exceed this operational target; disclose exceptions and block inaccurate 'fully erased' claims.
- All statuses need observable metrics, retries, ownership and escalation.

## 8. Test scenarios

- Owner deletes private note -> no API retrieval, vector hit, AI cached answer, or export after deny-access commit.
- Unauthorized organization admin requests user's private data -> denied.
- Meeting participant requests deletion of whole meeting -> fails absent authority and approved scope.
- Deleted data restored from backup -> tombstone replay blocks read and AI before service becomes available.
- Provider deletion fails -> `PARTIAL`/`FAILED`, alerts and retries; never `COMPLETED` prematurely.
- Account deletion initiated in app -> identity checked, associated personal data workflow started, honest status visible.
