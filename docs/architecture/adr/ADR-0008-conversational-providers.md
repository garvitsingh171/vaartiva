# ADR-0008: Conversational provider adapters and regional activation gates

- **Status:** Accepted for provider-independent orchestration and adapter implementation; Tokyo LLM and Singapore TTS configuration approved; real processing and production activation remain blocked.
- **Date:** 2026-12-15
- **Owners:** API authorization/persistence; Python provider sessions and media output.
- **Related:** ADR-0001, ADR-0002, ADR-0003; interactive assistant operating contract.

## Decision and approval scope

The user approved Google Vertex AI and Google Cloud Text-to-Speech adapter
implementation, followed by selection of supported stable replacements for the
retired Gemini 2.5 Flash and the unverified India Neural2 combination. Production
LLM/STT/TTS processing and processing real meeting/personal data remain unauthorized.
No provider, global endpoint or processing-region fallback is permitted.

`LanguageModel`, `TextToSpeech`, `AudioOutput` and existing `SpeechProvider` isolate
vendors. Core business authorization remains in the API; providers cannot access
Prisma, choose a tenant/audience, resolve private knowledge, or invoke tools.
Explicit development `mock` configuration is deterministic and rejected in
production. Tests use synthetic data, injected HTTP transports and mock providers;
no credentials or paid calls are required. Mock TTS emits clearly disclosed silence.

## Official availability verification on 15 December 2026

The latest generally available stable Flash selection is **`gemini-3.8-flash`**,
using `thinkingLevel=LOW` for bounded conversational inference. Its published
single-region availability includes **Tokyo `asia-northeast1`**, but does **not**
include Mumbai `asia-south1`. The requested Mumbai configuration is blocked.
See the [model specification](https://docs.cloud.google.com/gemini/platform/models/gemini/3-8-flash)
and [lifecycle table](https://docs.cloud.google.com/gemini/platform/models/model-versions).
It launched on 2 September 2026; its retirement is 2 September 2027 or later.
The same lifecycle table lists Gemini 2.5 Flash as retired on 20 October 2026;
that model is not an available fallback.

Approved Tokyo endpoint configuration, **not activated for real calls**:
`https://asia-northeast1-aiplatform.googleapis.com/v1/projects/PROJECT/locations/asia-northeast1/publishers/google/models/gemini-3.8-flash:streamGenerateContent?alt=sse`.
The API uses JSON text input and separate system instructions; search, caching,
code execution and function tools are not requested.

The selected supported voice IDs are **`en-IN-Chirp3-HD-Aoede`** and
**`hi-IN-Chirp3-HD-Aoede`**. Both appear in Google's
[voice catalog](https://docs.cloud.google.com/text-to-speech/docs/list-voices-and-types).
The [Chirp 3 HD specification](https://docs.cloud.google.com/text-to-speech/docs/chirp3-hd)
lists English (India) and Hindi (India) without a preview designation and supports
synchronous LINEAR16 output. The
[endpoint matrix](https://docs.cloud.google.com/text-to-speech/docs/endpoints)
marks Chirp 3 HD supported in **Singapore `asia-southeast1`**, and leaves **Mumbai
`asia-south1` unsupported**. Availability was checked against the original HTML
`aria-label="Supported"` cells because extracted text loses those checkmarks.
Neural2 is not a verified Mumbai alternative. No TTS retirement date is published
in those references; recheck the catalog and release notes before activation.

Approved Singapore endpoint configuration, **not activated for real calls**:
`https://asia-southeast1-texttospeech.googleapis.com/v1/text:synthesize`.
The adapter requests 24 kHz mono LINEAR16 WAV, validates its header, strips it,
and emits bounded PCM frames. No voice cloning or language autodetection is used.
An explicit configured language/voice pair is required.

On 15 December 2026, during the VRT-112–116 follow-up, the project owner explicitly
approved Tokyo LLM plus Singapore TTS **configuration only**, with production off
and no paid/real-data calls. The approved regions were rechecked against the public
model specification and endpoint matrix above. Constructors now accept only these
regional endpoints, the pinned model and the two listed Aoede voices. HTTP tests
intercept the approved regional URLs; Mumbai is rejected rather than simulated as
an available region. Configuring the disabled app constructs lazy factories and
performs neither ADC discovery nor provider I/O.

This approval does not activate Google processing. Enabled Google startup still
fails closed pending a separate activation decision, including for nonproduction
real-provider tests. Production assistant-enabled startup remains rejected. No
credentials, project billing, paid calls, real meeting/personal data or genuine
speech evaluation have been provisioned or authorized by this configuration change.

## Pricing and usage

The official [Google model pricing](https://cloud.google.com/model-garden/pricing)
lists non-global Gemini 3.8 Flash rates through 31 December 2026 at **USD 0.825
input / 4.125 output per million tokens**, then **USD 1.65 / 8.25** from
1 January 2027. Output includes reasoning tokens; the adapter includes
`thoughtsTokenCount` in normalized output usage. Input is bounded well below the
200K tier threshold. No caching, priority or batch discount is assumed.

[Cloud TTS pricing](https://cloud.google.com/text-to-speech/pricing) lists Chirp 3 HD
at **USD 30 per million characters** after its listed free allowance. The
implementation does not assume that allowance applies to an account or treat it
as a budget. Network, media, tax and other platform charges are separate.

The API stores normalized token counts and requested TTS characters. Unknown
counts/costs remain null. Optional API `ASSISTANT_PRICE_*` settings bind integer
micro-USD rates and a price version to the exact provider ID; completed known text
usage receives a rounded-up estimate. Estimates are not billing reconciliation;
failed/cancelled upstream calls can incur unobserved charges. Pricing must be
reviewed again when regions are approved and at activation, especially across
1 January 2027. This is not a provider-side spending cap.

## Operational gates

All activation defaults stay disabled. Production assistant-enabled startup is
rejected even if credentials exist. Neither constructing the disabled app nor
running tests performs ADC discovery or an external model call. `google-auth`
provides lazy ADC support for the approved Google adapter boundary; no key is
stored in the repository. Credential provisioning, IAM/API/billing setup, regional
approval, policy notice/consent, retention, tariff review, spending controls and
explicit activation are operator steps, not implicit consequences of merging.

The [implementation report](../interactive-assistant-report.md) separates passing
local tests/SFU acceptance from unexecuted real-provider/deployment checks.
No model-selection alias automatically follows future releases. Environment IDs
remain pinned and must be revalidated against lifecycle and regional documentation.

## Subsequent implementation

The [Deepgram and OpenAI migration](../../audits/ai-provider-migration.md)
retired the executable Google Cloud assistant transports. The approval recorded
above remains historical and conveys no OpenAI processing authority.

The [India assistant engineering follow-up](../../audits/ai-engineering-follow-up.md)
implements an operator-authorized pathway for India Responses and India Flux.
Every use requires a separately reviewed activation and processing approval.
