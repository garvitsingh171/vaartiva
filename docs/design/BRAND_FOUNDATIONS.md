# Vaartiva — Brand Foundations

> See the [web redesign review](../ux/DEDICATED_MEETINGS.md) for working examples.

## 1. Product promise

**Vaartiva — Meet together. Think together. Get things done.**

An AI-native collaboration platform where groups talk, evaluate evidence, preserve decisions, and execute approved follow-up work. Vaartiva is not positioned as an autonomous agent that may negotiate or publish actions without human authorization.

## 2. Personality and brand traits

| Trait | Design implication | Avoid |
|---|---|---|
| Trustworthy | Calm contrast, explicit status, traceable actions | Fake certainty or fake completion |
| Collaborative | People-first room layout, shared context | AI visually dominating humans |
| Intelligent | Recognizable AI participant, evidence context | Gratuitous glowing AI effects |
| Clear | Scannable hierarchy, plain language | Dense dashboards without hierarchy |
| Respectful | Visible consent, permission and disclosure | Hidden transcription, private-source surprises |
| Adaptable | Responsive layouts and native conventions | Desktop layout copied to mobile unchanged |

## 3. Web visual direction

The voice mark and a print of two people in a sunlit arcade connect the entry and workspace views. Simple planes of color keep the illustration legible at a small scale. Keep it out of the call and document editors.

- Use oxblood `#832C40` for commitments against porcelain `#FCFBF8`. On charcoal `#191819`, use rose `#F1ACB4` with a dark label.
- Use copper `#854020` or sand `#E8BB93` for explicitly labeled AI activity. Always show audience, availability and review requirements in text.
- Use slate, amber and red with words for success, caution and destructive actions. Keep the video stage dark in both themes.
- Pair Newsreader display headings with Instrument Sans for everyday reading. Use rules, space and alignment to group work. Reserve floating surfaces for menus, dialogs and temporary panels.

The [token source](../../packages/design-tokens/tokens.json) and [CSS definitions](../../packages/design-tokens/tokens.css) share these roles. See [contrast checks](CONTRAST_REPORT.md).

## 4. Approved-type copy patterns

| Situation | Preferred UI label | Why |
|---|---|---|
| Visible AI participant | `Vaartiva AI · Ready` | Distinct identity and state |
| AI processing | `Vaartiva AI · Thinking` | No false human-like presence |
| Meeting transcription | `Transcription on · 4 of 5 people consented` | Concrete disclosure; only consenting tracks may be processed |
| Shared answer | `Shared with everyone in this room` | Audience scope explicit |
| Private answer | `Only you can see this answer` | User must know audience |
| Task proposal | `Review action` | Proposal is not completion |
| Task succeeded | `Task created · #ID` | Only after verified server result |
| Unsupported source | `I couldn't verify that from shared sources` | No invented citations |

Do not use `Done` for task writes unless the backend confirms a persisted object and audit evidence. A private AI panel does not authorize exposing private content in a public room.

## 5. Identity system and logo policy

**Provisional identity:** a text-based `vaartiva` wordmark, abstract interlocking dialogue motif only as a concept. The preview mark is not the official logo. Brand artwork, trademark availability, final color approval and app icons require separate review.

- Brand name spelling: **Vaartiva**, lower-case wordmark allowed.
- Use a flat monochrome identity where low-resolution contexts require it.
- Do not make the AI badge identical to a human avatar. Use text and a dedicated AI pictogram or initials.
- Keep status and permission meaning explicit with labels and icons.

## 6. Core layout principles

- Desktop meeting: video grid primary; collapsible agenda/chat/AI panel secondary.
- Native meeting: respect notches/safe areas; use bottom controls and task-specific sheets/tabs.
- Critical controls (mute, leave, transcription, audience scope, approve) must remain identifiable and discoverable.
- Offline/AI-unavailable conditions must not visually imply the room itself has failed if human media still works.

## 7. Decisions pending

- [ ] Confirm whether an existing official logo should supersede the preview.
- [ ] Validate color preference and readability with target student/team/guest users.
- [ ] Approve wordmark treatment and icon licenses separately.
- [ ] Confirm localization and font fallback policy for Hindi and other scripts.

## Related documents

[Design tokens](./DESIGN_TOKENS.md) · [UI kit](./UI_KIT_SPEC.md) · [Accessibility](./ACCESSIBILITY.md) · [VRT-001 PRD](../PRD.md) · [VRT-002 scope](../MVP_SCOPE_CONTRACT.md)
