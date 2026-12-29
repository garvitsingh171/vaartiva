# Vaartiva browser evidence

[Implementation and validation](../PRODUCT_TRANSFORMATION.md)

All captures use synthetic accounts, meetings and content. The live media harness runs on a local
LiveKit server with Chromium test video and audio. The green clock image comes from Chromium's
camera simulator. Screenshots use no customer meetings.

The first column of links uses the pre-change production build and the prior multi-client run.
The second uses the updated production pages and the local multi-client run. Cases with a dash
have no comparable saved baseline. The former room had no host split menu or in-call overview dialog.
There was no countdown in the previous leave view. Earlier confirmation and gallery captures document
the old controls. Synthetic timestamps and participant order vary by run.

| Workflow | Earlier | Current |
| --- | --- | --- |
| Dashboard, navigation and sidebar | [before](before-workspace.png) | [after](after-workspace.png) |
| Phone dashboard in dark mode | [before](before-workspace-dark.png) | [after](after-workspace-dark.png) |
| Empty schedule and history | [before](before-empty.png) | [after](after-empty.png) |
| Long names | [before](before-long.png) | [after](after-long.png) |
| Schedule error | [before](before-fail.png) | [after](after-fail.png) |
| Workspace switcher | [before](before-picker.png) | [after](after-picker.png) |
| Collapsed rail | [before](before-compact.png) | [after](after-compact.png) |
| Phone navigation | [before](before-nav.png) | [after](after-nav.png) |
| Find a meeting | [before](before-search.png) | [after](after-search.png) |
| Notifications | [before](before-notifications.png) | [after](after-notifications.png) |
| Meeting directory | [before](before-meetings.png) | [after](after-meetings.png) |
| Meeting creation | [before](before-create-meeting.png) | [after](after-create-meeting.png) |
| Recurring schedule on a phone | [before](before-recurring-phone.png) | [after](after-recurring-phone.png) |
| Hub overview | [before](before-management.png) | [after](after-management.png) |
| Phone hub | [before](before-management-dark.png) | [after](after-management-dark.png) |
| Scheduled meeting | [before](before-schedule.png) | [after](after-schedule.png) |
| Co-host occurrence management | [before](before-cohost.png) | [after](after-cohost.png) |
| Guests and invitations | [before](before-attendees.png) | [after](after-attendees.png) |
| Device check | [before](before-live.png) | [after](after-live.png) |
| Phone device check | [before](before-live-dark.png) | [after](after-live-dark.png) |
| Consent and availability | [before](before-transcription.png) | [after](after-transcription.png) |
| Guest entry | [before](before-call-anonymous.png) | [after](after-call-anonymous.png) |
| Named guest | [before](before-call-named.png) | [after](after-call-named.png) |
| Waiting for the host | [before](before-call-guest.png) | [after](after-call-guest.png) |
| Phone waiting room | [before](before-call-guest-phone.png) | [after](after-call-guest-phone.png) |
| Live admission notification | [before](before-call-arrival.png) | [after](after-call-arrival.png) |
| Host review | [before](before-call-waiting.png) | [after](after-call-waiting.png) |
| Live room and controls | [before](before-call-solo.png) | [after](after-call-solo.png) |
| Gallery | [before](before-call-pair.png) | [after](after-call-pair.png) |
| Phone call and chat | [before](before-call-390.png) | [after](after-call-390.png) |
| Compact call and chat | [before](before-call-853.png) | [after](after-call-853.png) |
| Participants | [before](before-call-people.png) | [after](after-call-people.png) |
| Conversation | [before](before-call-conversation.png) | [after](after-call-conversation.png) |
| Live collaboration | [before](before-call-work.png) | [after](after-call-work.png) |
| Poll creation | [before](before-call-create.png) | [after](after-call-create.png) |
| Vote | [before](before-call-voting.png) | [after](after-call-voting.png) |
| Results | [before](before-call-result.png) | [after](after-call-result.png) |
| Reaction picker | [before](before-call-picker.png) | [after](after-call-picker.png) |
| Remote reaction | [before](before-call-reaction.png) | [after](after-call-reaction.png) |
| Assistant | [before](before-call-assistant.png) | [after](after-call-assistant.png) |
| Captions and transcript | [before](before-call-captions.png) | [after](after-call-captions.png) |
| Speaker outline with Chromium test video | [before](before-call-speaker.png) | [after](after-call-speaker.png) |
| Presentation and chat | [before](before-call-share-chat.png) | [after](after-call-share-chat.png) |
| Audio cues | [before](before-call-sounds.png) | [after](after-call-sounds.png) |
| In-call details | — | [after](after-call-details.png) |
| Host split button | — | [after](after-call-departure.png) |
| End confirmation | [before](before-call-end.png) | [after](after-call-end.png) |
| Personal departure | — | [after](after-call-left.png) |
| Guest departure | — | [after](after-call-guest-left.png) |
| Host ended the meeting | — | [after](after-call-ended.png) |
| Guest after host termination | — | [after](after-call-guest-ended.png) |
| Completed session | [before](before-call-completed.png) | [after](after-call-completed.png) |
| Tasks and files | [before](before-collaboration.png) | [after](after-collaboration.png) |
| Knowledge library | [before](before-knowledge.png) | [after](after-knowledge.png) |
| Document results | [before](before-documents.png) | [after](after-documents.png) |
| Upload | [before](before-upload.png) | [after](after-upload.png) |
| Members | [before](before-team.png) | [after](after-team.png) |
| Workspace settings | [before](before-settings.png) | [after](after-settings.png) |
| AI and Intelligence | [before](before-ai.png) | [after](after-ai.png) |
| Restricted member view | [before](before-ai-settings-member.png) | [after](after-ai-settings-member.png) |
| Integrations | [before](before-providers.png) | [after](after-providers.png) |
| Phone integrations | [before](before-providers-phone.png) | [after](after-providers-phone.png) |
| Account settings | [before](before-account.png) | [after](after-account.png) |
| Organization creation | [before](before-create.png) | [after](after-create.png) |
| Public landing | [before](before-landing.png) | [after](after-landing.png) |
| Sign in | [before](before-signin.png) | [after](after-signin.png) |
| Sign up | [before](before-signup.png) | [after](after-signup.png) |
| Organization invitation | [before](before-invite.png) | [after](after-invite.png) |
| Password recovery | [before](before-forgot.png) | [after](after-forgot.png) |
| Password reset | [before](before-reset.png) | [after](after-reset.png) |
| Verification | [before](before-verify.png) | [after](after-verify.png) |
| Account closed | [before](before-closed.png) | [after](after-closed.png) |
| Missing page | [before](before-missing.png) | [after](after-missing.png) |
