export interface paths {
  '/guest/admission': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Read the current meeting admission state */
    get: operations['getGuestAdmission'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/guest/admission/events': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Guest-only SSE hints for the current meeting admission */
    get: operations['streamGuestAdmissionEvents'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/guest/agenda': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Read the current admitted guest's occurrence-scoped agenda */
    get: operations['getGuestMeetingAgenda'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/guest/agenda/events': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Subscribe to current admitted guest's agenda change notifications */
    get: operations['streamGuestMeetingAgendaEvents'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/guest/decisions': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** List guest meeting decisions */
    get: operations['listGuestMeetingDecisions'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/guest/invitations/inspect': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Inspect a guest link without consuming it */
    post: operations['inspectGuestInvitation'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/guest/invitations/redeem': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Redeem a guest link and request admission */
    post: operations['redeemGuestInvitation'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/guest/meetings/{meetingId}/assistant/presence': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** Read canonical AI identity after current media admission verification */
    get: operations['readGuestAiPresence'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/guest/meetings/{meetingId}/assistant/speech': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** Read my separate public AI playback consent */
    get: operations['guestAssistantSpeechRead'];
    put?: never;
    /** Decide my separate public AI playback consent */
    post: operations['guestAssistantSpeechDecide'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/guest/meetings/{meetingId}/chat': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** Read active-session chat as an authorized guest */
    get: operations['listGuestMeetingChat'];
    put?: never;
    /** Send an idempotent meeting chat message as an authorized guest */
    post: operations['sendGuestMeetingChat'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/guest/meetings/{meetingId}/engagement-participants': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** List admitted participants for an authorized guest */
    get: operations['listGuestEngagementParticipants'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/guest/meetings/{meetingId}/hands': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** List raised hands for an authorized guest */
    get: operations['listGuestMeetingHands'];
    put?: never;
    /** Raise or lower the current guest's hand */
    post: operations['setGuestMeetingHand'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/guest/meetings/{meetingId}/media-connection/heartbeat': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Renew the current guest meeting connection lease */
    post: operations['heartbeatGuestMediaConnection'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/guest/meetings/{meetingId}/media-connection/new': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Allocate a guest connection attempt ID */
    post: operations['newGuestMediaConnection'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/guest/meetings/{meetingId}/media-connection/release': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Release the current guest meeting connection */
    post: operations['releaseGuestMediaConnection'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/guest/meetings/{meetingId}/media-handoff': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Explicitly transfer a restricted guest's active media connection */
    post: operations['confirmGuestMediaHandoff'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/guest/meetings/{meetingId}/media-session/current': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** Check current media eligibility without issuing credentials */
    get: operations['getGuestActiveMediaSession'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/guest/meetings/{meetingId}/media-token': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Issue a short-lived room-scoped token after current guest admission checks */
    post: operations['issueGuestMediaToken'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/guest/meetings/{meetingId}/reactions': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Send a transient reaction through the caller's active media connection */
    post: operations['sendGuestMeetingReaction'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/guest/meetings/{meetingId}/transcription': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** Read current own consent and reported worker status */
    get: operations['getGuestTranscription'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/guest/meetings/{meetingId}/transcription/consent': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /**
     * Explicit own consent with observed revision; exact request retry is idempotent
     * @description Only an authenticated participant in this exact media session may decide. A stale revision returns 409; unknown consent never grants processing. No host override. Guest consent never grants transcript retrieval.
     */
    post: operations['decideGuestTranscription'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/guest/notes': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Resolve the read-only notes document for the guest's current admission scope */
    get: operations['getGuestMeetingNotesMetadata'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/guest/session': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Read the restricted guest session */
    get: operations['getGuestSession'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/guest/sign-out': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Revoke the current restricted guest session */
    post: operations['signOutGuest'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/guest/whiteboard': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Resolve an admitted guest’s read-only current canvas */
    get: operations['getGuestWhiteboard'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/health': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /**
     * Check business API process liveness
     * @description Public process-level liveness check. A successful response means this Express process answered; it does not imply database, queue, media, or AI service readiness.
     */
    get: operations['getBusinessApiHealth'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/integrations/webhooks/{provider}/{scopeId}': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        provider: 'github' | 'slack';
        scopeId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** acceptVerifiedConnectorWebhook */
    post: operations['acceptVerifiedConnectorWebhook'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/assistant/complete': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Effective-host capability and live worker owner required */
    post: operations['completeAssistantRequest'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/assistant/failure': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Effective-host capability and live worker owner required */
    post: operations['failAssistantRequest'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/assistant/partial': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Publish an authorized ordered public text snapshot */
    post: operations['streamAssistantResponse'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/assistant/segment': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Effective-host capability and live worker owner required */
    post: operations['commitAssistantSegment'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/assistant/tick': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Effective-host capability and live worker owner required */
    post: operations['renewAssistantOwnership'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/assistant/voice': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Renew or finish a fenced public speech permit */
    post: operations['permitAssistantSpeech'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/transcripts/capture/barge-in': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Current capture grant, consent and active stream lease required */
    post: operations['interruptAssistantFromCapture'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/transcripts/capture/captions': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Deliver bounded transient caption under current fenced capture authority */
    post: operations['deliverInterimCaption'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/transcripts/capture/events': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /**
     * Persist an authorized final segment or content-free operational gap
     * @description Trusted worker only: producer service key AND API-issued capture JWT (separate audience from indexing). API rechecks the effective active host, exact workspace/meeting/session and current authority. Audio never traverses this API. Final results require an active stream, current consent revision, and an interval inside the accepted audio checkpoint. Partial results are rejected. Exact event retries are idempotent; changed content conflicts. Gap boundaries may both be null to represent uncertainty. This operation never indexes or publishes text.
     */
    post: operations['persistCaptureEvent'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/transcripts/capture/grants/renew': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /**
     * Renew the same effective-host capture capability while its original authority remains current
     * @description Trusted worker only: producer service key AND API-issued capture JWT (separate audience from indexing). API rechecks the effective active host, exact workspace/meeting/session and current authority. Audio never traverses this API.
     */
    post: operations['renewCaptureGrant'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/transcripts/capture/streams/claim': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /**
     * Claim exclusive track-generation ownership with a one-second lease
     * @description Trusted worker only: producer service key AND API-issued capture JWT (separate audience from indexing). API rechecks the effective active host, exact workspace/meeting/session and current authority. Audio never traverses this API. Same stream/owner retry is idempotent while valid; another owner conflicts. Expiry/revocation requires a new stream ID and no replay.
     */
    post: operations['claimCaptureStream'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/transcripts/capture/streams/renew': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /**
     * Renew current eligibility and checkpoint the successfully forwarded audio interval
     * @description Trusted worker only: producer service key AND API-issued capture JWT (separate audience from indexing). API rechecks the effective active host, exact workspace/meeting/session and current authority. Audio never traverses this API. Renew every 250 ms. The worker measures the one-second deadline from BEFORE the request using monotonic time. Missing or stale authority stops new audio.
     */
    post: operations['renewCaptureStream'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/transcripts/capture/tracks': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /**
     * Resolve verified microphone publications from the server-side LiveKit SDK
     * @description Trusted worker only: producer service key AND API-issued capture JWT (separate audience from indexing). API rechecks the effective active host, exact workspace/meeting/session and current authority. Audio never traverses this API. No client track mappings are accepted. Monotonic snapshot reservation fences reordered responses. Old mappings expire after two seconds without a trusted observation.
     */
    post: operations['reconcileCaptureTracks'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/transcripts/capture/turn-observation': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Local synthetic mode only; report leased authorized human activity metadata */
    post: operations['observeFacilitationTurn'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/internal/transcripts/segments': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Trusted producer submits up to 16 finalized attributed segments; 8,000 UTF-8 bytes per segment and 32,000 per batch */
    post: operations['ingestFinalTranscriptSegments'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/me': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Read the current verified account profile */
    get: operations['getMyProfile'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    /** Change the current account display name */
    patch: operations['updateMyProfile'];
    trace?: never;
  };
  '/me/avatar': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Stream the current account private avatar */
    get: operations['getMyAvatar'];
    /** Upload and replace the current account avatar */
    put: operations['putMyAvatar'];
    post?: never;
    /** Remove the current account avatar */
    delete: operations['deleteMyAvatar'];
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/me/notifications': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** List currently visible notifications and unread count */
    get: operations['listMyNotifications'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/me/notifications/events': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Authenticated reconciliation stream; refetch durable inbox on every event and reconnect */
    get: operations['reconcileMyNotifications'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/me/notifications/read': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Idempotently mark own visible notifications read */
    post: operations['readMyNotifications'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/me/privacy/deletion': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Accept account closure after email and phrase confirmation */
    post: operations['deleteMyAccount'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/me/privacy/deletion/impact': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Show the current account's workspace impact and organization ownership blockers */
    get: operations['assessAccountDeletionImpact'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/me/privacy/exports': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** List account-owned export request metadata */
    get: operations['listMyExports'];
    put?: never;
    /** Create an export after email confirmation */
    post: operations['requestMyExport'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/me/privacy/exports/{requestId}': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        requestId: string;
      };
      cookie?: never;
    };
    /** Get account-owned export status */
    get: operations['getMyExport'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/me/privacy/exports/{requestId}/download': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        requestId: string;
      };
      cookie?: never;
    };
    /** Download a ready unexpired private archive after email confirmation */
    get: operations['downloadMyExport'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/me/privacy/verification': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Email a purpose-bound one-time confirmation code to the current account */
    post: operations['requestPrivacyVerification'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/me/privacy/verification/confirm': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Verify a code for this account, session and operation */
    post: operations['confirmPrivacyVerification'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/me/settings': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Read the current account preferences */
    get: operations['getMySettings'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    /** Change theme or time zone */
    patch: operations['updateMySettings'];
    trace?: never;
  };
  '/me/workspaces/initialize': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /**
     * Provision or retrieve the current account's personal workspace
     * @description Idempotent for a verified registered account. The request accepts no owner or workspace fields.
     */
    post: operations['initializePersonalWorkspace'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meeting-invitations/admissions': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /**
     * Request admission using verified meeting credentials
     * @description Repeated requests return the active attempt. Approval does not establish a media connection.
     */
    post: operations['requestMeetingAdmission'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meeting-invitations/resolve': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /**
     * Resolve an active meeting invitation for a verified account
     * @description Requires an allowed Origin, an opaque invitation token, and the correct passcode when configured. The token and passcode are never returned.
     */
    post: operations['resolveMeetingInvitation'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** Read meeting metadata through an active creator or registered roster relationship */
    get: operations['getMeeting'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    /**
     * Update SCHEDULED metadata as active creator, HOST, or CO_HOST
     * @description Requires same-origin request and expectedVersion; material changes advance the server-owned version.
     */
    patch: operations['updateMeeting'];
    trace?: never;
  };
  '/meetings/{meetingId}/access-links': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** List the latest 100 links as host or co-host */
    get: operations['listMeetingAccessLinks'];
    put?: never;
    /**
     * Create a registered meeting link or email a recipient-bound invitation
     * @description Host or co-host only. Replacement revokes an active link for the same address. Passcode and admission policy still apply.
     */
    post: operations['issueMeetingAccessLink'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/access-links/{linkId}': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        linkId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    post?: never;
    /** Revoke a meeting link as host or co-host without removing admitted users */
    delete: operations['revokeMeetingAccessLink'];
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/admissions': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** Host list of pending registered admission attempts */
    get: operations['listPendingMeetingAdmissions'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/admissions/{admissionId}': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        admissionId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    /** Read the registered caller's own admission attempt */
    get: operations['getOwnMeetingAdmission'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/admissions/{admissionId}/admit': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        admissionId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Host approval of a pending registered admission attempt */
    post: operations['admitRegisteredParticipant'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/admissions/{admissionId}/cancel': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        admissionId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Withdraw a pending admission attempt */
    post: operations['cancelOwnMeetingAdmission'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/admissions/{admissionId}/deny': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        admissionId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Host denial of a pending registered admission attempt */
    post: operations['denyRegisteredParticipant'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/admissions/{admissionId}/events': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        admissionId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    /** Participant-only SSE hints for this admission attempt */
    get: operations['streamOwnMeetingAdmissionEvents'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/admissions/events': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** Host-only SSE hints for admission changes; refresh the authoritative list on each event */
    get: operations['streamHostAdmissionEvents'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/agenda': {
    parameters: {
      query?: {
        occurrenceId?: string;
      };
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** Read the authorized meeting agenda */
    get: operations['getMeetingAgenda'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/agenda/events': {
    parameters: {
      query?: {
        occurrenceId?: string;
      };
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /**
     * Subscribe to authorized agenda change notifications
     * @description Events contain revision metadata only. Re-fetch the agenda after every event and on stream reconnect. Delivery is best-effort and process-local.
     */
    get: operations['streamMeetingAgendaEvents'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/agenda/items': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Add an agenda item as a host or co-host */
    post: operations['createMeetingAgendaItem'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/agenda/items/{itemId}': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        itemId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    post?: never;
    /** Delete an agenda item with an expected agenda revision */
    delete: operations['deleteMeetingAgendaItem'];
    options?: never;
    head?: never;
    /** Update an agenda item with an expected agenda revision */
    patch: operations['updateMeetingAgendaItem'];
    trace?: never;
  };
  '/meetings/{meetingId}/agenda/reorder': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    /** Atomically reorder every item using an expected agenda revision */
    patch: operations['reorderMeetingAgenda'];
    trace?: never;
  };
  '/meetings/{meetingId}/agents': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** Current public logical AI roster; excludes private identities */
    get: operations['getMeetingAgentRoster'];
    put?: never;
    /** Register a pinned server-defined logical agent; synthetic local mode */
    post: operations['registerMeetingAgent'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/agents/delegations': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** Owner-only delegation metadata; no unattended attendance */
    get: operations['listAgentDelegations'];
    put?: never;
    /** Explicit private read-only grant, pinned scope and maximum one-hour expiration */
    post: operations['createAgentDelegation'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/agents/delegations/{delegationId}': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        delegationId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    post?: never;
    /** Revoke owned grant and fence dependent work and delivery */
    delete: operations['revokeAgentDelegation'];
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/agents/floor': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** Current shared public floor metadata; private text never contends */
    get: operations['getAgentSpeakingFloor'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/agents/instances/{instanceId}': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        instanceId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    /** Host public-agent control or owner private-agent control, revision checked */
    put: operations['setMeetingAgent'];
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/agents/instances/{instanceId}/speech': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        instanceId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Queue an authorized structured source through the existing shared public publisher */
    post: operations['requestMeetingAgentSpeech'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/assistant': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** Read authoritative AI lifecycle and availability */
    get: operations['readMeetingAssistant'];
    /** Host explicitly dispatches or stops the public assistant */
    put: operations['setMeetingAssistant'];
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/assistant/context': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** Read my separate public AI transcript-context consent */
    get: operations['meetingAssistantContextRead'];
    put?: never;
    /** Decide my separate public AI transcript-context consent */
    post: operations['meetingAssistantContextDecide'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/assistant/facilitation': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** Read independent purpose consent and local feature status */
    get: operations['getFacilitationControls'];
    /** Host configures synthetic facilitation without overriding participant consent */
    put: operations['setFacilitationControls'];
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/assistant/facilitation/consent': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Record or withdraw only the requester's independent purpose consent */
    post: operations['decideFacilitationConsent'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/assistant/facilitation/synthetic-keyword': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Synthetic local fixtures only: independently consented, current human track and explicit destination */
    post: operations['activateSyntheticKeyword'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/assistant/interactions': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** Read bounded public meeting AI history with current evidence authorization */
    get: operations['readAssistantHistory'];
    put?: never;
    /** Explicitly queue a public text question */
    post: operations['askVaartiva'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/assistant/interactions/{requestId}/cancel': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
        requestId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Cancel own pending request or host cancels meeting request */
    post: operations['cancelAssistantRequest'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/assistant/presence': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** Read canonical AI identity after current media admission verification */
    get: operations['readAiPresence'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/assistant/speech': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** Read my separate public AI playback consent */
    get: operations['meetingAssistantSpeechRead'];
    /** Host enables or disables public AI speech */
    put: operations['meetingAssistantSpeechEnable'];
    /** Decide my separate public AI playback consent */
    post: operations['meetingAssistantSpeechDecide'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/chat': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** Read up to 50 active-session messages before or after an optional sequence cursor */
    get: operations['listMeetingChat'];
    put?: never;
    /** Send idempotent plain-text message to the active session */
    post: operations['sendMeetingChat'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/decisions': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** List meeting decisions */
    get: operations['listMeetingDecisions'];
    put?: never;
    /** Create meeting decision */
    post: operations['createMeetingDecision'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/decisions/{decisionId}': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Get meeting decision */
    get: operations['getMeetingDecision'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    /** Update meeting decision */
    patch: operations['updateMeetingDecision'];
    trace?: never;
  };
  '/meetings/{meetingId}/engagement-participants': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** List authorized admitted participants in the active session, including disconnected participants */
    get: operations['listEngagementParticipants'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/facilitator': {
    parameters: {
      query?: {
        occurrenceId?: string;
      };
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /**
     * Read recipient-private structured reminders without AI processing
     * @description Current registered membership and durable meeting authority are required. Only current structured agenda and decision state is projected. No transcript, audio, inference, autonomous mutation or public delivery occurs. Both speech and keyword activation remain unavailable. Acknowledgement and dismissal are durable and requester-specific; neither mutates application resources.
     */
    get: operations['getMeetingFacilitator'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/facilitator/{suggestionId}': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
        suggestionId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Acknowledge or dismiss only the requester's current informational suggestion */
    post: operations['respondToFacilitatorSuggestion'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/guest-invitations': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** List guest links as an active meeting creator, HOST, or CO_HOST */
    get: operations['listGuestInvitations'];
    put?: never;
    /** Create a one-use guest link; the raw link appears only in this response */
    post: operations['createGuestInvitation'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/guest-invitations/{invitationId}': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        invitationId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    post?: never;
    /** Revoke an unused guest link */
    delete: operations['revokeGuestInvitation'];
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/guests': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** List requests for one meeting as an authorized host */
    get: operations['listMeetingGuests'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/guests/{guestId}/admit': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        guestId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Admit a pending guest into the meeting roster */
    post: operations['admitGuest'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/guests/{guestId}/deny': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        guestId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Deny a pending guest request */
    post: operations['denyGuest'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/guests/{guestId}/revoke': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        guestId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Revoke pending or admitted guest access */
    post: operations['revokeGuest'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/hands': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** List raised hands for the caller's active admitted media session */
    get: operations['listMeetingHands'];
    put?: never;
    /** Raise or lower own hand; a host may lower another hand */
    post: operations['setMeetingHand'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/media-connection/heartbeat': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Renew the current registered meeting connection lease */
    post: operations['heartbeatRegisteredMediaConnection'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/media-connection/new': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Allocate an opaque connection ID for a native joining attempt */
    post: operations['newRegisteredMediaConnection'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/media-connection/release': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Release the current registered meeting connection */
    post: operations['releaseRegisteredMediaConnection'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/media-handoff': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Explicitly transfer a registered participant's active media connection */
    post: operations['confirmRegisteredMediaHandoff'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/media-session/current': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** Check current media eligibility without issuing credentials */
    get: operations['getRegisteredActiveMediaSession'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/media-session/end': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** End a host-authorized meeting media session */
    post: operations['endMeetingMediaSession'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/media-session/start': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Start a host-authorized meeting media session */
    post: operations['startMeetingMediaSession'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/media-token': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Claim or refresh one meeting connection and issue a short-lived room-scoped token */
    post: operations['issueRegisteredMediaToken'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/notes': {
    parameters: {
      query?: {
        occurrenceId?: string;
      };
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** Resolve the canonical notes document and short-lived collaboration grant */
    get: operations['getMeetingNotesMetadata'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/notes/versions': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** List meeting notes versions */
    get: operations['listMeetingNotesVersions'];
    put?: never;
    /** Create meeting notes version */
    post: operations['createMeetingNotesVersion'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/notes/versions/{versionId}': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Preview meeting notes version */
    get: operations['previewMeetingNotesVersion'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/notes/versions/{versionId}/restore': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Restore meeting notes version */
    post: operations['restoreMeetingNotesVersion'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/occurrences/{occurrenceId}': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
        occurrenceId: string;
      };
      cookie?: never;
    };
    /** Read one occurrence, including retained history, through meeting authorization */
    get: operations['getMeetingOccurrence'];
    put?: never;
    post?: never;
    /** Cancel one future occurrence */
    delete: operations['cancelMeetingOccurrence'];
    options?: never;
    head?: never;
    /** Reschedule one future occurrence without changing its recurrence key */
    patch: operations['updateMeetingOccurrence'];
    trace?: never;
  };
  '/meetings/{meetingId}/participants/{identity}/remove': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        identity: string;
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Host revokes an admitted registered participant or guest and attempts LiveKit removal */
    post: operations['removeEngagementParticipant'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/polls': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** List polls, own ballot and permitted aggregates */
    get: operations['listMeetingPolls'];
    put?: never;
    /** Create an idempotent draft poll */
    post: operations['createMeetingPoll'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/polls/{pollId}': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    /** Edit a draft or explicitly transition poll lifecycle */
    patch: operations['updateMeetingPoll'];
    trace?: never;
  };
  '/meetings/{meetingId}/polls/{pollId}/ballots': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Read paginated named ballots after closing under the result visibility policy */
    get: operations['listNamedPollBallots'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/polls/{pollId}/vote': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Submit one final ballot per registered user */
    post: operations['submitPollBallot'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/polls/events': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Subscribe to authorized lifecycle invalidations without ballot events */
    get: operations['streamPollEvents'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/reactions': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Send a transient reaction through the caller's active media connection */
    post: operations['sendMeetingReaction'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/schedule': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    post?: never;
    /** Cancel future occurrences without ending an active session */
    delete: operations['cancelMeetingSchedule'];
    options?: never;
    head?: never;
    /** Replace future series schedule while retaining history and exceptions */
    patch: operations['updateMeetingSchedule'];
    trace?: never;
  };
  '/meetings/{meetingId}/transcription': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** Read current own consent and reported worker status */
    get: operations['getParticipantTranscription'];
    /**
     * Host sets session transcription availability with optimistic revision
     * @description Requires active HOST/CO_HOST and operator-approved capture policy. Missing approved provider/transport keeps the saved request BLOCKED. A request never grants participant consent. Retry after a startup failure by refetching the authoritative revision.
     */
    put: operations['requestTranscription'];
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/transcription/captions': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /** Read expiring interim captions with current registered meeting role */
    get: operations['readLiveCaptions'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/transcription/consent': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /**
     * Explicit own consent with observed revision; exact request retry is idempotent
     * @description Only an authenticated participant in this exact media session may decide. A stale revision returns 409; unknown consent never grants processing. No host override. Guest consent never grants transcript retrieval.
     */
    post: operations['decideParticipantTranscription'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/transcription/events': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    /**
     * Read private finalized capture and gap events without knowledge indexing
     * @description Current registered meeting role required; guests and outsiders denied. Expired/deleted events are excluded. Cursor uses creation time and ID; spoken time is separate and may arrive out of order.
     */
    get: operations['readCapturedTranscript'];
    put?: never;
    post?: never;
    /** Host tombstones capture, stops processing, and queues hold-aware cleanup */
    delete: operations['deleteCapturedTranscript'];
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/{meetingId}/whiteboard': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Resolve the canonical occurrence whiteboard and generation grant */
    get: operations['getMeetingWhiteboard'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/meetings/schedule-preview': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Preview at most ten occurrences without persistence or credentials */
    post: operations['previewMeetingSchedule'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/privacy/deletion/receipt': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Read minimal deletion status using the opaque receipt */
    post: operations['getDeletionReceiptStatus'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/ready': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Check the business and authentication database connections */
    get: operations['getBusinessApiReadiness'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspace-invitations/accept': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Accept using the exact verified invited account */
    post: operations['acceptWorkspaceInvitation'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspace-invitations/inspect': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Inspect an opaque invitation token without consuming it */
    post: operations['inspectWorkspaceInvitation'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** List current active workspace memberships */
    get: operations['listMyWorkspaces'];
    put?: never;
    /** Create an organization workspace and its initial OWNER membership */
    post: operations['createOrganizationWorkspace'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    /** Read a workspace through the caller's active membership */
    get: operations['getMyWorkspace'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    /** Rename a personal workspace as OWNER or an organization as OWNER or ADMIN */
    patch: operations['renameMyWorkspace'];
    trace?: never;
  };
  '/workspaces/{workspaceId}/action-executions': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    /** List owner-only durable execution receipts; hide inaccessible source results */
    get: operations['listActionExecutions'];
    put?: never;
    /** Idempotently queue an authoritative approved proposal */
    post: operations['queueApprovedAction'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/action-executions/{executionId}/cancel': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        executionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Operate on a stored approved execution */
    post: operations['cancelActionExecution'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/action-executions/{executionId}/process': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        executionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Operate on a stored approved execution */
    post: operations['processActionExecution'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/action-executions/{executionId}/reconcile': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        executionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Read-only reconciliation; never repeat a create */
    post: operations['reconcileActionExecution'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/action-proposals': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    /** Owner-only private proposals; approval never executes */
    get: operations['listConnectorProposals'];
    put?: never;
    /** Create immutable proposal informed by a completed agent execution */
    post: operations['createConnectorProposal'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/action-proposals/{proposalId}/decision': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        proposalId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Approve or reject the exact immutable proposal */
    post: operations['decideConnectorProposal'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/action-proposals/from-candidate': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Derive exact action content from an authorized advisory candidate and human-selected parameters */
    post: operations['proposeRegisteredActionCandidate'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/activity': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** List currently authorized workspace or meeting activity */
    get: operations['listWorkspaceActivity'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/agent-executions': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Queue a bounded private agent draft with currently authorized document context */
    post: operations['queueSpecializedAgent'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/agent-executions/{executionId}': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Read a private execution after revalidating every source and current access */
    get: operations['getSpecializedAgentExecution'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/agent-executions/{executionId}/cancel': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Fence queued or processing output before publication */
    post: operations['cancelSpecializedAgentExecution'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/agents': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** List private specialized drafts and local simulation availability */
    get: operations['listSpecializedAgents'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/files': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** List authorized files in one explicit workspace or meeting scope */
    get: operations['listWorkspaceFiles'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/files/{fileId}': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Read file metadata without object keys */
    get: operations['getWorkspaceFile'];
    put?: never;
    post?: never;
    /** Make a file unavailable and verify or queue object deletion */
    delete: operations['deleteWorkspaceFile'];
    options?: never;
    head?: never;
    /** Rename with expected revision */
    patch: operations['renameWorkspaceFile'];
    trace?: never;
  };
  '/workspaces/{workspaceId}/files/{fileId}/comments': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** List comments inheriting current file permissions */
    get: operations['listFileComments'];
    put?: never;
    /** Create a comment and explicit eligible mention references */
    post: operations['createFileComment'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/files/{fileId}/comments/{commentId}': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    post?: never;
    /** Soft-delete an authorized comment */
    delete: operations['deleteFileComment'];
    options?: never;
    head?: never;
    /** Edit own or managed comment with concurrency protection */
    patch: operations['updateFileComment'];
    trace?: never;
  };
  '/workspaces/{workspaceId}/files/{fileId}/comments/{commentId}/mentions/read': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Mark only the current recipient’s mention as read */
    post: operations['readFileMention'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/files/{fileId}/content': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    /** Upload one authenticated bounded file without browser storage grants */
    put: operations['uploadWorkspaceFileContent'];
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/files/{fileId}/download': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Authorize and download a verified attachment */
    get: operations['downloadWorkspaceFile'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/files/{fileId}/finalize': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Verify stored size, type and SHA-256 before availability */
    post: operations['finalizeWorkspaceFile'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/files/{fileId}/mentionable-members': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Discover at most 20 members with existing access to this file */
    get: operations['listMentionableFileMembers'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/files/events': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Subscribe to authorized file and comment invalidations */
    get: operations['streamWorkspaceFileEvents'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/files/uploads': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Reserve quota and initialize an idempotent upload */
    post: operations['initializeWorkspaceFile'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integration-activity/audit': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    /** listIntegrationAudit */
    get: operations['listIntegrationAudit'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integration-activity/external-capabilities': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    /** getExternalMeetingCapabilities */
    get: operations['getExternalMeetingCapabilities'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integration-activity/external-imports': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** proposeExternalArtifactImport */
    post: operations['proposeExternalArtifactImport'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integration-activity/external-meetings/{connectionId}': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        connectionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    /** discoverExternalMeetingsAndArtifacts */
    get: operations['discoverExternalMeetingsAndArtifacts'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integration-activity/health': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    /** listIntegrationHealth */
    get: operations['listIntegrationHealth'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integration-activity/history': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    /** listIntegrationActionHistory */
    get: operations['listIntegrationActionHistory'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integration-activity/history/{proposalId}': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        proposalId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    /** getIntegrationActionHistoryDetail */
    get: operations['getIntegrationActionHistoryDetail'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integration-activity/inbox/{eventId}/process': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        eventId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** processConnectorInboxEvent */
    post: operations['processConnectorInboxEvent'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integration-activity/sync-scopes': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    /** listConnectorSyncScopes */
    get: operations['listConnectorSyncScopes'];
    put?: never;
    /** authorizeConnectorSyncScope */
    post: operations['authorizeConnectorSyncScope'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integration-activity/sync-scopes/{scopeId}/process': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        scopeId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** processConnectorSyncPage */
    post: operations['processConnectorSyncPage'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integration-activity/sync-scopes/{scopeId}/request': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        scopeId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** requestConnectorSynchronization */
    post: operations['requestConnectorSynchronization'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integration-activity/zoom-rtms/activate': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** rejectUnapprovedZoomActivation */
    post: operations['rejectUnapprovedZoomActivation'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integrations': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    /** Private user-owned integration connections */
    get: operations['listConnectorConnections'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integrations/{connectionId}/provider-refresh': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        connectionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Refresh narrowed provider authorization */
    post: operations['refreshActionProvider'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integrations/{connectionId}/provider-revoke': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        connectionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Revoke locally before attempting bounded provider revocation */
    post: operations['revokeActionProvider'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integrations/{connectionId}/read': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        connectionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Read a registered capability for an authorized private knowledge execution */
    post: operations['readAgentProviderCapability'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integrations/{connectionId}/refresh': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        connectionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Refresh connector credentials under a bounded exclusive lease */
    post: operations['refreshConnectorCredential'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integrations/{connectionId}/resources': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        connectionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    /** Discover private untrusted repositories, issues or owned calendars */
    get: operations['discoverActionProviderResources'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integrations/{connectionId}/revoke': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        connectionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Revoke local connector access and pending proposals */
    post: operations['revokeConnector'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integrations/{connectionId}/source-proposal': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        connectionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Build immutable provider payload from a human-selected current domain source */
    post: operations['proposeProductivitySourceAction'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integrations/authorize': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Begin synthetic authorization; no provider contacted */
    post: operations['authorizeSyntheticConnector'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integrations/callback': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Consume session-bound synthetic authorization */
    post: operations['completeSyntheticConnector'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integrations/grant': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Issue a session-bound synthetic authorization code */
    post: operations['grantSyntheticAuthorizationCode'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integrations/internal-tasks': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Enable owner-scoped internal task actions */
    post: operations['connectInternalTaskActions'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integrations/providers/{connectorId}/authorize': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        connectorId:
          | 'github'
          | 'google-calendar'
          | 'google-meet'
          | 'notion'
          | 'google-drive'
          | 'slack'
          | 'jira'
          | 'gmail';
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Start a session-bound PKCE provider authorization */
    post: operations['authorizeActionProvider'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integrations/providers/{connectorId}/callback': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        connectorId:
          | 'github'
          | 'google-calendar'
          | 'google-meet'
          | 'notion'
          | 'google-drive'
          | 'slack'
          | 'jira'
          | 'gmail';
        workspaceId: string;
      };
      cookie?: never;
    };
    /** Receive a provider redirect; discard codes before redirecting to settings */
    get: operations['receiveActionProviderAuthorization'];
    put?: never;
    /** Complete one-use provider authorization */
    post: operations['completeActionProviderAuthorization'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integrations/providers/{connectorId}/grant': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        connectorId:
          | 'github'
          | 'google-calendar'
          | 'google-meet'
          | 'notion'
          | 'google-drive'
          | 'slack'
          | 'jira'
          | 'gmail';
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Grant a synthetic provider code (mock only) */
    post: operations['grantMockActionProviderCode'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/integrations/source-options': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    /** List the latest twenty authorized pinned notes, summaries or tasks */
    get: operations['listProductivityActionSources'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/invitations': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    /** OWNER sees all invitations; ADMIN sees MEMBER invitations */
    get: operations['listWorkspaceInvitations'];
    put?: never;
    /** Invite a verified account by email; email delivery status is returned */
    post: operations['createWorkspaceInvitation'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/invitations/{invitationId}': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        invitationId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    post?: never;
    /** Revoke an unused organization invitation */
    delete: operations['revokeWorkspaceInvitation'];
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/invitations/{invitationId}/resend': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        invitationId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Rotate and resend an organization invitation */
    post: operations['resendWorkspaceInvitation'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/deletions': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    /** List current manager-authorized deletion operations without source content */
    get: operations['listKnowledgeDeletions'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/deletions/{operationId}': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        operationId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    /** Read currently authorized deletion progress without sensitive content */
    get: operations['getKnowledgeDeletion'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/deletions/{operationId}/retry': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        operationId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Manager retries exhausted online object cleanup */
    post: operations['retryKnowledgeDeletion'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/documents/{documentId}': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Read document metadata and immutable version history */
    get: operations['getKnowledgeDocument'];
    put?: never;
    post?: never;
    /** Revoke content access and queue retryable object cleanup */
    delete: operations['deleteKnowledgeDocument'];
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/documents/{documentId}/citations/resolve': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Resolve exact immutable source coordinates under current authorization */
    post: operations['resolveKnowledgeCitation'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/documents/{documentId}/publications': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** List publication revisions visible to the current source and destination manager */
    get: operations['listKnowledgePublications'];
    put?: never;
    /** Create immutable sanitized publication preview; requires source and destination publishing authority */
    post: operations['createKnowledgePublication'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/documents/{documentId}/versions/{versionId}': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Read authorized version and ingestion status */
    get: operations['getKnowledgeIngestionStatus'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/documents/{documentId}/versions/{versionId}/complete': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Verify uploaded bytes, snapshot immutable content and atomically enqueue */
    post: operations['completeKnowledgeUpload'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/documents/{documentId}/versions/{versionId}/content': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Read published source blocks with Unicode code-point coordinates */
    get: operations['getExtractedKnowledge'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/documents/{documentId}/versions/{versionId}/download': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Authorize a short-lived private link to clean immutable content */
    get: operations['authorizeKnowledgeDownload'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/documents/{documentId}/versions/{versionId}/external-processing': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Read current version approval and bounded embedding job status under source access */
    get: operations['getDocumentEmbeddingStatus'];
    /** Source manager grants or withdraws exact-version external embedding processing */
    put: operations['setDocumentEmbeddingApproval'];
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/documents/{documentId}/versions/{versionId}/retry': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Retry failed ingestion or process a new server configuration */
    post: operations['retryKnowledgeIngestion'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/documents/{documentId}/versions/from-file': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Explicitly ingest an authorized existing attachment through quarantine */
    post: operations['ingestWorkspaceFile'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/documents/{documentId}/versions/uploads': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Reserve immutable version identity and authorize an exact staging PUT */
    post: operations['initiateKnowledgeUpload'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/embedding-usage': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Owner/admin monthly aggregate estimates and unreconciled reservations */
    get: operations['getEmbeddingUsage'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/evidence/resolve': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Resolve one to ten exact references with independent current authorization */
    post: operations['resolveKnowledgeEvidence'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/library': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    /** Browse current authorized knowledge with server filtering */
    get: operations['listKnowledgeLibrary'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/meeting-search': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Search only authorized meeting resources; filters exclusively narrow access */
    post: operations['searchMeetingKnowledge'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/meetings/{meetingId}/consent': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Append the authenticated participant’s separate purpose decision */
    post: operations['recordTranscriptConsent'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/meetings/{meetingId}/indexing': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    /** Read session indexing intent and effective blocked status */
    get: operations['getTranscriptIndexing'];
    /** Host changes indexing intent; this never starts capture */
    put: operations['setTranscriptIndexing'];
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/meetings/{meetingId}/indexing/grant': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Host obtains a 90-second exact-session indexing grant after current contributor consent */
    post: operations['issueTranscriptIngestionGrant'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/meetings/{meetingId}/transcripts': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    /** List retained finalized transcript versions under current meeting and source authorization */
    get: operations['listTranscriptSegments'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/memories/{memoryId}': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        memoryId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    /** Read currently eligible memory and source provenance */
    get: operations['getAgentMemory'];
    put?: never;
    post?: never;
    /** Remove access immediately and request eligible physical cleanup */
    delete: operations['deleteAgentMemory'];
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/memory-policy': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    /** Read operator-approved limits and own personal memory preference */
    get: operations['getAgentMemoryPolicy'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/memory-preference': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    /** Explicit opt-in or withdrawal; current revision required */
    put: operations['setAgentMemoryPreference'];
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/processing-policy': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Read approved processing notice and own current query consent */
    get: operations['getKnowledgeProcessingPolicy'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/publications/{publicationId}': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Read the exact sanitized preview; destination-only users are denied */
    get: operations['getKnowledgePublication'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/publications/{publicationId}/review': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Request review, approve, reject or withdraw the exact fingerprint */
    post: operations['reviewKnowledgePublication'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/query-processing': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    /** Record own explicit query-processing decision under approved tenant policy */
    put: operations['setQueryEmbeddingApproval'];
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/scopes': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** List currently accessible knowledge scopes */
    get: operations['listKnowledgeScopes'];
    put?: never;
    /** Create an explicit private, organization or meeting scope */
    post: operations['createKnowledgeScope'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/scopes/{scopeId}/documents': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** List documents in an authorized scope */
    get: operations['listKnowledgeDocuments'];
    put?: never;
    /** Create a logical document before allocating immutable versions */
    post: operations['createKnowledgeDocument'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/scopes/{scopeId}/grants': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** List delegated private scope grants */
    get: operations['listKnowledgeGrants'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/scopes/{scopeId}/grants/{membershipId}': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    /** Delegate access to an active membership in the same workspace */
    put: operations['setKnowledgeGrant'];
    post?: never;
    /** Revoke future knowledge access; issued storage links expire independently */
    delete: operations['revokeKnowledgeGrant'];
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/scopes/{scopeId}/memories': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        scopeId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    /** List bounded current-purpose eligible memories */
    get: operations['listAgentMemories'];
    put?: never;
    /** Explicit owner or organization manager approved memory creation */
    post: operations['createAgentMemory'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/scopes/{scopeId}/memories/{memoryId}': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        memoryId: string;
        scopeId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    /** Approve replacement content without changing scope or ownership */
    patch: operations['updateAgentMemory'];
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/scopes/{scopeId}/uploads': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Reserve a new document and first version atomically, with retry by request ID */
    post: operations['reserveFirstKnowledgeUpload'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/knowledge/search': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Bounded authorization-first exact, lexical and semantic knowledge search */
    post: operations['searchKnowledge'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/meetings': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    /** List only meeting records visible through the caller's current meeting relationships */
    get: operations['listWorkspaceMeetings'];
    put?: never;
    /**
     * Create a SCHEDULED meeting and its initial registered HOST in one transaction
     * @description Requires same-origin request and active PERSONAL OWNER or ORGANIZATION OWNER/ADMIN membership. Creation is not idempotent. The invitation URL and generated passcode are sensitive credentials returned only once; their plaintext cannot be retrieved later.
     */
    post: operations['createMeeting'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/meetings/upcoming': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    /** List authorized scheduled occurrences ordered by UTC start and ID */
    get: operations['listUpcomingMeetingOccurrences'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/members': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    /** List active members; MEMBER receives names and roles, OWNER and ADMIN also receive email addresses */
    get: operations['listOrganizationMembers'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/members/{membershipId}': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        membershipId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    post?: never;
    /** OWNER removes MEMBER or ADMIN; ADMIN removes MEMBER; historical membership is retained */
    delete: operations['removeOrganizationMember'];
    options?: never;
    head?: never;
    /** OWNER changes another MEMBER or ADMIN role */
    patch: operations['changeOrganizationMemberRole'];
    trace?: never;
  };
  '/workspaces/{workspaceId}/mentions': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** List only currently accessible internal mention indicators */
    get: operations['listWorkspaceFileMentions'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/private-assistant': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    /** List only the requester's private conversations */
    get: operations['listPrivateAssistantConversations'];
    put?: never;
    /** Create an owner-scoped private conversation with a durable request identifier */
    post: operations['createPrivateAssistantConversation'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/private-assistant/{conversationId}': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        conversationId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    /** Read a private conversation under current source permissions */
    get: operations['getPrivateAssistantConversation'];
    put?: never;
    post?: never;
    /** Tombstone private conversation, purge messages and fence active executions */
    delete: operations['deletePrivateAssistantConversation'];
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/private-assistant/{conversationId}/events': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        conversationId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    /** Stream authorized full lifecycle snapshots; only validated completed outputs are exposed */
    get: operations['streamPrivateAssistantConversation'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/private-assistant/{conversationId}/messages': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        conversationId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Submit an idempotent private question; never publish through public Ask */
    post: operations['sendPrivateAssistantMessage'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/private-assistant/{conversationId}/messages/{messageId}/cancel': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        conversationId: string;
        messageId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Cancel only an owned private response */
    post: operations['cancelPrivateAssistantMessage'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/settings/ai': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    /**
     * getWorkspaceAiSettings
     * @description Current active membership and workspace scope are required. Owners alone may manage preferences within the separately approved scope. No credentials, provider IDs or approval metadata are accepted. Revisions fence concurrent writes; confirmation acknowledges the processing notice, never participant consent. Changes do not start meeting processing.
     */
    get: operations['getWorkspaceAiSettings'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    /**
     * updateWorkspaceAiSettings
     * @description Current active membership and workspace scope are required. Owners alone may manage preferences within the separately approved scope. No credentials, provider IDs or approval metadata are accepted. Revisions fence concurrent writes; confirmation acknowledges the processing notice, never participant consent. Changes do not start meeting processing.
     */
    patch: operations['updateWorkspaceAiSettings'];
    trace?: never;
  };
  '/workspaces/{workspaceId}/settings/ai/history': {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    /**
     * getWorkspaceAiHistory
     * @description Current active membership and workspace scope are required. Owners alone may manage preferences within the separately approved scope. No credentials, provider IDs or approval metadata are accepted. Revisions fence concurrent writes; confirmation acknowledges the processing notice, never participant consent. Changes do not start meeting processing.
     */
    get: operations['getWorkspaceAiHistory'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/tasks': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** List one authorized task scope with independent column counts */
    get: operations['listWorkspaceTasks'];
    put?: never;
    /** create workspace task */
    post: operations['createWorkspaceTask'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/workspaces/{workspaceId}/tasks/{taskId}': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Read a task in its explicit authorized scope */
    get: operations['getWorkspaceTask'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    /** update workspace task */
    patch: operations['updateWorkspaceTask'];
    trace?: never;
  };
  '/workspaces/{workspaceId}/tasks/events': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Subscribe to authorized task invalidations; refetch on reconnect */
    get: operations['streamTaskEvents'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
}
export type webhooks = Record<string, never>;
export interface components {
  schemas: {
    ActivityFeed: {
      activities: components['schemas']['CollaborationActivity'][];
      nextCursor: string | null;
    };
    Admission: {
      /** Format: date-time */
      decidedAt: string | null;
      /** Format: date-time */
      expiresAt: string;
      /** Format: uuid */
      id: string;
      /** Format: uuid */
      meetingId: string;
      /** Format: uuid */
      occurrenceId: string | null;
      /** Format: date-time */
      requestedAt: string;
      room?: components['schemas']['WaitingRoomState'];
      /** @enum {string} */
      status: 'PENDING' | 'ADMITTED' | 'DENIED' | 'REVOKED' | 'CANCELLED' | 'EXPIRED';
      version: number;
    };
    AgendaItem: {
      /** Format: date-time */
      completedAt: string | null;
      /** Format: date-time */
      createdAt: string;
      description: string | null;
      estimatedMinutes: number | null;
      /** Format: uuid */
      id: string;
      position: number;
      /** @enum {string} */
      status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'SKIPPED';
      title: string;
      /** Format: date-time */
      updatedAt: string;
    };
    AgendaRevisionRequest: {
      expectedRevision: number;
      /** Format: uuid */
      occurrenceId?: string;
    };
    AgentCheckpoint: {
      generation: number;
      /** @constant */
      schemaVersion: 1;
      /** @enum {string} */
      stage:
        | 'ACCEPTED'
        | 'CONTEXT_READY'
        | 'INVOKING'
        | 'RESULT_VALIDATED'
        | 'COMPLETED'
        | 'TERMINAL';
    };
    AgentDelegationList: {
      grants: {
        /** Format: uuid */
        agentInstanceId: string;
        /** @constant */
        audience: 'private';
        /** @enum {string} */
        capability: 'knowledge_retrieval' | 'structured_analysis' | 'draft_summary';
        /** Format: date-time */
        effectiveAt: string;
        /** Format: date-time */
        expiresAt: string;
        /** Format: uuid */
        id: string;
        /** Format: date-time */
        revokedAt: string | null;
      }[];
    };
    AgentMemoryCreate: {
      /** @enum {string} */
      category: 'PREFERENCE' | 'APPROVED_CONTEXT';
      content: string;
      /** Format: date-time */
      expiresAt: string;
      policyVersion: string;
      /** @enum {string} */
      purpose: 'PERSONAL_ASSISTANCE' | 'ORGANIZATION_ASSISTANCE';
      /** Format: uuid */
      requestId: string;
      sources: components['schemas']['AgentMemorySource'][];
    };
    AgentMemoryPage: {
      memories: components['schemas']['AgentMemoryView'][];
      nextOffset: number | null;
    };
    AgentMemoryPolicy: {
      /** @constant */
      externalProcessingAllowed: false;
      policy: {
        maxAgeSeconds: number | null;
        notice: string;
        organizationAllowed: boolean;
        personalAllowed: boolean;
        version: string;
      } | null;
      preference: {
        enabled: boolean;
        policyVersion: string;
        revision: number;
      } | null;
    };
    AgentMemoryPreference: {
      enabled: boolean;
      expectedRevision: number;
      policyVersion: string;
    };
    AgentMemorySource: {
      citation: components['schemas']['KnowledgeCitation'];
      /** Format: uuid */
      documentId: string;
    };
    AgentMemoryUpdate: {
      /** @enum {string} */
      category: 'PREFERENCE' | 'APPROVED_CONTEXT';
      content: string;
      expectedRevision: number;
      /** Format: date-time */
      expiresAt: string;
      policyVersion: string;
      /** @enum {string} */
      purpose: 'PERSONAL_ASSISTANCE' | 'ORGANIZATION_ASSISTANCE';
      sources: components['schemas']['AgentMemorySource'][];
    };
    AgentMemoryView: {
      canManage: boolean;
      /** @enum {string} */
      category: 'PREFERENCE' | 'APPROVED_CONTEXT';
      content: string;
      /** Format: date-time */
      createdAt: string;
      /** Format: date-time */
      expiresAt: string;
      /** Format: uuid */
      id: string;
      /** @enum {string} */
      origin: 'USER_SUPPLIED' | 'SOURCE_APPROVED';
      policyVersion: string;
      /** @enum {string} */
      purpose: 'PERSONAL_ASSISTANCE' | 'ORGANIZATION_ASSISTANCE';
      revision: number;
      /** Format: uuid */
      scopeId: string;
      sources: components['schemas']['AgentMemorySource'][];
      /** Format: date-time */
      updatedAt: string;
    };
    AgentSpeakingFloor: {
      /** Format: uuid */
      agentInstanceId: string | null;
      generation: number;
      /** Format: date-time */
      leaseUntil: string | null;
      /** @constant */
      privateAudioAvailable: false;
      publisherGeneration: number;
      /** Format: uuid */
      requestId: string | null;
      /** Format: uuid */
      sessionId: string;
      /** @constant */
      transport: 'shared_public_publisher';
    };
    AssistantCompletion: {
      failed: boolean;
      /** Format: uuid */
      ownerToken: string;
      /** Format: uuid */
      requestId: string;
      text: string | null;
      usage: {
        inputTokens: number | null;
        outputTokens: number | null;
        ttsRequestedCharacters?: number;
      };
    };
    AssistantSpeechState: {
      allowed: boolean;
      canManage: boolean;
      /** @enum {string} */
      decision: 'UNKNOWN' | 'GRANTED' | 'DENIED' | 'WITHDRAWN';
      enabled: boolean;
      /** Format: uuid */
      meetingId: string;
      notice: string;
      policyVersion: string;
      revision: string;
      /** Format: uuid */
      sessionId: string;
    };
    AssistantStatus: {
      available: boolean;
      session: components['schemas']['PublicAiState'] | null;
      unavailableReasons?: components['schemas']['WorkspaceAiReason'][];
      voiceAvailable: boolean;
    };
    AssistantTick: {
      busyRequestId: string | null;
      connected: boolean;
      /** Format: uuid */
      ownerToken: string;
    };
    AssistantTickResult: {
      current: boolean;
      grant: string;
      identity: string | null;
      job: components['schemas']['AssistantWork'] | null;
      roomName: string;
      /** @description Optional local-only short silence proof. Missing or zero suppresses proactive speech. */
      turnClearMs?: number;
      /** @constant */
      validForMs: 2000;
    };
    AssistantWork: {
      context: {
        evidence: components['schemas']['EvidenceReference'];
        text: string;
        transcript?: {
          /** Format: date-time */
          endedAt: string;
          language: null;
          /** Format: uuid */
          speakerMembershipId: string;
          /** Format: date-time */
          startedAt: string;
        };
      }[];
      /** @description Local structured proactive fact; skips LLM and still uses all speech fences. */
      deterministicText?: string;
      /** Format: uuid */
      id: string;
      prompt: string;
      voiceRequested?: boolean;
    };
    BadRequestErrorEnvelope: {
      error: {
        /** @constant */
        code: 'BAD_REQUEST';
        /** @constant */
        message: 'Request body must contain valid JSON';
      };
    };
    CaptionPartial: {
      /** Format: date-time */
      endedAt: string;
      /** Format: date-time */
      expiresAt: string;
      /** Format: uuid */
      id: string;
      identity: string;
      revision: number;
      /** Format: date-time */
      startedAt: string;
      /** Format: uuid */
      streamId: string;
      text: string;
    };
    CaptureBargeIn: {
      /** Format: uuid */
      activityId: string;
      /** Format: uuid */
      leaseToken: string;
      /** Format: uuid */
      streamId: string;
      /** Format: uuid */
      trackId: string;
    };
    CaptureClaim: {
      /** Format: uuid */
      ownerId: string;
      /** Format: uuid */
      streamId: string;
      /** Format: uuid */
      trackId: string;
    };
    CaptureConsentChoice: {
      /** @enum {string} */
      decision: 'GRANTED' | 'DENIED' | 'WITHDRAWN';
      expectedRevision: string;
      policyVersion: string;
      /** Format: uuid */
      requestId: string;
      /** Format: uuid */
      sessionId: string;
    };
    CaptureEvent:
      | {
          confidence?: number | null;
          /** Format: date-time */
          endedAt: string;
          /** Format: uuid */
          eventId: string;
          /** @constant */
          final: true;
          /** @constant */
          kind: 'FINAL';
          language: string | null;
          /** Format: date-time */
          startedAt: string;
          /** @description Final text, additionally limited to 8000 UTF-8 bytes; no controls or blank text. */
          text: string;
        }
      | {
          endedAt: string | null;
          /** Format: uuid */
          eventId: string;
          /** @constant */
          kind: 'GAP';
          /** @enum {string} */
          reason:
            | 'CONSENT_REVOKED'
            | 'CONSENT_NOT_GRANTED'
            | 'TRACK_UNAVAILABLE'
            | 'STT_PROVIDER_FAILURE'
            | 'WORKER_INTERRUPTED'
            | 'STREAM_RESTART'
            | 'BACKPRESSURE'
            | 'AUDIO_BUFFER_DROPPED'
            | 'CAPACITY_LIMIT'
            | 'MEETING_ENDED';
          startedAt: string | null;
        };
    CaptureEventSubmission: {
      event: components['schemas']['CaptureEvent'];
      leaseToken: string | null;
      streamId: string | null;
      /** Format: uuid */
      trackId: string;
    };
    /** @enum {string} */
    CaptureGapReason:
      | 'CONSENT_REVOKED'
      | 'CONSENT_NOT_GRANTED'
      | 'TRACK_UNAVAILABLE'
      | 'STT_PROVIDER_FAILURE'
      | 'WORKER_INTERRUPTED'
      | 'STREAM_RESTART'
      | 'BACKPRESSURE'
      | 'AUDIO_BUFFER_DROPPED'
      | 'CAPACITY_LIMIT'
      | 'MEETING_ENDED';
    CaptureLease: {
      /** @description Aggregate PCM frame duration authorized for the managed stream. */
      audioBudgetMs?: number;
      consentRevision: string;
      /** @enum {string} */
      consentState: 'UNKNOWN' | 'GRANTED' | 'DENIED' | 'WITHDRAWN';
      /** @constant */
      eligible: true;
      identity: string;
      /**
       * Format: uuid
       * @description Private stream fencing capability; never log or expose to clients.
       */
      leaseToken: string;
      /** Format: date-time */
      leaseUntil: string;
      /** Format: uuid */
      meetingId: string;
      occurrenceId: string | null;
      participantSid: string;
      policyVersion: string;
      providerId: string;
      /** Format: uuid */
      sessionId: string;
      /** Format: date-time */
      startedAt: string;
      /** Format: uuid */
      streamId: string;
      /** Format: uuid */
      trackId: string;
      trackSid: string;
      validForMs: number;
      /** Format: uuid */
      workspaceId: string;
    };
    CaptureRenewal: {
      audioStartedAt: string | null;
      audioThrough: string | null;
      /** Format: uuid */
      leaseToken: string;
      providerActive: boolean;
      /** Format: uuid */
      streamId: string;
      /** Format: uuid */
      trackId: string;
    };
    CaptureRequest: {
      expectedRevision: number;
      requested: boolean;
      /** Format: uuid */
      sessionId: string;
    };
    CaptureStatus: {
      activeStreams: number;
      canManage: boolean;
      /**
       * @description Session and request scoped worker diagnostics when no stream is confirmed active.
       * @enum {string}
       */
      captureActivity?:
        | 'CONNECTING'
        | 'WAITING_FOR_AUDIO'
        | 'RECONNECTING'
        | 'PROVIDER_BILLING'
        | 'PROVIDER_AUTHORIZATION'
        | 'PROVIDER_RATE_LIMIT'
        | 'PROVIDER_FAILURE'
        | 'USAGE_LIMIT'
        | 'CAPACITY_LIMIT'
        | 'RETRY_REQUIRED'
        | 'UNCONFIRMED';
      consentRevision: string;
      /** @enum {string|null} */
      interruption?: 'CAPACITY_LIMIT' | 'TEMPORARILY_INTERRUPTED' | null;
      /** @enum {string} */
      myDecision: 'UNKNOWN' | 'GRANTED' | 'DENIED' | 'WITHDRAWN';
      occurrenceId: string | null;
      policy: {
        allowed: boolean;
        maxAgeSeconds: number | null;
        notice: string;
        providerId: string | null;
        selective: boolean;
        version: string;
      } | null;
      providerAvailable: boolean;
      requested: boolean;
      revision: number;
      /** @description Whether all participants in the managed capture audience have current consent. */
      roomConsentReady?: boolean;
      /** Format: uuid */
      sessionId: string;
      /** @enum {string} */
      state: 'DISABLED' | 'BLOCKED' | 'ACTIVE' | 'AWAITING_ELIGIBILITY';
      unavailableReasons?: components['schemas']['WorkspaceAiReason'][];
    };
    CaptureStoredEvent: {
      confidence?: number | null;
      /** Format: date-time */
      createdAt: string;
      endedAt: string | null;
      /** Format: uuid */
      id: string;
      identity: string;
      /** @enum {string} */
      kind: 'FINAL' | 'GAP';
      language: string | null;
      reason:
        | (
            | 'CONSENT_REVOKED'
            | 'CONSENT_NOT_GRANTED'
            | 'TRACK_UNAVAILABLE'
            | 'STT_PROVIDER_FAILURE'
            | 'WORKER_INTERRUPTED'
            | 'STREAM_RESTART'
            | 'BACKPRESSURE'
            | 'AUDIO_BUFFER_DROPPED'
            | 'CAPACITY_LIMIT'
            | 'MEETING_ENDED'
          )
        | null;
      startedAt: string | null;
      streamId: string | null;
      text: string | null;
      /**
       * @description Final speech times use first eligible worker-delivery UTC plus PCM sample offsets. The SDK does not expose original remote capture wall time. Gaps with unknown coverage use UNKNOWN.
       * @enum {string}
       */
      timingBasis?: 'WORKER_DELIVERY_PLUS_SAMPLES' | 'UNKNOWN';
      /** @description Original capture-clock and transport uncertainty is unknown; never infer zero uncertainty. */
      timingUncertaintyMs?: null;
      /** Format: uuid */
      trackId: string;
    };
    CollaborationActivity: {
      actorUserId: string | null;
      /** Format: date-time */
      createdAt: string;
      /** @enum {string} */
      eventType:
        | 'task.assigned'
        | 'task.status_changed'
        | 'file.commented'
        | 'user.mentioned'
        | 'file.shared'
        | 'poll.opened'
        | 'poll.closed'
        | 'decision.changed'
        | 'agenda.changed'
        | 'workspace.membership_changed'
        | 'workspace.invited'
        | 'meeting.invited'
        | 'knowledge.shared'
        | 'knowledge.published'
        | 'publication.review_requested'
        | 'publication.approved'
        | 'publication.rejected'
        | 'publication.withdrawn';
      /** Format: uuid */
      id: string;
      meetingId: string | null;
      occurrenceId: string | null;
      /** Format: uuid */
      resourceId: string;
      /** @enum {string} */
      resourceType:
        | 'task'
        | 'file'
        | 'comment'
        | 'mention'
        | 'agenda'
        | 'decision'
        | 'poll'
        | 'membership'
        | 'invitation'
        | 'meeting'
        | 'knowledge'
        | 'publication';
      /** Format: uuid */
      workspaceId: string;
    };
    ConfirmMeetingHandoff: {
      expectedRevision: string;
    };
    ConnectorActionExecution: {
      attempts: number;
      /** Format: date-time */
      completedAt: string | null;
      /** Format: date-time */
      createdAt: string;
      /** Format: date-time */
      deadline: string;
      dispatched: boolean;
      errorCode: string | null;
      generation: number;
      /** Format: uuid */
      id: string;
      /** Format: uuid */
      proposalId: string | null;
      reconciliationRequired: boolean;
      result: components['schemas']['ConnectorActionResult'] | null;
      simulation: boolean;
      /** @enum {unknown} */
      status:
        | 'QUEUED'
        | 'RUNNING'
        | 'SUCCEEDED'
        | 'FAILED'
        | 'CANCELLED'
        | 'RETRY_SCHEDULED'
        | 'RECONCILIATION_REQUIRED';
    };
    ConnectorActionExecutionList: {
      executions: components['schemas']['ConnectorActionExecution'][];
    };
    ConnectorActionResult: {
      resourceId: string;
      simulation: boolean;
      summary: string;
      /** Format: uri */
      url: string | null;
    };
    ConnectorAuthorization: {
      /** Format: uuid */
      attemptId: string;
      /** @constant */
      connectorId: 'synthetic-notes';
      permissions: string[];
      /** @constant */
      redirectUri: 'https://synthetic.invalid/vaartiva/callback';
      /** @constant */
      simulation: true;
      state: string;
    };
    ConnectorCallback: {
      /** Format: uuid */
      attemptId: string;
      code?: string;
      /** @enum {unknown} */
      decision: 'allow' | 'deny';
      state: string;
    } & unknown;
    ConnectorCallbackResult: {
      connection: components['schemas']['ConnectorConnection'] | null;
      denied: boolean;
    };
    ConnectorCapability: {
      agentCapability: string;
      /** @enum {unknown} */
      approval: 'none' | 'owner';
      description: string;
      /** @enum {unknown} */
      execution: 'read-only' | 'proposal-only' | 'approval-gated';
      id: string;
      inputSchema: Record<string, never>;
      outputSchema: Record<string, never>;
      purpose: string;
      requiredScopes: string[];
      /** @enum {unknown} */
      risk: 'low' | 'consequential';
      /** @enum {unknown} */
      sideEffect: 'read' | 'draft' | 'create' | 'modify' | 'delete' | 'communicate';
      /** @constant */
      version: '1.0.0';
    };
    ConnectorConnection: {
      authorizationRevision: number;
      availableCapabilities?: string[];
      connectorId: string;
      connectorVersion: string;
      /** Format: date-time */
      expiresAt?: string | null;
      /** Format: uuid */
      id: string;
      providerAccount: string;
      scopes: string[];
      simulation: boolean;
      /** @enum {unknown} */
      status: 'CONNECTED' | 'REAUTHORIZATION_REQUIRED' | 'REVOKED';
    };
    ConnectorDecision: {
      /** @enum {unknown} */
      decision: 'APPROVED' | 'REJECTED';
      digest: string;
    };
    ConnectorDefinition: {
      /** @enum {unknown} */
      authentication:
        | 'synthetic'
        | 'oauth2-pkce'
        | 'github-app'
        | 'internal'
        | 'oauth2-authorization-code';
      capabilities: components['schemas']['ConnectorCapability'][];
      description: string;
      enabled: boolean;
      id: string;
      name: string;
      ownership: 'user'[];
      /** @enum {unknown} */
      setupIssue?: 'OPERATOR_APPROVAL_REQUIRED' | 'CREDENTIALS_REQUIRED' | 'KEY_STORE_REQUIRED';
      simulation: boolean;
      /** @constant */
      version: '1.0.0';
    };
    ConnectorList: {
      connections: components['schemas']['ConnectorConnection'][];
      connectors: components['schemas']['ConnectorDefinition'][];
    };
    ConnectorProposal: {
      digest: string;
      envelope: components['schemas']['ConnectorProposalEnvelope'];
      /** @constant */
      executed: false;
      /** Format: uuid */
      id: string;
      /** @enum {unknown} */
      status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'INVALIDATED';
    };
    ConnectorProposalCreate: {
      candidateIndex: number;
      /** Format: uuid */
      connectionId: string;
      /** Format: uuid */
      executionId: string;
      /** Format: uuid */
      requestId: string;
    };
    ConnectorProposalEnvelope: {
      agentId: string;
      agentVersion: string;
      /** @constant */
      approval: 'owner';
      /** @constant */
      audience: 'private';
      authorizationRevision: number;
      capabilityId: string;
      capabilityVersion: string;
      /** Format: uuid */
      connectionId: string;
      connectorId: string;
      connectorVersion: string;
      /** Format: date-time */
      createdAt: string;
      /** Format: uuid */
      executionId: string | null;
      /** Format: date-time */
      expiresAt: string;
      /** Format: uuid */
      id: string;
      payload: Record<string, never>;
      providerAccount: string;
      purpose: string;
      /** Format: uuid */
      requesterId: string;
      requiredScopes: string[];
      /** @enum {unknown} */
      risk: 'low' | 'consequential';
      /** @constant */
      schemaVersion: 1;
      /** @enum {unknown} */
      sideEffect: 'read' | 'draft' | 'create' | 'modify' | 'delete' | 'communicate';
      source?: {
        id: string;
        /** @enum {unknown} */
        kind: 'notes' | 'summary' | 'task' | 'drive' | 'external-artifact';
        occurrenceId?: string;
        policyReference?: string;
        revision: string;
        /** Format: uuid */
        scopeId?: string;
        spaceId?: string;
      };
      /** Format: uuid */
      workspaceId: string;
    };
    ConnectorProposalList: {
      proposals: components['schemas']['ConnectorProposal'][];
    };
    ConnectorRevocation: {
      /** @enum {unknown} */
      providerRevocation: 'NOT_REQUESTED' | 'CONFIRMED' | 'FAILED';
      /** @constant */
      revoked: true;
      /** @constant */
      simulation: true;
    };
    CreateAgendaItem: {
      description?: string | null;
      estimatedMinutes?: number | null;
      /** Format: uuid */
      occurrenceId?: string;
      title: string;
    };
    CreateDecision: {
      /** Format: uuid */
      agendaItemId?: string | null;
      description?: string | null;
      /** Format: uuid */
      occurrenceId?: string;
      /** Format: uuid */
      ownerMembershipId?: string | null;
      rationale?: string | null;
      /** Format: uuid */
      requestId: string;
      title: string;
    };
    CreatedGuestInvitation: {
      /** Format: date-time */
      createdAt: string;
      /** Format: date-time */
      expiresAt: string;
      /** Format: uuid */
      id: string;
      /** @enum {string} */
      status: 'PENDING' | 'REDEEMED' | 'REVOKED' | 'EXPIRED';
      /** Format: uri */
      url: string;
    };
    CreatedMeeting: {
      /** Format: date-time */
      createdAt: string;
      description: string | null;
      /** Format: date-time */
      endedAt: string | null;
      /** Format: uuid */
      id: string;
      invitation: {
        /**
         * Format: uri
         * @description Opaque invitation reference; admission is separately authorized.
         */
        joinUrl: string;
        passcode: string | null;
      };
      meetingId: string;
      /** @enum {string} */
      meetingType: 'INSTANT' | 'SCHEDULED' | 'RECURRING';
      myRole: components['schemas']['MeetingParticipantRole'];
      occurrences?: Record<string, never>[];
      /** @description Meeting creator's display name. */
      organizerName: string | null;
      requiresPasscode: boolean;
      schedule?: components['schemas']['MeetingScheduleInput'];
      /** Format: date-time */
      scheduledAt: string | null;
      /** Format: date-time */
      startedAt: string | null;
      status: components['schemas']['MeetingStatus'];
      title: string;
      /** Format: date-time */
      updatedAt: string;
      version: number;
      /** Format: uuid */
      workspaceId: string;
    };
    CreateMeetingRequest: {
      description?: string | null;
      /**
       * @description Server generates a six-digit passcode when true.
       * @default true
       */
      requirePasscode: boolean;
      schedule?: components['schemas']['MeetingScheduleInput'];
      /** Format: date-time */
      scheduledAt?: string | null;
      title: string;
    };
    CreateNotesVersion: {
      label?: string | null;
      /** Format: uuid */
      occurrenceId?: string;
    };
    DataExportRequest: {
      /** Format: date-time */
      completedAt: string | null;
      downloadAvailable: boolean;
      /** Format: date-time */
      expiresAt: string | null;
      failureCode: string | null;
      /** Format: uuid */
      id: string;
      /** Format: date-time */
      requestedAt: string;
      /** @enum {string} */
      status: 'REQUESTED' | 'PROCESSING' | 'READY' | 'FAILED' | 'EXPIRED' | 'CANCELLED';
    };
    Decision: {
      agendaItem: {
        /** Format: uuid */
        id: string;
        title: string;
      } | null;
      /** Format: uuid */
      agendaItemId: string | null;
      /** Format: date-time */
      archivedAt: string | null;
      /** Format: date-time */
      createdAt: string;
      /** Format: uuid */
      creatorMembershipId: string;
      /** Format: date-time */
      decidedAt: string | null;
      description: string | null;
      /** Format: uuid */
      finalizedById: string | null;
      /** Format: uuid */
      id: string;
      owner: {
        active: boolean;
        /** Format: uuid */
        id: string;
        name: string;
      } | null;
      /** Format: uuid */
      ownerMembershipId: string | null;
      rationale: string | null;
      revision: number;
      status: components['schemas']['DecisionStatus'];
      title: string;
      /** Format: date-time */
      updatedAt: string;
    };
    DecisionPage: {
      capabilities: {
        create: boolean;
        manage: boolean;
      };
      decisions: components['schemas']['Decision'][];
      /** Format: uuid */
      nextBefore: string | null;
      owners: {
        /** Format: uuid */
        id: string;
        name: string;
      }[];
    };
    /** @enum {string} */
    DecisionStatus: 'PROPOSED' | 'ACCEPTED' | 'REJECTED' | 'DEFERRED' | 'SUPERSEDED';
    DeletionAcceptance: {
      /** Format: uuid */
      id: string;
      receipt: string;
      /** Format: date-time */
      receiptExpiresAt: string;
      /** @constant */
      status: 'IN_PROGRESS';
    };
    DeletionImpact: {
      activeOrganizationMemberships: {
        role: components['schemas']['WorkspaceRole'];
        /** Format: uuid */
        workspaceId: string;
        workspaceName: string;
      }[];
      blockers: {
        /** @constant */
        code: 'ORGANIZATION_OWNERSHIP';
        /** Format: uuid */
        workspaceId: string;
        workspaceName: string;
      }[];
      canProceed: boolean;
      impact: {
        activeExports: number;
        activeMemberships: number;
        avatarExists: boolean;
        personalWorkspace: boolean;
      };
      personalWorkspaces: {
        /** Format: uuid */
        id: string;
        name: string;
      }[];
    };
    EmbeddingProcessingChoice: {
      approve: boolean;
      policyVersion: string;
    };
    EmbeddingProcessingDecision: {
      approved: boolean;
      /** @constant */
      configuration: 'openai-small-1536-v1';
    };
    EmbeddingUsageSummary: {
      budget: {
        dailyConsumedMicroUsd: string;
        dailyLimitMicroUsd: string;
        monthlyConsumedMicroUsd: string;
        monthlyLimitMicroUsd: string;
      } | null;
      /** @constant */
      costEvidence: 'ESTIMATED_OR_UNKNOWN';
      /** @constant */
      currency: 'USD';
      /** @constant */
      period: 'UTC_CALENDAR_MONTH';
      summaries: {
        /** @constant */
        currency: 'USD';
        estimatedMicroUsd: string | null;
        /** @enum {string} */
        operation: 'DOCUMENT' | 'QUERY';
        pricingVersion: string;
        reportedTokens: string | null;
        requests: number;
        reservedTokens: string;
        /** @enum {string} */
        status: 'RESERVED' | 'SUCCEEDED' | 'FAILED' | 'UNKNOWN' | 'CANCELLED';
        unreconciledMicroUsd: string;
      }[];
      visibleJobs: {
        count: number;
        status: string;
      }[];
    };
    EngagementParticipants: {
      participants: {
        identity: string;
        name: string;
        /** @enum {string} */
        role: 'HOST' | 'CO_HOST' | 'PARTICIPANT' | 'GUEST';
      }[];
    };
    EngagementRevision: {
      revision: string;
    };
    ErrorDetail: {
      /** @enum {string} */
      code:
        | 'BAD_REQUEST'
        | 'PAYLOAD_TOO_LARGE'
        | 'NOT_FOUND'
        | 'INTERNAL_SERVER_ERROR'
        | 'UNAUTHENTICATED'
        | 'EMAIL_NOT_VERIFIED'
        | 'FORBIDDEN'
        | 'CONFLICT'
        | 'STORAGE_UNAVAILABLE'
        | 'RATE_LIMITED'
        | 'GUEST_UNAUTHENTICATED'
        | 'GUEST_NOT_ADMITTED';
      message: string;
    };
    ErrorEnvelope: {
      error: components['schemas']['ErrorDetail'];
    };
    EvidenceBatchInput: {
      references: components['schemas']['EvidenceReference'][];
    };
    EvidenceBatchResult: {
      results: components['schemas']['EvidenceResolution'][];
    };
    EvidenceReference:
      | {
          citation: components['schemas']['KnowledgeCitation'];
          /** Format: uuid */
          documentId: string;
          /** @constant */
          type: 'DOCUMENT_VERSION';
        }
      | {
          chunkIndex: number;
          /** Format: uuid */
          documentId: string;
          /** Format: uuid */
          runId: string;
          /** @constant */
          type: 'KNOWLEDGE_CHUNK';
          /** Format: uuid */
          versionId: string;
        }
      | {
          end: number;
          /** Format: uuid */
          meetingId: string;
          occurrenceId: string | null;
          start: number;
          /** @constant */
          type: 'NOTE_REVISION';
          /** Format: uuid */
          versionId: string;
        }
      | {
          /** Format: uuid */
          decisionId: string;
          /** Format: uuid */
          meetingId: string;
          occurrenceId: string | null;
          revision: number;
          /** @constant */
          type: 'DECISION_REVISION';
        }
      | {
          /** Format: uuid */
          meetingId: string;
          occurrenceId: null;
          revision: number;
          /** @constant */
          type: 'MEETING_REVISION';
        }
      | {
          /** Format: uuid */
          itemId: string;
          /** Format: uuid */
          meetingId: string;
          occurrenceId: string | null;
          revision: number;
          /** @constant */
          type: 'AGENDA_ITEM_REVISION';
        }
      | {
          /** Format: uuid */
          meetingId: string;
          occurrenceId: string | null;
          revision: number;
          /** Format: uuid */
          taskId: string;
          /** @constant */
          type: 'TASK_REVISION';
        }
      | {
          citation: components['schemas']['KnowledgeCitation'];
          /** Format: uuid */
          meetingId: string;
          occurrenceId: string | null;
          revision: number;
          /** Format: uuid */
          segmentId: string;
          /** Format: uuid */
          sessionId: string;
          /** @constant */
          type: 'TRANSCRIPT_SEGMENT';
        };
    EvidenceResolution:
      | {
          /** @constant */
          available: false;
        }
      | {
          /** @constant */
          available: true;
          /** @constant */
          coordinateSystem: 'unicode-code-points';
          navigation: string;
          page: number | null;
          reference: components['schemas']['EvidenceReference'];
          section: string | null;
          text: string;
          title: string;
        };
    ExpectedScheduleVersion: {
      expectedVersion: number;
    };
    ExternalArtifactRef: {
      /** Format: uuid */
      connectionId: string;
      id: string;
      /** @enum {unknown} */
      importEligibility: 'SYNTHETIC_ONLY' | 'CONSENT_POLICY_REQUIRED' | 'UNSUPPORTED';
      /** @enum {unknown} */
      kind: 'transcript' | 'recording';
      occurrenceId: string;
      /** @constant */
      provider: 'google-meet';
      revision: string;
      /** @constant */
      schemaVersion: 1;
      /** @enum {unknown} */
      state: 'AVAILABLE' | 'PENDING' | 'UNSUPPORTED';
    };
    ExternalCapabilityStatus: {
      /** @enum {unknown} */
      adapterId: 'google-meet' | 'zoom-rtms';
      approvalRequirements: string[];
      /** @enum {unknown} */
      artifactImport: 'SYNTHETIC_ONLY' | 'POLICY_REQUIRED' | 'UNSUPPORTED';
      /** @enum {unknown} */
      discovery: 'ENABLED' | 'DISABLED';
      /** @enum {unknown} */
      liveMedia: 'UNSUPPORTED' | 'APPROVAL_REQUIRED';
      simulation: boolean;
      /** @constant */
      version: '1.0.0';
    };
    ExternalMeetingRef: {
      /** Format: uuid */
      connectionId: string;
      /** Format: date-time */
      endTime: string;
      occurrenceId: string;
      /** @constant */
      provider: 'google-meet';
      /** @constant */
      schemaVersion: 1;
      spaceId: string;
      /** Format: date-time */
      startTime: string;
      title: string;
    };
    FacilitationStatus: {
      available: boolean;
      canManage: boolean;
      consents: {
        KEYWORD_ACTIVATION: {
          /** @enum {string} */
          decision: 'UNKNOWN' | 'GRANTED' | 'DENIED' | 'WITHDRAWN';
          revision: string;
        };
        PROACTIVE_FACILITATION: {
          /** @enum {string} */
          decision: 'UNKNOWN' | 'GRANTED' | 'DENIED' | 'WITHDRAWN';
          revision: string;
        };
      };
      ended: boolean;
      keywordAllowed: boolean;
      keywordEnabled: boolean;
      keywordPhrases: ('hey vaartiva' | 'हे वार्तिवा' | 'हे वार्टीवा')[];
      localOnly: boolean;
      /** Format: uuid */
      meetingId: string;
      notice: string;
      policyVersion: string;
      proactiveAllowed: boolean;
      proactiveEnabled: boolean;
      revision: number;
      /** Format: uuid */
      sessionId: string;
      /** Format: uuid */
      workspaceId: string;
    };
    FacilitatorSnapshot: {
      enabled: boolean;
      /** @constant */
      keywordActivation: false;
      /** Format: uuid */
      meetingId: string;
      /** Format: uuid */
      occurrenceId: string | null;
      /** @constant */
      proactiveSpeech: false;
      /** Format: uuid */
      recipientId: string;
      suggestions: components['schemas']['FacilitatorSuggestion'][];
      /** Format: uuid */
      workspaceId: string;
    };
    FacilitatorSuggestion: {
      actions: ('acknowledge' | 'dismiss')[];
      /** @constant */
      audience: 'private';
      /** @enum {string} */
      category: 'agenda_attention' | 'unresolved_decision';
      /** Format: date-time */
      detectedAt: string;
      /** Format: date-time */
      expiresAt: string;
      /** Format: uuid */
      id: string;
      /** Format: uuid */
      meetingId: string;
      /** Format: uuid */
      occurrenceId: string | null;
      /** @enum {integer} */
      priority: 1 | 2;
      /** @constant */
      provenance: 'structured_rule';
      /** Format: uuid */
      recipientId: string;
      recommendation: string;
      /** @constant */
      schemaVersion: 1;
      source: {
        /** Format: uuid */
        id: string;
        /** @enum {string} */
        kind: 'agenda' | 'decision';
        revision: number;
      };
      /** @constant */
      status: 'available';
      title: string;
      /** @constant */
      type: 'facilitator.suggestion.v1';
      /** Format: uuid */
      workspaceId: string;
    };
    FileComment: {
      author: {
        active: boolean;
        /** Format: uuid */
        id: string;
        name: string;
      };
      body: string | null;
      capabilities: {
        update: boolean;
      };
      /** Format: date-time */
      createdAt: string;
      /** Format: date-time */
      deletedAt: string | null;
      /** Format: uuid */
      id: string;
      mentions: {
        /** Format: uuid */
        membershipId: string;
        name: string | null;
      }[];
      revision: number;
      /** Format: date-time */
      updatedAt: string;
    };
    FileCommentCreate: {
      fields: components['schemas']['FileCommentFields'];
      /** Format: uuid */
      meetingId?: string;
      /** Format: uuid */
      occurrenceId?: string;
      /** Format: uuid */
      requestId: string;
    };
    FileCommentDelete: {
      expectedRevision: number;
      /** Format: uuid */
      meetingId?: string;
      /** Format: uuid */
      occurrenceId?: string;
    };
    FileCommentFields: {
      body: string;
      mentionMembershipIds: string[];
    };
    FileCommentPage: {
      comments: components['schemas']['FileComment'][];
      nextOffset: number | null;
    };
    FileCommentUpdate: {
      expectedRevision: number;
      fields: components['schemas']['FileCommentFields'];
      /** Format: uuid */
      meetingId?: string;
      /** Format: uuid */
      occurrenceId?: string;
    };
    FileMentionableMembers: {
      members: {
        /** Format: uuid */
        id: string;
        name: string;
      }[];
      nextOffset: number | null;
    };
    FileMentionSeen: {
      /** @constant */
      seen: true;
    };
    FinalTranscriptSegment: {
      /** Format: date-time */
      endedAt: string;
      /** @constant */
      final: true;
      revision: number;
      /** Format: uuid */
      segmentKey: string;
      /** Format: uuid */
      speakerMembershipId: string;
      /** Format: date-time */
      startedAt: string;
      text: string;
    };
    FirstKnowledgeUploadInput: {
      /** @enum {string} */
      contentType:
        | 'text/plain'
        | 'text/markdown'
        | 'application/pdf'
        | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      displayName: string;
      /** Format: uuid */
      requestId: string;
      sha256: string;
      sizeBytes: number;
      title: string;
    };
    GuestIdentity: {
      /** Format: date-time */
      admittedAt: string | null;
      /** Format: date-time */
      createdAt: string;
      /** Format: date-time */
      deniedAt: string | null;
      displayName: string;
      /** Format: date-time */
      expiresAt: string;
      /** Format: uuid */
      id: string;
      /** Format: date-time */
      revokedAt: string | null;
      /** @enum {string} */
      status: 'PENDING' | 'ADMITTED' | 'DENIED' | 'REVOKED' | 'EXPIRED';
    };
    GuestInvitation: {
      /** Format: date-time */
      createdAt: string;
      /** Format: date-time */
      expiresAt: string;
      /** Format: uuid */
      id: string;
      /** @enum {string} */
      status: 'PENDING' | 'REDEEMED' | 'REVOKED' | 'EXPIRED';
    };
    GuestInvitationInspection: {
      /** Format: date-time */
      expiresAt?: string;
      meetingTitle?: string;
      nextOccurrence?: components['schemas']['NextOccurrencePreview'] | null;
      /** @enum {string} */
      status: 'VALID' | 'INVALID' | 'REDEEMED' | 'REVOKED' | 'EXPIRED';
    };
    GuestInvitationList: {
      invitations: components['schemas']['GuestInvitation'][];
      /** Format: uuid */
      nextCursor: string | null;
    };
    GuestList: {
      guests: components['schemas']['GuestIdentity'][];
      /** Format: uuid */
      nextCursor: string | null;
    };
    GuestRedeemInput: {
      displayName: string;
      token: string;
    };
    GuestSession: {
      displayName: string;
      /** Format: uuid */
      guestId: string;
      /** Format: uuid */
      meetingId: string;
      room?: components['schemas']['WaitingRoomState'];
      /** @enum {string} */
      status: 'PENDING' | 'ADMITTED' | 'DENIED' | 'REVOKED' | 'EXPIRED';
    };
    GuestSignOut: {
      /** @constant */
      signedOut: true;
    };
    HandoffRequired: {
      /** @constant */
      handoffRequired: true;
      revision: string;
    };
    HealthResponse: {
      /** @constant */
      service: 'vaartiva-api';
      /** @constant */
      status: 'ok';
    };
    HostAdmission: components['schemas']['Admission'] & {
      displayName: string;
      /** @constant */
      identity: 'REGISTERED';
    };
    HostAdmissions: {
      admissions: components['schemas']['HostAdmission'][];
    };
    IntegrationAuditPage: {
      items: {
        action: string;
        /** @enum {unknown} */
        category: 'OWN_ACTIVITY' | 'SECURITY';
        /** Format: uuid */
        id: string;
        /** Format: date-time */
        occurredAt: string;
        /** Format: uuid */
        targetId: string | null;
      }[];
      nextCursor: string | null;
    };
    IntegrationHealth: {
      /** @enum {unknown} */
      availability:
        | 'ACTIVE'
        | 'REAUTHORIZATION_REQUIRED'
        | 'REVOKED'
        | 'CAPABILITY_DISABLED'
        | 'CONFIGURATION_REQUIRED';
      /** Format: uuid */
      connectionId: string;
      /** @enum {unknown} */
      realExecution: 'DISABLED' | 'OPERATOR_APPROVAL_REQUIRED';
      scopes: components['schemas']['SyncScopeView'][];
      /** @enum {unknown} */
      synchronization: 'SUPPORTED' | 'UNAVAILABLE';
    };
    IntegrationHistoryDetail: {
      digest: string | null;
      envelope: components['schemas']['ConnectorProposalEnvelope'] | null;
      item: components['schemas']['IntegrationHistoryItem'];
    };
    IntegrationHistoryItem: {
      /** @enum {unknown} */
      approvalStatus: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'INVALIDATED';
      /** Format: date-time */
      completedAt: string | null;
      connectorId: string;
      /** Format: date-time */
      createdAt: string;
      errorCode: string | null;
      /** Format: uuid */
      executionId: string | null;
      /** @enum {unknown} */
      executionStatus:
        | null
        | 'QUEUED'
        | 'RUNNING'
        | 'SUCCEEDED'
        | 'FAILED'
        | 'CANCELLED'
        | 'RETRY_SCHEDULED'
        | 'RECONCILIATION_REQUIRED';
      origin: string;
      /** Format: uuid */
      proposalId: string;
      result: components['schemas']['ConnectorActionResult'] | null;
      sourceAvailable: boolean;
      title: string;
    };
    IntegrationHistoryPage: {
      items: components['schemas']['IntegrationHistoryItem'][];
      nextCursor: string | null;
    };
    InternalServerErrorEnvelope: {
      error: {
        /** @constant */
        code: 'INTERNAL_SERVER_ERROR';
        /** @constant */
        message: 'An unexpected error occurred';
      };
    };
    InvitationAcceptance: {
      /** Format: uuid */
      membershipId: string;
      /** @enum {string} */
      role: 'ADMIN' | 'MEMBER';
      /** Format: uuid */
      workspaceId: string;
    };
    KnowledgeCitation: {
      block: number;
      end: number;
      /** Format: uuid */
      runId: string;
      start: number;
      /** Format: uuid */
      versionId: string;
    };
    KnowledgeCitationResult: {
      citation: components['schemas']['KnowledgeCitation'];
      /** @constant */
      coordinateSystem: 'unicode-code-points';
      displayName: string;
      page: number | null;
      section: string | null;
      text: string;
    };
    KnowledgeConsentReceipt: {
      /** Format: date-time */
      decidedAt: string;
      /** @enum {string} */
      decision: 'GRANTED' | 'DENIED' | 'WITHDRAWN';
      /** Format: uuid */
      id: string;
      policyVersion: string;
      /** @enum {string} */
      previousDecision: 'UNKNOWN' | 'GRANTED' | 'DENIED' | 'WITHDRAWN';
      /** @enum {string} */
      purpose: 'LIVE_TRANSCRIPTION' | 'TRANSCRIPT_INDEXING';
      revision: string;
    };
    KnowledgeDeletionAccepted: {
      /** Format: uuid */
      operationId: string;
      /** @constant */
      status: 'DELETING';
    };
    KnowledgeDeletionPage: {
      nextOffset: number | null;
      operations: components['schemas']['KnowledgeDeletionStatus'][];
    };
    KnowledgeDeletionStatus: {
      /** @constant */
      accessRemoved: true;
      cleanupVerified?: boolean;
      /** Format: date-time */
      completedAt?: string;
      /** Format: date-time */
      effectiveAt?: string;
      /** Format: uuid */
      id: string;
      remainingItems?: number;
      /** Format: date-time */
      requestedAt?: string;
      /** @enum {string} */
      resourceType: 'DOCUMENT' | 'MEMORY';
      /** @enum {string} */
      status: 'PENDING' | 'PROCESSING' | 'FAILED' | 'RETENTION_RESTRICTED' | 'COMPLETED';
    };
    KnowledgeDocument: {
      activeVersionId: string | null;
      /** Format: date-time */
      createdAt: string;
      /** Format: uuid */
      id: string;
      /** Format: uuid */
      scopeId: string;
      title: string;
      /** Format: date-time */
      updatedAt: string;
    };
    KnowledgeGrant: {
      /** Format: date-time */
      createdAt: string;
      /** Format: uuid */
      membershipId: string;
      /** @enum {string} */
      permission: 'READ' | 'WRITE';
    };
    KnowledgeLibraryDocument: {
      activeVersionId: string | null;
      /** @enum {string} */
      category: 'PERSONAL' | 'SHARED' | 'ORGANIZATION' | 'MEETING';
      /** Format: date-time */
      createdAt: string;
      /** Format: uuid */
      id: string;
      latestVersion: {
        contentType: string;
        /** Format: uuid */
        id: string;
        number: number;
        scanStatus: string;
        sizeBytes: number;
        status: string;
      } | null;
      permissions: components['schemas']['KnowledgePermissions'];
      /** @enum {string} */
      presentation?: 'ORIGINAL' | 'PUBLISHED_DERIVATIVE';
      /** Format: uuid */
      scopeId: string;
      title: string;
      /** Format: date-time */
      updatedAt: string;
      /** @enum {string} */
      visibility: 'PRIVATE' | 'ORGANIZATION' | 'MEETING';
    };
    KnowledgeLibraryPage: {
      documents: components['schemas']['KnowledgeLibraryDocument'][];
      nextOffset: number | null;
    };
    KnowledgePermissions: {
      canManage: boolean;
      canWrite: boolean;
    };
    KnowledgePublicationInput: {
      /** Format: uuid */
      destinationScopeId: string;
      redactions: components['schemas']['KnowledgeRedactionSpan'][];
      /** Format: uuid */
      requestId: string;
      /** Format: uuid */
      runId: string;
      title: string;
      /** Format: uuid */
      versionId: string;
    };
    KnowledgePublicationList: {
      nextOffset: number | null;
      publications: components['schemas']['KnowledgePublicationView'][];
    };
    KnowledgePublicationReview: {
      /** @enum {string} */
      decision: 'IN_REVIEW' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN';
      fingerprint: string;
    };
    KnowledgePublicationView: {
      /** @constant */
      approvalPolicy: 'SOURCE_AND_DESTINATION_MANAGERS';
      /** @constant */
      coordinateSystem: 'unicode-code-points';
      /** Format: date-time */
      createdAt: string;
      derivativeDocumentId: string | null;
      derivativeVersionId: string | null;
      /** Format: uuid */
      destinationScopeId: string;
      failureCode: string | null;
      fingerprint: string;
      /** @constant */
      format: 'text/plain';
      /** Format: uuid */
      id: string;
      redactions: components['schemas']['KnowledgeRedactionSpan'][];
      /** Format: uuid */
      sourceDocumentId: string;
      /** Format: uuid */
      sourceRunId: string;
      /** Format: uuid */
      sourceVersionId: string;
      /** @enum {string} */
      status:
        | 'DRAFT'
        | 'IN_REVIEW'
        | 'APPROVED'
        | 'PROCESSING'
        | 'PUBLISHED'
        | 'REJECTED'
        | 'FAILED'
        | 'WITHDRAWN';
      text: string | null;
      title: string;
    };
    KnowledgeRedactionSpan: {
      block: number;
      end: number;
      start: number;
    };
    KnowledgeRun: {
      attempts: number;
      completedAt: string | null;
      /** Format: date-time */
      createdAt: string;
      failureCode: string | null;
      /** Format: uuid */
      id: string;
      /** @enum {string} */
      status: 'QUEUED' | 'PROCESSING' | 'READY' | 'FAILED' | 'REJECTED' | 'CANCELLED';
    };
    KnowledgeScope: {
      /** Format: uuid */
      id: string;
      meetingId: string | null;
      name?: string | null;
      permissions?: components['schemas']['KnowledgePermissions'];
      /** @constant */
      sensitivity: 'CONFIDENTIAL';
      /** @enum {string} */
      visibility: 'PRIVATE' | 'ORGANIZATION' | 'MEETING';
    };
    KnowledgeScopeInput: {
      /** Format: uuid */
      meetingId?: string;
      name?: string;
      /** @enum {string} */
      visibility: 'PRIVATE' | 'ORGANIZATION' | 'MEETING';
    };
    KnowledgeSearchInput: {
      /** @default 20 */
      limit: number;
      /** Format: uuid */
      meetingId?: string;
      /** @default 0.2 */
      minSimilarity: number;
      /** @default 0 */
      offset: number;
      query: string;
      /** Format: uuid */
      scopeId?: string;
      /** @default true */
      semantic: boolean;
    };
    KnowledgeSearchResponse: {
      nextOffset: number | null;
      /** @constant */
      pagination: 'BOUNDED_LIVE_RANKING';
      results: components['schemas']['KnowledgeSearchResult'][];
      semantic: {
        available: boolean;
        degradedReason: string | null;
      };
    };
    KnowledgeSearchResult: {
      canPublish: boolean;
      citation: components['schemas']['KnowledgeCitation'];
      /** Format: uuid */
      documentId: string;
      evidence?: components['schemas']['EvidenceReference'];
      /** Format: uuid */
      scopeId: string;
      snippet: string;
      title: string;
      /** Format: uuid */
      versionId: string;
      /** @enum {string} */
      visibility: 'PRIVATE' | 'ORGANIZATION' | 'MEETING';
    };
    KnowledgeSourceBlock: {
      index: number;
      page: number | null;
      section: string | null;
      text: string;
    };
    KnowledgeUpload: {
      /** Format: uuid */
      documentId: string;
      upload: {
        /** Format: date-time */
        expiresAt: string;
        headers: {
          'Content-Length': string;
          'Content-Type': string;
        };
        /** @constant */
        method: 'PUT';
        /** Format: uri */
        url: string;
      };
      version: components['schemas']['KnowledgeVersion'];
    };
    KnowledgeUploadInput: {
      /** @enum {string} */
      contentType:
        | 'text/plain'
        | 'text/markdown'
        | 'application/pdf'
        | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      displayName: string;
      /** Format: uuid */
      requestId: string;
      sha256: string;
      sizeBytes: number;
    };
    KnowledgeVersion: {
      contentType: string;
      /** Format: date-time */
      createdAt: string;
      displayName: string;
      /** Format: date-time */
      expiresAt: string;
      /** Format: uuid */
      id: string;
      number: number;
      processing?: {
        attempts: number;
        failureCode: string | null;
        status: string;
      } | null;
      publishedRunId: string | null;
      /** @enum {string} */
      scanStatus: 'PENDING' | 'CLEAN' | 'INFECTED';
      sizeBytes: number;
      /** @enum {string} */
      status: 'UPLOAD_PENDING' | 'QUARANTINED' | 'READY' | 'FAILED' | 'REJECTED' | 'EXPIRED';
      uploadedByYou?: boolean;
    };
    MediaCredentialResponse: {
      media: {
        /** Format: date-time */
        expiresAt: string;
        /** Format: uri */
        serverUrl: string;
        token: string;
      };
      participant: {
        identity: string;
        permissions: {
          canPublishCamera: boolean;
          canPublishMicrophone: boolean;
          canShareScreen: boolean;
          canSubscribe: boolean;
        };
        /** @enum {string} */
        role: 'HOST' | 'CO_HOST' | 'PARTICIPANT';
      };
      session: components['schemas']['SessionOverview'];
    };
    MediaHeartbeat: {
      owned: boolean;
      /** Format: date-time */
      serverTime?: string;
      /** Format: date-time */
      startedAt?: string;
    };
    MediaSessionState: {
      alreadyEnded?: boolean;
      /** Format: uuid */
      meetingId: string;
      /** @enum {string} */
      notesCheckpoint?: 'NONE' | 'FLUSHED' | 'DURABLE_ONLY';
      /** Format: uuid */
      sessionId: string;
      /** @enum {string} */
      status: 'IN_PROGRESS' | 'ENDED';
    };
    Meeting: {
      /** Format: date-time */
      readonly createdAt: string;
      description: string | null;
      /** Format: date-time */
      readonly endedAt: string | null;
      readonly hasConnections?: boolean;
      /** Format: uuid */
      readonly id: string;
      /** @description Null for historical rooms without issued credentials. */
      readonly meetingId: string | null;
      /** @enum {string} */
      meetingType: 'INSTANT' | 'SCHEDULED' | 'RECURRING';
      myRole: components['schemas']['MeetingParticipantRole'];
      occurrences?: components['schemas']['MeetingOccurrenceDetails'][];
      /** @description Meeting creator's display name. */
      organizerName: string | null;
      readonly requiresPasscode: boolean;
      schedule?: components['schemas']['MeetingScheduleDetails'];
      /** Format: date-time */
      scheduledAt: string | null;
      session?: components['schemas']['SessionOverview'] | null;
      /** Format: date-time */
      readonly startedAt: string | null;
      status: components['schemas']['MeetingStatus'];
      title: string;
      /** Format: date-time */
      readonly updatedAt: string;
      readonly version: number;
      /** Format: uuid */
      readonly workspaceId: string;
    };
    MeetingAccessLink: {
      /** @description Active accepted email invitation without a moderator role or a registered admission request in the joinable occurrence. Never a media presence signal. */
      awaitingRequest: boolean;
      /** @enum {string} */
      delivery: 'PENDING' | 'ACCEPTED' | 'FAILED';
      /** Format: date-time */
      expiresAt: string;
      /** Format: uuid */
      id: string;
      /** Format: email */
      recipient: string | null;
      /** Format: date-time */
      revokedAt: string | null;
    };
    MeetingAgenda: {
      /** Format: uuid */
      agendaId: string | null;
      items: components['schemas']['AgendaItem'][];
      readOnly: boolean;
      revision: number;
    };
    MeetingAgentRoster: {
      agents: {
        /** @enum {string} */
        definitionId: 'agenda-facilitator' | 'decision-facilitator';
        /** @constant */
        definitionVersion: '1.0.0';
        /** Format: uuid */
        id: string;
        /** @enum {string} */
        name: 'Agenda facilitator' | 'Decision facilitator';
        revision: number;
        /** @enum {string} */
        status: 'AVAILABLE' | 'EXECUTING' | 'SPEAKING' | 'STOPPED' | 'DISCONNECTED' | 'FAILED';
        /** @constant */
        transport: 'shared_public_publisher';
        /** @constant */
        visibility: 'PUBLIC';
      }[];
      canManage: boolean;
      enabled: boolean;
      /** Format: uuid */
      meetingId: string;
      /** Format: uuid */
      occurrenceId: string | null;
      /** Format: uuid */
      workspaceId: string;
    };
    MeetingChatMessage: {
      authorIdentity: string;
      body: string;
      /** Format: date-time */
      createdAt: string;
      /** Format: uuid */
      id: string;
      sequence: string;
    };
    MeetingChatPage: {
      messages: components['schemas']['MeetingChatMessage'][];
    };
    MeetingHand: {
      identity: string;
      order: string;
      /** Format: date-time */
      raisedAt: string;
      revision: string;
    };
    MeetingHands: {
      hands: components['schemas']['MeetingHand'][];
    };
    MeetingInvitationCredentials: {
      passcode?: string;
      token: string;
    };
    MeetingKnowledgeResponse: {
      nextOffset: number | null;
      /** @constant */
      pagination: 'BOUNDED_LIVE_RANKING';
      results: components['schemas']['MeetingKnowledgeResult'][];
      semantic: {
        available: boolean;
        degradedReason: string | null;
      };
    };
    MeetingKnowledgeResult: {
      evidence: components['schemas']['EvidenceReference'] | null;
      /** Format: uuid */
      id: string;
      /** Format: date-time */
      meetingDate: string;
      /** Format: uuid */
      meetingId: string;
      meetingTitle: string;
      navigation: string;
      occurrenceId: string | null;
      /** @enum {string} */
      resourceType:
        | 'DOCUMENT'
        | 'MEETING'
        | 'AGENDA'
        | 'DECISION'
        | 'TASK'
        | 'NOTE_REVISION'
        | 'TRANSCRIPT';
      snippet: string;
      title: string;
    };
    MeetingKnowledgeSearchInput: {
      /** Format: date-time */
      dateFrom?: string;
      /** Format: date-time */
      dateTo?: string;
      /** @default 20 */
      limit: number;
      /** Format: uuid */
      meetingId?: string;
      meetingIds?: string[];
      /** @default 0.2 */
      minSimilarity: number;
      /** @default 0 */
      offset: number;
      query: string;
      resourceTypes?: (
        | 'DOCUMENT'
        | 'MEETING'
        | 'AGENDA'
        | 'DECISION'
        | 'TASK'
        | 'NOTE_REVISION'
        | 'TRANSCRIPT'
      )[];
      /** Format: uuid */
      scopeId?: string;
      /** @default true */
      semantic: boolean;
    };
    MeetingNotesAccess: {
      capabilities: {
        createVersion: boolean;
        history: boolean;
        restore: boolean;
      };
      /** Format: uuid */
      documentId: string;
      /** @constant */
      documentType: 'MEETING_NOTES';
      generation: number;
      grant: string;
      readOnly: boolean;
      /** Format: date-time */
      updatedAt: string;
    };
    MeetingOccurrenceDetails: {
      /** Format: date-time */
      endsAt: string;
      /** Format: uuid */
      id: string;
      /** Format: uuid */
      meetingId?: string;
      /** Format: date-time */
      overriddenAt: string | null;
      recurrenceKey: string;
      session?: components['schemas']['SessionOverview'] | null;
      /** Format: date-time */
      startsAt: string;
      /** @enum {string} */
      status: 'SCHEDULED' | 'CANCELLED' | 'COMPLETED';
      version: number;
    };
    /** @enum {string} */
    MeetingParticipantRole: 'HOST' | 'CO_HOST' | 'PARTICIPANT';
    MeetingPoll: {
      anonymous: boolean;
      capabilities: {
        manage: boolean;
        vote: boolean;
      };
      /** Format: date-time */
      closedAt: string | null;
      /** Format: date-time */
      closesAt: string | null;
      description: string | null;
      /** Format: uuid */
      id: string;
      maxSelections: number;
      minSelections: number;
      myVote: {
        optionIds: string[];
        /** Format: date-time */
        submittedAt: string;
      } | null;
      /** Format: date-time */
      openedAt: string | null;
      options: {
        /** Format: uuid */
        id: string;
        label: string;
        position: number;
      }[];
      question: string;
      results: {
        ballotCount: number;
        options: {
          count: number;
          /** Format: uuid */
          optionId: string;
        }[];
        selectionCount: number;
      } | null;
      /** @enum {string} */
      resultVisibility: 'AFTER_CLOSE' | 'HOST_ONLY';
      revision: number;
      /** @enum {string} */
      selectionMode: 'SINGLE' | 'MULTIPLE';
      status: components['schemas']['PollStatus'];
    };
    MeetingReactionInput: {
      /** @enum {string} */
      emoji: '👍' | '❤️' | '🎉' | '👏' | '😂' | '😮' | '👎';
      /** Format: uuid */
      id: string;
    };
    MeetingRecurrence: {
      daysOfWeek?: ('MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU')[];
      end:
        | {
            count: number;
            /** @constant */
            type: 'COUNT';
          }
        | {
            /** Format: date */
            localDate: string;
            /** @constant */
            type: 'UNTIL';
          };
      /** @enum {string} */
      frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY';
      interval: number;
    };
    MeetingScheduleDetails: {
      /** Format: date-time */
      cancelledAt: string | null;
      disambiguation?: string | null;
      durationMinutes: number;
      /** Format: uuid */
      id: string;
      /** Format: date */
      localDate: string;
      localTime: string;
      recurrence: components['schemas']['MeetingRecurrence'] | null;
      timezone: string;
      version: number;
    };
    /** @description Local wall time and IANA zone are retained; UTC instants use elapsed duration. DST gaps fail validation; ambiguous starts require earlier or later selection. Finite recurrences are capped at 100 occurrences in 24 months. */
    MeetingScheduleInput: {
      /** @enum {string} */
      disambiguation?: 'earlier' | 'later';
      durationMinutes: number;
      /** Format: date */
      localDate: string;
      localTime: string;
      recurrence?: components['schemas']['MeetingRecurrence'];
      timezone: string;
    };
    /** @enum {string} */
    MeetingStatus: 'SCHEDULED' | 'IN_PROGRESS' | 'ENDED' | 'CANCELLED';
    Member: {
      displayName: string;
      /** Format: email */
      email?: string;
      /** Format: date-time */
      joinedAt: string;
      /** Format: uuid */
      membershipId: string;
      role: components['schemas']['WorkspaceRole'];
      /** Format: uuid */
      userId: string;
    };
    MemberList: {
      members: components['schemas']['Member'][];
      /** Format: uuid */
      nextCursor: string | null;
    };
    NamedBallotPage: {
      ballots: {
        /** Format: uuid */
        membershipId: string;
        name: string;
        optionIds: string[];
        /** Format: date-time */
        submittedAt: string;
      }[];
      nextOffset: number | null;
    };
    NewMeetingConnection: {
      /** Format: uuid */
      connectionId: string;
    };
    NextOccurrencePreview: {
      /** Format: date-time */
      endsAt: string;
      /** Format: uuid */
      id: string;
      /** Format: date-time */
      startsAt: string;
      timezone: string;
    };
    NotesRecovery: {
      generation: number;
      /** Format: uuid */
      requestId: string;
    };
    NotesVersion: {
      /** Format: date-time */
      createdAt: string;
      /** Format: uuid */
      creatorId: string | null;
      creatorName?: string | null;
      generation: number;
      /** Format: uuid */
      id: string;
      label: string | null;
      number: number;
      /** @enum {string} */
      reason: 'AUTOMATIC' | 'MANUAL' | 'PRE_RESTORE' | 'MEETING_END';
      revision: string;
      sizeBytes: number;
    };
    NotesVersionPage: {
      /** Format: uuid */
      documentId: string;
      generation: number;
      nextBefore: number | null;
      versions: components['schemas']['NotesVersion'][];
    };
    NotesVersionPreview: {
      /** Format: date-time */
      createdAt: string;
      /** Format: uuid */
      creatorId: string | null;
      generation: number;
      /** Format: uuid */
      id: string;
      label: string | null;
      number: number;
      /** @enum {string} */
      reason: 'AUTOMATIC' | 'MANUAL' | 'PRE_RESTORE' | 'MEETING_END';
      revision: string;
      sizeBytes: number;
      text: string;
      truncated: boolean;
    };
    NotFoundErrorEnvelope: {
      error: {
        /** @constant */
        code: 'NOT_FOUND';
        /** @constant */
        message: 'Route not found';
      };
    };
    NotificationInbox: {
      nextCursor: string | null;
      notifications: components['schemas']['UserNotification'][];
      unreadCount: number;
    };
    NotificationReadInput:
      | {
          ids: string[];
        }
      | {
          /** @constant */
          all: true;
        };
    OpaqueTokenInput: {
      token: string;
    };
    PayloadTooLargeErrorEnvelope: {
      error: {
        /** @constant */
        code: 'PAYLOAD_TOO_LARGE';
        /** @constant */
        message: 'Request body is too large';
      };
    };
    PollCreate: {
      fields: components['schemas']['PollFields'];
      /** Format: uuid */
      occurrenceId?: string;
      /** Format: uuid */
      requestId: string;
    };
    PollFields: {
      anonymous: boolean;
      /** Format: date-time */
      closesAt?: string | null;
      description?: string | null;
      maxSelections: number;
      minSelections: number;
      options: string[];
      question: string;
      /** @enum {string} */
      resultVisibility: 'AFTER_CLOSE' | 'HOST_ONLY';
      /** @enum {string} */
      selectionMode: 'SINGLE' | 'MULTIPLE';
    };
    PollPage: {
      capabilities: {
        create: boolean;
      };
      nextOffset: number | null;
      polls: components['schemas']['MeetingPoll'][];
    };
    /** @enum {string} */
    PollStatus: 'DRAFT' | 'OPEN' | 'CLOSED' | 'CANCELED';
    PollSubmitted: {
      /** @constant */
      submitted: true;
    };
    PollUpdate: {
      expectedRevision: number;
      fields?: components['schemas']['PollFields'];
      /** Format: uuid */
      occurrenceId?: string;
      status?: components['schemas']['PollStatus'];
    };
    PollVote: {
      /** Format: uuid */
      occurrenceId?: string;
      optionIds: string[];
      /** Format: uuid */
      requestId: string;
    };
    PrivateAssistantMessage: {
      /** @enum {string|null} */
      agentId: 'knowledge-specialist' | 'decision-analyst' | null;
      /** Format: date-time */
      createdAt: string;
      /** @enum {string} */
      destination?: 'PRIVATE_ASSISTANT_TEXT' | 'PRIVATE_WHISPER_TEXT';
      /** Format: uuid */
      executionId?: string | null;
      /** Format: uuid */
      id: string;
      question: string;
      /** @enum {string|null} */
      representation?: 'AI representative for you (read-only)' | null;
      response:
        | components['schemas']['PrivateKnowledgeAnswer']
        | components['schemas']['PrivateDecisionAnalysis']
        | null;
      simulation: boolean;
      sources: {
        evidence: components['schemas']['EvidenceReference'];
        reference: string;
      }[];
      /** @enum {string} */
      status:
        | 'QUEUED'
        | 'PROCESSING'
        | 'COMPLETED'
        | 'FAILED'
        | 'CANCELLED'
        | 'TIMED_OUT'
        | 'INVALIDATED';
    };
    PrivateAssistantSnapshot: {
      /** @constant */
      audience: 'private';
      /** Format: uuid */
      id: string;
      /** Format: uuid */
      meetingId: string;
      messages: components['schemas']['PrivateAssistantMessage'][];
      /** Format: uuid */
      occurrenceId: string | null;
      /** Format: uuid */
      ownerId: string;
      /** Format: uuid */
      workspaceId: string;
    };
    PrivateConversationList: {
      conversations: {
        /** Format: date-time */
        createdAt: string;
        /** Format: uuid */
        id: string;
        /** Format: date-time */
        updatedAt: string;
      }[];
      enabled: boolean;
      externalProcessing?: boolean;
    };
    /** DecisionAnalysis */
    PrivateDecisionAnalysis: {
      /** Candidates */
      candidates: components['schemas']['PrivateDecisionAnalysisDecisionCandidate'][];
      /** Limitations */
      limitations: string[];
    };
    /** DecisionCandidate */
    PrivateDecisionAnalysisDecisionCandidate: {
      /** Alternatives */
      alternatives: string[];
      /**
       * Approval
       * @default unconfirmed
       * @constant
       */
      approval: 'unconfirmed';
      /** Assumptions */
      assumptions: string[];
      /**
       * Classification
       * @enum {string}
       */
      classification: 'topic' | 'proposal' | 'recommendation' | 'disputed' | 'unresolved';
      /** Evidence */
      evidence: string[];
      /** Open Questions */
      open_questions: string[];
      /**
       * Owner
       * @default null
       */
      owner: null;
      /** Problem */
      problem: string;
      /** Proposed Decision */
      proposed_decision: string | null;
      /** Rationale */
      rationale: string;
      /** Risks */
      risks: string[];
      /** Title */
      title: string;
    };
    /** KnowledgeAnswer */
    PrivateKnowledgeAnswer: {
      /** Claims */
      claims: components['schemas']['PrivateKnowledgeAnswerClaim'][];
      /** Limitations */
      limitations: string[];
      /**
       * Status
       * @enum {string}
       */
      status: 'answered' | 'insufficient_context';
    };
    /** Claim */
    PrivateKnowledgeAnswerClaim: {
      /** Evidence */
      evidence: string[];
      /** Text */
      text: string;
    };
    Profile: {
      avatarUrl: string | null;
      /** Format: date-time */
      createdAt: string;
      displayName: string;
      /** Format: email */
      email: string;
      emailVerified: boolean;
      /** Format: uuid */
      id: string;
    };
    PublicAiInteraction: {
      /** @enum {string} */
      audioState?:
        | 'NONE'
        | 'READY'
        | 'SPEAKING'
        | 'COMPLETED'
        | 'FAILED'
        | 'UNAVAILABLE'
        | 'CANCELLED';
      canCancel: boolean;
      context?: {
        /** @constant */
        accounting?: 'UTF8_BYTES_V1';
        assemblyDurationMs?: number;
        /** @constant */
        continuity?: 'NOT_ESTABLISHED';
        estimatedTokens?: number;
        omittedItems?: number;
        reservedOutputTokens?: number;
        tokenLimit?: number;
        /** @enum {unknown} */
        transcriptAvailability?: 'AVAILABLE' | 'ABSENT_OR_RESTRICTED';
        /** @constant */
        visibility?: 'PUBLIC_MEETING';
      };
      /** Format: date-time */
      createdAt: string;
      /** @enum {string} */
      executionStage?: 'QUEUED' | 'CONTEXT' | 'LLM' | 'TTS' | 'AUDIO' | 'DONE';
      failureCode: string | null;
      generation?: number;
      /** Format: uuid */
      id: string;
      identity?: string;
      /** Format: uuid */
      meetingId?: string;
      prompt: string;
      publishedCharacters?: number;
      /** Format: uuid */
      requesterId: string;
      response: string | null;
      responseRevision?: number;
      /** @constant */
      schemaVersion?: 1;
      segments?: {
        /** @enum {unknown} */
        audioState: 'COMMITTED' | 'PUBLISHED';
        end: number;
        sequence: number;
        start: number;
      }[];
      /** Format: uuid */
      sessionId?: string;
      sources: components['schemas']['EvidenceReference'][];
      /** @enum {string} */
      status:
        | 'QUEUED'
        | 'GENERATING'
        | 'SPEAKING'
        | 'COMPLETED'
        | 'CANCELLED'
        | 'FAILED'
        | 'TIMED_OUT';
      /** Format: date-time */
      updatedAt?: string;
      usage: {
        estimatedTextCostMicroUsd?: number | null;
        inputTokens: number | null;
        outputTokens: number | null;
        textPriceVersion?: string | null;
        ttsRequestedCharacters?: number;
      } | null;
      version?: string;
      voiceRequested?: boolean;
    };
    PublicAiState: {
      allowed: boolean;
      canManage: boolean;
      dispatchId: string | null;
      ended: boolean;
      generation: number;
      identity: string | null;
      /** Format: uuid */
      meetingId: string;
      occurrenceId: string | null;
      policyVersion: string | null;
      providerId: string | null;
      roomName: string;
      /** Format: uuid */
      sessionId: string;
      speechEnabled?: boolean;
      /** Format: date-time */
      startedAt: string;
      /** @enum {string} */
      state:
        | 'ABSENT'
        | 'REQUESTED'
        | 'DISPATCHING'
        | 'CONNECTED'
        | 'PROCESSING'
        | 'SPEAKING'
        | 'STOPPING'
        | 'STOPPED'
        | 'FAILED'
        | 'UNAVAILABLE';
      /** Format: uuid */
      workspaceId: string;
    };
    RemovalResult: {
      /** Format: uuid */
      membershipId: string;
      /** @constant */
      removed: true;
    };
    ReorderAgenda: {
      expectedRevision: number;
      itemIds: string[];
      /** Format: uuid */
      occurrenceId?: string;
    };
    ResolvedMeetingInvitation: {
      /** Format: uuid */
      admissionId: string | null;
      direct: boolean;
      /** Format: uuid */
      meetingId: string;
      nextOccurrence: components['schemas']['NextOccurrencePreview'] | null;
      publicMeetingId: string | null;
      requiresPasscode: boolean;
      status: components['schemas']['MeetingStatus'];
      title: string;
    };
    RestoreNotesVersion: {
      expectedGeneration: number;
      /** Format: uuid */
      occurrenceId?: string;
      /** Format: uuid */
      requestId: string;
    };
    RoleChangeInput: {
      /** @enum {string} */
      role: 'ADMIN' | 'MEMBER';
    };
    RoleChangeResult: {
      /** Format: uuid */
      membershipId: string;
      /** @enum {string} */
      role: 'ADMIN' | 'MEMBER';
    };
    SchedulePreview: {
      occurrences: {
        /** Format: date-time */
        endsAt: string;
        /** Format: date */
        localDate: string;
        localTime: string;
        recurrenceKey: string;
        /** Format: date-time */
        startsAt: string;
      }[];
      timezone: string;
    };
    SendMeetingChat: {
      body: string;
      /** Format: uuid */
      requestId: string;
    };
    SessionOverview: {
      /** Format: date-time */
      callStartedAt?: string | null;
      /** @description Distinct media connection identities for managers only */
      connectionCount: number | null;
      /** Format: date-time */
      endedAt: string | null;
      /** Format: uuid */
      id: string;
      /** Format: uuid */
      occurrenceId: string | null;
      /**
       * Format: uuid
       * @description Workspace for authorized registered roster members only
       */
      rosterWorkspace: string | null;
      /** Format: date-time */
      serverTime: string;
      /** Format: date-time */
      startedAt: string;
    };
    SetMeetingHand: {
      raised: boolean;
      target?: string;
    };
    Settings: {
      /** @enum {string} */
      theme: 'LIGHT' | 'DARK' | 'SYSTEM';
      timezone: string;
    };
    SyncScopeView: {
      attempts: number;
      canSynchronize: boolean;
      /** Format: uuid */
      connectionId: string;
      connectorId: string;
      errorCode: string | null;
      generation: number;
      /** Format: uuid */
      id: string;
      /** Format: date-time */
      lastSuccessAt: string | null;
      pages: number;
      pendingEvents: number;
      recordCount: number;
      resourceId: string;
      /** @enum {unknown} */
      resourceType: 'issues' | 'events' | 'lifecycle';
      simulation: boolean;
      /** @enum {unknown} */
      status:
        | 'IDLE'
        | 'QUEUED'
        | 'RUNNING'
        | 'RETRY_SCHEDULED'
        | 'FAILED'
        | 'INVALIDATED'
        | 'CANCELLED';
    };
    TaskCreate: {
      /** Format: uuid */
      agendaItemId?: string | null;
      /** Format: uuid */
      assigneeMembershipId?: string | null;
      /** Format: uuid */
      decisionId?: string | null;
      description?: string | null;
      /** Format: date-time */
      dueAt?: string | null;
      /** Format: uuid */
      meetingId?: string;
      /** Format: uuid */
      occurrenceId?: string;
      priority?: components['schemas']['TaskPriority'];
      /** Format: uuid */
      requestId: string;
      title: string;
    };
    TaskPage: {
      capabilities: {
        create: boolean;
        manage: boolean;
      };
      counts: {
        CANCELED: number;
        DONE: number;
        IN_PROGRESS: number;
        TODO: number;
      };
      members: {
        /** Format: uuid */
        id: string;
        name: string;
      }[];
      /** Format: uuid */
      myMembershipId: string;
      nextOffset: number | null;
      tasks: components['schemas']['WorkspaceTask'][];
    };
    /** @enum {string} */
    TaskPriority: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
    /** @enum {string} */
    TaskStatus: 'TODO' | 'IN_PROGRESS' | 'DONE' | 'CANCELED';
    TaskUpdate: {
      /** Format: uuid */
      agendaItemId?: string | null;
      /** @constant */
      archive?: true;
      /** Format: uuid */
      assigneeMembershipId?: string | null;
      /** Format: uuid */
      beforeTaskId?: string | null;
      /** Format: uuid */
      decisionId?: string | null;
      description?: string | null;
      /** Format: date-time */
      dueAt?: string | null;
      expectedRevision: number;
      expectedTargetRevision?: number;
      /** Format: uuid */
      meetingId?: string;
      /** Format: uuid */
      occurrenceId?: string;
      priority?: components['schemas']['TaskPriority'];
      status?: components['schemas']['TaskStatus'];
      title?: string;
    };
    TrackAuthority: {
      consentRevision: string;
      /** @enum {string} */
      consentState: 'UNKNOWN' | 'GRANTED' | 'DENIED' | 'WITHDRAWN';
      eligible: boolean;
      identity: string;
      /** Format: uuid */
      meetingId: string;
      occurrenceId: string | null;
      participantSid: string;
      policyVersion: string | null;
      providerId: string | null;
      /** Format: uuid */
      sessionId: string;
      /** Format: uuid */
      trackId: string;
      trackSid: string;
      /** Format: uuid */
      workspaceId: string;
    };
    TranscriptConsentChoice: {
      /** @enum {string} */
      decision: 'GRANTED' | 'DENIED' | 'WITHDRAWN';
      /** @description Latest observed ledger sequence for this participant/session/purpose; 0 for no decision. Stale updates return 409. Exact request retries return the original receipt. */
      expectedRevision: string;
      policyVersion: string;
      /** @enum {string} */
      purpose: 'LIVE_TRANSCRIPTION' | 'TRANSCRIPT_INDEXING';
      /** Format: uuid */
      requestId: string;
      /** Format: uuid */
      sessionId: string;
    };
    TranscriptIndexingChoice: {
      expectedRevision: number;
      requested: boolean;
      /** Format: uuid */
      sessionId: string;
    };
    TranscriptIndexingStatus: {
      canManage: boolean;
      /** @constant */
      destination: 'MEETING';
      /** @constant */
      externalProcessingAllowed: false;
      myDecisions: components['schemas']['KnowledgeConsentReceipt'][];
      occurrenceId: string | null;
      policy: {
        indexingAllowed: boolean;
        maxAgeSeconds: number | null;
        notice: string;
        version: string;
      } | null;
      producerAvailable: boolean;
      reason: string | null;
      requested: boolean;
      revision: number;
      sessionId: string | null;
      /** @enum {string} */
      state: 'DISABLED' | 'BLOCKED' | 'AWAITING_CONSENT' | 'ACTIVE' | 'STOPPED';
    };
    TranscriptIngestionGrant: {
      /** @constant */
      expiresInSeconds: 90;
      indexingRevision: number;
      /** Format: uuid */
      sessionId: string;
      token: string;
    };
    TranscriptIngressBatch: {
      segments: components['schemas']['FinalTranscriptSegment'][];
    };
    TranscriptIngressResult: {
      segments: {
        /** Format: uuid */
        documentId: string;
        revision: number;
        /** Format: uuid */
        segmentId: string;
        /** @constant */
        status: 'QUARANTINED';
        /** Format: uuid */
        versionId: string;
      }[];
    };
    TranscriptSegmentPage: {
      nextOffset: number | null;
      segments: components['schemas']['TranscriptSegmentView'][];
    };
    TranscriptSegmentView: {
      /** Format: uuid */
      documentId: string;
      /** Format: date-time */
      endedAt: string;
      /** Format: uuid */
      meetingId: string;
      occurrenceId: string | null;
      /** Format: date-time */
      retainUntil: string;
      revision: number;
      revisions: {
        revision: number;
        runId: string | null;
        /** Format: uuid */
        versionId: string;
      }[];
      /** Format: uuid */
      runId: string;
      /** Format: uuid */
      segmentId: string;
      /** Format: uuid */
      sessionId: string;
      /** Format: date-time */
      startedAt: string;
      /** Format: uuid */
      versionId: string;
    };
    UpcomingOccurrences: {
      /** Format: uuid */
      nextCursor: string | null;
      occurrences: {
        /** Format: date-time */
        endsAt: string;
        /** Format: uuid */
        id: string;
        /** Format: uuid */
        meetingId: string;
        recurrenceKey: string;
        /** Format: date-time */
        startsAt: string;
        timezone: string;
        title: string;
      }[];
    };
    UpdateAgendaItem: components['schemas']['AgendaRevisionRequest'] & {
      description?: string | null;
      estimatedMinutes?: number | null;
      /** @enum {string} */
      status?: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'SKIPPED';
      title?: string;
    };
    UpdateDecision: {
      /** Format: uuid */
      agendaItemId?: string | null;
      /** @constant */
      archive?: true;
      description?: string | null;
      expectedRevision: number;
      /** Format: uuid */
      occurrenceId?: string;
      /** Format: uuid */
      ownerMembershipId?: string | null;
      rationale?: string | null;
      status?: components['schemas']['DecisionStatus'];
      title?: string;
    };
    /** @description At least one metadata field is required in addition to expectedVersion. */
    UpdateMeetingRequest: {
      description?: string | null;
      expectedVersion: number;
      /** Format: date-time */
      scheduledAt?: string | null;
      title?: string;
    };
    UpdateMeetingScheduleRequest: {
      expectedVersion: number;
      schedule: components['schemas']['MeetingScheduleInput'];
    };
    UserNotification: {
      activity: components['schemas']['CollaborationActivity'];
      /** Format: date-time */
      createdAt: string;
      /** Format: uuid */
      id: string;
      readAt: string | null;
    };
    WaitingRoomState: {
      moderatorActive: boolean;
      status: components['schemas']['MeetingStatus'];
      title: string;
    } | null;
    WhiteboardAccess: {
      capabilities: {
        createVersion: boolean;
        history: boolean;
        restore: boolean;
      };
      /** Format: uuid */
      documentId: string;
      /** @constant */
      documentType: 'WHITEBOARD';
      generation: number;
      grant: string;
      readOnly: boolean;
      /** Format: date-time */
      updatedAt: string;
    };
    Workspace: {
      /** Format: date-time */
      createdAt: string;
      /** Format: uuid */
      id: string;
      name: string;
      role: components['schemas']['WorkspaceRole'];
      type: components['schemas']['WorkspaceType'];
      /** Format: date-time */
      updatedAt: string;
    };
    WorkspaceAiCapability: {
      approved: boolean;
      canEnable: boolean;
      configured: boolean | null;
      eligible: boolean;
      /** @enum {string} */
      id:
        | 'publicAiAllowed'
        | 'publicAiVoiceAllowed'
        | 'liveTranscriptionAllowed'
        | 'savedTranscriptionAllowed'
        | 'selectiveTranscriptionAllowed'
        | 'transcriptAiContextAllowed'
        | 'transcriptIndexingAllowed'
        | 'keywordActivationAllowed'
        | 'proactiveFacilitationAllowed'
        | 'personalMemoryAllowed'
        | 'organizationMemoryAllowed'
        | 'knowledgeContext';
      reasons: components['schemas']['WorkspaceAiReason'][];
      requested: boolean;
      requiresMeetingRequest: boolean;
      requiresParticipantConsent: boolean;
      runtimeAvailable: boolean;
    };
    WorkspaceAiHistory: {
      changes: {
        /** Format: uuid */
        actorUserId: string;
        changedFields: (
          | 'publicAiAllowed'
          | 'publicAiVoiceAllowed'
          | 'liveTranscriptionAllowed'
          | 'selectiveTranscriptionAllowed'
          | 'transcriptAiContextAllowed'
          | 'transcriptIndexingAllowed'
          | 'keywordActivationAllowed'
          | 'proactiveFacilitationAllowed'
          | 'personalMemoryAllowed'
          | 'organizationMemoryAllowed'
          | 'publicAiMaxAgeSeconds'
          | 'transcriptionMaxAgeSeconds'
          | 'transcriptMaxAgeSeconds'
          | 'memoryMaxAgeSeconds'
        )[];
        /** Format: uuid */
        id: string;
        /** Format: date-time */
        occurredAt: string;
        revision: number;
        version: string;
      }[];
    };
    WorkspaceAiPatch: {
      changes: {
        keywordActivationAllowed?: boolean;
        liveTranscriptionAllowed?: boolean;
        memoryMaxAgeSeconds?: number | null;
        organizationMemoryAllowed?: boolean;
        personalMemoryAllowed?: boolean;
        proactiveFacilitationAllowed?: boolean;
        publicAiAllowed?: boolean;
        publicAiMaxAgeSeconds?: number | null;
        publicAiVoiceAllowed?: boolean;
        savedTranscriptionAllowed?: boolean;
        selectiveTranscriptionAllowed?: boolean;
        transcriptAiContextAllowed?: boolean;
        transcriptIndexingAllowed?: boolean;
        transcriptionMaxAgeSeconds?: number | null;
        transcriptMaxAgeSeconds?: number | null;
      };
      /** @constant */
      confirmed: true;
      expectedRevision: number;
    };
    WorkspaceAiPreferences: {
      keywordActivationAllowed: boolean;
      liveTranscriptionAllowed: boolean;
      memoryMaxAgeSeconds: number | null;
      organizationMemoryAllowed: boolean;
      personalMemoryAllowed: boolean;
      proactiveFacilitationAllowed: boolean;
      publicAiAllowed: boolean;
      publicAiMaxAgeSeconds: number | null;
      publicAiVoiceAllowed: boolean;
      savedTranscriptionAllowed: boolean;
      selectiveTranscriptionAllowed: boolean;
      transcriptAiContextAllowed: boolean;
      transcriptIndexingAllowed: boolean;
      transcriptionMaxAgeSeconds: number | null;
      transcriptMaxAgeSeconds: number | null;
    };
    WorkspaceAiProvider: {
      approvalRequired: boolean;
      configured: boolean | null;
      /** @enum {string} */
      id: 'mock-local' | 'openai' | 'deepgram' | 'deepgram-voice';
      /** @enum {string} */
      mode: 'SYNTHETIC' | 'EXTERNAL';
      model: string | null;
      name: string;
      reasons: components['schemas']['WorkspaceAiReason'][];
      region: string | null;
      runtimeAvailable: boolean;
    };
    /** @enum {string} */
    WorkspaceAiReason:
      | 'WORKSPACE_DISABLED'
      | 'OPERATOR_APPROVAL_REQUIRED'
      | 'LOCAL_AUTHORIZATION_REQUIRED'
      | 'WORKER_UNAVAILABLE'
      | 'PROVIDER_MISMATCH'
      | 'RUNTIME_DISABLED'
      | 'PROVIDER_NOT_CONFIGURED'
      | 'REGIONAL_VALIDATION_REQUIRED'
      | 'GOOGLE_ACTIVATION_BLOCKED'
      | 'FEATURE_DISABLED'
      | 'DEPENDENCY_DISABLED'
      | 'MEETING_HOST_REQUEST_REQUIRED'
      | 'PARTICIPANT_CONSENT_REQUIRED';
    WorkspaceAiSettings: {
      approvedScope: components['schemas']['WorkspaceAiPreferences'];
      canManage: boolean;
      capabilities: components['schemas']['WorkspaceAiCapability'][];
      notice: string;
      /** @enum {string} */
      participantConsent: 'MEETING_SPECIFIC';
      preferences: components['schemas']['WorkspaceAiPreferences'];
      /** @enum {string} */
      processing: 'MEETING_SPECIFIC';
      providers: components['schemas']['WorkspaceAiProvider'][];
      revision: number;
      /** @enum {string} */
      status: 'MISSING' | 'LOCAL_SYNTHETIC' | 'OPERATOR_APPROVED';
      /** Format: date-time */
      updatedAt: string | null;
      version: string | null;
      /** Format: uuid */
      workspaceId: string;
    };
    WorkspaceFile: {
      capabilities: {
        comment: boolean;
        manage: boolean;
      };
      commentCount: number;
      /** @enum {string} */
      contentType: 'text/plain' | 'application/pdf' | 'image/png' | 'image/jpeg';
      /** Format: date-time */
      createdAt: string;
      displayName: string;
      /** Format: date-time */
      expiresAt: string;
      /** Format: date-time */
      finalizedAt: string | null;
      /** Format: uuid */
      id: string;
      /** Format: uuid */
      meetingId: string | null;
      /** Format: uuid */
      occurrenceId: string | null;
      revision: number;
      sizeBytes: number;
      /** @enum {string} */
      status: 'PENDING' | 'UPLOADING' | 'READY' | 'DELETING' | 'DELETED';
      uploader: {
        active: boolean;
        /** Format: uuid */
        id: string;
        name: string;
      };
    };
    WorkspaceFileDelete: {
      expectedRevision: number;
      /** Format: uuid */
      meetingId?: string;
      /** Format: uuid */
      occurrenceId?: string;
    };
    WorkspaceFileInit: {
      /** @enum {string} */
      contentType: 'text/plain' | 'application/pdf' | 'image/png' | 'image/jpeg';
      displayName: string;
      /** Format: uuid */
      meetingId?: string;
      /** Format: uuid */
      occurrenceId?: string;
      /** Format: uuid */
      requestId: string;
      sha256: string;
      sizeBytes: number;
    };
    WorkspaceFileMentions: {
      mentions: {
        /** Format: uuid */
        commentId: string;
        /** Format: date-time */
        createdAt: string;
        /** Format: uuid */
        fileId: string;
        fileName: string;
        /** Format: date-time */
        seenAt: string | null;
      }[];
      nextOffset: number | null;
    };
    WorkspaceFilePage: {
      capabilities: {
        create: boolean;
      };
      files: components['schemas']['WorkspaceFile'][];
      maxFileBytes: number;
      nextOffset: number | null;
    };
    WorkspaceFileRename: {
      displayName: string;
      expectedRevision: number;
      /** Format: uuid */
      meetingId?: string;
      /** Format: uuid */
      occurrenceId?: string;
    };
    WorkspaceFileScope: {
      /** Format: uuid */
      meetingId?: string;
      /** Format: uuid */
      occurrenceId?: string;
    };
    WorkspaceFileUploaded: {
      /** @constant */
      uploaded: true;
    };
    WorkspaceInvitation: {
      /** Format: date-time */
      createdAt: string;
      /** @enum {string} */
      deliveryStatus: 'PENDING' | 'SENT' | 'FAILED';
      /** Format: email */
      email: string;
      /** Format: date-time */
      expiresAt: string;
      /** Format: uuid */
      id: string;
      /** @enum {string} */
      role: 'ADMIN' | 'MEMBER';
      /** @enum {string} */
      status: 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED';
      /** Format: date-time */
      updatedAt: string;
    };
    WorkspaceInvitationInput: {
      /** Format: email */
      email: string;
      /** @enum {string} */
      role: 'ADMIN' | 'MEMBER';
    };
    WorkspaceInvitationInspection: {
      /** Format: date-time */
      expiresAt?: string;
      /** @enum {string} */
      role?: 'ADMIN' | 'MEMBER';
      /** @enum {string} */
      status: 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED' | 'INVALID';
      workspaceName?: string;
    };
    WorkspaceInvitationList: {
      invitations: components['schemas']['WorkspaceInvitation'][];
      /** Format: uuid */
      nextCursor: string | null;
    };
    WorkspaceList: {
      /** Format: uuid */
      nextCursor: string | null;
      workspaces: components['schemas']['Workspace'][];
    };
    WorkspaceMeetingListResponse: {
      meetings: components['schemas']['Meeting'][];
      /** Format: uuid */
      nextCursor: string | null;
    };
    WorkspaceNameInput: {
      /** @description Leading and trailing whitespace is trimmed; blank names and control characters are rejected. */
      name: string;
    };
    /** @enum {string} */
    WorkspaceRole: 'OWNER' | 'ADMIN' | 'MEMBER';
    WorkspaceTask: {
      /** Format: uuid */
      agendaItemId: string | null;
      /** Format: date-time */
      archivedAt: string | null;
      assignee: {
        active: boolean;
        /** Format: uuid */
        id: string;
        name: string;
      } | null;
      /** Format: uuid */
      assigneeMembershipId: string | null;
      capabilities: {
        manage: boolean;
        transition: boolean;
        update: boolean;
      };
      /** Format: date-time */
      completedAt: string | null;
      /** Format: date-time */
      createdAt: string;
      /** Format: uuid */
      creatorMembershipId: string;
      /** Format: uuid */
      decisionId: string | null;
      description: string | null;
      /** Format: date-time */
      dueAt: string | null;
      /** Format: uuid */
      id: string;
      /** Format: uuid */
      meetingId: string | null;
      /** Format: uuid */
      occurrenceId: string | null;
      position: number;
      priority: components['schemas']['TaskPriority'];
      revision: number;
      status: components['schemas']['TaskStatus'];
      title: string;
      /** Format: date-time */
      updatedAt: string;
      /** Format: uuid */
      workspaceId: string;
    };
    /** @enum {string} */
    WorkspaceType: 'PERSONAL' | 'ORGANIZATION';
    ZoomProviderGate: {
      /** @constant */
      allowed: false;
      missing: string[];
      /** @constant */
      provider: 'zoom-rtms';
      /** @constant */
      realDispatchImplemented: false;
      /** @enum {unknown} */
      status: 'DISABLED' | 'APPROVAL_REQUIRED' | 'IMPLEMENTATION_REQUIRED';
    };
  };
  responses: {
    /** @description Invalid account field or avatar upload. */
    AccountBadRequest: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        'application/json': components['schemas']['ErrorEnvelope'];
      };
    };
    /** @description Concurrent avatar update or removal. */
    AccountConflict: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        'application/json': components['schemas']['ErrorEnvelope'];
      };
    };
    /** @description Account avatar was not found. */
    AccountNotFound: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        'application/json': components['schemas']['ErrorEnvelope'];
      };
    };
    /** @description Avatar exceeds the five MiB upload limit. */
    AvatarTooLarge: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        'application/json': components['schemas']['ErrorEnvelope'];
      };
    };
    /** @description Request JSON could not be parsed. The middleware returns this for malformed JSON. */
    BadRequest: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        /**
         * @example {
         *       "error": {
         *         "code": "BAD_REQUEST",
         *         "message": "Request body must contain valid JSON"
         *       }
         *     }
         */
        'application/json': components['schemas']['BadRequestErrorEnvelope'];
      };
    };
    /** @description Access state no longer permits the request. */
    Conflict: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        'application/json': components['schemas']['ErrorEnvelope'];
      };
    };
    /** @description The email is unverified or the mutation origin is invalid. */
    Forbidden: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        'application/json': components['schemas']['ErrorEnvelope'];
      };
    };
    /** @description Guest admission is required for shared meeting work. */
    GuestNotAdmitted: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        'application/json': components['schemas']['ErrorEnvelope'];
      };
    };
    /** @description Restricted guest session is absent, revoked, or expired. */
    GuestUnauthenticated: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        'application/json': components['schemas']['ErrorEnvelope'];
      };
    };
    /** @description Unexpected application errors return a sanitized response. */
    InternalServerError: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        /**
         * @example {
         *       "error": {
         *         "code": "INTERNAL_SERVER_ERROR",
         *         "message": "An unexpected error occurred"
         *       }
         *     }
         */
        'application/json': components['schemas']['InternalServerErrorEnvelope'];
      };
    };
    /** @description The request is invalid, inaccessible, stale, limited, or temporarily unavailable. Inaccessible knowledge sources return 404. */
    KnowledgeError: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        'application/json': components['schemas']['ErrorEnvelope'];
      };
    };
    /** @description Unique meeting credentials could not be issued after bounded retries. */
    MeetingCredentialUnavailable: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        'application/json': components['schemas']['ErrorEnvelope'];
      };
    };
    /** @description No Express route matched the request. This is generic route behavior, not an API operation. */
    NotFound: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        /**
         * @example {
         *       "error": {
         *         "code": "NOT_FOUND",
         *         "message": "Route not found"
         *       }
         *     }
         */
        'application/json': components['schemas']['NotFoundErrorEnvelope'];
      };
    };
    /** @description JSON request body exceeded the configured 1 MiB limit. */
    PayloadTooLarge: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        /**
         * @example {
         *       "error": {
         *         "code": "PAYLOAD_TOO_LARGE",
         *         "message": "Request body is too large"
         *       }
         *     }
         */
        'application/json': components['schemas']['PayloadTooLargeErrorEnvelope'];
      };
    };
    /** @description Rate limit reached. */
    RateLimited: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        'application/json': components['schemas']['ErrorEnvelope'];
      };
    };
    /** @description Private object storage is unavailable. */
    StorageUnavailable: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        'application/json': components['schemas']['ErrorEnvelope'];
      };
    };
    /** @description A verified session is required. */
    Unauthenticated: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        'application/json': components['schemas']['ErrorEnvelope'];
      };
    };
  };
  parameters: {
    /** @description Opaque client connection attempt ID; server verifies current ownership for writes. */
    MeetingConnectionHeader: string;
  };
  requestBodies: never;
  headers: never;
  pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
  getGuestAdmission: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Current admission state */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['GuestSession'];
        };
      };
      401: components['responses']['GuestUnauthenticated'];
    };
  };
  streamGuestAdmissionEvents: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Private, no-store text/event-stream. Refresh /guest/admission on each event. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      401: components['responses']['GuestUnauthenticated'];
    };
  };
  getGuestMeetingAgenda: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Read-only agenda state for the guest's current admission scope. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['MeetingAgenda'];
        };
      };
      401: components['responses']['GuestUnauthenticated'];
      403: components['responses']['GuestNotAdmitted'];
    };
  };
  streamGuestMeetingAgendaEvents: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Private, occurrence-scoped server-sent agenda events. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      401: components['responses']['GuestUnauthenticated'];
      403: components['responses']['GuestNotAdmitted'];
    };
  };
  listGuestMeetingDecisions: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['DecisionPage'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  inspectGuestInvitation: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['OpaqueTokenInput'];
      };
    };
    responses: {
      /** @description Guest invitation status */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['GuestInvitationInspection'];
        };
      };
      429: components['responses']['RateLimited'];
    };
  };
  redeemGuestInvitation: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['GuestRedeemInput'];
      };
    };
    responses: {
      /** @description Pending guest; sets restricted guest cookie */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['GuestIdentity'];
        };
      };
      409: components['responses']['Conflict'];
      429: components['responses']['RateLimited'];
    };
  };
  readGuestAiPresence: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Verified public AI presence only; no transcript or knowledge capability. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            connected: boolean;
            identity: string | null;
          };
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
    };
  };
  guestAssistantSpeechRead: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Current authorized speech state. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['AssistantSpeechState'];
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  guestAssistantSpeechDecide: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** @enum {string} */
          decision: 'GRANTED' | 'DENIED' | 'WITHDRAWN';
          expectedRevision: string;
          policyVersion: string;
          /** Format: uuid */
          requestId: string;
          /** Format: uuid */
          sessionId: string;
        };
      };
    };
    responses: {
      /** @description Current authorized speech state. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['AssistantSpeechState'];
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  listGuestMeetingChat: {
    parameters: {
      query?: {
        after?: string;
        before?: string;
      };
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized chat page */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['MeetingChatPage'];
        };
      };
    };
  };
  sendGuestMeetingChat: {
    parameters: {
      query?: never;
      header: {
        /** @description Opaque client connection attempt ID; server verifies current ownership for writes. */
        'X-Meeting-Connection': components['parameters']['MeetingConnectionHeader'];
      };
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['SendMeetingChat'];
      };
    };
    responses: {
      /** @description Persisted message */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['MeetingChatMessage'];
        };
      };
      409: components['responses']['Conflict'];
    };
  };
  listGuestEngagementParticipants: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Active admitted participant labels */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['EngagementParticipants'];
        };
      };
      404: components['responses']['AccountNotFound'];
    };
  };
  listGuestMeetingHands: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Current raised hands */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['MeetingHands'];
        };
      };
    };
  };
  setGuestMeetingHand: {
    parameters: {
      query?: never;
      header: {
        /** @description Opaque client connection attempt ID; server verifies current ownership for writes. */
        'X-Meeting-Connection': components['parameters']['MeetingConnectionHeader'];
      };
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['SetMeetingHand'];
      };
    };
    responses: {
      /** @description Current revision */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['EngagementRevision'];
        };
      };
      409: components['responses']['Conflict'];
    };
  };
  heartbeatGuestMediaConnection: {
    parameters: {
      query?: {
        clock?: '1';
      };
      header: {
        /** @description Opaque client connection attempt ID; server verifies current ownership for writes. */
        'X-Meeting-Connection': components['parameters']['MeetingConnectionHeader'];
      };
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Lease renewed with synchronized timing when available */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['MediaHeartbeat'];
        };
      };
      409: components['responses']['Conflict'];
    };
  };
  newGuestMediaConnection: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description New connection identifier */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['NewMeetingConnection'];
        };
      };
    };
  };
  releaseGuestMediaConnection: {
    parameters: {
      query?: never;
      header: {
        /** @description Opaque client connection attempt ID; server verifies current ownership for writes. */
        'X-Meeting-Connection': components['parameters']['MeetingConnectionHeader'];
      };
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Matching current connection released. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
    };
  };
  confirmGuestMediaHandoff: {
    parameters: {
      query?: never;
      header: {
        /** @description Opaque client connection attempt ID; server verifies current ownership for writes. */
        'X-Meeting-Connection': components['parameters']['MeetingConnectionHeader'];
      };
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['ConfirmMeetingHandoff'];
      };
    };
    responses: {
      /** @description Prior media participant removed and ownership transferred. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      409: components['responses']['Conflict'];
      /** @description Media removal or transfer failed. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
    };
  };
  getGuestActiveMediaSession: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Currently accessible session */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** Format: uuid */
            sessionId: string;
          };
        };
      };
      404: components['responses']['NotFound'];
    };
  };
  issueGuestMediaToken: {
    parameters: {
      query?: never;
      header: {
        /** @description Opaque client connection attempt ID; server verifies current ownership for writes. */
        'X-Meeting-Connection': components['parameters']['MeetingConnectionHeader'];
      };
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Private no-store media credentials. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['MediaCredentialResponse'];
        };
      };
      401: components['responses']['GuestUnauthenticated'];
      404: components['responses']['AccountNotFound'];
      /** @description Explicit handoff required */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['HandoffRequired'];
        };
      };
    };
  };
  sendGuestMeetingReaction: {
    parameters: {
      query?: never;
      header: {
        /** @description Opaque client connection attempt ID; server verifies current ownership for writes. */
        'X-Meeting-Connection': components['parameters']['MeetingConnectionHeader'];
      };
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['MeetingReactionInput'];
      };
    };
    responses: {
      /** @description Accepted by the media server */
      204: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      /** @description Invalid reaction */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      404: components['responses']['AccountNotFound'];
      /** @description Connection no longer owned */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      /** @description Reaction rate exceeded */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      /** @description Media unavailable */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
    };
  };
  getGuestTranscription: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized result; capture/indexing remain separate capabilities. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['CaptureStatus'];
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  decideGuestTranscription: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['CaptureConsentChoice'];
      };
    };
    responses: {
      /** @description Authorized result; capture/indexing remain separate capabilities. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['CaptureStatus'];
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  getGuestMeetingNotesMetadata: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Document metadata and a short-lived read-only collaboration grant. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['MeetingNotesAccess'];
        };
      };
      401: components['responses']['GuestUnauthenticated'];
      403: components['responses']['GuestNotAdmitted'];
    };
  };
  getGuestSession: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Meeting-scoped guest session */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['GuestSession'];
        };
      };
      401: components['responses']['GuestUnauthenticated'];
    };
  };
  signOutGuest: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Guest session revoked */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['GuestSignOut'];
        };
      };
      401: components['responses']['GuestUnauthenticated'];
    };
  };
  getGuestWhiteboard: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Scoped whiteboard access; history and restoration are unavailable. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['WhiteboardAccess'];
        };
      };
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['NotFound'];
      500: components['responses']['InternalServerError'];
    };
  };
  getBusinessApiHealth: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description The business API process is responding. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['HealthResponse'];
        };
      };
    };
  };
  acceptVerifiedConnectorWebhook: {
    parameters: {
      query?: never;
      header?: {
        'X-GitHub-Delivery'?: string;
        'X-GitHub-Event'?: string;
        'X-Hub-Signature-256'?: string;
        'X-Slack-Request-Timestamp'?: string;
        'X-Slack-Signature'?: string;
      };
      path: {
        provider: 'github' | 'slack';
        scopeId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': Record<string, never>;
      };
    };
    responses: {
      /** @description Authenticated Slack endpoint verification challenge only */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            challenge: string;
          };
        };
      };
      /** @description Authorized bounded result */
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** @constant */
            accepted: true;
            duplicate: boolean;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      415: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  completeAssistantRequest: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['AssistantCompletion'];
      };
    };
    responses: {
      /** @description Authorized assistant result; provider activation remains gated. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            accepted: boolean;
            speak?: boolean;
          };
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  failAssistantRequest: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** @enum {string} */
          code:
            | 'LLM_FIRST_TOKEN_TIMEOUT'
            | 'LLM_INACTIVITY_TIMEOUT'
            | 'LLM_TIMEOUT'
            | 'TTS_FIRST_AUDIO_TIMEOUT'
            | 'TTS_INACTIVITY_TIMEOUT'
            | 'AUDIO_TIMEOUT'
            | 'TURN_TIMEOUT'
            | 'PROVIDER_RATE_LIMITED'
            | 'BUDGET_EXHAUSTED'
            | 'PROVIDER_UNAVAILABLE'
            | 'INVALID_PROVIDER_RESPONSE'
            | 'CONTEXT_UNAVAILABLE'
            | 'EXECUTION_FAILED'
            | 'HUMAN_TURN';
          /** Format: uuid */
          ownerToken: string;
          /** Format: uuid */
          requestId: string;
        };
      };
    };
    responses: {
      /** @description Authorized assistant result; provider activation remains gated. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            accepted: boolean;
          };
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  streamAssistantResponse: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** Format: uuid */
          ownerToken: string;
          /** Format: uuid */
          requestId: string;
          revision: number;
          text: string;
        };
      };
    };
    responses: {
      /** @description Authorized assistant result; provider activation remains gated. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            accepted: boolean;
          };
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  commitAssistantSegment: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          end: number;
          /** Format: uuid */
          ownerToken: string;
          published: boolean;
          /** Format: uuid */
          requestId: string;
          sequence: number;
          start: number;
        };
      };
    };
    responses: {
      /** @description Authorized assistant result; provider activation remains gated. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            accepted: boolean;
          };
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  renewAssistantOwnership: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['AssistantTick'];
      };
    };
    responses: {
      /** @description Authorized assistant result; provider activation remains gated. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['AssistantTickResult'];
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  permitAssistantSpeech: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          failed: boolean;
          finished: boolean;
          /** Format: uuid */
          ownerToken: string;
          /** Format: uuid */
          requestId: string;
        };
      };
    };
    responses: {
      /** @description Current authorized speech state. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            accepted: boolean;
            /** @enum {integer} */
            validForMs: 0 | 500;
          };
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  interruptAssistantFromCapture: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['CaptureBargeIn'];
      };
    };
    responses: {
      /** @description Authorized assistant result; provider activation remains gated. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            accepted: boolean;
          };
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  deliverInterimCaption: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          event: {
            /** Format: date-time */
            endedAt: string;
            /** Format: uuid */
            eventId: string;
            /** @constant */
            final: false;
            /** @constant */
            kind: 'PARTIAL';
            language: string | null;
            /** Format: date-time */
            startedAt: string;
            text: string;
          };
          /** Format: uuid */
          leaseToken: string;
          revision: number;
          /** Format: uuid */
          streamId: string;
          /** Format: uuid */
          trackId: string;
        };
      };
    };
    responses: {
      /** @description Interim accepted without finalized persistence. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** @constant */
            accepted: true;
          };
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  persistCaptureEvent: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['CaptureEventSubmission'];
      };
    };
    responses: {
      /** @description Authorized result; capture/indexing remain separate capabilities. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** Format: uuid */
            eventId: string;
          };
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  renewCaptureGrant: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': Record<string, never>;
      };
    };
    responses: {
      /** @description Authorized result; capture/indexing remain separate capabilities. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** @constant */
            expiresInSeconds: 90;
            token: string;
          };
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  claimCaptureStream: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['CaptureClaim'];
      };
    };
    responses: {
      /** @description Authorized result; capture/indexing remain separate capabilities. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['CaptureLease'];
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  renewCaptureStream: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['CaptureRenewal'];
      };
    };
    responses: {
      /** @description Authorized result; capture/indexing remain separate capabilities. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['CaptureLease'];
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  reconcileCaptureTracks: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': Record<string, never>;
      };
    };
    responses: {
      /** @description Authorized result; capture/indexing remain separate capabilities. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /**
             * @description Optional local-only independent-purpose metadata lease; never grants audio capture.
             * @enum {integer}
             */
            facilitationObserverMs?: 0 | 500;
            tracks: components['schemas']['TrackAuthority'][];
          };
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  observeFacilitationTurn: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          leases: {
            /** Format: uuid */
            leaseToken: string;
            /** Format: uuid */
            streamId: string;
            /** Format: uuid */
            trackId: string;
          }[];
          /** @description Unix milliseconds; less than one second old. */
          observedAt: number;
          speaking: boolean;
        };
      };
    };
    responses: {
      /** @description Fails closed unless all current unmuted human tracks have fresh independent capture leases and purpose consent. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            accepted: boolean;
          };
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  ingestFinalTranscriptSegments: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['TranscriptIngressBatch'];
      };
    };
    responses: {
      /** @description Current authorized result. */
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['TranscriptIngressResult'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      409: components['responses']['Conflict'];
      503: components['responses']['KnowledgeError'];
    };
  };
  getMyProfile: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Profile */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Profile'];
        };
      };
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
    };
  };
  updateMyProfile: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          displayName: string;
        };
      };
    };
    responses: {
      /** @description Updated profile */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Profile'];
        };
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
    };
  };
  getMyAvatar: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description WebP image */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'image/webp': string;
        };
      };
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
      503: components['responses']['StorageUnavailable'];
    };
  };
  putMyAvatar: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'multipart/form-data': {
          /** Format: binary */
          avatar: string;
        };
      };
    };
    responses: {
      /** @description Updated profile */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Profile'];
        };
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      409: components['responses']['AccountConflict'];
      413: components['responses']['AvatarTooLarge'];
      503: components['responses']['StorageUnavailable'];
    };
  };
  deleteMyAvatar: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Updated profile */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Profile'];
        };
      };
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      409: components['responses']['AccountConflict'];
    };
  };
  listMyNotifications: {
    parameters: {
      query?: {
        cursor?: string;
        unread?: 'true';
      };
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Current authorized result. Responses contain no authorization capability. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['NotificationInbox'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  reconcileMyNotifications: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Identifier-free agenda.reconcile SSE invalidations every 15 seconds; session is revalidated. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'text/event-stream': string;
        };
      };
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
    };
  };
  readMyNotifications: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['NotificationReadInput'];
      };
    };
    responses: {
      /** @description Current authorized result. Responses contain no authorization capability. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            updated: number;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  deleteMyAccount: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** @constant */
          confirmation: 'DELETE MY ACCOUNT';
        };
      };
    };
    responses: {
      /** @description Account disabled; cleanup pending */
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['DeletionAcceptance'];
        };
      };
      409: components['responses']['Conflict'];
    };
  };
  assessAccountDeletionImpact: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Current assessment; eligibility must be checked again before acceptance. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['DeletionImpact'];
        };
      };
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
    };
  };
  listMyExports: {
    parameters: {
      query?: {
        cursor?: string;
        limit?: number;
      };
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Export history */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            items: components['schemas']['DataExportRequest'][];
            /** Format: uuid */
            nextCursor: string | null;
          };
        };
      };
    };
  };
  requestMyExport: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': Record<string, never>;
      };
    };
    responses: {
      /** @description Export accepted for processing */
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['DataExportRequest'];
        };
      };
      403: components['responses']['Forbidden'];
      409: components['responses']['Conflict'];
    };
  };
  getMyExport: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        requestId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Export status */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['DataExportRequest'];
        };
      };
      404: components['responses']['AccountNotFound'];
    };
  };
  downloadMyExport: {
    parameters: {
      query?: never;
      header: {
        'X-Vaartiva-Download': '1';
      };
      path: {
        requestId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description ZIP archive */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/zip': string;
        };
      };
      410: components['responses']['Conflict'];
    };
  };
  requestPrivacyVerification: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** @enum {string} */
          purpose: 'EXPORT' | 'DELETE';
        };
      };
    };
    responses: {
      /** @description Confirmation sent */
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            expiresInSeconds: number;
            /** @constant */
            status: 'SENT';
          };
        };
      };
      429: components['responses']['RateLimited'];
    };
  };
  confirmPrivacyVerification: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          code: string;
          /** @enum {string} */
          purpose: 'EXPORT' | 'DELETE';
        };
      };
    };
    responses: {
      /** @description Verification valid for one sensitive action within five minutes */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            validForSeconds: number;
            /** @constant */
            verified: true;
          };
        };
      };
      403: components['responses']['Forbidden'];
    };
  };
  getMySettings: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Settings */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Settings'];
        };
      };
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
    };
  };
  updateMySettings: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** @enum {string} */
          theme?: 'LIGHT' | 'DARK' | 'SYSTEM';
          timezone?: string;
        };
      };
    };
    responses: {
      /** @description Updated settings */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Settings'];
        };
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
    };
  };
  initializePersonalWorkspace: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Existing or newly provisioned personal workspace. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Workspace'];
        };
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
    };
  };
  requestMeetingAdmission: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['MeetingInvitationCredentials'];
      };
    };
    responses: {
      /** @description Authoritative admission attempt. */
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Admission'];
        };
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      429: components['responses']['RateLimited'];
    };
  };
  resolveMeetingInvitation: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['MeetingInvitationCredentials'];
      };
    };
    responses: {
      /** @description Minimal authorized meeting details. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ResolvedMeetingInvitation'];
        };
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      429: components['responses']['RateLimited'];
    };
  };
  getMeeting: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Meeting metadata visible to the caller. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Meeting'];
        };
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
    };
  };
  updateMeeting: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['UpdateMeetingRequest'];
      };
    };
    responses: {
      /** @description Updated meeting or unchanged meeting for a no-op patch. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Meeting'];
        };
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
    };
  };
  listMeetingAccessLinks: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Private delivery and invitation status without bearer links. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            links: components['schemas']['MeetingAccessLink'][];
          };
        };
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
    };
  };
  issueMeetingAccessLink: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** Format: email */
          email?: string;
          /** Format: uuid */
          replaceId?: string;
        };
      };
    };
    responses: {
      /** @description Only untargeted links return a URL. SMTP acceptance does not guarantee delivery. */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** @enum {string} */
            delivery?: 'ACCEPTED' | 'FAILED';
            /** Format: uuid */
            id: string;
            /** Format: uri */
            url?: string;
          } & (unknown | unknown);
        };
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['RateLimited'];
      /** @description Invitation sending is unavailable. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
    };
  };
  revokeMeetingAccessLink: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        linkId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description The link is inactive in this meeting. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** @constant */
            revoked: true;
          };
        };
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
    };
  };
  listPendingMeetingAdmissions: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description At most 100 pending attempts. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['HostAdmissions'];
        };
      };
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
    };
  };
  getOwnMeetingAdmission: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        admissionId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Current admission state. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Admission'];
        };
      };
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
    };
  };
  admitRegisteredParticipant: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        admissionId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Admitted attempt. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Admission'];
        };
      };
      409: components['responses']['Conflict'];
    };
  };
  cancelOwnMeetingAdmission: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        admissionId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Cancelled attempt. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Admission'];
        };
      };
      409: components['responses']['Conflict'];
    };
  };
  denyRegisteredParticipant: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        admissionId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Denied attempt. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Admission'];
        };
      };
      409: components['responses']['Conflict'];
    };
  };
  streamOwnMeetingAdmissionEvents: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        admissionId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Private, no-store text/event-stream. Connections renew after one minute. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
    };
  };
  streamHostAdmissionEvents: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Private, no-store text/event-stream. Connections renew after one minute. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
    };
  };
  getMeetingAgenda: {
    parameters: {
      query?: {
        occurrenceId?: string;
      };
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Agenda revision and its ordered items. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['MeetingAgenda'];
        };
      };
      404: components['responses']['AccountNotFound'];
    };
  };
  streamMeetingAgendaEvents: {
    parameters: {
      query?: {
        occurrenceId?: string;
      };
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Server-sent event stream; a reconciliation event is sent on each connection. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'text/event-stream': string;
        };
      };
      404: components['responses']['AccountNotFound'];
    };
  };
  createMeetingAgendaItem: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['CreateAgendaItem'];
      };
    };
    responses: {
      /** @description Created agenda item. */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      400: components['responses']['AccountBadRequest'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
    };
  };
  deleteMeetingAgendaItem: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        itemId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['AgendaRevisionRequest'];
      };
    };
    responses: {
      /** @description New agenda revision. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      400: components['responses']['AccountBadRequest'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
    };
  };
  updateMeetingAgendaItem: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        itemId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['UpdateAgendaItem'];
      };
    };
    responses: {
      /** @description Updated agenda item and revision. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      400: components['responses']['AccountBadRequest'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
    };
  };
  reorderMeetingAgenda: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['ReorderAgenda'];
      };
    };
    responses: {
      /** @description New agenda revision. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      400: components['responses']['AccountBadRequest'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
    };
  };
  getMeetingAgentRoster: {
    parameters: {
      query?: {
        occurrenceId?: string;
      };
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Current public logical AI roster; excludes private identities */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['MeetingAgentRoster'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  registerMeetingAgent: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** @enum {string} */
          definitionId:
            | 'agenda-facilitator'
            | 'decision-facilitator'
            | 'knowledge-specialist'
            | 'decision-analyst'
            | 'meeting-summary';
          /** Format: uuid */
          occurrenceId?: string | null;
          /** @constant */
          version: '1.0.0';
          /** @enum {string} */
          visibility: 'PUBLIC' | 'PRIVATE' | 'BACKGROUND';
        };
      };
    };
    responses: {
      /** @description Register a pinned server-defined logical agent; synthetic local mode */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** Format: uuid */
            id: string;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  listAgentDelegations: {
    parameters: {
      query?: {
        occurrenceId?: string;
      };
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Owner-only delegation metadata; no unattended attendance */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['AgentDelegationList'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  createAgentDelegation: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** Format: uuid */
          agentInstanceId: string;
          /** @enum {string} */
          capability: 'knowledge_retrieval' | 'structured_analysis' | 'draft_summary';
          /** Format: date-time */
          expiresAt: string;
          /** Format: uuid */
          occurrenceId?: string | null;
          /** Format: uuid */
          requestId: string;
        };
      };
    };
    responses: {
      /** @description Explicit private read-only grant, pinned scope and maximum one-hour expiration */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** Format: uuid */
            id: string;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  revokeAgentDelegation: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        delegationId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** Format: uuid */
          occurrenceId?: string | null;
        };
      };
    };
    responses: {
      /** @description Revoke owned grant and fence dependent work and delivery */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** @constant */
            revoked: true;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  getAgentSpeakingFloor: {
    parameters: {
      query: {
        occurrenceId?: string;
        sessionId: string;
      };
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Current shared public floor metadata; private text never contends */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['AgentSpeakingFloor'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  setMeetingAgent: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        instanceId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          enabled: boolean;
          expectedRevision: number;
          /** Format: uuid */
          occurrenceId?: string | null;
        };
      };
    };
    responses: {
      /** @description Host public-agent control or owner private-agent control, revision checked */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** Format: uuid */
            id: string;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  requestMeetingAgentSpeech: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        instanceId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** Format: uuid */
          requestId: string;
          /** Format: uuid */
          sessionId: string;
          /** Format: uuid */
          suggestionId: string;
        };
      };
    };
    responses: {
      /** @description Queue an authorized structured source through the existing shared public publisher */
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** Format: uuid */
            id: string;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  readMeetingAssistant: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized assistant result; provider activation remains gated. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['AssistantStatus'];
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  setMeetingAssistant: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          enabled: boolean;
          /** Format: uuid */
          requestId: string;
          /** Format: uuid */
          sessionId: string;
        };
      };
    };
    responses: {
      /** @description Authorized assistant result; provider activation remains gated. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['PublicAiState'];
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  meetingAssistantContextRead: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Current authorized context consent state. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['AssistantSpeechState'];
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  meetingAssistantContextDecide: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** @enum {string} */
          decision: 'GRANTED' | 'DENIED' | 'WITHDRAWN';
          expectedRevision: string;
          policyVersion: string;
          /** Format: uuid */
          requestId: string;
          /** Format: uuid */
          sessionId: string;
        };
      };
    };
    responses: {
      /** @description Current authorized context consent state. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['AssistantSpeechState'];
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  getFacilitationControls: {
    parameters: {
      query: {
        sessionId: string;
      };
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Read independent purpose consent and local feature status */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['FacilitationStatus'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  setFacilitationControls: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          expectedRevision: number;
          keywordEnabled: boolean;
          proactiveEnabled: boolean;
          /** Format: uuid */
          sessionId: string;
        };
      };
    };
    responses: {
      /** @description Host configures synthetic facilitation without overriding participant consent */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['FacilitationStatus'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  decideFacilitationConsent: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** @enum {string} */
          decision: 'GRANTED' | 'DENIED' | 'WITHDRAWN';
          expectedRevision: string;
          policyVersion: string;
          /** @enum {string} */
          purpose: 'PROACTIVE_FACILITATION' | 'KEYWORD_ACTIVATION';
          /** Format: uuid */
          requestId: string;
          /** Format: uuid */
          sessionId: string;
        };
      };
    };
    responses: {
      /** @description Record or withdraw only the requester's independent purpose consent */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['FacilitationStatus'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  activateSyntheticKeyword: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          capturedAt: number;
          consentRevision: string;
          /** Format: uuid */
          conversationId?: string;
          /** @enum {string} */
          destination: 'public' | 'private';
          /** @constant */
          finalized: true;
          /** @constant */
          origin: 'human';
          /** Format: uuid */
          requestId: string;
          /** Format: uuid */
          sessionId: string;
          /** @constant */
          synthetic: true;
          text: string;
          /** Format: uuid */
          trackId: string;
        };
      };
    };
    responses: {
      /** @description No configured activation phrase matched; no execution created. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** @constant */
            activated: false;
          };
        };
      };
      /** @description Synthetic local fixtures only: independently consented, current human track and explicit destination */
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json':
            | {
                /** @constant */
                activated: false;
              }
            | {
                /** @constant */
                activated: true;
                /** Format: uuid */
                requestId: string;
              }
            | {
                /** @constant */
                activated: true;
                /** Format: uuid */
                id: string;
              };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  readAssistantHistory: {
    parameters: {
      query: {
        beforeId?: string;
        beforeTime?: string;
        sessionId: string;
      };
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized assistant result; provider activation remains gated. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            interactions: components['schemas']['PublicAiInteraction'][];
          };
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  askVaartiva: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          question: string;
          /** Format: uuid */
          requestId: string;
          /** Format: uuid */
          sessionId: string;
          /** @default false */
          voiceRequested?: boolean;
        };
      };
    };
    responses: {
      /** @description Authorized assistant result; provider activation remains gated. */
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** Format: uuid */
            requestId: string;
          };
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  cancelAssistantRequest: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
        requestId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** Format: uuid */
          sessionId: string;
        };
      };
    };
    responses: {
      /** @description Authorized assistant result; provider activation remains gated. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** Format: uuid */
            requestId: string;
          };
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  readAiPresence: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Verified public AI presence only; no transcript or knowledge capability. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            connected: boolean;
            identity: string | null;
          };
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
    };
  };
  meetingAssistantSpeechRead: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Current authorized speech state. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['AssistantSpeechState'];
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  meetingAssistantSpeechEnable: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          enabled: boolean;
          /** Format: uuid */
          sessionId: string;
        };
      };
    };
    responses: {
      /** @description Current authorized speech state. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            enabled: boolean;
          };
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  meetingAssistantSpeechDecide: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** @enum {string} */
          decision: 'GRANTED' | 'DENIED' | 'WITHDRAWN';
          expectedRevision: string;
          policyVersion: string;
          /** Format: uuid */
          requestId: string;
          /** Format: uuid */
          sessionId: string;
        };
      };
    };
    responses: {
      /** @description Current authorized speech state. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['AssistantSpeechState'];
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  listMeetingChat: {
    parameters: {
      query?: {
        after?: string;
        before?: string;
      };
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Newest first for initial/before pages; oldest first when after is supplied. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['MeetingChatPage'];
        };
      };
      404: components['responses']['AccountNotFound'];
    };
  };
  sendMeetingChat: {
    parameters: {
      query?: never;
      header: {
        /** @description Opaque client connection attempt ID; server verifies current ownership for writes. */
        'X-Meeting-Connection': components['parameters']['MeetingConnectionHeader'];
      };
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['SendMeetingChat'];
      };
    };
    responses: {
      /** @description Persisted message. */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['MeetingChatMessage'];
        };
      };
      400: components['responses']['AccountBadRequest'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['RateLimited'];
    };
  };
  listMeetingDecisions: {
    parameters: {
      query?: {
        agendaItemId?: string;
        archived?: boolean;
        before?: string;
        occurrenceId?: string;
        ownerMembershipId?: string;
        q?: string;
        status?: components['schemas']['DecisionStatus'];
      };
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['DecisionPage'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  createMeetingDecision: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['CreateDecision'];
      };
    };
    responses: {
      /** @description Authorized result. */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Decision'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  getMeetingDecision: {
    parameters: {
      query?: {
        occurrenceId?: string;
      };
      header?: never;
      path: {
        decisionId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Decision'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  updateMeetingDecision: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        decisionId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['UpdateDecision'];
      };
    };
    responses: {
      /** @description Authorized result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Decision'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  listEngagementParticipants: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Admitted participant identities and public display labels. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['EngagementParticipants'];
        };
      };
      404: components['responses']['AccountNotFound'];
    };
  };
  getMeetingFacilitator: {
    parameters: {
      query?: {
        occurrenceId?: string;
      };
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Bounded complete snapshot; refetch after existing agenda notifications and reconnect. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['FacilitatorSnapshot'];
        };
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
      429: components['responses']['RateLimited'];
    };
  };
  respondToFacilitatorSuggestion: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
        suggestionId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** @enum {string} */
          action: 'acknowledge' | 'dismiss';
          /** Format: uuid */
          occurrenceId?: string;
        };
      };
    };
    responses: {
      /** @description Acknowledge or dismiss only the requester's current informational suggestion */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** Format: uuid */
            id: string;
            /** @enum {string} */
            status: 'ACCEPTED' | 'DISMISSED';
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  listGuestInvitations: {
    parameters: {
      query?: {
        cursor?: string;
        limit?: number;
      };
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Guest links without raw tokens */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['GuestInvitationList'];
        };
      };
      404: components['responses']['AccountNotFound'];
    };
  };
  createGuestInvitation: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Guest link */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['CreatedGuestInvitation'];
        };
      };
      409: components['responses']['Conflict'];
      429: components['responses']['RateLimited'];
    };
  };
  revokeGuestInvitation: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        invitationId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Revoked link */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['GuestInvitation'];
        };
      };
      409: components['responses']['Conflict'];
    };
  };
  listMeetingGuests: {
    parameters: {
      query?: {
        cursor?: string;
        limit?: number;
      };
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Guest requests and decisions */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['GuestList'];
        };
      };
      404: components['responses']['AccountNotFound'];
    };
  };
  admitGuest: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        guestId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Admitted guest and durable participant */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['GuestIdentity'];
        };
      };
      409: components['responses']['Conflict'];
    };
  };
  denyGuest: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        guestId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Denied guest */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['GuestIdentity'];
        };
      };
      409: components['responses']['Conflict'];
    };
  };
  revokeGuest: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        guestId: string;
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Revoked guest */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['GuestIdentity'];
        };
      };
      409: components['responses']['Conflict'];
    };
  };
  listMeetingHands: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Current ordered raised hands. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['MeetingHands'];
        };
      };
      404: components['responses']['AccountNotFound'];
    };
  };
  setMeetingHand: {
    parameters: {
      query?: never;
      header: {
        /** @description Opaque client connection attempt ID; server verifies current ownership for writes. */
        'X-Meeting-Connection': components['parameters']['MeetingConnectionHeader'];
      };
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['SetMeetingHand'];
      };
    };
    responses: {
      /** @description Current engagement revision. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['EngagementRevision'];
        };
      };
      400: components['responses']['AccountBadRequest'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['RateLimited'];
    };
  };
  heartbeatRegisteredMediaConnection: {
    parameters: {
      query?: {
        clock?: '1';
      };
      header: {
        /** @description Opaque client connection attempt ID; server verifies current ownership for writes. */
        'X-Meeting-Connection': components['parameters']['MeetingConnectionHeader'];
      };
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Lease renewed with synchronized timing when available */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['MediaHeartbeat'];
        };
      };
      409: components['responses']['Conflict'];
    };
  };
  newRegisteredMediaConnection: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description New connection identifier */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['NewMeetingConnection'];
        };
      };
    };
  };
  releaseRegisteredMediaConnection: {
    parameters: {
      query?: never;
      header: {
        /** @description Opaque client connection attempt ID; server verifies current ownership for writes. */
        'X-Meeting-Connection': components['parameters']['MeetingConnectionHeader'];
      };
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Matching current connection released; stale releases are no-ops. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
    };
  };
  confirmRegisteredMediaHandoff: {
    parameters: {
      query?: never;
      header: {
        /** @description Opaque client connection attempt ID; server verifies current ownership for writes. */
        'X-Meeting-Connection': components['parameters']['MeetingConnectionHeader'];
      };
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['ConfirmMeetingHandoff'];
      };
    };
    responses: {
      /** @description Prior media participant removed and ownership transferred. Request a new token to connect. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      409: components['responses']['Conflict'];
      /** @description Media removal or transfer failed; retry joining. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
    };
  };
  getRegisteredActiveMediaSession: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Currently accessible session */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** Format: uuid */
            sessionId: string;
          };
        };
      };
      404: components['responses']['NotFound'];
    };
  };
  endMeetingMediaSession: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: {
      content: {
        'application/json': {
          /** Format: uuid */
          expectedSessionId?: string;
        };
      };
    };
    responses: {
      /** @description Ended durable session. Provider disconnect may require reconciliation. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['MediaSessionState'];
        };
      };
      404: components['responses']['AccountNotFound'];
    };
  };
  startMeetingMediaSession: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: {
      content: {
        'application/json': {
          /** Format: uuid */
          expectedOccurrenceId?: string;
        };
      };
    };
    responses: {
      /** @description Started session metadata without provider credentials. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['MediaSessionState'];
        };
      };
      404: components['responses']['AccountNotFound'];
      /** @description Selected occurrence is no longer joinable. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
    };
  };
  issueRegisteredMediaToken: {
    parameters: {
      query?: never;
      header: {
        /** @description Opaque client connection attempt ID; server verifies current ownership for writes. */
        'X-Meeting-Connection': components['parameters']['MeetingConnectionHeader'];
      };
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Private no-store media credentials. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['MediaCredentialResponse'];
        };
      };
      404: components['responses']['AccountNotFound'];
      /** @description Another active connection requires explicit handoff. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['HandoffRequired'];
        };
      };
    };
  };
  getMeetingNotesMetadata: {
    parameters: {
      query?: {
        occurrenceId?: string;
      };
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Document metadata, editability, and a scoped 90-second collaboration grant. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['MeetingNotesAccess'];
        };
      };
      404: components['responses']['AccountNotFound'];
    };
  };
  listMeetingNotesVersions: {
    parameters: {
      query?: {
        before?: number;
        occurrenceId?: string;
      };
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['NotesVersionPage'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  createMeetingNotesVersion: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['CreateNotesVersion'];
      };
    };
    responses: {
      /** @description Authorized result. */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['NotesVersion'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  previewMeetingNotesVersion: {
    parameters: {
      query?: {
        occurrenceId?: string;
      };
      header?: never;
      path: {
        meetingId: string;
        versionId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['NotesVersionPreview'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  restoreMeetingNotesVersion: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
        versionId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['RestoreNotesVersion'];
      };
    };
    responses: {
      /** @description Authorized result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['NotesRecovery'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description The request is invalid, inaccessible, stale, or temporarily unavailable. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  getMeetingOccurrence: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
        occurrenceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Meeting occurrence visible to the caller. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['MeetingOccurrenceDetails'];
        };
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
    };
  };
  cancelMeetingOccurrence: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
        occurrenceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['ExpectedScheduleVersion'];
      };
    };
    responses: {
      /** @description Cancelled occurrence. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
    };
  };
  updateMeetingOccurrence: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
        occurrenceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['UpdateMeetingScheduleRequest'];
      };
    };
    responses: {
      /** @description Updated occurrence. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
    };
  };
  removeEngagementParticipant: {
    parameters: {
      query?: never;
      header: {
        /** @description Opaque client connection attempt ID; server verifies current ownership for writes. */
        'X-Meeting-Connection': components['parameters']['MeetingConnectionHeader'];
      };
      path: {
        identity: string;
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Admission revoked and media removal attempted. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['RateLimited'];
      /** @description Admission may be revoked while media removal needs retry. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
    };
  };
  listMeetingPolls: {
    parameters: {
      query?: {
        occurrenceId?: string;
        offset?: number;
      };
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized poll result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['PollPage'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  createMeetingPoll: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['PollCreate'];
      };
    };
    responses: {
      /** @description Authorized poll result. */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['MeetingPoll'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  updateMeetingPoll: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
        pollId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['PollUpdate'];
      };
    };
    responses: {
      /** @description Authorized poll result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['MeetingPoll'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  listNamedPollBallots: {
    parameters: {
      query?: {
        occurrenceId?: string;
        offset?: number;
      };
      header?: never;
      path: {
        meetingId: string;
        pollId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description At most 50 authorized named ballots. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['NamedBallotPage'];
        };
      };
      /** @description Invalid input, inaccessible resource or server failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Invalid input, inaccessible resource or server failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Invalid input, inaccessible resource or server failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Invalid input, inaccessible resource or server failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  submitPollBallot: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
        pollId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['PollVote'];
      };
    };
    responses: {
      /** @description Authorized poll result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['PollSubmitted'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  streamPollEvents: {
    parameters: {
      query?: {
        occurrenceId?: string;
      };
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Best effort invalidations; refetch after reconnect and periodically for deadlines. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'text/event-stream': string;
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle conflict, rate limit or server failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  sendMeetingReaction: {
    parameters: {
      query?: never;
      header: {
        /** @description Opaque client connection attempt ID; server verifies current ownership for writes. */
        'X-Meeting-Connection': components['parameters']['MeetingConnectionHeader'];
      };
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['MeetingReactionInput'];
      };
    };
    responses: {
      /** @description Accepted by the media server */
      204: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      /** @description Invalid reaction */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      404: components['responses']['AccountNotFound'];
      /** @description Connection no longer owned */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      /** @description Reaction rate exceeded */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      /** @description Media unavailable */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
    };
  };
  cancelMeetingSchedule: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['ExpectedScheduleVersion'];
      };
    };
    responses: {
      /** @description Cancelled schedule version. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
    };
  };
  updateMeetingSchedule: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['UpdateMeetingScheduleRequest'];
      };
    };
    responses: {
      /** @description Updated schedule version. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
    };
  };
  getParticipantTranscription: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized result; capture/indexing remain separate capabilities. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['CaptureStatus'];
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  requestTranscription: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['CaptureRequest'];
      };
    };
    responses: {
      /** @description Authorized result; capture/indexing remain separate capabilities. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['CaptureStatus'];
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  readLiveCaptions: {
    parameters: {
      query: {
        sessionId: string;
      };
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized live caption window for the current meeting session. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            finals?: components['schemas']['CaptureStoredEvent'][];
            historyAvailable: boolean;
            partials: components['schemas']['CaptionPartial'][];
          };
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  decideParticipantTranscription: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['CaptureConsentChoice'];
      };
    };
    responses: {
      /** @description Authorized result; capture/indexing remain separate capabilities. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['CaptureStatus'];
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  readCapturedTranscript: {
    parameters: {
      query: {
        beforeId?: string;
        beforeTime?: string;
        sessionId: string;
      };
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized result; capture/indexing remain separate capabilities. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            events: components['schemas']['CaptureStoredEvent'][];
          };
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  deleteCapturedTranscript: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** Format: uuid */
          sessionId: string;
        };
      };
    };
    responses: {
      /** @description Authorized result; capture/indexing remain separate capabilities. */
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** @constant */
            status: 'PENDING';
          };
        };
      };
      400: components['responses']['BadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  getMeetingWhiteboard: {
    parameters: {
      query?: {
        occurrenceId?: string;
      };
      header?: never;
      path: {
        meetingId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Scoped whiteboard access; history and restoration are unavailable. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['WhiteboardAccess'];
        };
      };
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['NotFound'];
      500: components['responses']['InternalServerError'];
    };
  };
  previewMeetingSchedule: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['MeetingScheduleInput'];
      };
    };
    responses: {
      /** @description Authoritative timezone and recurrence preview. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['SchedulePreview'];
        };
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      429: components['responses']['RateLimited'];
    };
  };
  getDeletionReceiptStatus: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          receipt: string;
        };
      };
    };
    responses: {
      /** @description Minimal status */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** @enum {string} */
            status: 'IN_PROGRESS' | 'PARTIAL' | 'COMPLETED';
          };
        };
      };
      404: components['responses']['AccountNotFound'];
    };
  };
  getBusinessApiReadiness: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Both pools answered within the readiness deadline. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** @constant */
            status: 'ready';
          };
        };
      };
      /** @description Database readiness could not be confirmed. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** @constant */
            status: 'unavailable';
          };
        };
      };
    };
  };
  acceptWorkspaceInvitation: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['OpaqueTokenInput'];
      };
    };
    responses: {
      /** @description New active membership */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['InvitationAcceptance'];
        };
      };
      403: components['responses']['Forbidden'];
      409: components['responses']['Conflict'];
    };
  };
  inspectWorkspaceInvitation: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['OpaqueTokenInput'];
      };
    };
    responses: {
      /** @description Invitation status and limited display information */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['WorkspaceInvitationInspection'];
        };
      };
      429: components['responses']['RateLimited'];
    };
  };
  listMyWorkspaces: {
    parameters: {
      query?: {
        /** @description Membership cursor returned by a prior page. It does not authorize access. */
        cursor?: string;
        limit?: number;
      };
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized workspaces in membership creation order. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['WorkspaceList'];
        };
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
    };
  };
  createOrganizationWorkspace: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['WorkspaceNameInput'];
      };
    };
    responses: {
      /** @description Committed organization workspace. */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Workspace'];
        };
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
    };
  };
  getMyWorkspace: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized workspace metadata. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Workspace'];
        };
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
    };
  };
  renameMyWorkspace: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['WorkspaceNameInput'];
      };
    };
    responses: {
      /** @description Updated workspace metadata. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['Workspace'];
        };
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
    };
  };
  listActionExecutions: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized private result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ConnectorActionExecutionList'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  queueApprovedAction: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          digest: string;
          /** Format: uuid */
          proposalId: string;
        };
      };
    };
    responses: {
      /** @description Authorized private result */
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ConnectorActionExecution'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  cancelActionExecution: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        executionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': Record<string, never>;
      };
    };
    responses: {
      /** @description Authorized private result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ConnectorActionExecution'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  processActionExecution: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        executionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': Record<string, never>;
      };
    };
    responses: {
      /** @description Authorized private result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            executions: components['schemas']['ConnectorActionExecution'][];
            outcome: string;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  reconcileActionExecution: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        executionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': Record<string, never>;
      };
    };
    responses: {
      /** @description Authorized private result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            executions: components['schemas']['ConnectorActionExecution'][];
            outcome: string;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  listConnectorProposals: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ConnectorProposalList'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  createConnectorProposal: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['ConnectorProposalCreate'];
      };
    };
    responses: {
      /** @description Authorized result */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ConnectorProposal'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  decideConnectorProposal: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        proposalId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['ConnectorDecision'];
      };
    };
    responses: {
      /** @description Authorized result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ConnectorProposal'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  proposeRegisteredActionCandidate: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          candidateIndex: number;
          /** @enum {unknown} */
          capabilityId: 'tasks.create' | 'issues.create' | 'events.create';
          /** Format: uuid */
          connectionId: string;
          /** Format: uuid */
          executionId: string;
          parameters:
            | {
                /** Format: uuid */
                assigneeMembershipId: string | null;
                /** Format: date-time */
                dueAt: string | null;
                /** Format: uuid */
                meetingId: string | null;
                /** Format: uuid */
                occurrenceId: string | null;
                /** @enum {unknown} */
                priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
              }
            | {
                repositoryId: number;
              }
            | {
                attendees: string[];
                calendarId: string;
                end: string;
                location: string;
                /** @enum {unknown} */
                sendUpdates: 'all' | 'externalOnly' | 'none';
                start: string;
                timezone: string;
              };
          /** Format: uuid */
          requestId: string;
        };
      };
    };
    responses: {
      /** @description Authorized private result */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ConnectorProposal'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  listWorkspaceActivity: {
    parameters: {
      query?: {
        cursor?: string;
        meetingId?: string;
      };
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Current authorized result. Responses contain no authorization capability. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ActivityFeed'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  queueSpecializedAgent: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** @enum {string} */
          agentId: 'knowledge-specialist' | 'decision-analyst' | 'meeting-summary';
          /** @constant */
          audience: 'private';
          /** Format: uuid */
          meetingId?: string;
          /** Format: uuid */
          occurrenceId?: string | null;
          question: string;
          /** @constant */
          version: '1.0.0';
        };
      };
    };
    responses: {
      /** @description Idempotent durable execution receipt */
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** Format: uuid */
            id: string;
            status: string;
          };
        };
      };
    };
  };
  getSpecializedAgentExecution: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        executionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Private draft and evidence mapping; simulation is explicitly identified */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            agentId: string;
            /** @constant */
            audience: 'private';
            checkpoint?: components['schemas']['AgentCheckpoint'] | null;
            /** @enum {string} */
            destination?: 'PRIVATE_ASSISTANT_TEXT' | 'PRIVATE_WHISPER_TEXT';
            /** Format: uuid */
            id: string;
            /** @description Validated against the pinned worker-owned schema in agents.schema.json */
            output: Record<string, never> | null;
            ownershipGeneration?: number;
            /** @constant */
            simulation: true;
            sources: Record<string, never>[];
            /** @enum {string} */
            status: 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'TIMED_OUT';
            version: string;
          };
        };
      };
    };
  };
  cancelSpecializedAgentExecution: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        executionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Cancellation receipt; terminal states remain unchanged */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            cancelled: boolean;
          };
        };
      };
    };
  };
  listSpecializedAgents: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Enabled pinned definitions available to the authenticated workspace member */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            agents: Record<string, never>[];
            enabled: boolean;
          };
        };
      };
    };
  };
  listWorkspaceFiles: {
    parameters: {
      query?: {
        meetingId?: string;
        occurrenceId?: string;
        offset?: number;
        q?: string;
      };
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized resource result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['WorkspaceFilePage'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      413: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      422: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  getWorkspaceFile: {
    parameters: {
      query?: {
        meetingId?: string;
        occurrenceId?: string;
      };
      header?: never;
      path: {
        fileId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized resource result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['WorkspaceFile'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      413: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      422: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  deleteWorkspaceFile: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        fileId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['WorkspaceFileDelete'];
      };
    };
    responses: {
      /** @description Authorized resource result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['WorkspaceFile'];
        };
      };
      /** @description The file is unavailable; object cleanup remains pending. */
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['WorkspaceFile'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      413: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      422: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  renameWorkspaceFile: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        fileId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['WorkspaceFileRename'];
      };
    };
    responses: {
      /** @description Authorized resource result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['WorkspaceFile'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      413: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      422: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  listFileComments: {
    parameters: {
      query?: {
        meetingId?: string;
        occurrenceId?: string;
        offset?: number;
      };
      header?: never;
      path: {
        fileId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized resource result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['FileCommentPage'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      413: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      422: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  createFileComment: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        fileId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['FileCommentCreate'];
      };
    };
    responses: {
      /** @description Authorized resource result. */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['FileComment'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      413: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      422: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  deleteFileComment: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        commentId: string;
        fileId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['FileCommentDelete'];
      };
    };
    responses: {
      /** @description Authorized resource result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['FileComment'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      413: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      422: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  updateFileComment: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        commentId: string;
        fileId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['FileCommentUpdate'];
      };
    };
    responses: {
      /** @description Authorized resource result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['FileComment'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      413: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      422: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  readFileMention: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        commentId: string;
        fileId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['WorkspaceFileScope'];
      };
    };
    responses: {
      /** @description Authorized resource result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['FileMentionSeen'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      413: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      422: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  uploadWorkspaceFileContent: {
    parameters: {
      query?: {
        meetingId?: string;
        occurrenceId?: string;
      };
      header?: never;
      path: {
        fileId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'multipart/form-data': {
          /** Format: binary */
          file: string;
        };
      };
    };
    responses: {
      /** @description Authorized resource result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['WorkspaceFileUploaded'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      413: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      422: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  downloadWorkspaceFile: {
    parameters: {
      query?: {
        meetingId?: string;
        occurrenceId?: string;
      };
      header?: never;
      path: {
        fileId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Verified file bytes with attachment and nosniff headers. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/octet-stream': string;
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      413: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      422: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  finalizeWorkspaceFile: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        fileId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['WorkspaceFileScope'];
      };
    };
    responses: {
      /** @description Authorized resource result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['WorkspaceFile'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      413: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      422: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  listMentionableFileMembers: {
    parameters: {
      query: {
        meetingId?: string;
        occurrenceId?: string;
        offset?: number;
        q: string;
      };
      header?: never;
      path: {
        fileId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized resource result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['FileMentionableMembers'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      413: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      422: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  streamWorkspaceFileEvents: {
    parameters: {
      query?: {
        meetingId?: string;
        occurrenceId?: string;
      };
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Best effort resource identifiers and revisions; refetch after reconnect. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'text/event-stream': string;
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      413: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      422: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  initializeWorkspaceFile: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['WorkspaceFileInit'];
      };
    };
    responses: {
      /** @description Authorized resource result. */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['WorkspaceFile'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      413: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      422: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  listIntegrationAudit: {
    parameters: {
      query?: {
        cursor?: string;
        limit?: number;
        security?: boolean;
      };
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized bounded result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['IntegrationAuditPage'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  getExternalMeetingCapabilities: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized bounded result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            adapters: components['schemas']['ExternalCapabilityStatus'][];
            zoomGate: components['schemas']['ZoomProviderGate'];
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  proposeExternalArtifactImport: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          artifactId: string;
          /** Format: uuid */
          connectionId: string;
          occurrenceId: string;
          /** Format: uuid */
          requestId: string;
          /** Format: uuid */
          scopeId: string;
          spaceId: string;
        };
      };
    };
    responses: {
      /** @description Authorized bounded result */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ConnectorProposal'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  discoverExternalMeetingsAndArtifacts: {
    parameters: {
      query: {
        occurrenceId?: string;
        pageToken?: string;
        spaceId: string;
      };
      header?: never;
      path: {
        connectionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized bounded result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            items: (
              | components['schemas']['ExternalMeetingRef']
              | components['schemas']['ExternalArtifactRef']
            )[];
            nextPage: string | null;
            simulation: boolean;
            /** @constant */
            untrusted: true;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  listIntegrationHealth: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized bounded result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            connections: components['schemas']['IntegrationHealth'][];
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  listIntegrationActionHistory: {
    parameters: {
      query?: {
        approvalStatus?: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'INVALIDATED';
        connectorId?: string;
        cursor?: string;
        executionStatus?:
          | 'QUEUED'
          | 'RUNNING'
          | 'SUCCEEDED'
          | 'FAILED'
          | 'CANCELLED'
          | 'RETRY_SCHEDULED'
          | 'RECONCILIATION_REQUIRED';
        from?: string;
        limit?: number;
        to?: string;
      };
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized bounded result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['IntegrationHistoryPage'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  getIntegrationActionHistoryDetail: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        proposalId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized bounded result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['IntegrationHistoryDetail'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  processConnectorInboxEvent: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        eventId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': Record<string, never>;
      };
    };
    responses: {
      /** @description Authorized bounded result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            outcome: string;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  listConnectorSyncScopes: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized bounded result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            scopes: components['schemas']['SyncScopeView'][];
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  authorizeConnectorSyncScope: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** Format: uuid */
          connectionId: string;
          resourceId: string;
        };
      };
    };
    responses: {
      /** @description Authorized bounded result */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** Format: uuid */
            id: string;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  processConnectorSyncPage: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        scopeId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': Record<string, never>;
      };
    };
    responses: {
      /** @description Authorized bounded result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            outcome: string;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  requestConnectorSynchronization: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        scopeId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          resynchronize?: boolean;
        };
      };
    };
    responses: {
      /** @description Authorized bounded result */
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** @constant */
            queued: true;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  rejectUnapprovedZoomActivation: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': Record<string, never>;
      };
    };
    responses: {
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  listConnectorConnections: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ConnectorList'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  refreshActionProvider: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        connectionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': Record<string, never>;
      };
    };
    responses: {
      /** @description Authorized private result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** @constant */
            refreshed: true;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  revokeActionProvider: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        connectionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': Record<string, never>;
      };
    };
    responses: {
      /** @description Authorized private result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** @enum {unknown} */
            providerRevocation: 'CONFIRMED' | 'FAILED' | 'NOT_REQUESTED';
            /** @constant */
            revoked: true;
            simulation: boolean;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  readAgentProviderCapability: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        connectionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** @enum {unknown} */
          capabilityId:
            | 'repositories.list'
            | 'issues.list'
            | 'calendars.list'
            | 'pages.list'
            | 'channels.list'
            | 'sites.list'
            | 'projects.list'
            | 'issue-types.list'
            | 'fields.list'
            | 'issues.read'
            | 'files.list'
            | 'files.get'
            | 'meetings.list'
            | 'artifacts.list';
          /** Format: uuid */
          executionId: string;
          input: {
            cursor?: string;
            fileId?: string;
            issueId?: string;
            issueTypeId?: string;
            occurrenceId?: string;
            page?: number;
            pageToken?: string;
            projectId?: string;
            repositoryId?: number;
            siteId?: string;
            spaceId?: string;
          };
        };
      };
    };
    responses: {
      /** @description Authorized private result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** @constant */
            audience: 'private';
            items: Record<string, never>[];
            nextPage: string | null;
            simulation: boolean;
            /** @constant */
            untrusted: true;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  refreshConnectorCredential: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        connectionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': Record<string, never>;
      };
    };
    responses: {
      /** @description Authorized result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** @constant */
            refreshed: true;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  discoverActionProviderResources: {
    parameters: {
      query?: {
        cursor?: string;
        issueTypeId?: string;
        page?: number;
        pageToken?: string;
        projectId?: string;
        repositoryId?: number;
        siteId?: string;
      };
      header?: never;
      path: {
        connectionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized private result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** @constant */
            audience: 'private';
            items: Record<string, never>[];
            nextPage: string | null;
            simulation: boolean;
            /** @constant */
            untrusted: true;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  revokeConnector: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        connectionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': Record<string, never>;
      };
    };
    responses: {
      /** @description Authorized result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ConnectorRevocation'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  proposeProductivitySourceAction: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        connectionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** @enum {unknown} */
          capabilityId:
            | 'notes.publish'
            | 'summary.publish'
            | 'actions.notify'
            | 'issues.create'
            | 'drafts.create'
            | 'files.import';
          parameters: {
            bcc?: string[];
            cc?: string[];
            destinationId?: string;
            issueTypeId?: string;
            labels?: string[];
            priority?: {
              id: string;
            } | null;
            to?: string[];
          };
          /** Format: uuid */
          requestId: string;
          source: {
            id: string;
            /** @enum {unknown} */
            kind: 'notes' | 'summary' | 'task' | 'drive';
            revision: string;
            /** Format: uuid */
            scopeId?: string;
          };
        };
      };
    };
    responses: {
      /** @description Owner-authorized private result; provider content is untrusted */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ConnectorProposal'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  authorizeSyntheticConnector: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': Record<string, never>;
      };
    };
    responses: {
      /** @description Authorized result */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ConnectorAuthorization'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  completeSyntheticConnector: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['ConnectorCallback'];
      };
    };
    responses: {
      /** @description Authorized result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ConnectorCallbackResult'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  grantSyntheticAuthorizationCode: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** Format: uuid */
          attemptId: string;
          state: string;
        };
      };
    };
    responses: {
      /** @description Authorized result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            code: string;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  connectInternalTaskActions: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': Record<string, never>;
      };
    };
    responses: {
      /** @description Authorized private result */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** Format: uuid */
            id: string;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  authorizeActionProvider: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        connectorId:
          | 'github'
          | 'google-calendar'
          | 'google-meet'
          | 'notion'
          | 'google-drive'
          | 'slack'
          | 'jira'
          | 'gmail';
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          installationId?: number;
          repositoryIds?: number[];
        };
      };
    };
    responses: {
      /** @description Authorized private result */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** Format: uuid */
            attemptId: string;
            /** Format: uri */
            authorizationUrl: string | null;
            permissions: string[];
            simulation: boolean;
            state: string;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  receiveActionProviderAuthorization: {
    parameters: {
      query: {
        authuser?: string;
        code?: string;
        error?: string;
        error_description?: string;
        prompt?: string;
        scope?: string;
        state: string;
      };
      header?: never;
      path: {
        connectorId:
          | 'github'
          | 'google-calendar'
          | 'google-meet'
          | 'notion'
          | 'google-drive'
          | 'slack'
          | 'jira'
          | 'gmail';
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Redirect to fixed workspace settings URL; no credentials in response */
      303: {
        headers: {
          [name: string]: unknown;
        };
        content?: never;
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  completeActionProviderAuthorization: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        connectorId:
          | 'github'
          | 'google-calendar'
          | 'google-meet'
          | 'notion'
          | 'google-drive'
          | 'slack'
          | 'jira'
          | 'gmail';
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          code?: string;
          /** @constant */
          denied?: true;
          state: string;
        };
      };
    };
    responses: {
      /** @description Authorized private result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            connection: components['schemas']['ConnectorConnection'] | null;
            denied?: boolean;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  grantMockActionProviderCode: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        connectorId:
          | 'github'
          | 'google-calendar'
          | 'google-meet'
          | 'notion'
          | 'google-drive'
          | 'slack'
          | 'jira'
          | 'gmail';
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** Format: uuid */
          attemptId: string;
          state: string;
        };
      };
    };
    responses: {
      /** @description Authorized private result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            code: string;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  listProductivityActionSources: {
    parameters: {
      query: {
        kind: 'notes' | 'summary' | 'task';
      };
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Owner-authorized private result; provider content is untrusted */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            items: {
              preview: string;
              source: {
                id: string;
                /** @enum {unknown} */
                kind: 'notes' | 'summary' | 'task' | 'drive';
                revision: string;
                /** Format: uuid */
                scopeId?: string;
              };
              title: string;
            }[];
            /** @constant */
            limit: 20;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  listWorkspaceInvitations: {
    parameters: {
      query?: {
        cursor?: string;
        limit?: number;
      };
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Invitation history */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['WorkspaceInvitationList'];
        };
      };
      403: components['responses']['Forbidden'];
    };
  };
  createWorkspaceInvitation: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['WorkspaceInvitationInput'];
      };
    };
    responses: {
      /** @description Invitation persisted and delivery attempted */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['WorkspaceInvitation'];
        };
      };
      403: components['responses']['Forbidden'];
      409: components['responses']['Conflict'];
      429: components['responses']['RateLimited'];
    };
  };
  revokeWorkspaceInvitation: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        invitationId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Revoked invitation */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['WorkspaceInvitation'];
        };
      };
      409: components['responses']['Conflict'];
    };
  };
  resendWorkspaceInvitation: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        invitationId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Rotated token and attempted delivery */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['WorkspaceInvitation'];
        };
      };
      409: components['responses']['Conflict'];
      429: components['responses']['RateLimited'];
    };
  };
  listKnowledgeDeletions: {
    parameters: {
      query?: {
        offset?: number;
      };
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Current authorized operations. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['KnowledgeDeletionPage'];
        };
      };
      404: components['responses']['KnowledgeError'];
    };
  };
  getKnowledgeDeletion: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        operationId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized current result. Inaccessible resources are indistinguishable from missing resources. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['KnowledgeDeletionStatus'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
    };
  };
  retryKnowledgeDeletion: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        operationId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized current result. Inaccessible resources are indistinguishable from missing resources. */
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['KnowledgeDeletionStatus'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
    };
  };
  getKnowledgeDocument: {
    parameters: {
      query?: {
        offset?: number;
      };
      header?: never;
      path: {
        documentId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            activeVersionId: string | null;
            /** Format: date-time */
            createdAt: string;
            destination?: string | null;
            /** Format: uuid */
            id: string;
            nextOffset: number | null;
            permissions?: components['schemas']['KnowledgePermissions'];
            /** Format: uuid */
            scopeId: string;
            title: string;
            /** Format: date-time */
            updatedAt: string;
            versions: components['schemas']['KnowledgeVersion'][];
            /** @enum {string} */
            visibility?: 'PRIVATE' | 'ORGANIZATION' | 'MEETING';
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  deleteKnowledgeDocument: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        documentId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized result. */
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['KnowledgeDeletionAccepted'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  resolveKnowledgeCitation: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        documentId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['KnowledgeCitation'];
      };
    };
    responses: {
      /** @description Authorized result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['KnowledgeCitationResult'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  listKnowledgePublications: {
    parameters: {
      query?: {
        offset?: number;
      };
      header?: never;
      path: {
        documentId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Current authorized result. Responses contain no authorization capability. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['KnowledgePublicationList'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  createKnowledgePublication: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        documentId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['KnowledgePublicationInput'];
      };
    };
    responses: {
      /** @description Current authorized result. Responses contain no authorization capability. */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['KnowledgePublicationView'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  getKnowledgeIngestionStatus: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        documentId: string;
        versionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            runs: components['schemas']['KnowledgeRun'][];
            version: components['schemas']['KnowledgeVersion'];
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  completeKnowledgeUpload: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        documentId: string;
        versionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': Record<string, never>;
      };
    };
    responses: {
      /** @description Authorized result. */
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** Format: uuid */
            runId: string;
            version: components['schemas']['KnowledgeVersion'];
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  getExtractedKnowledge: {
    parameters: {
      query?: {
        offset?: number;
      };
      header?: never;
      path: {
        documentId: string;
        versionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            blocks: components['schemas']['KnowledgeSourceBlock'][];
            /** @constant */
            coordinateSystem: 'unicode-code-points';
            nextOffset: number | null;
            /** Format: uuid */
            runId: string;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  authorizeKnowledgeDownload: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        documentId: string;
        versionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            displayName: string;
            expiresInSeconds: number;
            /** Format: uri */
            url: string;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  getDocumentEmbeddingStatus: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        documentId: string;
        versionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Source-authorized status without chunks, leases or provider secrets. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            approval: {
              approved: boolean;
              policyVersion: string | null;
            };
            /** @constant */
            configuration: 'openai-small-1536-v1';
            jobs: {
              attempts: number;
              /** Format: date-time */
              createdAt: string;
              failureCode: string | null;
              /** Format: uuid */
              id: string;
              status: string;
            }[];
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
    };
  };
  setDocumentEmbeddingApproval: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        documentId: string;
        versionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['EmbeddingProcessingChoice'];
      };
    };
    responses: {
      /** @description Current authorized result. Responses contain no authorization capability. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['EmbeddingProcessingDecision'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  retryKnowledgeIngestion: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        documentId: string;
        versionId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': Record<string, never>;
      };
    };
    responses: {
      /** @description Authorized result. */
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** Format: uuid */
            runId: string;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  ingestWorkspaceFile: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        documentId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** Format: uuid */
          fileId: string;
          /** Format: uuid */
          meetingId?: string;
          /** Format: uuid */
          occurrenceId?: string;
          /** Format: uuid */
          requestId: string;
        };
      };
    };
    responses: {
      /** @description Authorized result. */
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** Format: uuid */
            runId: string;
            version: components['schemas']['KnowledgeVersion'];
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  initiateKnowledgeUpload: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        documentId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['KnowledgeUploadInput'];
      };
    };
    responses: {
      /** @description Authorized result. */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['KnowledgeUpload'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  getEmbeddingUsage: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Current authorized result. Responses contain no authorization capability. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['EmbeddingUsageSummary'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  resolveKnowledgeEvidence: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['EvidenceBatchInput'];
      };
    };
    responses: {
      /** @description Authorized current result. Inaccessible resources are indistinguishable from missing resources. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['EvidenceBatchResult'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
    };
  };
  listKnowledgeLibrary: {
    parameters: {
      query?: {
        category?: 'ALL' | 'PERSONAL' | 'SHARED' | 'ORGANIZATION' | 'MEETING' | 'PUBLISHED';
        offset?: number;
        query?: string;
        status?: 'UPLOAD_PENDING' | 'QUARANTINED' | 'READY' | 'FAILED' | 'REJECTED' | 'EXPIRED';
      };
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized current result. Inaccessible resources are indistinguishable from missing resources. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['KnowledgeLibraryPage'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
    };
  };
  searchMeetingKnowledge: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['MeetingKnowledgeSearchInput'];
      };
    };
    responses: {
      /** @description Authorized current result. Inaccessible resources are indistinguishable from missing resources. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['MeetingKnowledgeResponse'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
    };
  };
  recordTranscriptConsent: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['TranscriptConsentChoice'];
      };
    };
    responses: {
      /** @description Authorized current result. Inaccessible resources are indistinguishable from missing resources. */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** @enum {string} */
            decision: 'GRANTED' | 'DENIED' | 'WITHDRAWN';
            /** Format: uuid */
            id: string;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
    };
  };
  getTranscriptIndexing: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized current result. Inaccessible resources are indistinguishable from missing resources. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['TranscriptIndexingStatus'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
    };
  };
  setTranscriptIndexing: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['TranscriptIndexingChoice'];
      };
    };
    responses: {
      /** @description Authorized current result. Inaccessible resources are indistinguishable from missing resources. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['TranscriptIndexingStatus'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
    };
  };
  issueTranscriptIngestionGrant: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        meetingId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** Format: uuid */
          sessionId: string;
        };
      };
    };
    responses: {
      /** @description Current authorized result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['TranscriptIngestionGrant'];
        };
      };
      404: components['responses']['KnowledgeError'];
      409: components['responses']['Conflict'];
      503: components['responses']['KnowledgeError'];
    };
  };
  listTranscriptSegments: {
    parameters: {
      query: {
        offset?: number;
        segmentId?: string;
        sessionId: string;
      };
      header?: never;
      path: {
        meetingId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Current authorized result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['TranscriptSegmentPage'];
        };
      };
      404: components['responses']['KnowledgeError'];
    };
  };
  getAgentMemory: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        memoryId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized current result. Inaccessible resources are indistinguishable from missing resources. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['AgentMemoryView'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
    };
  };
  deleteAgentMemory: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        memoryId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized current result. Inaccessible resources are indistinguishable from missing resources. */
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['KnowledgeDeletionAccepted'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
    };
  };
  getAgentMemoryPolicy: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized current result. Inaccessible resources are indistinguishable from missing resources. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['AgentMemoryPolicy'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
    };
  };
  setAgentMemoryPreference: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['AgentMemoryPreference'];
      };
    };
    responses: {
      /** @description Authorized current result. Inaccessible resources are indistinguishable from missing resources. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['AgentMemoryPolicy'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
    };
  };
  getKnowledgeProcessingPolicy: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Null policy means external processing is unavailable. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            policy: null | {
              /** @constant */
              configuration: 'openai-small-1536-v1';
              /** Format: date-time */
              expiresAt?: string | null;
              /** @constant */
              model?: 'text-embedding-3-small';
              notice: string;
              policyVersion: string;
              /** @constant */
              provider: 'openai';
              queryApproved: boolean;
              /** @enum {string|null} */
              region?: 'us' | 'eu' | 'global' | null;
            };
            /** @enum {string} */
            status:
              | 'WORKSPACE_AUTHORIZATION_REQUIRED'
              | 'AVAILABLE_FOR_REVIEW'
              | 'RUNTIME_DISABLED';
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
    };
  };
  getKnowledgePublication: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        publicationId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Current authorized result. Responses contain no authorization capability. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['KnowledgePublicationView'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  reviewKnowledgePublication: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        publicationId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['KnowledgePublicationReview'];
      };
    };
    responses: {
      /** @description Current authorized result. Responses contain no authorization capability. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['KnowledgePublicationView'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  setQueryEmbeddingApproval: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['EmbeddingProcessingChoice'];
      };
    };
    responses: {
      /** @description Current authorized result. Responses contain no authorization capability. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['EmbeddingProcessingDecision'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  listKnowledgeScopes: {
    parameters: {
      query?: {
        offset?: number;
      };
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            maxBytes: number;
            nextOffset: number | null;
            scopes: components['schemas']['KnowledgeScope'][];
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  createKnowledgeScope: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['KnowledgeScopeInput'];
      };
    };
    responses: {
      /** @description Authorized result. */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['KnowledgeScope'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  listKnowledgeDocuments: {
    parameters: {
      query?: {
        offset?: number;
      };
      header?: never;
      path: {
        scopeId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            documents: components['schemas']['KnowledgeDocument'][];
            nextOffset: number | null;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  createKnowledgeDocument: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        scopeId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          title: string;
        };
      };
    };
    responses: {
      /** @description Authorized result. */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['KnowledgeDocument'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  listKnowledgeGrants: {
    parameters: {
      query?: {
        offset?: number;
      };
      header?: never;
      path: {
        scopeId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            grants: components['schemas']['KnowledgeGrant'][];
            nextOffset: number | null;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  setKnowledgeGrant: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        membershipId: string;
        scopeId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** @enum {string} */
          permission: 'READ' | 'WRITE';
        };
      };
    };
    responses: {
      /** @description Authorized result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** Format: uuid */
            membershipId: string;
            /** @enum {string} */
            permission: 'READ' | 'WRITE';
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  revokeKnowledgeGrant: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        membershipId: string;
        scopeId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** Format: uuid */
            membershipId: string;
            permission: null;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  listAgentMemories: {
    parameters: {
      query?: {
        offset?: number;
      };
      header?: never;
      path: {
        scopeId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized current result. Inaccessible resources are indistinguishable from missing resources. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['AgentMemoryPage'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
    };
  };
  createAgentMemory: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        scopeId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['AgentMemoryCreate'];
      };
    };
    responses: {
      /** @description Authorized current result. Inaccessible resources are indistinguishable from missing resources. */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['AgentMemoryView'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
    };
  };
  updateAgentMemory: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        memoryId: string;
        scopeId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['AgentMemoryUpdate'];
      };
    };
    responses: {
      /** @description Authorized current result. Inaccessible resources are indistinguishable from missing resources. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['AgentMemoryView'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
      409: components['responses']['Conflict'];
    };
  };
  reserveFirstKnowledgeUpload: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        scopeId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['FirstKnowledgeUploadInput'];
      };
    };
    responses: {
      /** @description Authorized result. */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['KnowledgeUpload'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  searchKnowledge: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['KnowledgeSearchInput'];
      };
    };
    responses: {
      /** @description Current authorized result. Responses contain no authorization capability. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['KnowledgeSearchResponse'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      413: components['responses']['KnowledgeError'];
      422: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      500: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  listWorkspaceMeetings: {
    parameters: {
      query?: {
        cursor?: string;
        limit?: number;
        /** @description Mutually exclusive with status. */
        scope?: 'all' | 'upcoming' | 'active' | 'previous';
        /** @description Case-insensitive title substring; trimmed by the API. */
        search?: string;
        /** @description Creation time with ID tie-breaker. */
        sort?: 'newest' | 'oldest';
        status?: components['schemas']['MeetingStatus'];
      };
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Bounded workspace meeting page. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['WorkspaceMeetingListResponse'];
        };
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
    };
  };
  createMeeting: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['CreateMeetingRequest'];
      };
    };
    responses: {
      /** @description Created meeting and one-time invitation credentials; Location identifies the meeting resource. Cache-Control is private, no-store. */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "id": "11111111-1111-4111-8111-111111111111",
           *       "workspaceId": "22222222-2222-4222-8222-222222222222",
           *       "title": "Planning",
           *       "description": null,
           *       "status": "SCHEDULED",
           *       "scheduledAt": null,
           *       "startedAt": null,
           *       "endedAt": null,
           *       "createdAt": "2026-12-07T10:00:00.000Z",
           *       "updatedAt": "2026-12-07T10:00:00.000Z",
           *       "version": 1,
           *       "myRole": "HOST",
           *       "meetingType": "INSTANT",
           *       "organizerName": "Example Host",
           *       "meetingId": "482719305641",
           *       "requiresPasscode": true,
           *       "invitation": {
           *         "joinUrl": "https://example.test/join#meeting=mi_example-fictional-token",
           *         "passcode": "738291"
           *       }
           *     }
           */
          'application/json': components['schemas']['CreatedMeeting'];
        };
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      403: components['responses']['Forbidden'];
      404: components['responses']['AccountNotFound'];
      429: components['responses']['RateLimited'];
      503: components['responses']['MeetingCredentialUnavailable'];
    };
  };
  listUpcomingMeetingOccurrences: {
    parameters: {
      query?: {
        cursor?: string;
        from?: string;
        limit?: number;
        to?: string;
      };
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Bounded occurrence page within at most 93 days; credentials excluded. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['UpcomingOccurrences'];
        };
      };
      400: components['responses']['AccountBadRequest'];
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
    };
  };
  listOrganizationMembers: {
    parameters: {
      query?: {
        cursor?: string;
        limit?: number;
      };
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Active members */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['MemberList'];
        };
      };
      401: components['responses']['Unauthenticated'];
      404: components['responses']['AccountNotFound'];
    };
  };
  removeOrganizationMember: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        membershipId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Removed membership */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['RemovalResult'];
        };
      };
      403: components['responses']['Forbidden'];
    };
  };
  changeOrganizationMemberRole: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        membershipId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['RoleChangeInput'];
      };
    };
    responses: {
      /** @description Updated role */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['RoleChangeResult'];
        };
      };
      403: components['responses']['Forbidden'];
      409: components['responses']['Conflict'];
    };
  };
  listWorkspaceFileMentions: {
    parameters: {
      query?: {
        meetingId?: string;
        occurrenceId?: string;
        offset?: number;
      };
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized resource result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['WorkspaceFileMentions'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      413: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      422: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, lifecycle/conflict, size, integrity, throttling or storage failure. */
      503: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  listPrivateAssistantConversations: {
    parameters: {
      query: {
        meetingId: string;
        occurrenceId?: string;
      };
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description List only the requester's private conversations */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['PrivateConversationList'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  createPrivateAssistantConversation: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** Format: uuid */
          meetingId: string;
          /** Format: uuid */
          occurrenceId?: string;
          /** Format: uuid */
          requestId: string;
        };
      };
    };
    responses: {
      /** @description Create an owner-scoped private conversation with a durable request identifier */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** Format: uuid */
            id: string;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  getPrivateAssistantConversation: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        conversationId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Read a private conversation under current source permissions */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['PrivateAssistantSnapshot'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  deletePrivateAssistantConversation: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        conversationId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Tombstone private conversation, purge messages and fence active executions */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** @constant */
            deleted: true;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  streamPrivateAssistantConversation: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        conversationId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Stream authorized full lifecycle snapshots; only validated completed outputs are exposed */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'text/event-stream': string;
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  sendPrivateAssistantMessage: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        conversationId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': {
          /** @enum {string} */
          agentId?: 'knowledge-specialist' | 'decision-analyst';
          /** Format: uuid */
          delegationId?: string;
          /** @enum {string} */
          destination?: 'PRIVATE_ASSISTANT_TEXT' | 'PRIVATE_WHISPER_TEXT';
          question: string;
          /** Format: uuid */
          requestId: string;
        };
      };
    };
    responses: {
      /** @description Submit an idempotent private question; never publish through public Ask */
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            /** Format: uuid */
            id: string;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  cancelPrivateAssistantMessage: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        conversationId: string;
        messageId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': Record<string, never>;
      };
    };
    responses: {
      /** @description Cancel only an owned private response */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': {
            cancelled: boolean;
          };
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  getWorkspaceAiSettings: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authoritative workspace result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['WorkspaceAiSettings'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  updateWorkspaceAiSettings: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['WorkspaceAiPatch'];
      };
    };
    responses: {
      /** @description Authoritative workspace result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['WorkspaceAiSettings'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  getWorkspaceAiHistory: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authoritative workspace result */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['WorkspaceAiHistory'];
        };
      };
      400: components['responses']['KnowledgeError'];
      401: components['responses']['KnowledgeError'];
      403: components['responses']['KnowledgeError'];
      404: components['responses']['KnowledgeError'];
      409: components['responses']['KnowledgeError'];
      429: components['responses']['KnowledgeError'];
      503: components['responses']['KnowledgeError'];
    };
  };
  listWorkspaceTasks: {
    parameters: {
      query?: {
        archived?: boolean;
        assigneeMembershipId?: string;
        creatorMembershipId?: string;
        dueFrom?: string;
        dueTo?: string;
        meetingId?: string;
        occurrenceId?: string;
        offset?: number;
        overdue?: boolean;
        priority?: components['schemas']['TaskPriority'];
        q?: string;
        status?: components['schemas']['TaskStatus'];
        upcoming?: boolean;
      };
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized task result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['TaskPage'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  createWorkspaceTask: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['TaskCreate'];
      };
    };
    responses: {
      /** @description Authorized task result. */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['WorkspaceTask'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  getWorkspaceTask: {
    parameters: {
      query?: {
        meetingId?: string;
        occurrenceId?: string;
      };
      header?: never;
      path: {
        taskId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Authorized task result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['WorkspaceTask'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  updateWorkspaceTask: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        taskId: string;
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        'application/json': components['schemas']['TaskUpdate'];
      };
    };
    responses: {
      /** @description Authorized task result. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['WorkspaceTask'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
  streamTaskEvents: {
    parameters: {
      query?: {
        meetingId?: string;
        occurrenceId?: string;
      };
      header?: never;
      path: {
        workspaceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Best effort occurrence or workspace scoped invalidations; periodically renew authorization. */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'text/event-stream': string;
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
      /** @description Validation, authorization, conflict, rate limit or server failure. */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/json': components['schemas']['ErrorEnvelope'];
        };
      };
    };
  };
}
