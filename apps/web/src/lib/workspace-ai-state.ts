import type { components } from '@vaartiva/contracts/business-api';

export const workspaceAiReasonText: Record<components['schemas']['WorkspaceAiReason'], string> = {
  WORKSPACE_DISABLED: 'Disabled in this workspace.',
  OPERATOR_APPROVAL_REQUIRED: 'Separate operator approval required.',
  LOCAL_AUTHORIZATION_REQUIRED: 'Local synthetic testing is not authorized by the deployment.',
  WORKER_UNAVAILABLE: 'Worker availability could not be confirmed.',
  PROVIDER_MISMATCH: 'The configured provider does not match the approved scope.',
  RUNTIME_DISABLED: 'Processing is disabled in the deployment.',
  PROVIDER_NOT_CONFIGURED: 'Provider configuration is missing.',
  REGIONAL_VALIDATION_REQUIRED:
    'India configuration and model-improvement opt-out must be verified.',
  GOOGLE_ACTIVATION_BLOCKED:
    'Real Google processing remains blocked pending separate activation approval and billing setup.',
  FEATURE_DISABLED: 'This feature is not enabled in the current deployment.',
  DEPENDENCY_DISABLED: 'The required workspace capability is disabled.',
  MEETING_HOST_REQUEST_REQUIRED: 'The meeting host must request or retry this capability.',
  PARTICIPANT_CONSENT_REQUIRED: 'Your separate participant consent is required.',
};
